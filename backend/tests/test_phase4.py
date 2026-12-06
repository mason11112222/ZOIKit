import asyncio
import json
import os
import stat
import subprocess
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import backend.vault as vault
from backend.curseforge import fallback_url, sync_curseforge_metadata
from backend.models import CurseForgeMeta, ModPresence, ModRecord, VaultItemRecord
from backend.tests.test_phase1 import client, make_client, workspace, zip_bytes  # noqa: F401


def _make_directory_link(link: Path, target: Path) -> None:
    if os.name == "nt":
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], check=True, capture_output=True)
    else:
        link.symlink_to(target, target_is_directory=True)


def test_canvas_sniffer_logging_settings(client: TestClient) -> None:
    assert client.get("/api/settings").json()["canvas_sniffer_logging"] is False

    for enabled in (True, False):
        response = client.patch("/api/settings", json={"canvas_sniffer_logging": enabled})
        assert response.status_code == 200
        assert response.json()["canvas_sniffer_logging"] is enabled
        assert client.get("/api/settings").json()["canvas_sniffer_logging"] is enabled


def test_orphan_mod_alerts_settings(client: TestClient) -> None:
    settings_path = client.app.state.ctx.paths.settings_path
    legacy_settings = json.loads(settings_path.read_text(encoding="utf-8"))
    legacy_settings.pop("orphan_mod_alerts")
    settings_path.write_text(json.dumps(legacy_settings), encoding="utf-8")
    assert client.get("/api/settings").json()["orphan_mod_alerts"] is True

    for enabled in (False, True):
        response = client.patch("/api/settings", json={"orphan_mod_alerts": enabled})
        assert response.status_code == 200
        assert response.json()["orphan_mod_alerts"] is enabled
        assert client.get("/api/settings").json()["orphan_mod_alerts"] is enabled
        assert json.loads(settings_path.read_text(encoding="utf-8"))["orphan_mod_alerts"] is enabled


@pytest.mark.parametrize("delete_backup", [False, True])
def test_orphan_cleanup_backup_option(client: TestClient, delete_backup: bool) -> None:
    manager = client.app.state.ctx.vault()
    content = b"orphan payload"
    directory = manager.ingest_upload(
        "OrphanDir.zip", zip_bytes({"OrphanDir/mod.pak": content}), auto_deploy=False,
    )
    pak = manager.ingest_upload("OrphanPak.pak", content)
    directory_payload = manager.vault_dir / directory.item_id / "payload"
    pak_payload = manager.vault_dir / pak.item_id / "payload"
    directory_target = manager.mods_dir / directory.project_name
    pak_target = manager.paks_dir / f"{pak.project_name}.pak"
    _make_directory_link(directory_target, directory_payload)
    manager.patch_mod_state(directory.project_name, enabled=True, load_order=42, enable_on_lobby=True)

    request = {"item_ids": [directory.item_id, pak.item_id], "delete_backup": delete_backup}
    preview = client.post("/api/vault/cleanup-orphans", json={**request, "dry_run": True})
    assert preview.status_code == 200, preview.text
    expected_bytes = directory.size_bytes + pak.size_bytes if delete_backup else 0
    assert preview.json()["freed_bytes"] == expected_bytes
    assert directory_target.is_dir() and pak_target.is_file()

    response = client.post("/api/vault/cleanup-orphans", json=request)
    assert response.status_code == 200, response.text
    assert response.json()["removed_items"] == request["item_ids"]
    assert response.json()["freed_bytes"] == expected_bytes
    assert not os.path.lexists(directory_target) and not pak_target.exists()
    state = json.loads(manager.modstate_path.read_text(encoding="utf-8"))["Mods"]
    snapshot = client.get("/api/scan").json()
    assert snapshot["health"]["vault_drift_count"] == 0

    for item in (directory, pak):
        saved = manager.db.get_vault_item(item.item_id)
        if delete_backup:
            assert saved is None
            assert item.project_name not in state
        else:
            assert saved is not None and saved.enabled is False
            assert state[item.project_name]["bEnable"] is False
            assert state[item.project_name]["bEnableOnLobby"] is False
            scanned = next(row for row in snapshot["vault_items"] if row["item_id"] == item.item_id)
            assert scanned["enabled"] is False and scanned["deployed"] is False
    if delete_backup:
        assert not directory_payload.parent.exists() and not pak_payload.parent.exists()
    else:
        assert state[directory.project_name]["LoadOrder"] == 42
        assert (directory_payload / "mod.pak").read_bytes() == content
        assert next(pak_payload.glob("*.pak")).read_bytes() == content


def test_cleanup_temp_remnants(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = client.app.state.ctx.vault()
    normal = manager.mods_dir / "normal.tmp"
    readonly = manager.mods_dir / "88849" / "readonly.temp"
    blocked = manager.mods_dir / "blocked.tmp"
    remaining = manager.mods_dir / "remaining.tmp"
    managed_mod = manager.mods_dir / "88849" / "321_654"
    for directory in (normal, readonly, blocked, remaining, managed_mod):
        directory.mkdir(parents=True)
    readonly_file = readonly / "partial.pak"
    readonly_file.write_bytes(b"partial")
    readonly_file.chmod(stat.S_IREAD)

    gone = tmp_path / "gone"
    gone.mkdir()
    dangling = manager.mods_dir / "dangling.tmp"
    _make_directory_link(dangling, gone)
    gone.rmdir()

    item_dir = manager.vault_dir / "historic-temp"
    payload = item_dir / "payload"
    payload.mkdir(parents=True)
    deployed = manager.mods_dir / "temp"
    _make_directory_link(deployed, payload)
    manager.db.upsert_vault_item(VaultItemRecord(
        item_id=item_dir.name, project_name="temp", display_name="temp",
        source_filename="temp", ingested_at="2026-12-01T00:00:00Z",
    ))
    original_state = json.loads(manager.modstate_path.read_text(encoding="utf-8"))
    original_state["Mods"]["temp"] = {"bEnable": True}
    manager.modstate_path.write_text(json.dumps(original_state), encoding="utf-8")

    remove_path = vault._remove_path

    def fail_for_blocked(path: Path) -> None:
        if path == blocked:
            raise PermissionError(path)
        if path != remaining:
            remove_path(path)

    monkeypatch.setattr(vault, "_remove_path", fail_for_blocked)
    response = client.post("/api/maintenance/cleanup-temp")
    assert response.status_code == 200, response.text
    assert response.json() == {
        "removed_count": 6,
        "removed": [
            "Leftover_Mod_Backup.temp", "dangling.tmp", "normal.tmp", "temp",
            "88849/readonly.temp", "vault:temp",
        ],
        "failed": ["blocked.tmp", "remaining.tmp"],
    }
    assert blocked.is_dir() and remaining.is_dir() and managed_mod.is_dir()
    for path in (normal, readonly, dangling, deployed, item_dir):
        assert not os.path.lexists(path)
    assert manager.db.get_vault_item(item_dir.name) is None
    assert json.loads(Path(manager.list_backups()[0].path).read_text(encoding="utf-8")) == original_state
    del original_state["Mods"]["temp"]
    assert json.loads(manager.modstate_path.read_text(encoding="utf-8")) == original_state


def test_local_ingest_and_rescue_skip_temp_projects(client: TestClient) -> None:
    manager = client.app.state.ctx.vault()
    (manager.mods_dir / "temp").mkdir()
    (manager.mods_dir / "88849" / "321_654" / "staged.tmp").mkdir(parents=True)
    assert manager.ingest_local_mods(["temp"]).skipped_count == 1
    assert manager.rescue_managed_mods().skipped_count == 1
    response = client.post(
        "/api/vault/ingest-upload",
        files={"file": ("temp.pak", b"PK\x03\x04pak-bytes", "application/octet-stream")},
    )
    assert response.status_code == 400
    assert manager.db.list_vault_items() == []


@pytest.mark.parametrize("key", [
    "MyAppearances/gal-001", "_DeferredMod/MyAppearances/gal-002", "MySites/gal-003",
])
def test_delete_local_preset(client: TestClient, workspace: dict[str, Path], key: str) -> None:
    directory = workspace["docs"] / "Canvas" / key
    (directory / "meta.json").chmod(stat.S_IREAD)
    textures = workspace["docs"] / "Creations" / "MyTextures"
    response = client.post("/api/presets/delete", json={"preset_key": key})
    assert response.status_code == 200, response.text
    assert response.json() == {
        "preset_key": key, "preset_id": directory.name, "deleted": True, "path": str(directory),
    }
    assert not directory.exists()
    assert directory.parent.is_dir() and textures.is_dir()


@pytest.mark.parametrize("key", [
    "MyAppearances/../MySites/gal-003", r"MySites\..\Mods",
    "MySites", "MySites/.. ", "MySites/gal-003:stream", "MySites/NUL",
])
def test_delete_local_preset_rejects_invalid_keys(client: TestClient, key: str) -> None:
    response = client.post("/api/presets/delete", json={"preset_key": key})
    assert response.status_code == 400
    assert response.json()["detail"] == "无效的预设标识"


def test_delete_local_preset_missing(client: TestClient) -> None:
    response = client.post("/api/presets/delete", json={"preset_key": "MySites/gal-missing"})
    assert response.status_code == 404
    assert response.json()["detail"] == "本地预设目录不存在"


def test_delete_local_preset_links(client: TestClient, workspace: dict[str, Path]) -> None:
    docs = workspace["docs"]
    canvas = docs / "Canvas"
    safe_link = canvas / "MySites" / "gal-link"
    outside_link = canvas / "MySites" / "gal-outside"
    root_link = canvas / "MySites" / "gal-root"
    _make_directory_link(safe_link, workspace["gallery"])
    _make_directory_link(outside_link, docs / "Mods")
    _make_directory_link(root_link, canvas / "MyAppearances")
    response = client.post("/api/presets/delete", json={"preset_key": "MySites/gal-link"})
    assert response.status_code == 200, response.text
    assert not os.path.lexists(safe_link)
    assert (workspace["gallery"] / "meta.json").is_file()
    for link in (outside_link, root_link):
        response = client.post("/api/presets/delete", json={"preset_key": f"MySites/{link.name}"})
        assert response.status_code == 400, response.text
        assert os.path.lexists(link)


def test_canvas_preset_meta_merges_partial_updates(client: TestClient, workspace: dict[str, Path]) -> None:
    (workspace["gallery"] / "meta.json").write_text('{"title": "Example"}', encoding="utf-8")
    assert client.post("/api/canvas/preset-meta", json={"preset_id": " "}).status_code == 400
    client.get("/api/scan")
    assert client.post("/api/canvas/preset-meta", json={
        "preset_id": " GAL-001 ", "author_name": " Alice ",
    }).json() == {"preset_id": "gal-001", "author_name": "Alice", "unavailable_count": 0}
    assert client.post("/api/canvas/preset-meta", json={
        "preset_id": "gal-001", "author_name": "", "unavailable_count": 3,
    }).json() == {"preset_id": "gal-001", "author_name": "Alice", "unavailable_count": 3}
    client.post("/api/canvas/preset-meta", json={"preset_id": "gal-003", "author_name": "Cached"})
    presets = {row["preset_id"]: row for row in client.get("/api/scan").json()["presets"]}
    assert presets["gal-001"]["author"] == "Alice"
    assert presets["gal-001"]["unavailable_mod_count"] == 3
    assert presets["gal-003"]["author"] == "Cached"


def test_delete_batch_reports_failures_and_unlinks_internal_link(
    client: TestClient, workspace: dict[str, Path]
) -> None:
    canvas = workspace["docs"] / "Canvas"
    link = canvas / "MySites" / "gal-link"
    _make_directory_link(link, workspace["gallery"])
    keys = ["MySites/../../Mods", "MySites/gal-link", "MySites/gal-absent", "MySites/gal-003", "MySites/gal-link"]
    response = client.post("/api/presets/delete-batch", json={"preset_keys": keys})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["deleted_keys"] == ["MySites/gal-link", "MySites/gal-003"]
    assert result["deleted_count"] == 2
    assert set(result["failed"]) == {keys[0], keys[2]}
    assert not os.path.lexists(link)
    assert (workspace["gallery"] / "meta.json").is_file()


@pytest.mark.parametrize(
    ("batch_status", "detail_status", "is_available", "expected_source"),
    [
        (None, None, None, None),
        (None, None, None, "fallback"),
        (500, None, None, "fallback"),
        (200, 429, None, "fallback"),
        (200, 404, None, "not_found"),
        (200, 403, None, "not_found"),
        (200, None, False, "restricted"),
        (200, 200, False, "restricted"),
        (200, 200, True, "curseforge_api"),
    ],
)
def test_preset_scan_counts_only_verified_unavailable_mods(
    client: TestClient, workspace: dict[str, Path],
    batch_status: int | None, detail_status: int | None, is_available: bool | None, expected_source: str | None,
) -> None:
    mod_id = 1419349
    (workspace["gallery"] / "meta.json").write_text(json.dumps({
        "title": "Example",
        "ModInformation": [{"ugc_id": mod_id}],
    }), encoding="utf-8")
    db = client.app.state.ctx.db
    payload = {"id": mod_id, "name": "Dependency", "isAvailable": is_available}
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append((request.method, request.url.path))
        if request.method == "POST":
            assert batch_status is not None
            assert json.loads(request.content) == {"modIds": [mod_id]}
            return httpx.Response(batch_status, json={"data": [payload] if detail_status is None else []})
        assert detail_status is not None
        return httpx.Response(detail_status, json={"data": payload})

    if expected_source is not None:
        api_key = "mock-key" if batch_status is not None else ""
        transport = httpx.MockTransport(handler)
        asyncio.run(sync_curseforge_metadata(db, [mod_id], api_key, transport=transport))
        assert db.get_cf_mods([mod_id])[mod_id].source == expected_source
    else:
        assert db.get_cf_mods([mod_id]) == {}

    expected_requests = []
    if batch_status is not None:
        expected_requests.append(("POST", "/v1/mods"))
    if detail_status is not None:
        expected_requests.append(("GET", f"/v1/mods/{mod_id}"))
    assert requests == expected_requests

    unavailable_ids = [mod_id] if expected_source in ("not_found", "restricted") else []
    snapshot = client.get("/api/scan").json()
    preset = next(row for row in snapshot["presets"] if row["preset_id"] == "gal-001")
    assert preset["missing_mod_ids"] == [mod_id]
    assert preset["unavailable_mod_ids"] == unavailable_ids
    assert preset["unavailable_mod_count"] == len(unavailable_ids)


def test_sync_retries_fallback_and_skips_verified_metadata(client: TestClient) -> None:
    db = client.app.state.ctx.db
    mod_ids = [101, 102, 103, 104]
    sources = ["fallback", "curseforge_api", "not_found", "restricted"]
    db.upsert_cf_mods([
        CurseForgeMeta(ugc_id=mod_id, name="Dependency", website_url=fallback_url(mod_id), source=source)
        for mod_id, source in zip(mod_ids, sources)
    ])
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(json.loads(request.content)["modIds"])
        return httpx.Response(200, json={"data": [{"id": 101, "name": "Recovered dependency"}]})

    result = asyncio.run(sync_curseforge_metadata(
        db, mod_ids, "mock-key", transport=httpx.MockTransport(handler),
    ))
    assert requests == [[101]]
    assert result.fetched_from_api == 1
    assert result.used_fallback == 0
    cache = db.get_cf_mods(mod_ids)
    assert [cache[mod_id].source for mod_id in mod_ids] == ["curseforge_api", *sources[1:]]


def test_canvas_dependency_check_uses_snapshot_and_cache(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    ctx = client.app.state.ctx
    snapshot = ctx.current_snapshot()
    records = [
        ModRecord(
            key=f"cf:{ugc_id}",
            ugc_id=ugc_id,
            name=f"Local {ugc_id}",
            author="Local author",
            cf_url=f"https://www.curseforge.com/projects/{ugc_id}",
            presence=presence,
            enabled=enabled,
            project_name=f"Project {ugc_id}",
            vault_item_id="vault-11" if ugc_id == 11 else None,
            disk_path=str(tmp_path / f"mod-{ugc_id}"),
        )
        for ugc_id, presence, enabled in [
            (11, ModPresence.vault_deployed, True),
            (12, ModPresence.unmanaged_only, False),
            (13, ModPresence.managed_at_risk, True),
            (14, ModPresence.vault_only, True),
        ]
    ]
    monkeypatch.setattr(ctx, "current_snapshot", lambda: snapshot.model_copy(update={"mods": records}))
    ctx.db.upsert_cf_mods([
        CurseForgeMeta(ugc_id=11, name="Cached name", website_url=fallback_url(11)),
        CurseForgeMeta(
            ugc_id=15,
            name="Cached dependency",
            author="Cached author",
            website_url=fallback_url(15),
            thumbnail_url="https://example.test/thumbnail.png",
            allow_mod_distribution=False,
            download_url="https://example.test/mod.zip",
        ),
    ])

    url = "https://canvas.playinzoi.com/en-US/canvas/gal-123"
    response = client.post("/api/canvas/check-dependencies", json={
        "canvas_id": "gal-123",
        "canvas_url": url,
        "title": "Canvas work",
        "ugc_ids": [12, 11, 12, 0, -1, 13, 14, 15, 2**80],
        "hints": [
            {"ugc_id": 11, "name": "Hint name"},
            {"ugc_id": 16, "name": "Hint dependency", "url": "https://www.curseforge.com/projects/16"},
            {"ugc_id": 16, "name": "Duplicate hint"},
            {"ugc_id": 17},
            {"ugc_id": -2},
        ],
    })
    assert response.status_code == 200, response.text
    result = response.json()
    assert (result["canvas_id"], result["canvas_url"], result["title"]) == ("gal-123", url, "Canvas work")
    assert [result[key] for key in ("total", "ready_count", "disabled_count", "vault_only_count", "missing_count")] == [
        7, 2, 1, 1, 3,
    ]
    assert [item["ugc_id"] for item in result["items"]] == [12, 11, 13, 14, 15, 16, 17]
    local = result["items"][1]
    assert local["key"] == "cf:11"
    assert local["name"] == "Local 11"
    assert local["author"] == "Local author"
    assert local["website_url"] == records[0].cf_url
    assert local["project_name"] == "Project 11"
    assert local["vault_item_id"] == "vault-11"
    assert local["disk_path"] == records[0].disk_path
    assert local["enabled"] is True
    cached, hinted, fallback = result["items"][-3:]
    assert all(item["presence"] == "missing" and not item["enabled"] for item in (cached, hinted, fallback))
    assert cached["name"] == "Cached dependency"
    assert cached["author"] == "Cached author"
    assert cached["thumbnail_url"] == "https://example.test/thumbnail.png"
    assert cached["allow_mod_distribution"] is False
    assert cached["download_url"] == "https://example.test/mod.zip"
    assert hinted["name"] == "Hint dependency"
    assert hinted["website_url"] == "https://www.curseforge.com/projects/16"
    assert fallback["name"] == "CurseForge Mod #17"
    assert fallback["website_url"] == fallback_url(17)


def test_canvas_dependency_check_without_ids(client: TestClient) -> None:
    response = client.post("/api/canvas/check-dependencies", json={})
    assert response.status_code == 200
    assert response.json() == {
        "canvas_id": None, "canvas_url": None, "title": "", "total": 0, "ready_count": 0,
        "disabled_count": 0, "vault_only_count": 0, "missing_count": 0, "items": [],
    }


def test_canvas_dependency_check_matches_slugs(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    ctx = client.app.state.ctx
    snapshot = ctx.current_snapshot()
    base = "https://www.curseforge.com/inzoi/createzoi/"
    local = ModRecord(
        key="cf:41", ugc_id=41, name="Local skin", cf_url=base + "Star-Skin/?ref=canvas",
        presence=ModPresence.unmanaged_only, enabled=True, project_name="LocalSkin",
    )
    monkeypatch.setattr(ctx, "current_snapshot", lambda: snapshot.model_copy(update={"mods": [local]}))
    ctx.db.upsert_cf_mods([CurseForgeMeta(ugc_id=42, name="Cached skin", website_url=base + "cached-skin")])

    response = client.post("/api/canvas/check-dependencies", json={"hints": [
        {"slug": "STAR-SKIN"}, {"slug": "star-skin"}, {"slug": "cached-skin"},
        {"slug": "new-skin", "name": "New skin"}, {}, {"slug": "invalid/path"},
    ]})
    assert response.status_code == 200, response.text
    result = response.json()
    assert (result["total"], result["ready_count"], result["missing_count"]) == (3, 1, 2)
    installed, cached, missing = result["items"]
    assert (installed["ugc_id"], installed["slug"], installed["presence"], installed["enabled"]) == (
        41, "star-skin", "unmanaged_only", True,
    )
    assert installed["project_name"] == "LocalSkin"
    assert (cached["ugc_id"], cached["name"], cached["presence"]) == (42, "Cached skin", "missing")
    assert (missing["key"], missing["ugc_id"], missing["name"], missing["enabled"]) == (
        "cf-slug:new-skin", None, "New skin", False,
    )
    assert missing["website_url"] == "https://www.curseforge.com/inzoi/search?search=new-skin"
