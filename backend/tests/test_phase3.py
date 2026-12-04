from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import APP_VERSION, create_app
from backend.config import load_settings
from backend.models import AppSettings, LaunchGameResult

# 复用 Phase 1 的临时工作区夹具：全部路径都位于 pytest tmp_path 内，
# 绝不触碰真实 %USERPROFILE%\Documents\inZOI，也绝不真实启动 Steam。
from backend.tests.test_phase1 import (
    CF_A,
    CF_B,
    CF_C,
    HIGHLIGHT_PROJECT,
    LEGACY_PROJECT,
    OUTFIT_PROJECT,
    build_workspace,
    find_mod,
    modinfo_entry,
    modstate,
    settings_for,
    write_json,
    zip_bytes,
)

MAIN_SAVE_ID = "20261203-094305"
PAK_PROJECT = "Legacy_Skin_0990"
MANUAL_PAK = "Manual"
MANUAL_DIR = "Manual_Local_Mod"
VAULT_PAK_PROJECT = "Vault_Pak_Only_Test"
SHOP_MOD_ID = 1919001
SHOP_PROJECT = "Shop_Dress_OneClick"
SHOP_ARCHIVE_URL = f"https://edge.forgecdn.net/files/{SHOP_MOD_ID}/shop-dress.zip"
CF_API_KEY = "cf-phase3-test-key-0123456789"
CF_HOST = "api.curseforge.com"
PAK_BYTES_A = b"PK\x03\x04vault-pak-bytes"
PAK_BYTES_B = b"PK\x03\x04manual-pak-bytes"
SHOP_BAKED_PAK = b"PK\x03\x04shop-baked"


# ---------------------------------------------------------------------------
# 辅助函数
# ---------------------------------------------------------------------------


def mod_snapshot_keys(snapshot: dict) -> set[str]:
    return {mod["key"] for mod in snapshot["mods"]}


def backup_files(ctx: Any) -> list[Path]:
    backups = ctx.paths.backups_dir
    if not backups.is_dir():
        return []
    return sorted(backups.glob("modstate_*.json"))


def modstate_path(ctx: Any) -> Path:
    return Path(load_settings(ctx.paths).inzoi_docs) / "Mods" / ".modding" / "modstate.json"


def temp_remnants(docs: Path) -> list[Path]:
    mods = docs / "Mods"
    if not mods.is_dir():
        return []
    return sorted(path for path in mods.rglob("*.temp"))


def pak_archive(project_name: str, payload: bytes) -> bytes:
    return zip_bytes({f"{project_name}/mod.pak": payload})


def upload(client: TestClient, filename: str, content: bytes, ugc_id: int | None = None) -> dict:
    data = {} if ugc_id is None else {"ugc_id": str(ugc_id)}
    response = client.post(
        "/api/vault/ingest-upload",
        files={"file": (filename, content, "application/octet-stream")},
        data=data,
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def workspace(tmp_path: Path) -> dict[str, Path]:
    return build_workspace(tmp_path)


@pytest.fixture
def make_client(tmp_path: Path, workspace: dict[str, Path]) -> Iterator[Any]:
    clients: list[TestClient] = []

    def build(
        settings: AppSettings | None = None,
        cf_transport: httpx.AsyncBaseTransport | None = None,
        download_transport: httpx.BaseTransport | None = None,
        game_running_checker: Any = None,
        game_launcher: Any = None,
    ) -> TestClient:
        runtime_root = tmp_path / "runtime"
        (runtime_root / "data").mkdir(parents=True, exist_ok=True)
        (runtime_root / "data" / "settings.json").write_text(
            (settings or settings_for(workspace)).model_dump_json(indent=2),
            encoding="utf-8",
        )
        client = TestClient(
            create_app(
                root_dir=runtime_root,
                cf_transport=cf_transport,
                download_transport=download_transport,
                game_running_checker=game_running_checker,
                game_launcher=game_launcher,
            )
        )
        client.__enter__()
        clients.append(client)
        return client

    yield build

    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client: Any) -> TestClient:
    # 显式注入 "游戏未运行"，避免测试机恰好运行 inZOI 时结果抖动。
    return make_client(game_running_checker=lambda: False)


# ---------------------------------------------------------------------------
# 1. .pak 真实启停
# ---------------------------------------------------------------------------


def test_vault_pak_toggle_moves_file_out_of_tilde_mods(
    client: TestClient,
    workspace: dict[str, Path],
) -> None:
    assert client.get("/api/health").json()["version"] == APP_VERSION == "0.3.0"

    item = upload(client, f"{PAK_PROJECT}.pak", PAK_BYTES_A)
    item_id = item["item_id"]
    assert item["kind"] == "pak"
    assert item["project_name"] == PAK_PROJECT

    active_pak = workspace["paks"] / f"{PAK_PROJECT}.pak"
    original = client.app.state.ctx.paths.default_vault_dir / item_id / "payload" / f"{PAK_PROJECT}.pak"
    assert active_pak.read_bytes() == PAK_BYTES_A
    assert original.read_bytes() == PAK_BYTES_A

    ctx = client.app.state.ctx
    backups_before = backup_files(ctx)

    disabled = client.patch(f"/api/mods/{PAK_PROJECT}/state", json={"enabled": False})
    assert disabled.status_code == 200
    assert disabled.json()["enabled"] is False
    # 真实停用：文件必须离开 ~mods，且安全库原件必须保留
    assert not active_pak.exists()
    assert original.is_file()
    assert modstate(client, PAK_PROJECT)["bEnable"] is False
    assert len(backup_files(ctx)) == len(backups_before) + 1

    off_snapshot = client.get("/api/scan").json()
    off_mod = find_mod(off_snapshot, f"local:{PAK_PROJECT}")
    assert off_mod["kind"] == "pak"
    assert off_mod["enabled"] is False
    assert off_mod["presence"] == "vault_only"
    assert off_mod["vault_item_id"] == item_id
    assert off_snapshot["health"]["vault_drift_count"] == 0
    assert off_snapshot["vault_items"][0]["deployed"] is False

    enabled = client.patch(f"/api/mods/{PAK_PROJECT}/state", json={"enabled": True})
    assert enabled.status_code == 200
    assert enabled.json()["enabled"] is True
    assert active_pak.read_bytes() == PAK_BYTES_A
    assert original.is_file()
    assert modstate(client, PAK_PROJECT)["bEnable"] is True

    on_snapshot = client.get("/api/scan").json()
    on_mod = find_mod(on_snapshot, f"local:{PAK_PROJECT}")
    assert on_mod["kind"] == "pak"
    assert on_mod["enabled"] is True
    assert on_mod["presence"] == "vault_deployed"
    assert on_snapshot["health"]["vault_drift_count"] == 0


def test_unmanaged_pak_rename_toggle(client: TestClient, workspace: dict[str, Path]) -> None:
    active_pak = workspace["paks"] / f"{MANUAL_PAK}.pak"
    disabled_pak = workspace["paks"] / f"{MANUAL_PAK}.pak.disabled"
    active_pak.write_bytes(PAK_BYTES_B)

    before = client.get("/api/scan").json()
    manual = find_mod(before, f"local:{MANUAL_PAK}")
    assert manual["kind"] == "pak"
    assert manual["presence"] == "unmanaged_only"
    assert manual["enabled"] is True
    assert manual["vault_item_id"] is None

    off = client.patch(f"/api/mods/{MANUAL_PAK}/state", json={"enabled": False})
    assert off.status_code == 200
    assert off.json()["enabled"] is False
    assert not active_pak.exists()
    assert disabled_pak.read_bytes() == PAK_BYTES_B

    off_snapshot = client.get("/api/scan").json()
    off_mod = find_mod(off_snapshot, f"local:{MANUAL_PAK}")
    assert off_mod["kind"] == "pak"
    assert off_mod["enabled"] is False
    # 未备份的独立 .pak 不算安全库漂移
    assert off_snapshot["health"]["vault_drift_count"] == 0
    assert client.get("/api/vault").json() == []

    on = client.patch(f"/api/mods/{MANUAL_PAK}/state", json={"enabled": True})
    assert on.status_code == 200
    assert on.json()["enabled"] is True
    assert active_pak.read_bytes() == PAK_BYTES_B
    assert not disabled_pak.exists()

    on_snapshot = client.get("/api/scan").json()
    on_mod = find_mod(on_snapshot, f"local:{MANUAL_PAK}")
    assert on_mod["kind"] == "pak"
    assert on_mod["enabled"] is True


# ---------------------------------------------------------------------------
# 2. 批量更新
# ---------------------------------------------------------------------------


def test_batch_state_update_writes_single_backup_and_syncs_paks(
    client: TestClient,
    workspace: dict[str, Path],
) -> None:
    upload(client, f"{HIGHLIGHT_PROJECT}.zip", pak_archive(HIGHLIGHT_PROJECT, b"PK\x03\x04hair"), ugc_id=CF_B)
    upload(client, f"{VAULT_PAK_PROJECT}.pak", PAK_BYTES_A)
    managed_dir = workspace["docs"] / "Mods" / MANUAL_DIR
    managed_dir.mkdir(parents=True)
    (managed_dir / "mod.pak").write_bytes(b"PK\x03\x04manual-dir")
    (workspace["paks"] / f"{MANUAL_PAK}.pak").write_bytes(PAK_BYTES_B)

    ctx = client.app.state.ctx
    backups_before = len(backup_files(ctx))
    vault_pak = workspace["paks"] / f"{VAULT_PAK_PROJECT}.pak"
    assert vault_pak.is_file()

    response = client.put(
        "/api/mods/state/batch",
        json={
            "items": [
                {"project_name": HIGHLIGHT_PROJECT, "enabled": False, "load_order": 9, "enable_on_lobby": True},
                {"project_name": VAULT_PAK_PROJECT, "enabled": False, "load_order": 4, "enable_on_lobby": False},
                {"project_name": MANUAL_PAK, "load_order": 2, "enable_on_lobby": True},
            ]
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["updated_count"] == 3
    assert body["backup_path"] is not None
    # 单次加锁、单次备份：只新增 1 份 modstate 备份
    backups_after = backup_files(ctx)
    assert len(backups_after) == backups_before + 1
    assert Path(body["backup_path"]) == backups_after[-1]

    results = {item["project_name"]: item for item in body["items"]}
    assert results[HIGHLIGHT_PROJECT]["kind"] == "mod_dir"
    assert results[HIGHLIGHT_PROJECT]["enabled"] is False
    assert results[HIGHLIGHT_PROJECT]["load_order"] == 9
    assert results[HIGHLIGHT_PROJECT]["enable_on_lobby"] is True
    assert results[VAULT_PAK_PROJECT]["kind"] == "pak"
    assert results[VAULT_PAK_PROJECT]["deployed"] is False
    assert results[MANUAL_PAK]["kind"] == "pak"
    assert results[MANUAL_PAK]["enabled"] is True

    hair_state = modstate(client, HIGHLIGHT_PROJECT)
    assert hair_state["bEnable"] is False
    assert hair_state["LoadOrder"] == 9
    assert hair_state["bEnableOnLobby"] is True
    pak_state = modstate(client, VAULT_PAK_PROJECT)
    assert pak_state["bEnable"] is False
    assert pak_state["LoadOrder"] == 4
    manual_state = modstate(client, MANUAL_PAK)
    assert manual_state["bEnable"] is True
    assert manual_state["LoadOrder"] == 2
    assert manual_state["bEnableOnLobby"] is True

    # 批量停用的 .pak 必须真实离开 ~mods，安全库原件保留
    assert not vault_pak.exists()
    vault_pak_item = next(
        item for item in client.get("/api/vault").json() if item["project_name"] == VAULT_PAK_PROJECT
    )
    assert vault_pak_item["deployed"] is False
    assert (ctx.paths.default_vault_dir / vault_pak_item["item_id"] / "payload" / f"{VAULT_PAK_PROJECT}.pak").is_file()

    snapshot = client.get("/api/scan").json()
    hair_mod = find_mod(snapshot, f"cf:{CF_B}")
    assert hair_mod["enabled"] is False
    assert hair_mod["load_order"] == 9
    assert hair_mod["enable_on_lobby"] is True
    pak_mod = find_mod(snapshot, f"local:{VAULT_PAK_PROJECT}")
    assert pak_mod["kind"] == "pak"
    assert pak_mod["enabled"] is False
    assert pak_mod["load_order"] == 4
    manual_mod = find_mod(snapshot, f"local:{MANUAL_PAK}")
    assert manual_mod["enabled"] is True
    assert manual_mod["load_order"] == 2
    assert manual_mod["enable_on_lobby"] is True
    assert snapshot["health"]["vault_drift_count"] == 0

    reenable = client.put(
        "/api/mods/state/batch",
        json={
            "items": [
                {"project_name": HIGHLIGHT_PROJECT, "enabled": True},
                {"project_name": VAULT_PAK_PROJECT, "enabled": True},
                {"project_name": MANUAL_PAK, "enabled": False, "load_order": 7},
            ]
        },
    )
    assert reenable.status_code == 200
    assert len(backup_files(ctx)) == backups_before + 2
    assert vault_pak.read_bytes() == PAK_BYTES_A
    assert (workspace["docs"] / "Mods" / HIGHLIGHT_PROJECT / "mod.pak").is_file()
    assert (workspace["paks"] / f"{MANUAL_PAK}.pak.disabled").read_bytes() == PAK_BYTES_B
    assert not (workspace["paks"] / f"{MANUAL_PAK}.pak").exists()
    assert modstate(client, MANUAL_PAK)["LoadOrder"] == 7

    empty = client.put("/api/mods/state/batch", json={"items": []})
    assert empty.status_code == 200
    assert empty.json()["updated_count"] == 0
    assert empty.json()["backup_path"] is None
    assert len(backup_files(ctx)) == backups_before + 2


# ---------------------------------------------------------------------------
# 3. 快照回滚 / 本地入库 / 临时残骸 / 配置集差异
# ---------------------------------------------------------------------------


def test_backup_restore_ingest_local_cleanup_and_profile_diff(
    client: TestClient,
    workspace: dict[str, Path],
) -> None:
    ctx = client.app.state.ctx
    docs = workspace["docs"]
    mods_dir = docs / "Mods"

    # --- 快照回滚 ---
    backup = client.post("/api/backups/modstate")
    assert backup.status_code == 200
    backup_name = backup.json()["filename"]
    assert (ctx.paths.backups_dir / backup_name).is_file()
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is True

    tampered = modstate_path(ctx)
    payload = json.loads(tampered.read_text(encoding="utf-8"))
    payload["Mods"][HIGHLIGHT_PROJECT]["bEnable"] = False
    payload["Mods"][HIGHLIGHT_PROJECT]["LoadOrder"] = 999
    tampered.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is False

    restored = client.post("/api/backups/modstate/restore", json={"filename": backup_name})
    assert restored.status_code == 200, restored.text
    restored_body = restored.json()
    assert restored_body["filename"] == backup_name
    assert restored_body["restored_mods"] == 3
    assert restored_body["backup_path"] is not None
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is True
    assert modstate(client, HIGHLIGHT_PROJECT)["LoadOrder"] == 30

    for traversal in ("../settings.json", "..\\settings.json", "sub/dir.json", "missing.json", "."):
        bad = client.post("/api/backups/modstate/restore", json={"filename": traversal})
        assert bad.status_code == 404, (traversal, bad.text)
    escaped = client.post(
        "/api/backups/modstate/restore",
        json={"filename": (ctx.paths.backups_dir / ".." / "settings.json").as_posix()},
    )
    assert escaped.status_code == 404
    # 失败的回滚不得破坏当前 modstate
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is True

    # --- 未备份独立目录入库安全库 ---
    local_dir = mods_dir / MANUAL_DIR
    (local_dir).mkdir(parents=True)
    (local_dir / "mod.pak").write_bytes(b"PK\x03\x04local-dir")
    before = client.get("/api/scan").json()
    local_mod = find_mod(before, f"local:{MANUAL_DIR}")
    assert local_mod["presence"] == "unmanaged_only"

    ingested = client.post(
        "/api/vault/ingest-local",
        json={"project_names": [MANUAL_DIR, "Does_Not_Exist"]},
    )
    assert ingested.status_code == 200, ingested.text
    ingested_body = ingested.json()
    assert ingested_body["ingested_count"] == 1
    assert ingested_body["skipped_count"] == 1
    assert ingested_body["ingested_projects"] == [MANUAL_DIR]

    vault_items = {item["project_name"]: item for item in client.get("/api/vault").json()}
    assert MANUAL_DIR in vault_items
    assert vault_items[MANUAL_DIR]["kind"] == "mod_dir"
    assert (ctx.paths.default_vault_dir / vault_items[MANUAL_DIR]["item_id"] / "payload" / "mod.pak").read_bytes() == (
        b"PK\x03\x04local-dir"
    )
    after_ingest = client.get("/api/scan").json()
    deployed_local = find_mod(after_ingest, f"local:{MANUAL_DIR}")
    assert deployed_local["presence"] == "vault_deployed"
    assert deployed_local["vault_item_id"] == vault_items[MANUAL_DIR]["item_id"]

    again = client.post("/api/vault/ingest-local", json={"project_names": [MANUAL_DIR]})
    assert again.status_code == 200
    assert again.json()["ingested_count"] == 0
    assert again.json()["skipped_count"] == 1

    # --- 临时残骸清理 ---
    assert (mods_dir / "Leftover_Mod_Backup.temp").is_file()
    assert any(path.name == "Leftover_Mod_Backup.temp" for path in temp_remnants(docs))
    cleaned = client.post("/api/maintenance/cleanup-temp")
    assert cleaned.status_code == 200, cleaned.text
    cleaned_body = cleaned.json()
    assert cleaned_body["removed_count"] == 1
    assert cleaned_body["removed"] == ["Leftover_Mod_Backup.temp"]
    assert not (mods_dir / "Leftover_Mod_Backup.temp").exists()
    assert temp_remnants(docs) == []
    assert (mods_dir / ".modding" / "modstate.json").is_file()
    assert (mods_dir / "manager_setting.json").is_file()
    assert local_dir.is_dir()
    assert client.get("/api/scan").json()["health"]["temp_remnants"] == []

    # --- 配置集差异 ---
    upload_pak = upload(client, f"{PAK_PROJECT}.pak", PAK_BYTES_A)
    assert upload_pak["kind"] == "pak"
    client.patch(f"/api/mods/{PAK_PROJECT}/state", json={"enabled": True})
    profile = client.post(
        "/api/profiles",
        json={"name": "Phase3 纯净", "mode": "current"},
    )
    assert profile.status_code == 200
    profile_id = profile.json()["profile_id"]
    assert profile.json()["enabled_mods"] == 4

    diff = client.get(f"/api/profiles/{profile_id}/diff")
    assert diff.status_code == 200, diff.text
    diff_body = diff.json()
    assert diff_body["profile_id"] == profile_id
    assert diff_body["name"] == "Phase3 纯净"
    assert diff_body["to_enable"] == []
    assert diff_body["to_disable"] == []
    assert diff_body["unchanged_enabled"] == 4
    assert diff_body["unchanged_disabled"] == 1

    toggled = client.put(
        "/api/mods/state/batch",
        json={
            "items": [
                {"project_name": HIGHLIGHT_PROJECT, "enabled": False},
                {"project_name": LEGACY_PROJECT, "enabled": False},
                {"project_name": PAK_PROJECT, "enabled": False},
                {"project_name": OUTFIT_PROJECT, "enabled": True},
            ]
        },
    )
    assert toggled.status_code == 200

    changed = client.get(f"/api/profiles/{profile_id}/diff")
    assert changed.status_code == 200
    changed_body = changed.json()
    assert changed_body["to_enable"] == sorted([HIGHLIGHT_PROJECT, LEGACY_PROJECT, PAK_PROJECT])
    assert changed_body["to_disable"] == [OUTFIT_PROJECT]
    assert changed_body["unchanged_enabled"] == 1
    assert changed_body["unchanged_disabled"] == 0
    # 差异只读：不应触发任何写盘
    assert modstate(client, HIGHLIGHT_PROJECT)["bEnable"] is False

    missing = client.get("/api/profiles/not-a-real-profile/diff")
    assert missing.status_code == 404


# ---------------------------------------------------------------------------
# 4. 游戏进程检测与启动
# ---------------------------------------------------------------------------


def test_game_running_detection_and_launch_with_auto_restore(
    make_client: Any,
    tmp_path: Path,
) -> None:
    launch_calls: list[str] = []

    def launcher(executable: str) -> LaunchGameResult:
        launch_calls.append(executable)
        return LaunchGameResult(
            launched=True,
            method="executable",
            target=executable or "steam://run/2456740",
            message="已启动游戏程序",
        )

    running_client = make_client(game_running_checker=lambda: True, game_launcher=launcher)
    assert running_client.get("/api/health").json() == {
        "status": "ok",
        "version": "0.3.0",
        "game_running": True,
    }
    running_scan = running_client.get("/api/scan").json()
    assert running_scan["game_running"] is True
    assert running_scan["health"]["game_running"] is True
    assert running_client.post("/api/scan/refresh").json()["game_running"] is True

    # 检测器抛异常时安全降级为未运行，而不是让接口 500
    broken_client = make_client(game_running_checker=lambda: (_ for _ in ()).throw(RuntimeError("boom")))
    assert broken_client.get("/api/health").json()["game_running"] is False
    assert broken_client.get("/api/scan").json()["game_running"] is False

    workspace = build_workspace(tmp_path / "launch-workspace")
    executable = workspace["docs"].parent / "fake-inzoi.exe"
    launch_settings = settings_for(workspace).model_copy(update={"game_executable": str(executable)})
    client = make_client(
        settings=launch_settings,
        game_running_checker=lambda: False,
        game_launcher=launcher,
    )
    assert client.get("/api/health").json()["game_running"] is False

    upload(client, f"{PAK_PROJECT}.pak", PAK_BYTES_A)
    pak_path = workspace["paks"] / f"{PAK_PROJECT}.pak"
    assert pak_path.is_file()

    # 制造 1 个安全库漂移项：启用中的 .pak 部署被外部删除
    pak_path.unlink()
    drifted = client.get("/api/scan").json()
    assert drifted["health"]["vault_drift_count"] == 1
    assert find_mod(drifted, f"local:{PAK_PROJECT}")["presence"] == "vault_only"
    assert launch_calls == []

    launched = client.post("/api/game/launch", json={"auto_restore": True})
    assert launched.status_code == 200, launched.text
    launched_body = launched.json()
    assert launched_body["launched"] is True
    assert launched_body["method"] == "executable"
    assert launched_body["target"] == str(executable)
    # 先修复 1 项漂移，再调用注入的启动器
    assert launched_body["restored_count"] == 1
    assert launch_calls == [str(executable)]
    assert pak_path.read_bytes() == PAK_BYTES_A
    assert client.get("/api/scan").json()["health"]["vault_drift_count"] == 0

    plain = client.post("/api/game/launch", json={"auto_restore": False})
    assert plain.status_code == 200
    assert plain.json()["restored_count"] == 0
    no_body = client.post("/api/game/launch")
    assert no_body.status_code == 200
    assert no_body.json()["restored_count"] == 0
    assert len(launch_calls) == 3

    def failing_launcher(executable: str) -> LaunchGameResult:
        raise FileNotFoundError("游戏可执行文件不存在")

    failing = make_client(game_launcher=failing_launcher)
    assert failing.post("/api/game/launch", json={}).status_code == 400

    # open-path：仅允许打开白名单目录
    outside = client.post("/api/system/open-path", json={"path": str(workspace["docs"].parent / "nope")})
    assert outside.status_code == 404
    forbidden = client.post("/api/system/open-path", json={"path": str(workspace["docs"].parent)})
    assert forbidden.status_code == 403


# ---------------------------------------------------------------------------
# 5. CurseForge 商店代理 + TTL 缓存 + 一键安装
# ---------------------------------------------------------------------------


class FakeCurseForge:
    """用 MockTransport 模拟 CurseForge 官方 API 与 forgecdn 下载流。"""

    def __init__(self, archive: bytes) -> None:
        self.archive = archive
        self.cf_requests: list[httpx.Request] = []
        self.download_requests: list[httpx.Request] = []

    @property
    def cf_calls(self) -> list[str]:
        return [f"{request.method} {request.url.path}" for request in self.cf_requests]

    def _shop_mod(self) -> dict:
        return {
            "id": SHOP_MOD_ID,
            "name": "Shop Dress One Click",
            "slug": "shop-dress-one-click",
            "summary": "全新商店 Mod：本地存档与预设中均不存在",
            "authors": [{"name": "shop_author"}],
            "logo": {"thumbnailUrl": "https://media.forgecdn.net/shop-dress.png"},
            "links": {"websiteUrl": "https://www.curseforge.com/inzoi/shop-dress-one-click"},
            "downloadCount": 4321,
            "dateModified": "2026-12-01T09:00:00Z",
            "dateReleased": "2026-11-01T09:00:00Z",
            "primaryCategoryId": 802,
            "categories": [{"id": 802, "name": "Clothing", "slug": "clothing", "classId": 800}],
            "classId": 800,
            "allowModDistribution": True,
            "screenshots": [
                {"url": "https://media.forgecdn.net/shot-1.png"},
                {"url": "https://media.forgecdn.net/shot-2.png"},
            ],
            "latestFiles": [
                {
                    "id": 91001,
                    "displayName": "Shop Dress 1.3",
                    "fileName": "shop-dress-1.3.zip",
                    "fileDate": "2026-12-01T09:00:00Z",
                    "fileLength": len(self.archive),
                    "downloadUrl": None,
                    "gameVersions": ["1.0.0", "Mod"],
                    "dependencies": [{"modId": CF_C, "relationType": 3}],
                }
            ],
        }

    def _files(self) -> list[dict]:
        newest = dict(self._shop_mod()["latestFiles"][0])
        older = dict(newest)
        older.update(
            {
                "id": 91000,
                "displayName": "Shop Dress 1.2",
                "fileName": "shop-dress-1.2.zip",
                "fileDate": "2026-10-01T09:00:00Z",
            }
        )
        return [older, newest]

    def async_handler(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == CF_HOST, request.url
        assert request.headers.get("x-api-key") in (CF_API_KEY, "cf-phase3-rotated-key-abcdef")
        self.cf_requests.append(request)
        path = request.url.path
        if path == "/v1/categories":
            assert request.url.params["gameId"] == "88849"
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": 800, "name": "Mod", "slug": "mod", "classId": 800, "isClass": True},
                        {"id": 802, "name": "Clothing", "slug": "clothing", "classId": 800},
                        {"id": 803, "name": "Build Mode", "slug": "build-mode", "classId": 800},
                    ]
                },
            )
        if path == "/v1/mods/search":
            params = request.url.params
            assert params["gameId"] == "88849"
            assert params["searchFilter"] == "dress"
            assert params["categoryId"] == "802"
            assert params["sortField"] == "6"
            assert params["sortOrder"] == "desc"
            assert params["index"] == "0"
            assert params["pageSize"] == "12"
            return httpx.Response(
                200,
                json={
                    "data": [self._shop_mod()],
                    "pagination": {"index": 0, "pageSize": 12, "resultCount": 1, "totalCount": 1},
                },
            )
        if path == f"/v1/mods/{SHOP_MOD_ID}":
            return httpx.Response(200, json={"data": self._shop_mod()})
        if path == f"/v1/mods/{SHOP_MOD_ID}/files":
            return httpx.Response(200, json={"data": self._files()})
        if path in (
            f"/v1/mods/{SHOP_MOD_ID}/files/91001/download-url",
            f"/v1/mods/{SHOP_MOD_ID}/files/91000/download-url",
        ):
            return httpx.Response(200, json={"data": SHOP_ARCHIVE_URL})
        if path == f"/v1/mods/{SHOP_MOD_ID}/description":
            return httpx.Response(200, json={"data": "<p>一键安装测试描述</p>"})
        if path == "/v1/mods/999404":
            return httpx.Response(404, json={"error": "not found"})
        return httpx.Response(404, json={"error": f"unexpected path {path}"})

    def sync_handler(self, request: httpx.Request) -> httpx.Response:
        if request.url == httpx.URL(SHOP_ARCHIVE_URL):
            self.download_requests.append(request)
            return httpx.Response(
                200,
                content=self.archive,
                headers={"content-type": "application/zip"},
            )
        return self.async_handler(request)


def test_curseforge_store_proxy_cache_detail_and_install(
    make_client: Any,
    workspace: dict[str, Path],
) -> None:
    archive = zip_bytes({f"{SHOP_PROJECT}/shop.pak": SHOP_BAKED_PAK})
    fake = FakeCurseForge(archive)
    settings = settings_for(workspace).model_copy(
        update={"cf_api_key": CF_API_KEY, "download_concurrency": 2}
    )
    client = make_client(
        settings=settings,
        cf_transport=httpx.MockTransport(fake.async_handler),
        download_transport=httpx.MockTransport(fake.sync_handler),
        game_running_checker=lambda: False,
    )

    # 全新商店 Mod：本地存档 / 预设 / 安全库中都不存在
    initial = client.get("/api/scan").json()
    assert f"cf:{SHOP_MOD_ID}" not in mod_snapshot_keys(initial)
    assert client.get("/api/vault").json() == []
    assert not (workspace["docs"] / "Mods" / SHOP_PROJECT).exists()

    # --- 分类：第一次走网络，第二次命中 TTL 缓存 ---
    first_categories = client.get("/api/curseforge/categories")
    assert first_categories.status_code == 200, first_categories.text
    first_categories_body = first_categories.json()
    assert first_categories_body["cached"] is False
    assert first_categories_body["api_key_configured"] is True
    assert first_categories_body["error"] is None
    assert [entry["name"] for entry in first_categories_body["categories"]] == ["Mod", "Clothing", "Build Mode"]
    assert first_categories_body["categories"][0]["is_class"] is True
    assert fake.cf_calls == ["GET /v1/categories"]

    second_categories = client.get("/api/curseforge/categories")
    assert second_categories.status_code == 200
    assert second_categories.json()["cached"] is True
    assert second_categories.json()["categories"] == first_categories_body["categories"]
    assert fake.cf_calls == ["GET /v1/categories"]

    # --- 搜索：同样命中缓存，且不重复请求上游 ---
    search_params = {
        "search_filter": "dress",
        "category_id": 802,
        "sort_field": 6,
        "sort_order": "desc",
        "index": 0,
        "page_size": 12,
    }
    first_search = client.get("/api/curseforge/search", params=search_params)
    assert first_search.status_code == 200, first_search.text
    first_search_body = first_search.json()
    assert first_search_body["cached"] is False
    assert first_search_body["total_count"] == 1
    assert first_search_body["result_count"] == 1
    assert len(first_search_body["items"]) == 1
    shop_item = first_search_body["items"][0]
    assert shop_item["ugc_id"] == SHOP_MOD_ID
    assert shop_item["name"] == "Shop Dress One Click"
    assert shop_item["author"] == "shop_author"
    assert shop_item["download_count"] == 4321
    assert shop_item["primary_category"] == "Clothing"
    assert shop_item["categories"] == ["Clothing"]
    assert shop_item["allow_mod_distribution"] is True
    assert shop_item["latest_file_id"] == 91001
    assert shop_item["latest_file_name"] == "shop-dress-1.3.zip"
    assert shop_item["dependencies"] == [CF_C]
    assert fake.cf_calls.count("GET /v1/mods/search") == 1

    second_search = client.get("/api/curseforge/search", params=search_params)
    assert second_search.status_code == 200
    assert second_search.json()["cached"] is True
    assert second_search.json()["items"] == first_search_body["items"]
    assert fake.cf_calls.count("GET /v1/mods/search") == 1

    # force_refresh 才会绕过缓存回源
    refreshed = client.get("/api/curseforge/search", params={**search_params, "force_refresh": True})
    assert refreshed.status_code == 200
    assert refreshed.json()["cached"] is False
    assert fake.cf_calls.count("GET /v1/mods/search") == 2

    # --- 详情：Mod + 历史版本 + 富文本描述聚合 ---
    detail = client.get(f"/api/curseforge/mods/{SHOP_MOD_ID}")
    assert detail.status_code == 200, detail.text
    detail_body = detail.json()
    assert detail_body["cached"] is False
    assert detail_body["mod"]["ugc_id"] == SHOP_MOD_ID
    assert detail_body["mod"]["name"] == "Shop Dress One Click"
    assert detail_body["mod"]["latest_file_id"] == 91001
    assert detail_body["description_html"] == "<p>一键安装测试描述</p>"
    assert detail_body["screenshots"] == [
        "https://media.forgecdn.net/shot-1.png",
        "https://media.forgecdn.net/shot-2.png",
    ]
    # 历史版本按日期倒序
    assert [file["file_id"] for file in detail_body["files"]] == [91001, 91000]
    assert detail_body["files"][1]["file_name"] == "shop-dress-1.2.zip"
    assert detail_body["files"][0]["download_url"] is None
    assert fake.cf_calls.count(f"GET /v1/mods/{SHOP_MOD_ID}") == 1

    cached_detail = client.get(f"/api/curseforge/mods/{SHOP_MOD_ID}")
    assert cached_detail.status_code == 200
    assert cached_detail.json()["cached"] is True
    assert fake.cf_calls.count(f"GET /v1/mods/{SHOP_MOD_ID}") == 1

    missing_detail = client.get("/api/curseforge/mods/999404")
    assert missing_detail.status_code == 404
    bad_file = client.post(f"/api/curseforge/mods/{SHOP_MOD_ID}/install", json={"file_id": 123456})
    assert bad_file.status_code == 400

    # --- 一键安装：全新商店 Mod 下载 → 入库安全库 → 防清空部署 ---
    install = client.post(f"/api/curseforge/mods/{SHOP_MOD_ID}/install", json={})
    assert install.status_code == 200, install.text
    batch = install.json()
    assert batch["total"] == 1
    assert batch["running"] is True
    assert batch["items"][0]["ugc_id"] == SHOP_MOD_ID
    assert batch["items"][0]["name"] == "Shop Dress One Click"

    client.app.state.ctx.downloader.wait(timeout=10.0)
    status = client.get("/api/downloads/status").json()
    assert status["running"] is False
    finished = status["batch"]
    assert finished["completed"] == 1
    assert finished["failed"] == 0
    assert finished["skipped"] == 0
    downloaded = finished["items"][0]
    assert downloaded["status"] == "completed"
    item_id = downloaded["vault_item_id"]
    assert item_id
    assert len(fake.download_requests) == 1

    deployed_dir = workspace["docs"] / "Mods" / SHOP_PROJECT
    assert deployed_dir.is_dir()
    assert (deployed_dir / "shop.pak").read_bytes() == SHOP_BAKED_PAK
    vault_dir = client.app.state.ctx.paths.default_vault_dir
    assert (vault_dir / item_id / "payload" / "shop.pak").read_bytes() == SHOP_BAKED_PAK

    vault_items = client.get("/api/vault").json()
    assert [item["item_id"] for item in vault_items] == [item_id]
    assert vault_items[0]["project_name"] == SHOP_PROJECT
    assert vault_items[0]["ugc_id"] == SHOP_MOD_ID
    assert vault_items[0]["deployed"] is True
    assert vault_items[0]["deploy_path"] == str(deployed_dir)
    assert modstate(client, SHOP_PROJECT)["bEnable"] is True

    after = client.get("/api/scan").json()
    shop_mod = find_mod(after, f"cf:{SHOP_MOD_ID}")
    assert shop_mod["presence"] == "vault_deployed"
    assert shop_mod["vault_item_id"] == item_id
    assert shop_mod["name"] == "Shop Dress One Click"
    assert shop_mod["allow_mod_distribution"] is True
    assert after["health"]["vault_deployed"] == 1
    assert after["health"]["vault_drift_count"] == 0

    # 数据库中的 CF 元数据已按商店详情写入
    stored = client.app.state.ctx.db.get_cf_mods([SHOP_MOD_ID])[SHOP_MOD_ID]
    assert stored.name == "Shop Dress One Click"
    assert stored.latest_file_id == 91001
    assert stored.allow_mod_distribution is True
    assert stored.dependencies == [CF_C]

    # 连接测试直接走 Mock 传输层，不发真实外网请求
    connection = client.post("/api/curseforge/test-connection")
    assert connection.status_code == 200
    assert connection.json()["ok"] is True
    assert connection.json()["api_key_configured"] is True
    assert connection.json()["categories_count"] == 3

    # 修改 API Key 会清空代理缓存：下一次查询必须回源
    calls_before_key_change = len(fake.cf_requests)
    updated = client.put("/api/settings", json={"cf_api_key": "cf-phase3-rotated-key-abcdef"})
    assert updated.status_code == 200
    assert len(client.app.state.ctx.cf_proxy_cache) == 0
    after_key_change = client.get("/api/curseforge/categories")
    assert after_key_change.status_code == 200
    assert after_key_change.json()["cached"] is False
    assert len(fake.cf_requests) == calls_before_key_change + 1

    # 未配置 API Key 时的降级响应不访问网络
    client.put("/api/settings", json={"cf_api_key": ""})
    anonymized = client.get("/api/curseforge/search", params={"search_filter": "other"})
    assert anonymized.status_code == 200
    assert anonymized.json()["api_key_configured"] is False
    assert anonymized.json()["items"] == []
    assert client.post(f"/api/curseforge/mods/{SHOP_MOD_ID}/install", json={}).status_code == 400


def test_curseforge_versioned_install_uses_requested_file(
    make_client: Any,
    workspace: dict[str, Path],
) -> None:
    archive = zip_bytes({f"{SHOP_PROJECT}/shop.pak": SHOP_BAKED_PAK})
    fake = FakeCurseForge(archive)
    settings = settings_for(workspace).model_copy(update={"cf_api_key": CF_API_KEY})
    client = make_client(
        settings=settings,
        cf_transport=httpx.MockTransport(fake.async_handler),
        download_transport=httpx.MockTransport(fake.sync_handler),
    )

    install = client.post(f"/api/curseforge/mods/{SHOP_MOD_ID}/install", json={"file_id": 91000})
    assert install.status_code == 200, install.text
    client.app.state.ctx.downloader.wait(timeout=10.0)
    batch = client.get("/api/downloads/status").json()["batch"]
    assert batch["completed"] == 1
    assert batch["items"][0]["status"] == "completed"

    stored = client.app.state.ctx.db.get_cf_mods([SHOP_MOD_ID])[SHOP_MOD_ID]
    assert stored.latest_file_id == 91000
    assert stored.latest_file_name == "shop-dress-1.2.zip"
    assert (workspace["docs"] / "Mods" / SHOP_PROJECT / "shop.pak").is_file()
    assert client.get("/api/vault").json()[0]["project_name"] == SHOP_PROJECT


# ---------------------------------------------------------------------------
# 6. 多存档组（SaveGames + ModSave）切换
# ---------------------------------------------------------------------------


def test_multi_save_groups_including_vanilla_savegames(
    tmp_path: Path,
    workspace: dict[str, Path],
    make_client: Any,
) -> None:
    docs = workspace["docs"]
    mod_group = MAIN_SAVE_ID
    mod_autosave = f"{mod_group}_AutoSave_1"
    vanilla_group = "20261205-180000"

    # 存档组 1：带 ModSave 清单的主档 + 1 个自动存档槽位
    savegames_group = docs / "SaveGames" / mod_group
    savegames_group.mkdir(parents=True, exist_ok=True)
    (savegames_group / f"{mod_group}.usvx").write_bytes(b"USVX")
    (savegames_group / f"{mod_autosave}.usvx").write_bytes(b"USVX")
    modsave_group = docs / "ModSave" / mod_group
    write_json(
        modsave_group / mod_group / "ModInfo.json",
        {"ModInfo": [modinfo_entry(HIGHLIGHT_PROJECT, CF_B, "20261126.17532.W.MODKIT.EGS")]},
    )
    write_json(
        modsave_group / mod_autosave / "ModInfo.json",
        {"ModInfo": [modinfo_entry(LEGACY_PROJECT, CF_C, "20261015.0900.W.MODKIT.EGS")]},
    )

    # 存档组 2：完全纯净（无 ModSave 目录）的 SaveGames 存档组
    vanilla_dir = docs / "SaveGames" / vanilla_group
    vanilla_dir.mkdir(parents=True, exist_ok=True)
    (vanilla_dir / f"{vanilla_group}.usvx").write_bytes(b"USVX")

    client = make_client(game_running_checker=lambda: False)
    snapshot = client.get("/api/scan").json()
    saves = {save["save_id"]: save for save in snapshot["saves"]}

    assert len(snapshot["saves"]) == 3
    assert set(saves) == {mod_group, mod_autosave, vanilla_group}

    for save_id in (mod_group, mod_autosave):
        save = saves[save_id]
        assert save["save_group_id"] == mod_group
        assert save["has_modinfo"] is True
        assert save["mod_count"] == 1
        assert save["last_modified"]
    assert saves[mod_group]["is_main"] is True
    assert saves[mod_autosave]["is_autosave"] is True

    vanilla = saves[vanilla_group]
    assert vanilla["save_group_id"] == vanilla_group
    assert vanilla["has_modinfo"] is False
    assert vanilla["mod_count"] == 0
    assert vanilla["installed_count"] == 0
    assert vanilla["missing_count"] == 0
    assert vanilla["mods"] == []
    assert vanilla["is_autosave"] is False
    assert vanilla["last_modified"]

    # 切换主存档到纯净存档组后，多组信息保持稳定
    switched = client.put("/api/settings", json={"main_save_id": vanilla_group})
    assert switched.status_code == 200, switched.text
    after = {save["save_id"]: save for save in client.get("/api/scan").json()["saves"]}
    assert after[vanilla_group]["is_main"] is True
    assert after[mod_group]["is_main"] is False
    assert after[mod_group]["save_group_id"] == mod_group
    assert after[vanilla_group]["has_modinfo"] is False
