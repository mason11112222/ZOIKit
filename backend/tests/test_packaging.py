from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import default_runtime_paths, resolve_frontend_dist


def test_runtime_paths_honor_env_overrides(tmp_path: Path, monkeypatch) -> None:
    data_root = tmp_path / "portable-data"
    dist_dir = tmp_path / "resources" / "frontend-dist"
    dist_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><title>ZOIKit Test</title>", encoding="utf-8")

    monkeypatch.setenv("ZOIKIT_DATA_DIR", str(data_root))
    monkeypatch.setenv("ZOIKIT_FRONTEND_DIST", str(dist_dir))

    paths = default_runtime_paths()
    assert paths.root_dir == data_root.resolve()
    assert paths.data_dir == data_root.resolve() / "data"
    assert paths.default_vault_dir == data_root.resolve() / "vault"
    assert resolve_frontend_dist(paths) == dist_dir.resolve()

    app = create_app()
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        index = client.get("/")
        assert index.status_code == 200
        assert "ZOIKit Test" in index.text


def test_explicit_root_dir_overrides_env_data_dir(tmp_path: Path, monkeypatch) -> None:
    env_root = tmp_path / "env-data"
    explicit_root = tmp_path / "explicit-root"
    monkeypatch.setenv("ZOIKIT_DATA_DIR", str(env_root))

    paths = default_runtime_paths(explicit_root)
    assert paths.root_dir == explicit_root.resolve()
    assert paths.data_dir == explicit_root.resolve() / "data"
