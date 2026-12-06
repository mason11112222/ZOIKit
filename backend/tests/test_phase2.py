from __future__ import annotations

import io
import json
import time
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import load_settings
from backend.curseforge import SOURCE_API
from backend.models import AppSettings, CurseForgeMeta

GAME_VERSION = "20261201.17726.W"
OLD_GAME_VERSION = "20261001.10000.W"
MAIN_SAVE_ID = "20261203-094305"
DIRECT_DOWNLOAD_URL = "https://files.example.test/mod1001.zip"


def write_json(path: Path, payload: object) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return path


def modstate_entry(
    enabled: bool,
    load_order: int,
    validated_game_version: str = "",
    validation_error: str = "",
) -> dict:
    return {
        "bEnable": enabled,
        "bEnableOnLobby": False,
        "LoadOrder": load_order,
        "ValidatedGameVersion": validated_game_version,
        "ValidatedModVersion": "",
        "ValidationError": validation_error,
    }


def save_modinfo_entry(project: str, ugc_id: int | None, version: str = GAME_VERSION) -> dict:
    return {
        "ProjectName": project,
        "Version": f"{version}.MODKIT.EGS",
        "Platform": "CurseForge",
        "PlatformId": str(ugc_id) if ugc_id is not None else "",
        "FriendlyName": project,
    }


def write_main_save(docs: Path, entries: list[dict]) -> None:
    write_json(
        docs / "ModSave" / MAIN_SAVE_ID / MAIN_SAVE_ID / "ModInfo.json",
        {"ModInfo": entries},
    )


def write_modstate(docs: Path, game_version: str, mods: dict[str, dict]) -> None:
    write_json(
        docs / "Mods" / ".modding" / "modstate.json",
        {"SchemaVersion": 1, "GameVersion": game_version, "Mods": mods},
    )


def build_workspace(root: Path) -> dict[str, Path]:
    docs = root / "Documents" / "inZOI"
    cfcore = root / "AppData" / "Local" / "inZOI" / "User_data" / "88849"
    paks = root / "Game" / "BlueClient" / "Content" / "Paks" / "~mods"
    paks.mkdir(parents=True, exist_ok=True)
    cfcore.mkdir(parents=True, exist_ok=True)
    (docs / "SaveGames" / MAIN_SAVE_ID).mkdir(parents=True, exist_ok=True)
    (docs / "Mods").mkdir(parents=True, exist_ok=True)
    return {"root": root, "docs": docs, "cfcore": cfcore, "paks": paks}


def settings_for(workspace: dict[str, Path]) -> AppSettings:
    return AppSettings(
        inzoi_docs=str(workspace["docs"]),
        cfcore_dir=str(workspace["cfcore"]),
        paks_mods_dir=str(workspace["paks"]),
        main_save_id=MAIN_SAVE_ID,
        downloads_dir=str(workspace["root"] / "Downloads"),
    )


def zip_bytes(entries: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, payload in entries.items():
            archive.writestr(name, payload)
    return buffer.getvalue()


def write_zip(path: Path, entries: dict[str, bytes]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(zip_bytes(entries))
    return path


def cf_meta(ugc_id: int, name: str, allow_mod_distribution: bool | None, download_url: str | None, latest_file_name: str | None) -> CurseForgeMeta:
    return CurseForgeMeta(
        ugc_id=ugc_id,
        name=name,
        author="test_author",
        website_url=f"https://www.curseforge.com/projects/{ugc_id}",
        latest_file_name=latest_file_name,
        download_url=download_url,
        allow_mod_distribution=allow_mod_distribution,
        source=SOURCE_API,
        fetched_at=datetime.now(UTC).isoformat(timespec="seconds"),
    )


def find_mod(snapshot: dict, key: str) -> dict:
    return next(mod for mod in snapshot["mods"] if mod["key"] == key)


def find_save(snapshot: dict, save_id: str = MAIN_SAVE_ID) -> dict:
    return next(save for save in snapshot["saves"] if save["save_id"] == save_id)


def find_vault_item(client: TestClient, project_name: str) -> dict:
    return next(item for item in client.get("/api/vault").json() if item["project_name"] == project_name)


def modstate_disk(client: TestClient) -> dict:
    ctx = client.app.state.ctx
    path = Path(load_settings(ctx.paths).inzoi_docs) / "Mods" / ".modding" / "modstate.json"
    return json.loads(path.read_text(encoding="utf-8"))


def backup_files(client: TestClient) -> list[Path]:
    backups = client.app.state.ctx.paths.backups_dir
    if not backups.is_dir():
        return []
    return sorted(backups.glob("modstate_*.json"))


def wait_until_gone(path: Path, timeout: float = 3.0) -> None:
    deadline = time.monotonic() + timeout
    while path.exists() and time.monotonic() < deadline:
        time.sleep(0.05)


@pytest.fixture
def workspace(tmp_path: Path) -> dict[str, Path]:
    return build_workspace(tmp_path)


@pytest.fixture
def app_factory(tmp_path: Path, workspace: dict[str, Path]):
    def build(
        transport: httpx.BaseTransport | None = None,
        settings_updates: dict | None = None,
    ):
        runtime_root = tmp_path / "runtime"
        (runtime_root / "data").mkdir(parents=True, exist_ok=True)
        settings = settings_for(workspace)
        if settings_updates:
            settings = settings.model_copy(update=settings_updates)
        (runtime_root / "data" / "settings.json").write_text(settings.model_dump_json(indent=2), encoding="utf-8")
        return create_app(root_dir=runtime_root, download_transport=transport)

    return build


@pytest.fixture
def make_client(app_factory) -> Iterator:
    clients: list[TestClient] = []

    def build(transport: httpx.BaseTransport | None = None, settings_updates: dict | None = None) -> TestClient:
        client = TestClient(app_factory(transport=transport, settings_updates=settings_updates))
        client.__enter__()
        clients.append(client)
        return client

    yield build

    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client) -> TestClient:
    return make_client()


def test_version_compatibility_alerts(client: TestClient, workspace: dict[str, Path]) -> None:
    docs = workspace["docs"]
    write_modstate(
        docs,
        GAME_VERSION,
        {
            "ModOk": modstate_entry(True, 1, validated_game_version=GAME_VERSION),
            "ModOld": modstate_entry(True, 2, validated_game_version=OLD_GAME_VERSION),
            "ModErr": modstate_entry(True, 3, validated_game_version=GAME_VERSION, validation_error="Pak mount failed"),
        },
    )
    write_main_save(
        docs,
        [
            save_modinfo_entry("ModOk", 4101),
            save_modinfo_entry("ModOld", 4102),
            save_modinfo_entry("ModErr", 4103),
        ],
    )

    response = client.get("/api/scan")
    assert response.status_code == 200
    snapshot = response.json()

    health = snapshot["health"]
    assert health["game_version"] == GAME_VERSION
    assert health["compat_warning_count"] == 2

    main_save = find_save(snapshot)
    assert main_save["is_main"] is True
    assert main_save["mod_count"] == 3
    save_statuses = {entry["project_name"]: entry["compat_status"] for entry in main_save["mods"]}
    assert save_statuses == {
        "ModOk": "ok",
        "ModOld": "game_mismatch",
        "ModErr": "validation_error",
    }
    mod_statuses = {mod["name"]: mod["compat_status"] for mod in snapshot["mods"]}
    assert mod_statuses == {
        "ModOk": "ok",
        "ModOld": "game_mismatch",
        "ModErr": "validation_error",
    }
    mod_old = find_mod(snapshot, "cf:4102")
    assert mod_old["validated_game_version"] == OLD_GAME_VERSION
    assert mod_old["validation_error"] == ""
    mod_err = find_mod(snapshot, "cf:4103")
    assert mod_err["validation_error"] == "Pak mount failed"
    assert mod_err["validated_game_version"] == GAME_VERSION


def test_multithreaded_direct_downloader(make_client, workspace: dict[str, Path]) -> None:
    docs = workspace["docs"]
    write_main_save(
        docs,
        [
            save_modinfo_entry("Hair_Direct_1001", 1001),
            save_modinfo_entry("Hair_Blocked_1002", 1002),
        ],
    )
    archive = zip_bytes(
        {
            "Hair_Direct_1001/mod_manifest.json": json.dumps({"ProjectName": "Hair_Direct_1001"}).encode("utf-8"),
            "Hair_Direct_1001/payload.pak": b"PK\x03\x04direct-payload",
        }
    )
    served: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        served.append(request)
        assert request.url == httpx.URL(DIRECT_DOWNLOAD_URL)
        assert request.method == "GET"
        return httpx.Response(200, content=archive, headers={"content-type": "application/zip"})

    client = make_client(transport=httpx.MockTransport(handler))

    ctx = client.app.state.ctx
    ctx.db.upsert_cf_mods(
        [
            cf_meta(1001, "Direct Hair 1001", True, DIRECT_DOWNLOAD_URL, "mod1001.zip"),
            cf_meta(1002, "Blocked Hair 1002", False, None, "mod1002.zip"),
        ]
    )

    started = client.post("/api/downloads/start", json={"concurrency": 2})
    assert started.status_code == 200
    assert started.json()["running"] is True

    ctx.downloader.wait(timeout=5.0)
    status = client.get("/api/downloads/status")
    assert status.status_code == 200
    status_body = status.json()
    assert status_body["running"] is False
    batch = status_body["batch"]
    assert batch["total"] == 2
    assert batch["completed"] == 1
    assert batch["skipped"] == 1
    assert batch["failed"] == 0
    by_id = {item["ugc_id"]: item for item in batch["items"]}
    downloaded = by_id[1001]
    assert downloaded["status"] == "completed"
    assert downloaded["filename"] == "mod1001.zip"
    assert downloaded["vault_item_id"]
    blocked = by_id[1002]
    assert blocked["status"] == "skipped"
    assert blocked["error"]
    assert len(served) == 1

    snapshot = client.get("/api/scan").json()
    direct = find_mod(snapshot, "cf:1001")
    assert direct["presence"] == "vault_deployed"
    assert direct["vault_item_id"] == downloaded["vault_item_id"]
    expected_dir = docs / "Mods" / "Hair_Direct_1001"
    assert Path(direct["disk_path"]) == expected_dir
    assert expected_dir.is_dir()
    assert (expected_dir / "payload.pak").read_bytes() == b"PK\x03\x04direct-payload"
    assert find_mod(snapshot, "cf:1002")["presence"] == "missing"
    assert snapshot["health"]["vault_deployed"] == 1


def test_downloads_watcher_baseline_matching_and_ignore(client: TestClient, workspace: dict[str, Path]) -> None:
    downloads = workspace["root"] / "Downloads"
    preexisting = write_zip(
        downloads / "preexisting.zip",
        {
            "PreexistingProj/data.pak": b"PK\x03\x04preexisting",
            "PreexistingProj/mod_manifest.json": json.dumps({"ProjectName": "PreexistingProj"}).encode("utf-8"),
        },
    )
    assert preexisting.is_file()

    enabled = client.post("/api/watcher/toggle", json={"enabled": True})
    assert enabled.status_code == 200
    assert enabled.json()["running"] is True
    assert Path(enabled.json()["downloads_dir"]) == downloads
    assert client.get("/api/watcher/status").json()["running"] is True

    baseline = client.post("/api/watcher/scan-now").json()
    assert baseline["ingested_count"] == 0
    assert baseline["recent_events"] == []
    assert not (workspace["docs"] / "Mods" / "PreexistingProj").exists()
    assert client.get("/api/vault").json() == []

    write_zip(downloads / "holiday_photos.zip", {"cat.txt": b"meow"})
    ignored = client.post("/api/watcher/scan-now").json()
    assert ignored["ingested_count"] == 0
    ignored_event = ignored["recent_events"][0]
    assert ignored_event["filename"] == "holiday_photos.zip"
    assert ignored_event["status"] == "ignored"
    assert ignored_event["match_reason"] == "not_inzoi_mod"

    hint = client.post(
        "/api/watcher/hints",
        json={"ugc_id": 2002, "display_name": "Watch Hair", "filename": "watch_hair_v2.zip"},
    )
    assert hint.status_code == 200
    assert hint.json()["ugc_id"] == 2002
    assert hint.json()["filename"] == "watch_hair_v2.zip"

    write_zip(downloads / "watch_hair_v2.zip", {"WatchHairProj/data.pak": b"PK\x03\x04watch-hair"})
    ingested = client.post("/api/watcher/scan-now").json()
    assert ingested["ingested_count"] == 1
    ingested_event = ingested["recent_events"][0]
    assert ingested_event["filename"] == "watch_hair_v2.zip"
    assert ingested_event["status"] == "ingested"
    assert ingested_event["ugc_id"] == 2002
    assert ingested_event["match_reason"] == "hint_match"
    assert ingested_event["project_name"] == "WatchHairProj"
    assert ingested["active_hints"] == []

    snapshot = client.get("/api/scan").json()
    watched = find_mod(snapshot, "cf:2002")
    assert watched["presence"] == "vault_deployed"
    assert Path(watched["disk_path"]) == workspace["docs"] / "Mods" / "WatchHairProj"
    watched_item = next(item for item in snapshot["vault_items"] if item["ugc_id"] == 2002)
    assert watched_item["project_name"] == "WatchHairProj"
    assert watched_item["deployed"] is True

    disabled = client.post("/api/watcher/toggle", json={"enabled": False})
    assert disabled.status_code == 200
    assert disabled.json()["running"] is False
    assert client.get("/api/watcher/status").json()["running"] is False


def test_profiles_create_apply_capture_and_backup(client: TestClient, workspace: dict[str, Path]) -> None:
    docs = workspace["docs"]
    write_modstate(
        docs,
        GAME_VERSION,
        {
            "MainMod": modstate_entry(True, 1),
            "ExtraMod": modstate_entry(True, 2),
        },
    )
    write_main_save(docs, [save_modinfo_entry("MainMod", 5001)])

    current = client.post("/api/profiles", json={"name": "当前配置", "mode": "current"})
    assert current.status_code == 200
    current_record = current.json()
    assert current_record["enabled_mods"] == 2
    assert current_record["total_mods"] == 2
    assert current_record["game_version"] == GAME_VERSION

    main_only = client.post("/api/profiles", json={"name": "仅主存档", "mode": "main_save"})
    assert main_only.status_code == 200
    main_only_record = main_only.json()
    assert main_only_record["enabled_mods"] == 1
    assert main_only_record["total_mods"] == 2

    vanilla = client.post("/api/profiles", json={"name": "纯净排查", "mode": "vanilla"})
    assert vanilla.status_code == 200
    vanilla_record = vanilla.json()
    assert vanilla_record["enabled_mods"] == 0
    assert vanilla_record["total_mods"] == 2
    assert len(client.get("/api/profiles").json()) == 3
    assert backup_files(client) == []

    applied_vanilla = client.post(f"/api/profiles/{vanilla_record['profile_id']}/apply")
    assert applied_vanilla.status_code == 200
    vanilla_body = applied_vanilla.json()
    assert vanilla_body["enabled_mods"] == 0
    assert vanilla_body["backup_path"] is not None
    on_disk = modstate_disk(client)["Mods"]
    assert on_disk["MainMod"]["bEnable"] is False
    assert on_disk["ExtraMod"]["bEnable"] is False
    backups = backup_files(client)
    assert len(backups) == 1
    assert Path(vanilla_body["backup_path"]) == backups[0]
    assert json.loads(backups[0].read_text(encoding="utf-8"))["Mods"]["MainMod"]["bEnable"] is True

    applied_main = client.post(f"/api/profiles/{main_only_record['profile_id']}/apply")
    assert applied_main.status_code == 200
    assert applied_main.json()["enabled_mods"] == 1
    restored = modstate_disk(client)["Mods"]
    assert restored["MainMod"]["bEnable"] is True
    assert restored["MainMod"]["LoadOrder"] == 1
    assert restored["ExtraMod"]["bEnable"] is False
    assert len(backup_files(client)) == 2

    toggled = client.patch("/api/mods/ExtraMod/state", json={"enabled": True})
    assert toggled.status_code == 200
    assert toggled.json()["enabled"] is True

    captured = client.put(f"/api/profiles/{main_only_record['profile_id']}/capture")
    assert captured.status_code == 200
    captured_record = captured.json()
    assert captured_record["profile_id"] == main_only_record["profile_id"]
    assert captured_record["enabled_mods"] == 2
    assert captured_record["is_active"] is True

    listed = {record["name"]: record for record in client.get("/api/profiles").json()}
    assert listed["仅主存档"]["enabled_mods"] == 2
    assert listed["纯净排查"]["enabled_mods"] == 0
    assert listed["当前配置"]["enabled_mods"] == 2

    deleted = client.delete(f"/api/profiles/{current_record['profile_id']}")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True}
    remaining = client.get("/api/profiles").json()
    assert [record["name"] for record in remaining] == ["仅主存档", "纯净排查"]
    assert client.delete(f"/api/profiles/{current_record['profile_id']}").status_code == 404


def test_bulk_orphan_cleanup_preserves_referenced_mods(client: TestClient, workspace: dict[str, Path]) -> None:
    docs = workspace["docs"]
    write_main_save(docs, [save_modinfo_entry("KeptMod", 3001)])

    kept_upload = client.post(
        "/api/vault/ingest-upload",
        files={"file": ("KeptMod.zip", zip_bytes({"KeptMod/mod.pak": b"PK\x03\x04kept"}), "application/zip")},
        data={"ugc_id": "3001"},
    )
    assert kept_upload.status_code == 200
    kept = kept_upload.json()
    orphan_upload = client.post(
        "/api/vault/ingest-upload",
        files={"file": ("OrphanMod.zip", zip_bytes({"OrphanMod/mod.pak": b"PK\x03\x04orphan"}), "application/zip")},
    )
    assert orphan_upload.status_code == 200
    orphan = orphan_upload.json()
    assert orphan["ugc_id"] is None
    kept_dir = docs / "Mods" / "KeptMod"
    orphan_dir = docs / "Mods" / "OrphanMod"
    assert kept["deployed"] is True and kept_dir.is_dir()
    assert orphan["deployed"] is True and orphan_dir.is_dir()

    vault_dir = client.app.state.ctx.paths.default_vault_dir
    before = client.get("/api/scan").json()
    assert before["health"]["orphan_vault_count"] == 1
    assert find_mod(before, "cf:3001")["save_refs"] == [MAIN_SAVE_ID]

    dry_run = client.post("/api/vault/cleanup-orphans", json={"dry_run": True})
    assert dry_run.status_code == 200
    dry_body = dry_run.json()
    assert dry_body["dry_run"] is True
    assert dry_body["removed_count"] == 1
    assert dry_body["removed_items"] == [orphan["item_id"]]
    assert find_vault_item(client, "OrphanMod")["item_id"] == orphan["item_id"]
    assert (vault_dir / orphan["item_id"]).is_dir()
    assert orphan_dir.is_dir()

    explicit = client.post(
        "/api/vault/cleanup-orphans",
        json={"item_ids": [kept["item_id"], orphan["item_id"]], "undeploy": True, "dry_run": False},
    )
    assert explicit.status_code == 200
    explicit_body = explicit.json()
    assert explicit_body["dry_run"] is False
    assert explicit_body["removed_count"] == 1
    assert explicit_body["removed_items"] == [orphan["item_id"]]
    assert explicit_body["skipped_referenced"] == [kept["item_id"]]
    assert explicit_body["freed_bytes"] == orphan["size_bytes"]

    assert find_vault_item(client, "KeptMod")["deployed"] is True
    assert (vault_dir / kept["item_id"] / "payload" / "mod.pak").is_file()
    assert kept_dir.is_dir()
    assert (kept_dir / "mod.pak").read_bytes() == b"PK\x03\x04kept"

    wait_until_gone(orphan_dir)
    wait_until_gone(vault_dir / orphan["item_id"])
    assert not orphan_dir.exists()
    assert not (vault_dir / orphan["item_id"]).exists()
    names = [item["project_name"] for item in client.get("/api/vault").json()]
    assert names == ["KeptMod"]

    after = client.get("/api/scan").json()
    assert after["health"]["orphan_vault_count"] == 0
    assert find_mod(after, "cf:3001")["presence"] == "vault_deployed"


def test_settings_persists_downloads_dir_and_watcher_flag(client: TestClient, workspace: dict[str, Path]) -> None:
    configured = workspace["root"] / "CustomDownloads"
    assert client.get("/api/watcher/status").json()["running"] is False

    updated = client.put(
        "/api/settings",
        json={"downloads_dir": str(configured), "watcher_enabled": True},
    )
    assert updated.status_code == 200
    assert updated.json()["downloads_dir"] == str(configured)
    assert updated.json()["watcher_enabled"] is True

    public = client.get("/api/settings").json()
    assert public["downloads_dir"] == str(configured)
    assert public["resolved_downloads_dir"] == str(configured)
    assert public["watcher_enabled"] is True
    persisted = load_settings(client.app.state.ctx.paths)
    assert persisted.downloads_dir == str(configured)
    assert persisted.watcher_enabled is True

    status = client.get("/api/watcher/status")
    assert status.status_code == 200
    status_body = status.json()
    assert status_body["running"] is True
    assert Path(status_body["downloads_dir"]) == configured

    client.post("/api/watcher/toggle", json={"enabled": False})
    assert client.get("/api/settings").json()["watcher_enabled"] is False
    assert client.get("/api/watcher/status").json()["running"] is False


def test_cf_cdn_auth_header_fallback_and_error_messages(make_client, workspace: dict[str, Path]) -> None:
    docs = workspace["docs"]
    write_main_save(
        docs,
        [
            save_modinfo_entry("Hair_CdnFallback_5001", 5001),
            save_modinfo_entry("Hair_ThirdParty_5002", 5002),
            save_modinfo_entry("Hair_Forbidden_5003", 5003),
            save_modinfo_entry("Hair_Unauthorized_5004", 5004),
        ],
    )
    archive_5001 = zip_bytes(
        {
            "Hair_CdnFallback_5001/mod_manifest.json": json.dumps({"ProjectName": "Hair_CdnFallback_5001"}).encode("utf-8"),
            "Hair_CdnFallback_5001/data.pak": b"PK\x03\x04cdn-fallback",
        }
    )
    archive_5002 = zip_bytes(
        {
            "Hair_ThirdParty_5002/mod_manifest.json": json.dumps({"ProjectName": "Hair_ThirdParty_5002"}).encode("utf-8"),
            "Hair_ThirdParty_5002/data.pak": b"PK\x03\x04third-party",
        }
    )
    requests_seen: list[tuple[str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        api_key_header = request.headers.get("x-api-key")
        requests_seen.append((url, api_key_header))
        if url == "https://api.curseforge.com/v1/mods/5001/files/6123005/download-url":
            return httpx.Response(200, json={"data": None})
        if url == "https://edge.forgecdn.net/files/6123/5/My%20Mod%20v1.zip":
            assert api_key_header == "test-cf-key"
            return httpx.Response(502, text="bad gateway")
        if url == "https://mediafilez.forgecdn.net/files/6123/5/My%20Mod%20v1.zip":
            assert api_key_header == "test-cf-key"
            return httpx.Response(200, content=archive_5001, headers={"content-type": "application/zip"})
        if url == "https://files.example.test/third_party_5002.zip":
            assert api_key_header is None
            return httpx.Response(200, content=archive_5002, headers={"content-type": "application/zip"})
        if url == "https://edge.forgecdn.net/files/6123/45/locked.zip":
            assert api_key_header == "test-cf-key"
            return httpx.Response(403, text="forbidden")
        if url == "https://edge.forgecdn.net/files/6123/46/unauth.zip":
            assert api_key_header == "test-cf-key"
            return httpx.Response(401, text="unauthorized")
        raise AssertionError(f"Unexpected request URL: {url}")

    client = make_client(
        transport=httpx.MockTransport(handler),
        settings_updates={"cf_api_key": "test-cf-key"},
    )
    ctx = client.app.state.ctx
    now = datetime.now(UTC).isoformat(timespec="seconds")
    ctx.db.upsert_cf_mods(
        [
            CurseForgeMeta(
                ugc_id=5001,
                name="CDN Fallback Mod",
                author="tester",
                website_url="https://www.curseforge.com/projects/5001",
                latest_file_id=6123005,
                latest_file_name="My Mod v1.zip",
                download_url=None,
                allow_mod_distribution=True,
                source=SOURCE_API,
                fetched_at=now,
            ),
            cf_meta(5002, "Third Party Mod", True, "https://files.example.test/third_party_5002.zip", "third_party_5002.zip"),
            cf_meta(5003, "CF4S Locked Mod", True, "https://edge.forgecdn.net/files/6123/45/locked.zip", "locked.zip"),
            cf_meta(5004, "Unauth Mod", True, "https://edge.forgecdn.net/files/6123/46/unauth.zip", "unauth.zip"),
        ]
    )

    started = client.post("/api/downloads/start", json={"concurrency": 2})
    assert started.status_code == 200
    ctx.downloader.wait(timeout=5.0)
    batch = client.get("/api/downloads/status").json()["batch"]
    assert batch["completed"] == 2
    assert batch["failed"] == 2
    by_id = {item["ugc_id"]: item for item in batch["items"]}
    assert by_id[5001]["status"] == "completed"
    assert by_id[5002]["status"] == "completed"
    assert by_id[5003]["status"] == "failed"
    assert "HTTP 403" in (by_id[5003]["error"] or "")
    assert "CF4S" in (by_id[5003]["error"] or "")
    assert by_id[5004]["status"] == "failed"
    assert "HTTP 401" in (by_id[5004]["error"] or "")
    assert "API Key" in (by_id[5004]["error"] or "")
    requested_urls = [url for url, _ in requests_seen]
    assert "https://mediafilez.forgecdn.net/files/6123/45/locked.zip" not in requested_urls
    assert "https://mediafilez.forgecdn.net/files/6123/46/unauth.zip" not in requested_urls
