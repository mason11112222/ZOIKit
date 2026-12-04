from __future__ import annotations

import json
import re
import threading
import uuid
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path

from backend.config import resolve_downloads_dir
from backend.db import Database
from backend.models import (
    AppSettings,
    ScanSnapshot,
    WatcherEvent,
    WatcherHintRecord,
    WatcherHintRequest,
    WatcherStatus,
)
from backend.vault import VaultManager

DEFAULT_POLL_INTERVAL_SEC = 1.5
HINT_TTL_MINUTES = 30
MAX_RECENT_EVENTS = 50
MAX_ACTIVE_HINTS = 50
SUPPORTED_SUFFIXES = frozenset({".zip", ".pak"})
PARTIAL_SUFFIXES = frozenset({".crdownload", ".part", ".tmp", ".download", ".opdownload"})
INZOI_ARCHIVE_MARKERS = frozenset({".pak", ".ucas", ".utoc", ".uplugin"})
MANIFEST_NAMES = frozenset({"mod_manifest.json", "modinfo.json"})
SMALL_JSON_BYTES = 64 * 1024
MAX_WATCHER_FILE_BYTES = 512 * 1024 * 1024
SHUTDOWN_JOIN_SECONDS = 2.0

_LEADING_UGC_RE = re.compile(r"^(\d+)[_\-](.+)$")
_UGID_SEGMENT_RE = re.compile(r"(?:^|_)uid_(\d+)(?:_|$)", re.IGNORECASE)


def _now_utc() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime) -> str:
    return value.isoformat(timespec="seconds")


def _parse_iso(raw: str) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(raw)
    except (TypeError, ValueError):
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed


def _path_key(path: Path) -> str:
    return str(path).lower()


def _stem(name: str) -> str:
    return Path(name).stem


def _leading_ugc_id(name: str) -> int | None:
    match = _LEADING_UGC_RE.match(_stem(name))
    return int(match.group(1)) if match else None


def _ugc_id_segment(name: str) -> int | None:
    match = _UGID_SEGMENT_RE.search(_stem(name))
    return int(match.group(1)) if match else None


def _name_key(value: str) -> str:
    return _stem(value.strip()).casefold() if "@" in value else value.strip().casefold()


def _is_supported(name: str) -> bool:
    suffixes = [suffix.lower() for suffix in Path(name).suffixes]
    if not suffixes or suffixes[-1] in PARTIAL_SUFFIXES or suffixes[-1] not in SUPPORTED_SUFFIXES:
        return False
    return not any(suffix in PARTIAL_SUFFIXES for suffix in suffixes[:-1])


class _ArchiveProbe:
    def __init__(self) -> None:
        self.dirs: set[str] = set()
        self.has_inzoi_marker = False
        self.has_project_name = False


class DownloadsWatcher:
    def __init__(
        self,
        get_vault: Callable[[], VaultManager],
        get_settings: Callable[[], AppSettings],
        get_snapshot: Callable[[], ScanSnapshot],
        db: Database,
        on_ingested: Callable[[], None] | None = None,
        poll_interval_sec: float = DEFAULT_POLL_INTERVAL_SEC,
    ) -> None:
        self._get_vault = get_vault
        self._get_settings = get_settings
        self._get_snapshot = get_snapshot
        self.db = db
        self._on_ingested = on_ingested
        self._poll_interval_sec = max(0.05, float(poll_interval_sec))
        self._lock = threading.RLock()
        self._process_lock = threading.Lock()
        self._running = False
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._seen_files: dict[str, tuple[int, int]] = {}
        self._pending_stability: dict[str, tuple[int, int]] = {}
        self._hints: list[WatcherHintRecord] = []
        self._events: list[WatcherEvent] = []
        self._ingested_count = 0
        self._baseline_dir = ""

    def start(self) -> WatcherStatus:
        with self._lock:
            if self._running:
                return self.get_status()
            downloads_dir = resolve_downloads_dir(self._get_settings())
            self._capture_baseline(downloads_dir)
            self._stop_event.clear()
            self._pending_stability.clear()
            self._running = True
            self._thread = threading.Thread(
                target=self._poll_loop,
                name="downloads-watcher",
                daemon=True,
            )
            self._thread.start()
            return self.get_status()

    def stop(self) -> WatcherStatus:
        with self._lock:
            self._stop_event.set()
            self._running = False
            thread = self._thread
            self._thread = None
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(SHUTDOWN_JOIN_SECONDS)
        with self._lock:
            self._pending_stability.clear()
            return self.get_status()

    def reload_settings(self) -> WatcherStatus:
        with self._lock:
            if self._running:
                downloads_dir = resolve_downloads_dir(self._get_settings())
                if _path_key(downloads_dir) != self._baseline_dir:
                    self._capture_baseline(downloads_dir)
            return self.get_status()

    def add_hint(self, req: WatcherHintRequest) -> WatcherHintRecord:
        with self._lock:
            self._prune_hints(_now_utc())
            now = _now_utc()
            record = WatcherHintRecord(
                hint_id=uuid.uuid4().hex[:10],
                ugc_id=req.ugc_id,
                display_name=(req.display_name or "").strip(),
                filename=(req.filename or "").strip(),
                project_name=(req.project_name or "").strip(),
                created_at=_iso(now),
                expires_at=_iso(now + timedelta(minutes=HINT_TTL_MINUTES)),
            )
            if record.ugc_id is not None:
                self._hints = [hint for hint in self._hints if hint.ugc_id != record.ugc_id]
            self._hints.append(record)
            if len(self._hints) > MAX_ACTIVE_HINTS:
                self._hints = self._hints[-MAX_ACTIVE_HINTS:]
            return record.model_copy(deep=True)

    def delete_hint(self, hint_id: str) -> bool:
        with self._lock:
            self._prune_hints(_now_utc())
            remaining = [hint for hint in self._hints if hint.hint_id != hint_id]
            removed = len(remaining) != len(self._hints)
            self._hints = remaining
            return removed

    def get_status(self) -> WatcherStatus:
        with self._lock:
            self._prune_hints(_now_utc())
            downloads_dir = resolve_downloads_dir(self._get_settings())
            try:
                dir_exists = downloads_dir.is_dir()
            except OSError:
                dir_exists = False
            return WatcherStatus(
                running=self._running,
                downloads_dir=str(downloads_dir),
                dir_exists=dir_exists,
                poll_interval_sec=self._poll_interval_sec,
                active_hints=[hint.model_copy(deep=True) for hint in self._hints],
                recent_events=[event.model_copy(deep=True) for event in self._events],
                ingested_count=self._ingested_count,
            )

    def scan_once(self, require_stability: bool = False, respect_stop: bool = False) -> WatcherStatus:
        with self._process_lock:
            downloads_dir = resolve_downloads_dir(self._get_settings())
            try:
                is_dir = downloads_dir.is_dir()
            except OSError:
                is_dir = False
            if not is_dir:
                return self.get_status()
            with self._lock:
                if self._baseline_dir != "" and self._baseline_dir != _path_key(downloads_dir):
                    self._capture_baseline(downloads_dir)
            try:
                entries = sorted(downloads_dir.iterdir(), key=lambda entry: entry.name.lower())
            except OSError:
                return self.get_status()
            for entry in entries:
                if respect_stop and self._stop_requested():
                    break
                self._consider(entry, require_stability)
        return self.get_status()

    def _poll_loop(self) -> None:
        while not self._stop_requested():
            try:
                self.scan_once(require_stability=True, respect_stop=True)
            except Exception:
                pass
            if self._stop_event.wait(self._poll_interval_sec):
                break

    def _stop_requested(self) -> bool:
        return self._stop_event.is_set()

    def _consider(self, path: Path, require_stability: bool) -> None:
        name = path.name
        try:
            if name.startswith(".") or not path.is_file():
                return
        except OSError:
            return
        if not _is_supported(name):
            return
        try:
            stat = path.stat()
        except OSError:
            return
        stat_sig = (int(stat.st_size), int(stat.st_mtime_ns))
        if stat_sig[0] == 0:
            return
        key = _path_key(path)
        with self._lock:
            if self._seen_files.get(key) == stat_sig:
                return
        if require_stability:
            with self._lock:
                pending = self._pending_stability.get(key)
                if pending != stat_sig:
                    self._pending_stability[key] = stat_sig
                    return
                self._pending_stability.pop(key, None)
        self._process_candidate(path, stat_sig)

    def _capture_baseline(self, downloads_dir: Path) -> None:
        with self._lock:
            self._seen_files = {}
            self._pending_stability = {}
            self._baseline_dir = _path_key(downloads_dir)
        try:
            entries = list(downloads_dir.iterdir())
        except OSError:
            return
        for entry in entries:
            if entry.name.startswith(".") or not _is_supported(entry.name):
                continue
            try:
                if not entry.is_file():
                    continue
                stat = entry.stat()
            except OSError:
                continue
            with self._lock:
                self._seen_files[_path_key(entry)] = (int(stat.st_size), int(stat.st_mtime_ns))

    def _prune_hints(self, now: datetime) -> None:
        kept: list[WatcherHintRecord] = []
        for hint in self._hints:
            expires = _parse_iso(hint.expires_at)
            if expires is not None and expires <= now:
                continue
            kept.append(hint)
        self._hints = kept

    def _consume_hint(self, hint: WatcherHintRecord) -> None:
        with self._lock:
            self._hints = [item for item in self._hints if item.hint_id != hint.hint_id]

    def _mark_seen(self, path: Path, stat_sig: tuple[int, int]) -> None:
        with self._lock:
            key = _path_key(path)
            self._seen_files[key] = stat_sig
            self._pending_stability.pop(key, None)

    def _record_event(
        self,
        path: Path,
        status: str,
        match_reason: str,
        message: str,
        ugc_id: int | None = None,
        display_name: str = "",
        project_name: str = "",
        vault_item_id: str | None = None,
    ) -> WatcherEvent:
        event = WatcherEvent(
            event_id=uuid.uuid4().hex[:10],
            timestamp=_iso(_now_utc()),
            filename=path.name,
            status=status,
            ugc_id=ugc_id,
            display_name=display_name or "",
            project_name=project_name or "",
            vault_item_id=vault_item_id,
            match_reason=match_reason,
            message=message,
        )
        with self._lock:
            self._events.insert(0, event)
            if len(self._events) > MAX_RECENT_EVENTS:
                del self._events[MAX_RECENT_EVENTS:]
        return event

    def _notify_ingested(self) -> None:
        if self._on_ingested is None:
            return
        try:
            self._on_ingested()
        except Exception:
            return

    def _process_candidate(self, path: Path, stat_sig: tuple[int, int]) -> None:
        if stat_sig[0] > MAX_WATCHER_FILE_BYTES:
            self._mark_seen(path, stat_sig)
            self._record_event(
                path,
                "ignored",
                "too_large",
                f"文件超过 {MAX_WATCHER_FILE_BYTES // (1024 * 1024)} MB 上限，已跳过",
            )
            return
        try:
            data = path.read_bytes()
        except PermissionError:
            with self._lock:
                self._pending_stability.pop(_path_key(path), None)
            return
        except FileNotFoundError:
            return
        except OSError as exc:
            self._mark_seen(path, stat_sig)
            self._record_event(path, "error", "", f"读取文件失败：{type(exc).__name__}: {exc}")
            return
        with self._lock:
            self._prune_hints(_now_utc())
        suffixes = {suffix.lower() for suffix in Path(path.name).suffixes}
        if path.suffix.lower() == ".pak" and not any(suffix in PARTIAL_SUFFIXES for suffix in suffixes - {".pak"}):
            matched, ugc_id, display_name, match_reason = self._match_pak(path)
        else:
            outcome = self._match_zip(path, data)
            if outcome is None:
                self._mark_seen(path, stat_sig)
                self._record_event(
                    path,
                    "error",
                    "invalid_zip",
                    "压缩包已损坏或不是有效的 ZIP 文件，已跳过",
                )
                return
            matched, ugc_id, display_name, match_reason = outcome
        if not matched:
            self._mark_seen(path, stat_sig)
            self._record_event(path, "ignored", "not_inzoi_mod", "未匹配到 inZOI Mod 特征，已跳过")
            return
        try:
            vault = self._get_vault()
            item = vault.ingest_upload(
                path.name,
                data,
                ugc_id=ugc_id,
                display_name=display_name or None,
                auto_deploy=True,
            )
        except (ValueError, OSError) as exc:
            self._mark_seen(path, stat_sig)
            detail = str(exc).strip()
            message = f"导入 Vault 失败：{detail}" if detail else f"导入 Vault 失败：{type(exc).__name__}"
            self._record_event(
                path,
                "error",
                match_reason,
                message,
                ugc_id=ugc_id,
                display_name=display_name,
            )
            return
        except Exception as exc:
            self._mark_seen(path, stat_sig)
            self._record_event(
                path,
                "error",
                match_reason,
                f"导入 Vault 失败：{type(exc).__name__}",
                ugc_id=ugc_id,
                display_name=display_name,
            )
            return
        self._mark_seen(path, stat_sig)
        with self._lock:
            self._ingested_count += 1
        label = item.display_name or item.project_name
        self._record_event(
            path,
            "ingested",
            match_reason,
            f"已自动导入 Vault：{label}",
            ugc_id=item.ugc_id,
            display_name=item.display_name,
            project_name=item.project_name,
            vault_item_id=item.item_id,
        )
        self._notify_ingested()

    def _match_pak(self, path: Path) -> tuple[bool, int | None, str, str]:
        with self._lock:
            hints = list(self._hints)
            cf_mods = self._get_cf_mods()
        hint = self._match_hint_by_name(path, hints)
        if hint is not None:
            self._consume_hint(hint)
            return True, hint.ugc_id, hint.display_name, "hint_match"
        lowered = path.name.lower()
        for meta in cf_mods:
            filename = (meta.latest_file_name or "").strip()
            if filename and filename.lower() == lowered:
                return True, meta.ugc_id, meta.name, "cf_filename"
        candidate_id = _leading_ugc_id(path.name)
        if candidate_id is not None:
            for meta in cf_mods:
                if meta.ugc_id == candidate_id:
                    return True, meta.ugc_id, meta.name, "ugc_id_filename"
            mods = self._safe_snapshot_mods()
            mod = mods.get(candidate_id)
            if mod is not None:
                return True, candidate_id, mod.name, "ugc_id_filename"
        return True, None, _stem(path.name), "pak_file"

    def _match_zip(self, path: Path, data: bytes) -> tuple[bool, int | None, str, str] | None:
        try:
            probe = self._probe_zip(data)
        except zipfile.BadZipFile:
            return None
        with self._lock:
            hints = list(self._hints)
            cf_mods = self._get_cf_mods()
        mods = self._safe_snapshot_mods()
        hint = self._match_hint_by_name(path, hints, probe.dirs)
        if hint is not None:
            self._consume_hint(hint)
            return True, hint.ugc_id, hint.display_name, "hint_match"
        lowered = path.name.lower()
        for meta in cf_mods:
            filename = (meta.latest_file_name or "").strip()
            if filename and filename.lower() == lowered:
                return True, meta.ugc_id, meta.name, "cf_filename"
        candidate_ids = [value for value in (_leading_ugc_id(path.name), _ugc_id_segment(path.name)) if value is not None]
        for candidate_id in candidate_ids:
            for meta in cf_mods:
                if meta.ugc_id == candidate_id:
                    return True, meta.ugc_id, meta.name, "ugc_id_filename"
            mod = mods.get(candidate_id)
            if mod is not None:
                return True, candidate_id, mod.name, "ugc_id_filename"
        folder_keys = {_name_key(name) for name in probe.dirs}
        for mod in mods.values():
            if not mod.project_name:
                continue
            if _name_key(mod.project_name) in folder_keys:
                return True, mod.ugc_id, mod.name, "project_name"
        has_markers = probe.has_inzoi_marker or probe.has_project_name
        if has_markers:
            if len(hints) == 1:
                only = hints[0]
                self._consume_hint(only)
                return True, only.ugc_id, only.display_name, "single_active_hint"
            return True, None, _stem(path.name), "inzoi_archive"
        return False, None, "", ""

    def _match_hint_by_name(
        self,
        path: Path,
        hints: list[WatcherHintRecord],
        dirs: set[str] | None = None,
    ) -> WatcherHintRecord | None:
        lowered = path.name.lower()
        stem = path.stem.lower()
        folder_keys = {_name_key(name) for name in dirs or ()}
        for hint in hints:
            filename = (hint.filename or "").strip()
            if filename:
                folded_filename = filename.lower()
                if folded_filename == lowered or _stem(folded_filename) == stem:
                    return hint
            project = (hint.project_name or "").strip()
            if project and _name_key(project) in folder_keys:
                return hint
        return None

    def _probe_zip(self, data: bytes) -> _ArchiveProbe:
        probe = _ArchiveProbe()
        with zipfile.ZipFile(BytesIO(data)) as archive:
            members = archive.infolist()
            for member in members:
                name = member.filename.replace("\\", "/")
                parts = [part for part in name.split("/") if part and part != "__MACOSX"]
                if not parts:
                    continue
                probe.dirs.add(parts[0])
                if member.is_dir():
                    continue
                lowered = parts[-1].lower()
                suffix = Path(lowered).suffix
                if suffix in INZOI_ARCHIVE_MARKERS:
                    probe.has_inzoi_marker = True
                if lowered in MANIFEST_NAMES:
                    probe.has_inzoi_marker = True
                if probe.has_project_name or suffix != ".json":
                    continue
                if member.file_size <= 0 or member.file_size > SMALL_JSON_BYTES:
                    continue
                try:
                    with archive.open(member) as stream:
                        chunk = stream.read(SMALL_JSON_BYTES)
                except (zipfile.BadZipFile, OSError, RuntimeError):
                    continue
                if b"ProjectName" not in chunk:
                    continue
                try:
                    payload = json.loads(chunk.decode("utf-8-sig", errors="ignore"))
                except (UnicodeDecodeError, ValueError):
                    continue
                if _contains_project_name(payload):
                    probe.has_project_name = True
        return probe

    def _get_cf_mods(self) -> list:
        try:
            return list(self.db.get_cf_mods().values())
        except Exception:
            return []

    def _safe_snapshot_mods(self) -> dict[int, object]:
        try:
            snapshot = self._get_snapshot()
        except Exception:
            return {}
        result: dict[int, object] = {}
        for mod in getattr(snapshot, "mods", []) or []:
            if mod.ugc_id is not None and mod.ugc_id not in result:
                result[mod.ugc_id] = mod
        return result


def _contains_project_name(payload: object) -> bool:
    if isinstance(payload, dict):
        for key, value in payload.items():
            if isinstance(key, str) and key.casefold() == "projectname" and isinstance(value, str) and value.strip():
                return True
            if _contains_project_name(value):
                return True
        return False
    if isinstance(payload, list):
        return any(_contains_project_name(item) for item in payload)
    return False


__all__ = [
    "DEFAULT_POLL_INTERVAL_SEC",
    "HINT_TTL_MINUTES",
    "INZOI_ARCHIVE_MARKERS",
    "MAX_RECENT_EVENTS",
    "PARTIAL_SUFFIXES",
    "SUPPORTED_SUFFIXES",
    "DownloadsWatcher",
]
