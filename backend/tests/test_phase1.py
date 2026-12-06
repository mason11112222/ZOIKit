from __future__ import annotations

import io
import json
import shutil
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import default_runtime_paths, load_settings
from backend.db import Database
from backend.models import AppSettings
from backend.scanner import scan_workspace
from backend.vault import VaultManager

CF_A = 1725468
CF_B = 1780576
CF_C = 1799123
PRESET_OVERLAP = 18554321
TEXTURE_PRESENT = "DE88504D47D3BC0B35D81F98710C541F"
TEXTURE_MISSING = "A1B2C3D4E5F60718293A4B5C6D7E8F90"
PRINTER_PRESENT = "D37DD51D4099B87E0BD8F897BB030C20"
PRINTER_MISSING = "0F1E2D3C4B5A69788796A5B4C3D2E1F0"
HIGHLIGHT_PROJECT = "Hair_NV_SarayV2_3601B225"
OUTFIT_PROJECT = "Outfit_Save_Only_7741"
LEGACY_PROJECT = "Legacy_AutoSave_Dress_44021"
JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\xff\xd9"


def write_json(path: Path, payload: object) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return path


def modinfo_entry(project: str, ugc_id: int, version: str) -> dict:
    return {
        "ProjectName": project,
        "Version": version,
        "Platform": "CurseForge",
        "PlatformId": str(ugc_id),
        "FriendlyName": project,
    }


def build_workspace(root: Path, main_save_id: str = "20261203-094305") -> dict[str, Path]:
    docs = root / "Documents" / "inZOI"
    cfcore = root / "AppData" / "Local" / "inZOI" / "User_data" / "88849"
    paks = root / "Game" / "BlueClient" / "Content" / "Paks" / "~mods"
    paks.mkdir(parents=True, exist_ok=True)
    cfcore.mkdir(parents=True, exist_ok=True)
    (docs / "SaveGames" / main_save_id).mkdir(parents=True, exist_ok=True)

    modsave = docs / "ModSave"
    write_json(
        modsave / main_save_id / main_save_id / "ModInfo.json",
        {
            "ModInfo": [
                modinfo_entry(HIGHLIGHT_PROJECT, CF_B, "20261126.17532.W.MODKIT.EGS"),
                modinfo_entry(OUTFIT_PROJECT, CF_A, "20261101.1000.W.MODKIT.EGS"),
            ]
        },
    )
    write_json(
        modsave / f"{main_save_id}_AutoSave_1" / f"{main_save_id}_AutoSave_1" / "ModInfo.json",
        {"ModInfo": [modinfo_entry(LEGACY_PROJECT, CF_C, "20261015.0900.W.MODKIT.EGS")]},
    )

    canvas = docs / "Canvas"
    gallery = canvas / "MyAppearances" / "gal-001"
    write_json(
        gallery / "meta.json",
        {
            "Title": "Saray Scene Outfit",
            "Author": "canvas_artist",
            "ThumbnailFiles": [{"filename": "thumbnail1.jpg", "filesize": len(JPEG_BYTES)}],
            "Dependencies": [
                TEXTURE_PRESENT,
                TEXTURE_MISSING,
                f"Gen3D-{PRINTER_PRESENT}",
                f"Gen3D-{PRINTER_MISSING}",
            ],
            "ModInformation": [
                {"ugc_id": CF_B, "author": "preset_author"},
                {"ugc_id": PRESET_OVERLAP, "author": "overlap_author"},
            ],
            "CloModInformation": [],
        },
    )
    (gallery / "thumbnail1.jpg").write_bytes(JPEG_BYTES)
    write_json(
        canvas / "_DeferredMod" / "MyAppearances" / "gal-002" / "meta.json",
        {
            "Title": "Deferred Look",
            "Author": "deferred_author",
            "ThumbnailFiles": [],
            "Dependencies": [],
            "ModInformation": [{"ugc_id": 19002233, "author": "deferred_mod_author"}],
        },
    )
    write_json(
        canvas / "MySites" / "gal-003" / "meta.json",
        {
            "Title": "Sunlit Terrace",
            "Author": "site_artist",
            "ThumbnailFiles": [],
            "Dependencies": [],
            "ModInformation": [],
            "CloModInformation": [],
        },
    )

    mods = docs / "Mods"
    write_json(
        mods / ".modding" / "modstate.json",
        {
            "SchemaVersion": 1,
            "GameVersion": "20261201.17726.W",
            "Mods": {
                HIGHLIGHT_PROJECT: {"bEnable": True, "LoadOrder": 30, "bEnableOnLobby": False},
                OUTFIT_PROJECT: {"bEnable": False, "LoadOrder": 12},
                LEGACY_PROJECT: {"bEnable": True, "LoadOrder": 5},
            },
        },
    )
    write_json(mods / "manager_setting.json", {"modOrder": {}, "modDirectory": str(mods)})
    write_json(mods / "Leftover_Mod_Backup.temp", {"partial": True})

    write_json(
        cfcore / "library.json",
        {
            "installedMods": [
                {
                    "details": {"id": 18330001, "name": "Ghost Hair Mod", "authors": [{"name": "ghost_author"}]},
                    "status": "Invalid",
                    "installedFile": {"fileName": "18330001_66123"},
                },
                {
                    "details": {"id": 18330002, "name": "Ghost Dress Mod", "authors": [{"name": "ghost_author"}]},
                    "status": "Pending",
                    "installedFile": {"fileName": "18330002_66124"},
                },
            ]
        },
    )

    write_json(docs / "Creations" / "MyTextures" / TEXTURE_PRESENT / "texture_meta.json", {"name": TEXTURE_PRESENT})
    write_json(docs / "AIGenerated" / "My3DPrinter" / PRINTER_PRESENT / "print_meta.json", {"name": PRINTER_PRESENT})

    return {"docs": docs, "cfcore": cfcore, "paks": paks, "gallery": gallery}


def settings_for(workspace: dict[str, Path], main_save_id: str = "20261203-094305") -> AppSettings:
    return AppSettings(
        inzoi_docs=str(workspace["docs"]),
        cfcore_dir=str(workspace["cfcore"]),
        paks_mods_dir=str(workspace["paks"]),
        main_save_id=main_save_id,
    )


def zip_bytes(entries: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, payload in entries.items():
            archive.writestr(name, payload)
    return buffer.getvalue()


def find_mod(snapshot: dict, key: str) -> dict:
    return next(mod for mod in snapshot["mods"] if mod["key"] == key)


def find_preset(snapshot: dict, preset_key: str) -> dict:
    return next(preset for preset in snapshot["presets"] if preset["preset_key"] == preset_key)


def modstate(client: TestClient, project_name: str) -> dict:
    ctx = client.app.state.ctx
    path = Path(load_settings(ctx.paths).inzoi_docs) / "Mods" / ".modding" / "modstate.json"
    return json.loads(path.read_text(encoding="utf-8"))["Mods"][project_name]


def backup_files(ctx: Any) -> list[Path]:
    backups = ctx.paths.backups_dir
    if not backups.is_dir():
        return []
    return sorted(backups.glob("modstate_*.json"))


def scan_with(workspace: dict[str, Path], tmp_path: Path) -> dict:
    paths = default_runtime_paths(tmp_path / "runtime")
    with Database(paths.db_path) as db:
        snapshot = scan_workspace(paths, settings_for(workspace), db)
    return snapshot.model_dump(mode="json")


@pytest.fixture
def workspace(tmp_path: Path) -> dict[str, Path]:
    return build_workspace(tmp_path)


@pytest.fixture
def make_client(tmp_path: Path, workspace: dict[str, Path]) -> Callable[..., TestClient]:
    clients: list[TestClient] = []

    def build(
        settings: AppSettings | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> TestClient:
        runtime_root = tmp_path / "runtime"
        runtime_root.mkdir(parents=True, exist_ok=True)
        (runtime_root / "data").mkdir(parents=True, exist_ok=True)
        settings_path = runtime_root / "data" / "settings.json"
        if settings is not None or not settings_path.exists():
            settings_path.write_text(
                (settings or settings_for(workspace)).model_dump_json(indent=2),
                encoding="utf-8",
            )
        client = TestClient(create_app(root_dir=runtime_root, cf_transport=transport))
        client.__enter__()
        clients.append(client)
        return client

    yield build

    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client: Callable[..., TestClient]) -> TestClient:
    return make_client()


@pytest.fixture
def vault_manager(tmp_path: Path, workspace: dict[str, Path]) -> VaultManager:
    paths = default_runtime_paths(tmp_path / "runtime")
    paths.data_dir.mkdir(parents=True, exist_ok=True)
    with Database(paths.db_path) as db:
        yield VaultManager(paths, settings_for(workspace), db)


def test_three_source_scan_and_bidirectional_graph(
    client: TestClient,
    workspace: dict[str, Path],
    tmp_path: Path,
) -> None:
    response = client.get("/api/scan")

    assert response.status_code == 200
    snapshot = response.json()
    health = snapshot["health"]

    assert health["total_unique_cf_mods"] == 5
    assert health["missing_cf_mods"] == 5
    assert health["total_presets"] == 3
    assert health["complete_presets"] == 1
    assert health["deferred_presets"] == 1
    assert health["missing_textures_count"] == 1
    assert health["missing_3d_count"] == 1
    assert len(health["ghost_library_entries"]) == 2
    assert sorted(entry["status"] for entry in health["ghost_library_entries"]) == ["Invalid", "Pending"]
    assert health["temp_remnants"] == ["Leftover_Mod_Backup.temp"]
    assert health["cf_api_key_configured"] is False
    assert health["vault_total"] == 0
    assert health["vault_drift_count"] == 0
    assert health["managed_at_risk_count"] == 0

    main_save_id = "20261203-094305"
    assert health["main_save_id"] == main_save_id
    assert health["main_save_total_mods"] == 2
    assert health["main_save_installed_mods"] == 0
    saves = {save["save_id"]: save for save in snapshot["saves"]}
    assert set(saves) == {main_save_id, f"{main_save_id}_AutoSave_1"}
    assert saves[main_save_id]["is_main"] is True
    assert saves[main_save_id]["is_autosave"] is False
    autosave = saves[f"{main_save_id}_AutoSave_1"]
    assert autosave["is_main"] is False
    assert autosave["is_autosave"] is True
    assert autosave["mod_count"] == 1
    assert autosave["missing_count"] == 1

    gallery = find_preset(snapshot, "MyAppearances/gal-001")
    deferred = find_preset(snapshot, "_DeferredMod/MyAppearances/gal-002")
    site = find_preset(snapshot, "MySites/gal-003")
    assert gallery["health"] == "missing_mods"
    assert gallery["category"] == "appearance"
    assert gallery["is_deferred"] is False
    assert gallery["mod_ids"] == [CF_B, PRESET_OVERLAP]
    assert gallery["missing_mod_ids"] == [CF_B, PRESET_OVERLAP]
    assert gallery["texture_deps"] == [TEXTURE_PRESENT, TEXTURE_MISSING]
    assert gallery["missing_textures"] == [TEXTURE_MISSING]
    assert gallery["printer3d_deps"] == [PRINTER_PRESENT, PRINTER_MISSING]
    assert gallery["missing_3d"] == [PRINTER_MISSING]
    assert gallery["has_thumbnail"] is True
    assert gallery["thumbnail_url"] == "/api/presets/MyAppearances%2Fgal-001/thumbnail"
    assert deferred["health"] == "deferred"
    assert deferred["is_deferred"] is True
    assert deferred["has_thumbnail"] is False
    assert site["health"] == "complete"
    assert site["category"] == "site"
    assert site["missing_mod_ids"] == []

    saved_hair = find_mod(snapshot, f"cf:{CF_B}")
    outfit = find_mod(snapshot, f"cf:{CF_A}")
    autosave_only = find_mod(snapshot, f"cf:{CF_C}")
    preset_only = find_mod(snapshot, f"cf:{PRESET_OVERLAP}")
    assert saved_hair["save_refs"] == [main_save_id]
    assert saved_hair["preset_refs"] == ["MyAppearances/gal-001"]
    assert saved_hair["in_main_save"] is True
    assert outfit["save_refs"] == [main_save_id]
    assert outfit["preset_refs"] == []
    assert autosave_only["save_refs"] == [f"{main_save_id}_AutoSave_1"]
    assert autosave_only["in_main_save"] is False
    assert preset_only["save_refs"] == []
    assert preset_only["in_main_save"] is False
    assert preset_only["preset_refs"] == ["MyAppearances/gal-001"]
    assert preset_only["preset_ref_count"] == 1
    assert all(find_mod(snapshot, f"cf:{ugc_id}")["presence"] == "missing" for ugc_id in (CF_A, CF_B, CF_C, PRESET_OVERLAP))

    gallery_entry = next(entry for entry in saves[main_save_id]["mods"] if entry["ugc_id"] == CF_B)
    assert gallery_entry["enabled"] is True
    assert gallery_entry["load_order"] == 30
    outfit_entry = next(entry for entry in saves[main_save_id]["mods"] if entry["ugc_id"] == CF_A)
    assert outfit_entry["enabled"] is False
    assert outfit_entry["load_order"] == 12

    direct = scan_with(workspace, tmp_path)
    assert direct["health"]["total_unique_cf_mods"] == 5
    assert direct["health"]["total_presets"] == 3

    thumbnail = client.get("/api/presets/MyAppearances%2Fgal-001/thumbnail")
    assert thumbnail.status_code == 200
    assert thumbnail.content == JPEG_BYTES
    assert thumbnail.headers["content-type"] == "image/jpeg"

    outside = workspace["docs"] / "secret.jpg"
    outside.write_bytes(JPEG_BYTES)
    assert client.get("/api/presets/MyAppearances%2F..%2F..%2Fsecret/thumbnail").status_code == 404
    for traversal in (
        "/api/presets/MyAppearances%2F..%2F..%2F..%2Fsettings/thumbnail",
        "/api/presets/..%2FMyAppearances%2Fgal-001/thumbnail",
        "/api/presets/MyAppearances%2F..%2Fgal-001/thumbnail",
        "/api/presets/MyAppearances%2F..%2F..%2Fsecret/thumbnail",
        "/api/presets/MyAppearances%2F..%2F..%2FinZOI/thumbnail",
    ):
        assert client.get(traversal).status_code == 404


def test_vault_upload_deploy_restore_and_modstate_backup(client: TestClient, workspace: dict[str, Path]) -> None:
    before = client.get("/api/scan").json()
    main_save_id = before["health"]["main_save_id"]
    main_before = {s["save_id"]: s for s in before["saves"]}[main_save_id]
    assert find_mod(before, f"cf:{CF_B}")["presence"] == "missing"
    deployed_dir = workspace["docs"] / "Mods" / HIGHLIGHT_PROJECT
    assert not deployed_dir.exists()

    payload = zip_bytes(
        {
            f"{HIGHLIGHT_PROJECT}/mod.pak": b"PK\x03\x04payload-bytes",
            f"{HIGHLIGHT_PROJECT}/info.txt": b"ProjectName=Hair_NV_SarayV2_3601B225",
        }
    )
    upload = client.post(
        "/api/vault/ingest-upload",
        files={"file": (f"{HIGHLIGHT_PROJECT}.zip", payload, "application/zip")},
        data={"ugc_id": str(CF_B)},
    )
    assert upload.status_code == 200
    item = upload.json()
    item_id = item["item_id"]
    assert item["project_name"] == HIGHLIGHT_PROJECT
    assert item["ugc_id"] == CF_B
    assert item["kind"] == "mod_dir"
    assert item["deployed"] is True
    assert item["deploy_path"] == str(deployed_dir)

    ctx = client.app.state.ctx
    item_dir = ctx.paths.default_vault_dir / item_id
    assert (item_dir / "payload" / "mod.pak").read_bytes() == b"PK\x03\x04payload-bytes"
    assert (item_dir / "original" / f"{HIGHLIGHT_PROJECT}.zip").is_file()
    manifest = json.loads((item_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["ugc_id"] == CF_B
    assert manifest["project_name"] == HIGHLIGHT_PROJECT
    assert (deployed_dir / "mod.pak").is_file()
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is True

    manual_backup = client.post("/api/backups/modstate")
    assert manual_backup.status_code == 200
    assert len(backup_files(ctx)) == 1

    after = client.get("/api/scan").json()
    deployed_mod = find_mod(after, f"cf:{CF_B}")
    assert deployed_mod["presence"] == "vault_deployed"
    assert deployed_mod["vault_item_id"] == item_id
    assert Path(deployed_mod["disk_path"]) == deployed_dir
    main_after = next(s for s in after["saves"] if s["save_id"] == main_save_id)
    deployed_entry = next(entry for entry in main_after["mods"] if entry["ugc_id"] == CF_B)
    assert deployed_entry["presence"] == "vault_deployed"
    assert main_after["installed_count"] == main_before["installed_count"] + 1
    assert main_after["missing_count"] == main_before["missing_count"] - 1
    assert after["health"]["vault_total"] == 1
    assert after["health"]["vault_deployed"] == 1
    assert after["health"]["vault_drift_count"] == 0
    assert after["health"]["main_save_installed_mods"] == after["health"]["main_save_total_mods"] - 1

    shutil.rmtree(deployed_dir)
    assert not deployed_dir.exists()

    drifted = client.get("/api/scan").json()
    assert drifted["health"]["vault_drift_count"] == 1
    assert drifted["health"]["vault_deployed"] == 0
    assert find_mod(drifted, f"cf:{CF_B}")["presence"] == "vault_only"
    assert find_mod(drifted, f"cf:{CF_B}")["vault_item_id"] == item_id

    first = client.post("/api/vault/restore")
    assert first.status_code == 200
    first_body = first.json()
    assert first_body["restored_count"] == 1
    assert first_body["already_ok_count"] == 0
    assert first_body["restored_projects"] == [HIGHLIGHT_PROJECT]
    assert (deployed_dir / "mod.pak").read_bytes() == b"PK\x03\x04payload-bytes"
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is True
    assert len(backup_files(ctx)) >= 1

    second = client.post("/api/vault/restore")
    assert second.status_code == 200
    second_body = second.json()
    assert second_body["restored_count"] == 0
    assert second_body["already_ok_count"] == 1
    assert second_body["restored_projects"] == []
    assert (deployed_dir / "mod.pak").read_bytes() == b"PK\x03\x04payload-bytes"
    assert (item_dir / "payload" / "mod.pak").is_file()
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is True

    recovered = client.get("/api/scan").json()
    assert find_mod(recovered, f"cf:{CF_B}")["presence"] == "vault_deployed"
    assert recovered["health"]["vault_drift_count"] == 0
    recovered_main = next(s for s in recovered["saves"] if s["save_id"] == main_save_id)
    assert recovered_main["installed_count"] == main_after["installed_count"]

    for backup in backup_files(ctx):
        assert json.loads(backup.read_text(encoding="utf-8"))["Mods"] is not None
    listed = client.get("/api/backups").json()
    assert len(listed) == len(backup_files(ctx))


def test_zip_slip_rejected(client: TestClient, workspace: dict[str, Path], tmp_path: Path) -> None:
    ctx = client.app.state.ctx
    vault_dir = ctx.paths.default_vault_dir
    docs = workspace["docs"]

    malicious = zip_bytes({"../../evil.txt": b"pwned", f"{HIGHLIGHT_PROJECT}/mod.pak": b"PK\x03\x04"})
    response = client.post(
        "/api/vault/ingest-upload",
        files={"file": ("evil.zip", malicious, "application/zip")},
        data={"ugc_id": str(CF_B)},
    )

    assert response.status_code == 400
    assert "Invalid archive path" in response.json()["detail"]
    assert not list(tmp_path.rglob("evil.txt"))
    assert tmp_path.is_dir()
    assert workspace["docs"].is_dir()
    assert not (docs / "Mods" / HIGHLIGHT_PROJECT).exists()
    assert client.get("/api/vault").json() == []
    assert client.get("/api/scan").json()["health"]["vault_total"] == 0
    assert not (docs / "Mods" / ".modding" / "evil.txt").exists()
    remaining = [entry.name for entry in vault_dir.iterdir()] if vault_dir.is_dir() else []
    assert all(not name.endswith(".zip") and "evil" not in name.lower() for name in remaining)
    assert ctx.db.list_vault_items() == []


def test_pak_upload_and_delete_undeploy(client: TestClient, workspace: dict[str, Path]) -> None:
    project_name = "Legacy_Skin_0990"
    pak_path = workspace["paks"] / f"{project_name}.pak"
    assert not pak_path.exists()

    upload = client.post(
        "/api/vault/ingest-upload",
        files={"file": (f"{project_name}.pak", b"PK\x03\x04pak-bytes", "application/octet-stream")},
    )
    assert upload.status_code == 200
    item = upload.json()
    item_id = item["item_id"]
    assert item["kind"] == "pak"
    assert item["project_name"] == project_name
    assert item["deployed"] is True
    assert item["deploy_path"] == str(pak_path)
    assert pak_path.read_bytes() == b"PK\x03\x04pak-bytes"

    ctx = client.app.state.ctx
    item_dir = ctx.paths.default_vault_dir / item_id
    assert (item_dir / "payload" / f"{project_name}.pak").is_file()
    assert client.get("/api/vault").json()[0]["item_id"] == item_id

    deleted = client.delete(f"/api/vault/{item_id}", params={"undeploy": "true"})
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True}
    assert not pak_path.exists()
    assert not item_dir.exists()
    assert client.get("/api/vault").json() == []
    assert client.delete(f"/api/vault/{item_id}", params={"undeploy": "true"}).status_code == 404


def test_rescue_managed_88849(client: TestClient, workspace: dict[str, Path], tmp_path: Path) -> None:
    project_name = "Dress_Demo"
    managed_dir = workspace["docs"] / "Mods" / "88849" / "1725468_55555" / project_name
    (managed_dir / "asset.pak").parent.mkdir(parents=True, exist_ok=True)
    (managed_dir / "asset.pak").write_bytes(b"PK\x03\x04dress")
    write_json(managed_dir / "meta.json", {"Name": "Dress Demo"})

    before = client.get("/api/scan").json()
    at_risk = find_mod(before, f"cf:{CF_A}")
    assert at_risk["presence"] == "managed_at_risk"
    assert Path(at_risk["disk_path"]) == managed_dir.parent
    assert before["health"]["managed_at_risk_count"] == 1

    rescue = client.post("/api/vault/rescue-managed")
    assert rescue.status_code == 200
    body = rescue.json()
    assert body["rescued_count"] == 1
    assert body["skipped_count"] == 0
    assert body["rescued_projects"] == [project_name]

    unmanaged_dir = workspace["docs"] / "Mods" / project_name
    assert (unmanaged_dir / "asset.pak").read_bytes() == b"PK\x03\x04dress"
    assert managed_dir.is_dir()
    vault_items = client.get("/api/vault").json()
    assert len(vault_items) == 1
    item = vault_items[0]
    assert item["project_name"] == project_name
    assert item["ugc_id"] == CF_A
    assert item["deployed"] is True
    assert item["deploy_path"] == str(unmanaged_dir)
    assert (client.app.state.ctx.paths.default_vault_dir / item["item_id"] / "payload" / "asset.pak").is_file()

    after = client.get("/api/scan").json()
    rescued = find_mod(after, f"cf:{CF_A}")
    assert rescued["presence"] == "vault_deployed"
    assert rescued["vault_item_id"] == item["item_id"]
    assert after["health"]["managed_at_risk_count"] == 0
    assert modstate(client, project_name)["bEnable"] is True

    again = client.post("/api/vault/rescue-managed")
    assert again.status_code == 200
    assert again.json() == {"rescued_count": 0, "skipped_count": 1, "rescued_projects": []}
    assert len(client.get("/api/vault").json()) == 1
    assert (unmanaged_dir / "asset.pak").read_bytes() == b"PK\x03\x04dress"

    direct = scan_with(workspace, tmp_path)
    assert direct["health"]["managed_at_risk_count"] == 0


def test_patch_mod_state_toggle_and_load_order(client: TestClient, workspace: dict[str, Path]) -> None:
    payload = zip_bytes({f"{HIGHLIGHT_PROJECT}/mod.pak": b"PK\x03\x04payload-bytes"})
    upload = client.post(
        "/api/vault/ingest-upload",
        files={"file": (f"{HIGHLIGHT_PROJECT}.zip", payload, "application/zip")},
        data={"ugc_id": str(CF_B)},
    )
    assert upload.status_code == 200
    initial_state = modstate(client, HIGHLIGHT_PROJECT)
    assert initial_state["bEnable"] is True
    assert initial_state["LoadOrder"] > 0

    ctx = client.app.state.ctx
    backups_before = backup_files(ctx)
    assert len(backups_before) == 0

    patched = client.patch(
        f"/api/mods/{HIGHLIGHT_PROJECT}/state",
        json={"enabled": False, "load_order": 42},
    )
    assert patched.status_code == 200
    assert patched.json() == {"project_name": HIGHLIGHT_PROJECT, "enabled": False, "load_order": 42}

    state = modstate(client, HIGHLIGHT_PROJECT)
    assert state["bEnable"] is False
    assert state["LoadOrder"] == 42
    assert state["bEnableOnLobby"] is False

    backups_after = backup_files(ctx)
    assert len(backups_after) == 1
    newest = backups_after[0]
    rolled = json.loads(newest.read_text(encoding="utf-8"))["Mods"][HIGHLIGHT_PROJECT]
    assert rolled["bEnable"] is True
    assert rolled["LoadOrder"] == initial_state["LoadOrder"]
    assert any(record["filename"] == newest.name for record in client.get("/api/backups").json())

    vault_item = next(item for item in client.get("/api/vault").json() if item["project_name"] == HIGHLIGHT_PROJECT)
    assert vault_item["enabled"] is False
    assert vault_item["load_order"] == 42
    assert vault_item["deployed"] is True

    snapshot = client.get("/api/scan").json()
    patched_mod = find_mod(snapshot, f"cf:{CF_B}")
    assert patched_mod["enabled"] is False
    assert patched_mod["load_order"] == 42
    assert snapshot["health"]["vault_drift_count"] == 0
    assert snapshot["vault_items"][0]["enabled"] is False
    assert snapshot["vault_items"][0]["load_order"] == 42

    created = client.patch(f"/api/mods/{OUTFIT_PROJECT}/state", json={"enabled": True, "load_order": 7})
    assert created.status_code == 200
    assert created.json() == {"project_name": OUTFIT_PROJECT, "enabled": True, "load_order": 7}
    outfit_state = modstate(client, OUTFIT_PROJECT)
    assert outfit_state["bEnable"] is True
    assert outfit_state["LoadOrder"] == 7
    assert len(backup_files(ctx)) == 2


def make_cf_transport(seen_requests: list[httpx.Request]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append(request)
        if request.method == "GET" and request.url.path.startswith("/v1/mods/"):
            return httpx.Response(404, json={"error": "not found"})
        assert request.method == "POST"
        assert request.url.path == "/v1/mods"
        mod_ids = json.loads(request.content)["modIds"]
        data = []
        for mod_id in mod_ids:
            if mod_id == CF_B:
                data.append(
                    {
                        "id": CF_B,
                        "name": "Niven Hair 126 - Saray V2",
                        "authors": [{"name": "niven"}],
                        "logo": {"thumbnailUrl": "https://media.forgecdn.net/hair.png"},
                        "links": {"websiteUrl": "https://www.curseforge.com/inzoi/hair-saray-v2"},
                        "allowModDistribution": False,
                        "latestFiles": [
                            {
                                "id": 6100001,
                                "fileName": "Hair_NV_SarayV2_3601B225.zip",
                                "fileDate": "2026-11-20T10:00:00Z",
                                "downloadUrl": None,
                                "dependencies": [],
                            }
                        ],
                    }
                )
            elif mod_id == CF_A:
                data.append(
                    {
                        "id": CF_A,
                        "name": "Outfit Save Only Bundle",
                        "authors": [{"name": "atelier"}],
                        "logo": {"thumbnailUrl": "https://media.forgecdn.net/outfit.png"},
                        "links": {"websiteUrl": "https://www.curseforge.com/inzoi/outfit-save-only"},
                        "allowModDistribution": True,
                        "latestFiles": [
                            {
                                "id": 6200001,
                                "fileName": "Outfit_Save_Only_7741.zip",
                                "fileDate": "2026-10-20T09:00:00Z",
                                "downloadUrl": "https://edge.forgecdn.net/files/6200/1/outfit.zip",
                                "dependencies": [{"modId": CF_B}, {"modId": CF_C}],
                            }
                        ],
                    }
                )
        return httpx.Response(200, json={"data": data})

    return httpx.MockTransport(handler)


def test_curseforge_sync_fallback_and_mock_api(
    make_client: Callable[..., TestClient],
    workspace: dict[str, Path],
) -> None:
    client = make_client()
    assert client.get("/api/scan").json()["health"]["cf_api_key_configured"] is False

    fallback = client.post("/api/curseforge/sync", json={})
    assert fallback.status_code == 200
    fallback_body = fallback.json()
    assert fallback_body["api_key_configured"] is False
    assert fallback_body["requested"] == 5
    assert fallback_body["fetched_from_api"] == 0
    assert fallback_body["used_fallback"] == 5
    assert fallback_body["error"] is None

    offline = client.get("/api/scan").json()
    assert offline["health"]["cf_api_key_configured"] is False
    expected_local_names = {
        CF_A: OUTFIT_PROJECT,
        CF_B: HIGHLIGHT_PROJECT,
        CF_C: LEGACY_PROJECT,
    }
    for ugc_id, expected_name in expected_local_names.items():
        record = find_mod(offline, f"cf:{ugc_id}")
        assert record["name"] == expected_name
        assert record["cf_url"] == f"https://www.curseforge.com/projects/{ugc_id}"
        assert record["thumbnail_url"] is None
        assert record["allow_mod_distribution"] is None
        assert record["cf_dependencies"] == []
    assert find_mod(offline, "cf:19002233")["name"] == "CurseForge Mod #19002233"

    api_key = "cf-test-key-0123456789abcdef"
    configured = client.put(
        "/api/settings",
        json={"cf_api_key": api_key, "main_save_id": "20261203-094305"},
    )
    assert configured.status_code == 200
    public = client.get("/api/settings")
    assert public.status_code == 200
    public_body = public.json()
    assert public_body["cf_api_key_configured"] is True
    assert public_body["cf_api_key_masked"] == "cf-t...cdef"
    assert "cf_api_key" not in public_body
    assert api_key not in public.text
    assert "cf_api_key" not in configured.json()
    assert configured.json()["cf_api_key_masked"] == "cf-t...cdef"
    assert load_settings(client.app.state.ctx.paths).cf_api_key == api_key
    assert client.get("/api/scan").json()["health"]["cf_api_key_configured"] is True

    seen: list[httpx.Request] = []
    api_client = make_client(transport=make_cf_transport(seen))

    synced = api_client.post("/api/curseforge/sync", json={"force_refresh": True})
    assert synced.status_code == 200
    synced_body = synced.json()
    assert synced_body["api_key_configured"] is True
    assert synced_body["requested"] == 5
    assert synced_body["fetched_from_api"] == 2
    assert synced_body["used_fallback"] == 3
    assert synced_body["error"] is None
    post_requests = [request for request in seen if request.method == "POST"]
    get_requests = [request for request in seen if request.method == "GET"]
    assert len(post_requests) == 1
    assert post_requests[0].headers["x-api-key"] == api_key
    assert sorted({mod_id for request in post_requests for mod_id in json.loads(request.content)["modIds"]}) == sorted(
        [CF_A, CF_B, CF_C, PRESET_OVERLAP, 19002233]
    )
    assert sorted(request.url.path for request in get_requests) == sorted(
        [f"/v1/mods/{CF_C}", f"/v1/mods/{PRESET_OVERLAP}", "/v1/mods/19002233"]
    )

    cached_metas = api_client.app.state.ctx.db.get_cf_mods()

    def read_meta(ugc_id: int) -> dict:
        return cached_metas[ugc_id].model_dump(mode="json")

    hair_meta = read_meta(CF_B)
    assert hair_meta["source"] == "curseforge_api"
    assert hair_meta["name"] == "Niven Hair 126 - Saray V2"
    assert hair_meta["author"] == "niven"
    assert hair_meta["thumbnail_url"] == "https://media.forgecdn.net/hair.png"
    assert hair_meta["website_url"] == "https://www.curseforge.com/inzoi/hair-saray-v2"
    assert hair_meta["allow_mod_distribution"] is False
    assert hair_meta["dependencies"] == []
    outfit_meta = read_meta(CF_A)
    assert outfit_meta["allow_mod_distribution"] is True
    assert outfit_meta["dependencies"] == [CF_B, CF_C]
    assert outfit_meta["latest_file_name"] == "Outfit_Save_Only_7741.zip"
    assert read_meta(CF_C)["source"] == "not_found"
    assert read_meta(19002233)["source"] == "not_found"

    enriched = api_client.get("/api/scan").json()
    hair = find_mod(enriched, f"cf:{CF_B}")
    assert hair["name"] == "Niven Hair 126 - Saray V2"
    assert hair["author"] == "niven"
    assert hair["thumbnail_url"] == "https://media.forgecdn.net/hair.png"
    assert hair["cf_url"] == "https://www.curseforge.com/inzoi/hair-saray-v2"
    assert hair["allow_mod_distribution"] is False
    assert hair["cf_dependencies"] == []
    assert hair["latest_file_name"] == "Hair_NV_SarayV2_3601B225.zip"
    outfit = find_mod(enriched, f"cf:{CF_A}")
    assert outfit["name"] == "Outfit Save Only Bundle"
    assert outfit["author"] == "atelier"
    assert outfit["thumbnail_url"] == "https://media.forgecdn.net/outfit.png"
    assert outfit["allow_mod_distribution"] is True
    assert outfit["cf_dependencies"] == [CF_B, CF_C]
    assert outfit["cf_url"] == "https://www.curseforge.com/inzoi/outfit-save-only"
    still_offline = find_mod(enriched, f"cf:{CF_C}")
    assert still_offline["name"] == LEGACY_PROJECT
    assert enriched["health"]["total_unique_cf_mods"] == 5
    assert enriched["health"]["missing_cf_mods"] == 5

    cached = api_client.post("/api/curseforge/sync", json={"mod_ids": [CF_A, CF_B]})
    assert cached.status_code == 200
    cached_body = cached.json()
    assert cached_body["requested"] == 2
    assert cached_body["fetched_from_api"] == 0
    assert cached_body["used_fallback"] == 0
    assert len(seen) == 4

    refused = api_client.post("/api/curseforge/sync", json={"mod_ids": [5550001], "force_refresh": True})
    assert refused.status_code == 200
    assert refused.json()["fetched_from_api"] == 0
    assert refused.json()["used_fallback"] == 1
    assert len(seen) == 6

    cleared = api_client.put("/api/settings", json={"cf_api_key": ""})
    assert cleared.status_code == 200
    assert cleared.json()["cf_api_key_configured"] is False
    assert cleared.json()["cf_api_key_masked"] == ""
    assert api_key not in cleared.text
