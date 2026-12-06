from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from pydantic import TypeAdapter, ValidationError

from backend.models import CurseForgeMeta, VaultItemKind, VaultItemRecord

_CF_MODS_SCHEMA = """
CREATE TABLE IF NOT EXISTS cf_mods (
    ugc_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    author TEXT NOT NULL,
    thumbnail_url TEXT,
    website_url TEXT NOT NULL,
    latest_file_id INTEGER,
    latest_file_name TEXT,
    latest_file_date TEXT,
    download_url TEXT,
    allow_mod_distribution INTEGER,
    dependencies_json TEXT NOT NULL,
    source TEXT NOT NULL,
    fetched_at TEXT NOT NULL
)
"""

_VAULT_ITEMS_SCHEMA = """
CREATE TABLE IF NOT EXISTS vault_items (
    item_id TEXT PRIMARY KEY,
    project_name TEXT NOT NULL UNIQUE,
    ugc_id INTEGER,
    display_name TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    kind TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    load_order INTEGER NOT NULL DEFAULT 0,
    ingested_at TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0
)
"""

_MOD_PROFILES_SCHEMA = """
CREATE TABLE IF NOT EXISTS mod_profiles (
    profile_id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    game_version TEXT NOT NULL DEFAULT '',
    mods_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
)
"""

_CANVAS_PRESET_META_SCHEMA = """
CREATE TABLE IF NOT EXISTS canvas_preset_meta (
    preset_id TEXT PRIMARY KEY,
    author_name TEXT NOT NULL DEFAULT '',
    unavailable_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
)
"""

_CF_MODS_UPSERT = """
INSERT INTO cf_mods (
    ugc_id, name, author, thumbnail_url, website_url,
    latest_file_id, latest_file_name, latest_file_date, download_url,
    allow_mod_distribution, dependencies_json, source, fetched_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(ugc_id) DO UPDATE SET
    name = excluded.name,
    author = excluded.author,
    thumbnail_url = excluded.thumbnail_url,
    website_url = excluded.website_url,
    latest_file_id = excluded.latest_file_id,
    latest_file_name = excluded.latest_file_name,
    latest_file_date = excluded.latest_file_date,
    download_url = excluded.download_url,
    allow_mod_distribution = excluded.allow_mod_distribution,
    dependencies_json = excluded.dependencies_json,
    source = excluded.source,
    fetched_at = excluded.fetched_at
"""

_VAULT_ITEMS_UPSERT = """
INSERT INTO vault_items (
    item_id, project_name, ugc_id, display_name, source_filename,
    kind, enabled, load_order, ingested_at, size_bytes
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(project_name) DO UPDATE SET
    ugc_id = excluded.ugc_id,
    display_name = excluded.display_name,
    source_filename = excluded.source_filename,
    kind = excluded.kind,
    enabled = excluded.enabled,
    load_order = excluded.load_order,
    ingested_at = excluded.ingested_at,
    size_bytes = excluded.size_bytes
"""

_CF_MODS_SELECT = """
SELECT ugc_id, name, author, thumbnail_url, website_url,
       latest_file_id, latest_file_name, latest_file_date, download_url,
       allow_mod_distribution, dependencies_json, source, fetched_at
FROM cf_mods
"""

_VAULT_ITEMS_SELECT = """
SELECT item_id, project_name, ugc_id, display_name, source_filename,
       kind, enabled, load_order, ingested_at, size_bytes
FROM vault_items
"""

_MOD_PROFILES_SELECT = """
SELECT profile_id, name, description, game_version, mods_json, created_at, updated_at
FROM mod_profiles
"""

_MOD_PROFILES_UPSERT = """
INSERT INTO mod_profiles (
    profile_id, name, description, game_version, mods_json, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(profile_id) DO UPDATE SET
    name = excluded.name,
    description = excluded.description,
    game_version = excluded.game_version,
    mods_json = excluded.mods_json,
    updated_at = excluded.updated_at
"""

_INT_LIST = TypeAdapter(list[int])


def _to_bool(value: int | None, default: bool = False) -> bool:
    if value is None:
        return default
    return bool(value)


def _to_optional_bool(value: object) -> bool | None:
    return None if value is None else bool(value)


def _to_int(value: object) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _row_to_profile(row: sqlite3.Row) -> dict:
    try:
        mods = json.loads(row["mods_json"] or "{}")
    except (TypeError, ValueError):
        mods = {}
    if not isinstance(mods, dict):
        mods = {}
    return {
        "profile_id": row["profile_id"],
        "name": row["name"],
        "description": row["description"] or "",
        "game_version": row["game_version"] or "",
        "mods": mods,
        "created_at": row["created_at"] or "",
        "updated_at": row["updated_at"] or "",
    }


class Database:
    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA synchronous=NORMAL")
            with self._tx() as conn:
                conn.execute(_CF_MODS_SCHEMA)
                conn.execute(_VAULT_ITEMS_SCHEMA)
                conn.execute(_MOD_PROFILES_SCHEMA)
                conn.execute(_CANVAS_PRESET_META_SCHEMA)

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def __enter__(self) -> Database:
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        self.close()

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            with self._conn:
                yield self._conn

    def upsert_canvas_preset_meta(
        self, preset_id: str, author_name: str | None = None, unavailable_count: int | None = None
    ) -> tuple[str, int]:
        with self._tx() as conn:
            row = conn.execute(
                """
                INSERT INTO canvas_preset_meta VALUES (?, ?, COALESCE(?, 0), ?)
                ON CONFLICT(preset_id) DO UPDATE SET
                    author_name = COALESCE(NULLIF(excluded.author_name, ''), canvas_preset_meta.author_name),
                    unavailable_count = COALESCE(?, canvas_preset_meta.unavailable_count),
                    updated_at = excluded.updated_at
                RETURNING author_name, unavailable_count
                """,
                (preset_id.strip().lower(), (author_name or "").strip(), unavailable_count,
                 datetime.now(UTC).isoformat(), unavailable_count),
            ).fetchone()
            return row["author_name"], row["unavailable_count"]

    def list_canvas_preset_meta(self) -> dict[str, tuple[str, int]]:
        with self._lock:
            return {
                row["preset_id"]: (row["author_name"], row["unavailable_count"])
                for row in self._conn.execute("SELECT preset_id, author_name, unavailable_count FROM canvas_preset_meta")
            }

    def get_cf_mods(self, ugc_ids: list[int] | None = None) -> dict[int, CurseForgeMeta]:
        sql = _CF_MODS_SELECT
        params: list[object] = []
        if ugc_ids is not None:
            wanted = sorted({int(ugc_id) for ugc_id in ugc_ids})
            if not wanted:
                return {}
            sql += f" WHERE ugc_id IN ({', '.join('?' for _ in wanted)})"
            params.extend(wanted)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY ugc_id", params).fetchall()
        result: dict[int, CurseForgeMeta] = {}
        for row in rows:
            meta = self._row_to_cf_meta(row)
            if meta is not None:
                result[meta.ugc_id] = meta
        return result

    def upsert_cf_mods(self, items: list[CurseForgeMeta]) -> None:
        if not items:
            return
        params = [self._cf_meta_to_params(item) for item in items]
        with self._tx() as conn:
            conn.executemany(_CF_MODS_UPSERT, params)

    def list_vault_items(self) -> list[VaultItemRecord]:
        with self._lock:
            rows = self._conn.execute(_VAULT_ITEMS_SELECT + " ORDER BY load_order, project_name").fetchall()
        return [record for row in rows if (record := self._row_to_vault_item(row)) is not None]

    def get_vault_item(self, item_id: str) -> VaultItemRecord | None:
        with self._lock:
            row = self._conn.execute(_VAULT_ITEMS_SELECT + " WHERE item_id = ?", (item_id,)).fetchone()
        return None if row is None else self._row_to_vault_item(row)

    def get_vault_item_by_project(self, project_name: str) -> VaultItemRecord | None:
        with self._lock:
            row = self._conn.execute(_VAULT_ITEMS_SELECT + " WHERE project_name = ?", (project_name,)).fetchone()
        return None if row is None else self._row_to_vault_item(row)

    def upsert_vault_item(self, item: VaultItemRecord) -> None:
        with self._tx() as conn:
            conn.execute(_VAULT_ITEMS_UPSERT, self._vault_item_to_params(item))

    def update_vault_item_state(
        self,
        project_name: str,
        enabled: bool | None = None,
        load_order: int | None = None,
    ) -> None:
        assignments: list[str] = []
        params: list[object] = []
        if enabled is not None:
            assignments.append("enabled = ?")
            params.append(1 if enabled else 0)
        if load_order is not None:
            assignments.append("load_order = ?")
            params.append(int(load_order))
        if not assignments:
            return
        params.append(project_name)
        with self._tx() as conn:
            conn.execute(f"UPDATE vault_items SET {', '.join(assignments)} WHERE project_name = ?", params)

    def delete_vault_item(self, item_id: str) -> bool:
        with self._tx() as conn:
            cursor = conn.execute("DELETE FROM vault_items WHERE item_id = ?", (item_id,))
        return cursor.rowcount > 0

    def list_profiles(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(_MOD_PROFILES_SELECT + " ORDER BY updated_at DESC, name ASC").fetchall()
        return [_row_to_profile(row) for row in rows]

    def get_profile(self, profile_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute(_MOD_PROFILES_SELECT + " WHERE profile_id = ?", (profile_id,)).fetchone()
        return None if row is None else _row_to_profile(row)

    def get_profile_by_name(self, name: str) -> dict | None:
        with self._lock:
            row = self._conn.execute(_MOD_PROFILES_SELECT + " WHERE name = ?", (name,)).fetchone()
        return None if row is None else _row_to_profile(row)

    def upsert_profile(
        self,
        profile_id: str,
        name: str,
        description: str,
        game_version: str,
        mods: dict,
        created_at: str,
        updated_at: str,
    ) -> None:
        params = (profile_id, name, description, game_version, json.dumps(mods), created_at, updated_at)
        with self._tx() as conn:
            conn.execute(_MOD_PROFILES_UPSERT, params)

    def delete_profile(self, profile_id: str) -> bool:
        with self._tx() as conn:
            cursor = conn.execute("DELETE FROM mod_profiles WHERE profile_id = ?", (profile_id,))
        return cursor.rowcount > 0

    @staticmethod
    def _cf_meta_to_params(item: CurseForgeMeta) -> tuple[object, ...]:
        distribution = None if item.allow_mod_distribution is None else (1 if item.allow_mod_distribution else 0)
        return (
            item.ugc_id,
            item.name,
            item.author,
            item.thumbnail_url,
            item.website_url,
            item.latest_file_id,
            item.latest_file_name,
            item.latest_file_date,
            item.download_url,
            distribution,
            json.dumps(item.dependencies),
            item.source,
            item.fetched_at,
        )

    @staticmethod
    def _row_to_cf_meta(row: sqlite3.Row) -> CurseForgeMeta | None:
        try:
            dependencies = _INT_LIST.validate_json(row["dependencies_json"] or "[]")
        except ValidationError:
            dependencies = []
        return CurseForgeMeta(
            ugc_id=int(row["ugc_id"]),
            name=row["name"],
            author=row["author"] or "",
            thumbnail_url=row["thumbnail_url"],
            website_url=row["website_url"],
            latest_file_id=_to_int(row["latest_file_id"]),
            latest_file_name=row["latest_file_name"],
            latest_file_date=row["latest_file_date"],
            download_url=row["download_url"],
            allow_mod_distribution=_to_optional_bool(row["allow_mod_distribution"]),
            dependencies=dependencies,
            source=row["source"] or "fallback",
            fetched_at=row["fetched_at"] or "",
        )

    @staticmethod
    def _vault_item_to_params(item: VaultItemRecord) -> tuple[object, ...]:
        return (
            item.item_id,
            item.project_name,
            item.ugc_id,
            item.display_name,
            item.source_filename,
            VaultItemKind(item.kind).value,
            1 if item.enabled else 0,
            item.load_order,
            item.ingested_at,
            item.size_bytes,
        )

    @staticmethod
    def _row_to_vault_item(row: sqlite3.Row) -> VaultItemRecord | None:
        try:
            kind = VaultItemKind(row["kind"])
        except ValueError:
            return None
        return VaultItemRecord(
            item_id=row["item_id"],
            project_name=row["project_name"],
            ugc_id=_to_int(row["ugc_id"]),
            display_name=row["display_name"] or row["project_name"],
            source_filename=row["source_filename"] or "",
            kind=kind,
            enabled=_to_bool(row["enabled"], True),
            load_order=_to_int(row["load_order"]) or 0,
            ingested_at=row["ingested_at"] or "",
            size_bytes=_to_int(row["size_bytes"]) or 0,
        )
