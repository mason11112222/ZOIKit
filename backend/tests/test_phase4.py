from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.curseforge import fallback_url
from backend.models import CurseForgeMeta, ModPresence, ModRecord
from backend.tests.test_phase1 import client, make_client, workspace  # noqa: F401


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
