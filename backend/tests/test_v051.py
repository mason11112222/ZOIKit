import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import backend.updater as updater
from backend.app import APP_VERSION, create_app
from backend.tests.test_phase1 import client, make_client, workspace  # noqa: F401
from backend.tests.test_phase4 import _make_directory_link

ACTIVE = "MyAppearances"
DEFERRED = "_DeferredMod/MyAppearances"


def write_preset(canvas: Path, key: str, **meta: object) -> Path:
    directory = canvas / key
    directory.mkdir(parents=True)
    (directory / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return directory


def test_deferred_scan_and_promotion(client: TestClient, workspace: dict[str, Path]) -> None:
    canvas = workspace["docs"] / "Canvas"
    ready = f"{DEFERRED}/gal-ready"
    second = f"{DEFERRED}/gal-second"
    duplicate = f"{DEFERRED}/gal-duplicate"
    missing = f"{DEFERRED}/gal-002"
    write_preset(canvas, ready, Dependencies=["Gen3D-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"])
    write_preset(canvas, second)
    write_preset(canvas, duplicate)
    write_preset(canvas, f"{ACTIVE}/GAL-DUPLICATE")
    write_preset(canvas, "MySites/gal-ready")
    snapshot = client.get("/api/scan").json()
    presets = {preset["preset_key"]: preset for preset in snapshot["presets"]}
    assert snapshot["health"]["deferred_ready_presets"] == 2
    assert snapshot["health"]["duplicate_deferred_presets"] == 1
    assert presets[ready]["health"] == "deferred"
    assert presets[ready]["can_promote"] is True
    assert presets[duplicate]["has_active_duplicate"] is True
    assert presets[duplicate]["can_promote"] is False
    assert presets[missing]["can_promote"] is False

    invalid = [f"{ACTIVE}/gal-001", f"{DEFERRED}/../gal-ready", f"{DEFERRED}/gal-absent"]
    response = client.post(
        "/api/presets/promote",
        json={"preset_keys": [ready, duplicate, missing, *invalid, second, ready]},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["promoted_keys"] == [ready, second]
    assert result["promoted_count"] == 2
    assert set(result["failed"]) == {duplicate, missing, *invalid}
    assert result["failed"][duplicate] == "正式目录已存在同名预设"
    assert not (canvas / ready).exists()
    assert not (canvas / second).exists()
    assert (canvas / ACTIVE / "gal-ready" / "meta.json").is_file()
    assert (canvas / missing).is_dir() and (canvas / duplicate).is_dir()
    assert client.get("/api/scan").json()["health"]["deferred_ready_presets"] == 0


def test_duplicate_cleanup_rechecks_disk_and_can_target_one(
    client: TestClient, workspace: dict[str, Path]
) -> None:
    canvas = workspace["docs"] / "Canvas"
    one = f"{DEFERRED}/gal-one"
    two = f"{DEFERRED}/gal-two"
    stale = f"{DEFERRED}/gal-stale"
    for key in (one, two, stale):
        write_preset(canvas, key, title="deferred")
    first_active = write_preset(canvas, f"{ACTIVE}/GAL-ONE", title="active")
    second_active = write_preset(canvas, f"{ACTIVE}/gal-two", title="active")
    stale_active = write_preset(canvas, f"{ACTIVE}/gal-stale")
    assert client.get("/api/scan").json()["health"]["duplicate_deferred_presets"] == 3
    (stale_active / "meta.json").unlink()

    route = "/api/presets/cleanup-deferred-duplicates"
    result = client.post(route, params={"preset_key": one}).json()
    assert result == {"deleted_keys": [one], "deleted_count": 1, "replaced_count": 0, "failed": {}}
    assert not (canvas / one).exists()
    assert (canvas / two).is_dir()
    result = client.post(route).json()
    assert result["deleted_keys"] == [two]
    assert result["deleted_count"] == 1
    assert stale in result["failed"]
    assert (canvas / stale / "meta.json").is_file()
    for active in (first_active, second_active):
        assert json.loads((active / "meta.json").read_text(encoding="utf-8"))["title"] == "active"


def test_duplicate_cleanup_keeps_richer_deferred_copy(client: TestClient, workspace: dict[str, Path]) -> None:
    canvas = workspace["docs"] / "Canvas"
    active_dir = write_preset(
        canvas,
        f"{ACTIVE}/gal-rich",
        title="old-fewer-textures",
        Dependencies=["tex-1"],
    )
    deferred_key = f"{DEFERRED}/gal-rich"
    deferred_dir = write_preset(
        canvas,
        deferred_key,
        title="new-more-textures",
        Dependencies=["tex-1", "tex-2", "tex-3"],
    )
    (deferred_dir / "extra.bin").write_bytes(b"richer-payload")

    result = client.post("/api/presets/cleanup-deferred-duplicates").json()
    assert result == {
        "deleted_keys": [deferred_key],
        "deleted_count": 1,
        "replaced_count": 1,
        "failed": {},
    }
    assert not deferred_dir.exists()
    assert active_dir.is_dir()
    assert json.loads((active_dir / "meta.json").read_text(encoding="utf-8"))["title"] == "new-more-textures"
    assert (active_dir / "extra.bin").read_bytes() == b"richer-payload"


def test_preset_mutations_reject_directory_links(
    client: TestClient, workspace: dict[str, Path], tmp_path: Path
) -> None:
    canvas = workspace["docs"] / "Canvas"
    deferred_key = f"{DEFERRED}/gal-link"
    outside = write_preset(tmp_path, "outside", title="untouched")
    write_preset(canvas, f"{ACTIVE}/gal-link")
    _make_directory_link(canvas / deferred_key, outside)
    cleanup = client.post("/api/presets/cleanup-deferred-duplicates").json()
    assert cleanup["deleted_count"] == 0
    assert deferred_key in cleanup["failed"]
    ready = f"{DEFERRED}/gal-ready"
    write_preset(canvas, ready)
    target = canvas / ACTIVE
    target.rename(canvas / "original-appearances")
    _make_directory_link(target, outside)
    promote = client.post("/api/presets/promote", json={"preset_keys": [ready]}).json()
    assert promote["promoted_count"] == 0 and ready in promote["failed"]
    assert (canvas / ready / "meta.json").is_file()
    assert list(outside.iterdir()) == [outside / "meta.json"]


def test_failed_promotion_preserves_source_and_continues_batch(
    client: TestClient, workspace: dict[str, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    canvas = workspace["docs"] / "Canvas"
    blocked = f"{DEFERRED}/gal-blocked"
    other = f"{DEFERRED}/gal-other"
    source = write_preset(canvas, blocked, title="blocked")
    write_preset(canvas, other)
    rename = Path.rename

    def reject_blocked(path: Path, target: Path) -> Path:
        if path == source:
            raise PermissionError("locked")
        return rename(path, target)

    monkeypatch.setattr(Path, "rename", reject_blocked)
    result = client.post("/api/presets/promote", json={"preset_keys": [blocked, other]}).json()
    assert result["promoted_keys"] == [other]
    assert blocked in result["failed"]
    assert (source / "meta.json").is_file()
    assert not (canvas / ACTIVE / source.name).exists()


def test_version_comparison() -> None:
    assert updater.parse_version(" v0.10.0-rc1 ") == (0, 10, 0)
    assert updater.is_newer_version("v0.10.0", "0.5.1")
    assert not updater.is_newer_version("0.5.1-rc1", "v0.5.1")
    assert not updater.is_newer_version("v0.5", "0.5.0")
    assert not updater.is_newer_version("dev", "0.5.1")


def test_update_endpoint_cache_force_expiry_and_headers(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = []
    now = 100.0
    monkeypatch.setattr(updater, "monotonic", lambda: now)

    def release(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert str(request.url) == updater.GITHUB_LATEST_RELEASE_URL
        assert request.headers["accept"] == "application/vnd.github+json"
        assert request.headers["user-agent"] == f"ZOIKit/{APP_VERSION}"
        return httpx.Response(200, json={
            "tag_name": f"v0.10.{len(calls)}",
            "html_url": updater.GITHUB_RELEASES_PAGE + "/tag/v0.10.1",
            "name": "Release",
            "published_at": "2026-12-07T00:00:00Z",
            "body": "Release notes",
        })

    app = create_app(root_dir=tmp_path, update_transport=httpx.MockTransport(release))
    route = "/api/app/update-check"
    with TestClient(app) as api_client:
        first = api_client.get(route).json()
        assert first["current_version"] == APP_VERSION
        assert first["latest_version"] == "0.10.1" and first["has_update"]
        assert first["release_notes"] == "Release notes"
        assert first["release_url"].endswith("/tag/v0.10.1")
        assert first["release_name"] == "Release" and first["published_at"]
        assert first["checked_at"] and first["error"] is None
        assert api_client.get(route).json() == first
        assert api_client.get(route, params={"force": True}).json()["latest_version"] == "0.10.2"
        now += updater.CACHE_TTL
        assert api_client.get(route).json()["latest_version"] == "0.10.3"
    assert len(calls) == 3


@pytest.mark.parametrize("failure", ["timeout", "offline", "rate-limit", "bad-json", "bad-tag", "unsafe-url"])
def test_update_endpoint_handles_github_failures(tmp_path: Path, failure: str) -> None:
    def release(request: httpx.Request) -> httpx.Response:
        if failure == "timeout":
            raise httpx.ReadTimeout("timeout", request=request)
        if failure == "offline":
            raise httpx.ConnectError("offline", request=request)
        if failure == "rate-limit":
            return httpx.Response(403)
        if failure == "bad-json":
            return httpx.Response(200, content=b"{")
        tag = "bad" if failure == "bad-tag" else "v0.5.3"
        return httpx.Response(200, json={"tag_name": tag, "html_url": "https://github.com.example.test/releases"})

    app = create_app(root_dir=tmp_path, update_transport=httpx.MockTransport(release))
    with TestClient(app) as api_client:
        response = api_client.get("/api/app/update-check")
    assert response.status_code == 200
    result = response.json()
    assert result["release_url"] == updater.GITHUB_RELEASES_PAGE
    if failure == "unsafe-url":
        assert result["has_update"] is True and result["error"] is None
    else:
        assert result["error"] and result["has_update"] is False


def test_update_endpoint_falls_back_to_web_redirect_on_rate_limit(tmp_path: Path) -> None:
    def release(request: httpx.Request) -> httpx.Response:
        if str(request.url) == updater.GITHUB_LATEST_RELEASE_URL:
            return httpx.Response(403, json={"message": "API rate limit exceeded"})
        if str(request.url) == updater.GITHUB_LATEST_WEB_URL:
            return httpx.Response(
                302,
                headers={"location": f"{updater.GITHUB_RELEASES_PAGE}/tag/v0.5.3"},
            )
        raise AssertionError(f"Unexpected URL: {request.url}")

    app = create_app(root_dir=tmp_path, update_transport=httpx.MockTransport(release))
    with TestClient(app) as api_client:
        response = api_client.get("/api/app/update-check")
    assert response.status_code == 200
    result = response.json()
    assert result["error"] is None
    assert result["latest_version"] == "0.5.3"
    assert result["has_update"] is True
    assert result["release_url"] == f"{updater.GITHUB_RELEASES_PAGE}/tag/v0.5.3"
