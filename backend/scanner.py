from __future__ import annotations

import json
import os
import re
import stat as stat_module
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TypeVar, Union
from urllib.parse import quote

from backend.config import RuntimePaths, load_settings, resolve_vault_dir
from backend.curseforge import SOURCE_API, SOURCE_NOT_FOUND, SOURCE_RESTRICTED, fallback_url
from backend.db import Database
from backend.models import (
    AppSettings,
    CompatStatus,
    CurseForgeMeta,
    GhostLibraryEntry,
    HealthSummary,
    ModPresence,
    ModRecord,
    PathsStatus,
    PresetHealth,
    PresetRecord,
    SaveModEntry,
    SaveRecord,
    ScanSnapshot,
    VaultItemKind,
    VaultItemRecord,
)

MODSAVE_DIR = "ModSave"
SAVEGAMES_DIR = "SaveGames"
MODINFO_FILENAME = "modinfo.json"
MODINFO_MAX_DEPTH = 3
CANVAS_DIR = "Canvas"
PRESET_META_FILENAME = "meta.json"
APPEARANCES_PREFIX = "MyAppearances"
DEFERRED_PREFIX = "_DeferredMod/MyAppearances"
SITES_PREFIX = "MySites"
TEXTURE_ASSET_PARTS = ("Creations", "MyTextures")
PRINTER3D_ASSET_PARTS = ("AIGenerated", "My3DPrinter")
MODS_DIR = "Mods"
MODDING_DIR = ".modding"
MODSTATE_FILENAME = "modstate.json"
MANAGER_SETTING_FILENAME = "manager_setting.json"
CFCORE_MOD_GROUP = "88849"
TEMP_TOKENS = frozenset({"temp", "tmp"})
TEMP_SUFFIXES = (".temp", ".tmp")
LIBRARY_FILENAME = "library.json"
LIBRARY_LIST_KEYS = ("installedMods", "mods", "items")
CFCORE_PATH_KEYS = ("installPath", "pathOnDisk")
MODSTATE_KEYS = ("bEnable", "LoadOrder")
MODSTATE_ALIASES = {"enabled": "bEnable", "loadOrder": "LoadOrder"}
MODSTATE_IGNORED_KEYS = frozenset({"Mods", "SchemaVersion", "GameVersion", "DateTime"})
GHOST_STATUSES = frozenset({"invalid", "pending"})
GEN3D_PREFIX = "Gen3D-"
IMAGE_EXTENSIONS = frozenset({".jpg", ".png"})
BINARY_SUFFIXES = frozenset({".zip", ".rar", ".7z", ".pak", ".tmp", ".temp"})
DISABLED_PAK_SUFFIX = ".pak.disabled"
ON_DISK_PRESENCES = frozenset(
    {ModPresence.vault_deployed, ModPresence.unmanaged_only, ModPresence.managed_at_risk}
)
THUMBNAIL_PATTERN = re.compile(r"^thumbnail.*\.(?:jpg|png)$", re.IGNORECASE)
INTEGER_PATTERN = re.compile(r"^[+-]?\d+$")

T = TypeVar("T")
Entry = Union[os.DirEntry[str], os.DirEntry[bytes]]


@dataclass(frozen=True)
class PresetSource:
    prefix: str
    category: str
    is_deferred: bool


PRESET_SOURCES: tuple[PresetSource, ...] = (
    PresetSource(prefix=APPEARANCES_PREFIX, category="appearance", is_deferred=False),
    PresetSource(prefix=DEFERRED_PREFIX, category="appearance", is_deferred=True),
    PresetSource(prefix=SITES_PREFIX, category="site", is_deferred=False),
)


@dataclass(frozen=True)
class ModStateEntry:
    enabled: bool
    load_order: int
    validated_game_version: str = ""
    validated_mod_version: str = ""
    validation_error: str = ""
    enable_on_lobby: bool = False


@dataclass(frozen=True)
class LibraryEntry:
    mod_id: int | None
    name: str
    author: str
    status: str
    folder: str


@dataclass(frozen=True)
class SaveModInfo:
    project_name: str
    version: str
    platform: str
    ugc_id: int | None
    friendly_name: str


@dataclass(frozen=True)
class SaveSource:
    save_id: str
    mods: tuple[SaveModInfo, ...]
    save_group_id: str = ""
    last_modified: str = ""
    has_modinfo: bool = True


@dataclass(frozen=True)
class PresetDoc:
    preset_key: str
    preset_id: str
    category: str
    is_deferred: bool
    title: str
    author: str
    has_thumbnail: bool
    mod_ids: tuple[int, ...]
    mod_authors: dict[int, str]
    texture_deps: tuple[str, ...]
    printer3d_deps: tuple[str, ...]


@dataclass(frozen=True)
class DiskModsScan:
    state: dict[str, ModStateEntry] = field(default_factory=dict)
    unmanaged_dirs: dict[str, str] = field(default_factory=dict)
    managed_dirs: dict[int, str] = field(default_factory=dict)
    managed_projects: dict[int, str] = field(default_factory=dict)
    temp_remnants: list[str] = field(default_factory=list)
    unmanaged_paks: dict[str, str] = field(default_factory=dict)
    disabled_paks: dict[str, str] = field(default_factory=dict)
    game_version: str = ""


@dataclass(frozen=True)
class CfCoreLibrary:
    status_by_ugc: dict[int, str] = field(default_factory=dict)
    known_meta: dict[int, tuple[str, str]] = field(default_factory=dict)
    ghost_entries: list[GhostLibraryEntry] = field(default_factory=list)


@dataclass(frozen=True)
class VaultScan:
    items: list[VaultItemRecord]


@dataclass(frozen=True)
class ModIdentity:
    name: str
    author: str
    cf_url: str | None
    allow_mod_distribution: bool | None
    latest_file_name: str | None
    thumbnail_url: str | None
    cf_dependencies: list[int]
    download_url: str | None = None


@dataclass
class ModAggregate:
    key: str
    ugc_id: int | None = None
    project_names: list[str] = field(default_factory=list)
    friendly_names: list[str] = field(default_factory=list)
    versions: list[str] = field(default_factory=list)
    preset_authors: list[str] = field(default_factory=list)
    vault_item_id: str | None = None
    vault_project_name: str | None = None
    vault_enabled: bool | None = None
    vault_load_order: int | None = None
    save_refs: list[str] = field(default_factory=list)
    preset_refs: list[str] = field(default_factory=list)
    kind: VaultItemKind = VaultItemKind.mod_dir


def now_timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _as_dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list:
    return value if isinstance(value, list) else []


def _as_str(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    return ""


def _as_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if value.is_integer() else None
    if isinstance(value, str) and INTEGER_PATTERN.match(value.strip()):
        return int(value.strip())
    return None


def _as_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return bool(value)
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"true", "1", "yes"}:
            return True
        if lowered in {"false", "0", "no"}:
            return False
    return default


def _pick(raw: dict, *keys: str) -> Any:
    for key in keys:
        value = raw.get(key)
        if value is not None:
            return value
    return None


def _pick_text(raw: dict, *keys: str) -> str:
    for key in keys:
        text = _as_str(raw.get(key))
        if text:
            return text
    return ""


def _add_unique(items: list[T], value: T) -> None:
    if value not in items:
        items.append(value)


def _file_key(name: str) -> str:
    return name.strip().upper()


def is_autosave_id(save_id: str) -> bool:
    return "_AutoSave" in save_id or "autosave" in save_id.lower()


def is_temp_name(name: str) -> bool:
    lowered = name.strip().lower()
    if not lowered:
        return False
    if lowered.endswith(TEMP_SUFFIXES):
        return True
    return lowered.strip(".") in TEMP_TOKENS


def _is_visible(info: os.stat_result) -> bool:
    hidden_flag = getattr(stat_module, "FILE_ATTRIBUTE_HIDDEN", 0)
    return not bool(getattr(info, "st_file_attributes", 0) & hidden_flag)


def _entry_visible(entry: Entry) -> bool:
    try:
        if _is_visible(entry.stat(follow_symlinks=False)):
            return True
        return entry.is_dir(follow_symlinks=False) and os.path.islink(entry.path)
    except OSError:
        return False


def gather_entries(
    roots: Iterable[Path],
    predicate: Callable[[Entry], bool],
    on_error: Callable[[Path, OSError], None] | None = None,
) -> list[Path]:
    found: list[Path] = []
    visited: set[str] = set()
    pending = [Path(root) for root in roots]
    while pending:
        current = pending.pop()
        marker = os.path.normcase(os.path.realpath(current))
        if marker in visited:
            continue
        visited.add(marker)
        try:
            with os.scandir(current) as stream:
                entries = list(stream)
        except OSError as exc:
            if on_error is not None:
                on_error(current, exc)
            continue
        for entry in entries:
            try:
                if predicate(entry):
                    found.append(Path(entry.path))
            except (OSError, ValueError):
                continue
        for entry in entries:
            try:
                nested = entry.is_dir(follow_symlinks=False) and _entry_visible(entry)
            except OSError:
                nested = False
            if nested:
                pending.append(Path(entry.path))
    return found


def list_dir_entries(root: Path) -> list[Path]:
    try:
        with os.scandir(root) as stream:
            return [Path(entry.path) for entry in stream]
    except OSError:
        return []


def list_file_entries(root: Path) -> list[Path]:
    files: list[Path] = []
    for path in list_dir_entries(root):
        try:
            if path.suffix and path.is_file():
                if os.path.islink(path) or _is_visible(path.stat(follow_symlinks=False)):
                    files.append(path)
        except OSError:
            continue
    return sorted(files, key=lambda item: item.name.lower())


def list_subdirectories(root: Path) -> list[Path]:
    dirs: list[Path] = []
    for path in sorted(list_dir_entries(root), key=lambda item: item.name.lower()):
        try:
            if path.is_dir() and (_is_visible(path.stat(follow_symlinks=False)) or os.path.islink(path)):
                dirs.append(path)
        except OSError:
            continue
    return dirs


def read_json_file(path: Path) -> Any:
    try:
        if not path.is_file():
            return None
        text = path.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeDecodeError):
        return None
    if not text.strip():
        return None
    try:
        return json.loads(text)
    except (json.JSONDecodeError, RecursionError):
        return None


def read_json_object(path: Path) -> dict:
    return _as_dict(read_json_file(path))


def dir_exists(path: Path) -> bool:
    try:
        return path.is_dir()
    except (OSError, ValueError):
        return False


def path_exists(path: Path) -> bool:
    try:
        return path.exists()
    except (OSError, ValueError):
        return False


def is_relative_to(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
    except ValueError:
        return False
    return True


def safe_resolve(path: Path) -> Path | None:
    try:
        return path.resolve()
    except (OSError, RuntimeError, ValueError):
        return None


def safe_name(part: str) -> bool:
    return bool(part) and part not in {".", ".."} and not any(sep in part for sep in ("\\", "/", ":"))


def preset_key_parts(preset_key: str) -> list[str] | None:
    text = preset_key.strip() if isinstance(preset_key, str) else ""
    if not text or text.startswith(("/", "\\")) or ".." in text:
        return None
    parts = [part for part in text.replace("\\", "/").split("/") if part]
    if not parts or not all(safe_name(part) for part in parts):
        return None
    return parts


def locate_preset(preset_key: str) -> tuple[PresetSource, list[str], str] | None:
    parts = preset_key_parts(preset_key)
    if parts is None:
        return None
    for source in PRESET_SOURCES:
        prefix_parts = source.prefix.split("/")
        depth = len(prefix_parts)
        if len(parts) != depth + 1 or parts[:depth] != prefix_parts:
            continue
        directory = parts[depth]
        if directory.lower() == PRESET_META_FILENAME:
            return None
        return source, prefix_parts, directory
    return None


def resolve_preset_dir(inzoi_docs: Path, preset_key: str) -> Path | None:
    located = locate_preset(preset_key)
    if located is None:
        return None
    canvas = inzoi_docs / CANVAS_DIR
    canvas_real = safe_resolve(canvas)
    if canvas_real is None:
        return None
    _, prefix_parts, directory = located
    candidate = safe_resolve(canvas.joinpath(*prefix_parts, directory))
    if candidate is None or not is_relative_to(candidate, canvas_real):
        return None
    return candidate


def select_thumbnail(meta: dict, directory: Path) -> Path | None:
    for item in _as_list(meta.get("ThumbnailFiles")):
        filename = _as_str(_as_dict(item).get("filename"))
        if not safe_name(filename):
            continue
        candidate = directory / filename
        if candidate.suffix.lower() in IMAGE_EXTENSIONS and path_exists(candidate):
            return candidate
    if not dir_exists(directory):
        return None
    images = [path for path in list_file_entries(directory) if path.suffix.lower() in IMAGE_EXTENSIONS]
    for path in images:
        if THUMBNAIL_PATTERN.match(path.name):
            return path
    return images[0] if images else None


def resolve_preset_thumbnail(inzoi_docs: Path, preset_key: str) -> Path | None:
    directory = resolve_preset_dir(inzoi_docs, preset_key)
    if directory is None or not dir_exists(directory):
        return None
    return select_thumbnail(read_json_object(directory / PRESET_META_FILENAME), directory)


def preset_thumbnail_url(preset_key: str) -> str:
    return f"/api/presets/{quote(preset_key, safe='')}/thumbnail"


def parse_save_mod(raw: Any) -> SaveModInfo | None:
    if not isinstance(raw, dict):
        return None
    project_name = _as_str(_pick(raw, "ProjectName", "projectName"))
    friendly_name = _as_str(_pick(raw, "FriendlyName", "friendlyName"))
    if not project_name and not friendly_name:
        return None
    return SaveModInfo(
        project_name=project_name or friendly_name,
        version=_as_str(_pick(raw, "Version", "version")),
        platform=_as_str(_pick(raw, "Platform", "platform")),
        ugc_id=_as_int(_pick(raw, "PlatformId", "platformId")),
        friendly_name=friendly_name or project_name,
    )


def parse_save_mods(payload: Any) -> list[SaveModInfo]:
    if isinstance(payload, dict):
        entries = _as_list(_pick(payload, "ModInfo", "modInfo", "mods"))
    else:
        entries = _as_list(payload)
    parsed: list[SaveModInfo] = []
    for raw in entries:
        mod = parse_save_mod(raw)
        if mod is not None:
            _add_unique(parsed, mod)
    return parsed


def discover_modinfo_files(modsave_root: Path) -> list[Path]:
    if not dir_exists(modsave_root):
        return []

    def is_modinfo(entry: Entry) -> bool:
        if entry.name.lower() != MODINFO_FILENAME:
            return False
        relative = Path(entry.path).relative_to(modsave_root)
        return entry.is_file(follow_symlinks=False) and 1 <= len(relative.parts) <= MODINFO_MAX_DEPTH

    return sorted(gather_entries([modsave_root], is_modinfo), key=lambda path: path.as_posix().lower())


def choose_main_save_id(save_ids: list[str], configured: str) -> str | None:
    if not save_ids:
        return None
    wanted = configured.strip() if isinstance(configured, str) else ""
    if wanted and wanted in save_ids:
        return wanted
    manual = sorted((save_id for save_id in save_ids if not is_autosave_id(save_id)), reverse=True)
    if manual:
        return manual[0]
    return sorted(save_ids, reverse=True)[0]


def derive_save_group_id(save_id: str) -> str:
    group_id = re.sub(r"_AutoSave_\d+$", "", save_id, flags=re.IGNORECASE)
    return group_id or save_id


def _iso_mtime(path: Path) -> str:
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return ""
    try:
        return datetime.fromtimestamp(mtime, tz=UTC).isoformat(timespec="seconds")
    except (OSError, OverflowError, ValueError):
        return ""


def _max_timestamp(current: str, candidate: str) -> str:
    if not candidate:
        return current
    if not current:
        return candidate
    return max(current, candidate)


def scan_saves(inzoi_docs: Path, configured_main: str) -> tuple[list[SaveSource], str | None]:
    grouped: dict[str, list[SaveModInfo]] = {}
    group_map: dict[str, str] = {}
    has_modinfo_map: dict[str, bool] = {}
    mtime_map: dict[str, str] = {}

    modsave_root = inzoi_docs / MODSAVE_DIR
    for modinfo in discover_modinfo_files(modsave_root):
        slot_id = modinfo.parent.name
        parent = modinfo.parent.parent
        group_id = parent.name if parent != modsave_root else derive_save_group_id(slot_id)
        bucket = grouped.setdefault(slot_id, [])
        for mod in parse_save_mods(read_json_file(modinfo)):
            _add_unique(bucket, mod)
        group_map[slot_id] = group_id
        has_modinfo_map[slot_id] = True
        mtime_map[slot_id] = _max_timestamp(mtime_map.get(slot_id, ""), _iso_mtime(modinfo))

    savegames_root = inzoi_docs / SAVEGAMES_DIR
    if dir_exists(savegames_root):
        for group_dir in list_subdirectories(savegames_root):
            group_id = group_dir.name
            discovered: dict[str, str] = {}
            try:
                entries = sorted(group_dir.iterdir(), key=lambda item: item.name.lower())
            except OSError:
                entries = []
            for entry in entries:
                try:
                    if entry.is_file() and entry.suffix.lower() == ".usvx":
                        discovered[entry.stem] = _iso_mtime(entry)
                    elif entry.is_dir() and entry.name.lower().startswith(group_id.lower()):
                        discovered[entry.name] = _iso_mtime(entry)
                except OSError:
                    continue
            if not discovered:
                # 全新的或结构异常的存档组：仍以分组名注册一个可直接选择的档位。
                # 但若该分组在 ModSave/ 下已有档位（例如 SaveGames 中尚未真正保存），
                # 则只以分组身份存在，不额外凭空造出一个复制档位。
                if any(group_map.get(existing) == group_id for existing in grouped):
                    continue
                discovered[group_id] = _iso_mtime(group_dir)
            for slot_id, timestamp in discovered.items():
                grouped.setdefault(slot_id, [])
                group_map[slot_id] = group_id
                if slot_id not in has_modinfo_map:
                    has_modinfo_map[slot_id] = False
                mtime_map[slot_id] = _max_timestamp(mtime_map.get(slot_id, ""), timestamp)

    main_save_id = choose_main_save_id(sorted(grouped), configured_main)
    saves = [
        SaveSource(
            save_id=save_id,
            mods=tuple(mods),
            save_group_id=group_map.get(save_id, derive_save_group_id(save_id)),
            last_modified=mtime_map.get(save_id, ""),
            has_modinfo=has_modinfo_map.get(save_id, True),
        )
        for save_id, mods in sorted(grouped.items())
    ]
    return saves, main_save_id


def parse_preset_mods(meta: dict) -> tuple[list[int], dict[int, str]]:
    mod_ids: list[int] = []
    authors: dict[int, str] = {}
    for field_name in ("ModInformation", "CloModInformation"):
        for item in _as_list(meta.get(field_name)):
            entry = _as_dict(item)
            ugc_id = _as_int(entry.get("ugc_id"))
            if ugc_id is None:
                continue
            _add_unique(mod_ids, ugc_id)
            author = _pick_text(entry, "author", "Author")
            if author and ugc_id not in authors:
                authors[ugc_id] = author
    return mod_ids, authors


def parse_preset_dependencies(meta: dict) -> tuple[list[str], list[str]]:
    texture_deps: list[str] = []
    printer3d_deps: list[str] = []
    for item in _as_list(meta.get("Dependencies")):
        dependency = _as_str(item)
        if not dependency:
            continue
        if dependency.startswith(GEN3D_PREFIX):
            _add_unique(printer3d_deps, dependency[len(GEN3D_PREFIX) :].strip())
        else:
            _add_unique(texture_deps, dependency)
    return texture_deps, printer3d_deps


def parse_preset_doc(preset_key: str, directory: Path, source: PresetSource, meta: dict) -> PresetDoc:
    mod_ids, mod_authors = parse_preset_mods(meta)
    texture_deps, printer3d_deps = parse_preset_dependencies(meta)
    return PresetDoc(
        preset_key=preset_key,
        preset_id=directory.name,
        category=source.category,
        is_deferred=source.is_deferred,
        title=_pick_text(meta, "Title", "title") or directory.name,
        author=_pick_text(meta, "Author", "author"),
        has_thumbnail=select_thumbnail(meta, directory) is not None,
        mod_ids=tuple(mod_ids),
        mod_authors=mod_authors,
        texture_deps=tuple(texture_deps),
        printer3d_deps=tuple(printer3d_deps),
    )


def scan_presets(inzoi_docs: Path) -> list[PresetDoc]:
    presets: list[PresetDoc] = []
    for source in PRESET_SOURCES:
        root = (inzoi_docs / CANVAS_DIR).joinpath(*source.prefix.split("/"))
        for directory in list_subdirectories(root):
            meta_path = directory / PRESET_META_FILENAME
            if not path_exists(meta_path):
                continue
            preset_key = f"{source.prefix}/{directory.name}"
            if resolve_preset_dir(inzoi_docs, preset_key) != safe_resolve(directory):
                continue
            presets.append(parse_preset_doc(preset_key, directory, source, read_json_object(meta_path)))
    return presets


def collect_asset_keys(root: Path, skip: Iterable[Path]) -> set[str]:
    skip_set = set(skip)
    keys: set[str] = set()
    visited: set[str] = set()

    def add_tree(base: Path) -> None:
        def accept(entry: Entry) -> bool:
            return True

        for path in (base, *gather_entries([base], accept)):
            keys.add(_file_key(path.name))
            if path.suffix:
                keys.add(_file_key(path.stem))

    def walk(directory: Path, depth: int) -> None:
        marker = os.path.normcase(os.path.realpath(directory))
        if marker in visited:
            return
        visited.add(marker)
        if depth == 0:
            for path in list_file_entries(directory):
                keys.add(_file_key(path.name))
                if path.suffix:
                    keys.add(_file_key(path.stem))
        for path in list_subdirectories(directory):
            if path in skip_set:
                continue
            if depth == 0:
                add_tree(path)
            walk(path, depth + 1)

    if dir_exists(root):
        walk(root, 0)
    return {key for key in keys if key}


def scan_local_assets(inzoi_docs: Path, preset_keys: Iterable[str]) -> tuple[set[str], set[str]]:
    skip = [directory for key in preset_keys if (directory := resolve_preset_dir(inzoi_docs, key)) is not None]
    textures = collect_asset_keys(inzoi_docs.joinpath(*TEXTURE_ASSET_PARTS), skip)
    printer3d = collect_asset_keys(inzoi_docs.joinpath(*PRINTER3D_ASSET_PARTS), skip)
    return textures, printer3d


def parse_modstate_document(payload: Any) -> tuple[str, dict[str, ModStateEntry]]:
    if not isinstance(payload, dict):
        return "", {}
    game_version = _pick_text(payload, "GameVersion", "gameVersion")
    raw_mods = payload.get("Mods")
    entries = raw_mods if isinstance(raw_mods, dict) else payload
    state: dict[str, ModStateEntry] = {}
    for name, raw in entries.items():
        if not isinstance(name, str) or name in MODSTATE_IGNORED_KEYS or not isinstance(raw, dict):
            continue
        canonical = {MODSTATE_ALIASES.get(key, key): value for key, value in raw.items()}
        if not any(key in canonical for key in MODSTATE_KEYS):
            continue
        state[name] = ModStateEntry(
            enabled=_as_bool(_pick(canonical, "bEnable")),
            load_order=_as_int(_pick(canonical, "LoadOrder")) or 0,
            validated_game_version=_pick_text(canonical, "ValidatedGameVersion", "validatedGameVersion"),
            validated_mod_version=_pick_text(canonical, "ValidatedModVersion", "validatedModVersion"),
            validation_error=_pick_text(canonical, "ValidationError", "validationError"),
            enable_on_lobby=_as_bool(_pick(canonical, "bEnableOnLobby", "enableOnLobby")),
        )
    return game_version, state


def parse_modstate(payload: Any) -> dict[str, ModStateEntry]:
    return parse_modstate_document(payload)[1]


def compute_compat_status(game_version: str, state_entry: ModStateEntry | None) -> CompatStatus:
    if state_entry is None:
        return CompatStatus.unknown
    if state_entry.validation_error:
        return CompatStatus.validation_error
    if game_version and state_entry.validated_game_version:
        return CompatStatus.ok if state_entry.validated_game_version == game_version else CompatStatus.game_mismatch
    return CompatStatus.unknown


def find_project_name(directory: Path, depth: int = 2) -> str | None:
    for path in list_file_entries(directory):
        if path.suffix.lower() in BINARY_SUFFIXES:
            continue
        try:
            if path.stat().st_size > 4 * 1024 * 1024:
                continue
            with path.open("r", encoding="utf-8", errors="replace") as stream:
                head = stream.read(65536)
        except OSError:
            continue
        if "ProjectName" in head:
            return path.stem
    if depth > 0:
        for sub in list_subdirectories(directory):
            found = find_project_name(sub, depth - 1)
            if found is not None:
                return found
    return None


def parse_managed_dir_name(name: str) -> tuple[int | None, str | None]:
    prefix, separator, rest = name.partition("_")
    mod_id = _as_int(prefix)
    project = rest.strip() if separator and rest.strip() else None
    if mod_id is None:
        project = project or prefix.strip() or None
    return mod_id, project


def scan_managed_group(group_root: Path, mods_root: Path) -> tuple[dict[int, str], dict[int, str], list[str]]:
    managed_dirs: dict[int, str] = {}
    managed_projects: dict[int, str] = {}
    temp_remnants: list[str] = []
    for child in sorted(list_dir_entries(group_root), key=lambda item: item.name.lower()):
        if is_temp_name(child.name):
            temp_remnants.append(child.relative_to(mods_root).as_posix())
            continue
        if not dir_exists(child):
            continue
        mod_id, project = parse_managed_dir_name(child.name)
        if mod_id is None:
            continue
        managed_dirs[mod_id] = str(child)
        project_name = project or find_project_name(child)
        if project_name:
            managed_projects[mod_id] = project_name
    return managed_dirs, managed_projects, temp_remnants


def scan_disk_mods(mods_root: Path, paks_mods_dir: Path) -> DiskModsScan:
    temp_remnants: list[str] = []
    unmanaged_dirs: dict[str, str] = {}
    for child in sorted(list_dir_entries(mods_root), key=lambda item: item.name.lower()):
        if child.name in {MODDING_DIR, CFCORE_MOD_GROUP} or child.name.lower() == MANAGER_SETTING_FILENAME:
            continue
        if is_temp_name(child.name):
            temp_remnants.append(child.name)
            continue
        if child.name.startswith("."):
            continue
        if dir_exists(child):
            unmanaged_dirs[child.name] = str(child)
    group_root = mods_root / CFCORE_MOD_GROUP
    if dir_exists(group_root):
        managed_dirs, managed_projects, group_temps = scan_managed_group(group_root, mods_root)
    else:
        managed_dirs, managed_projects, group_temps = {}, {}, []
    unmanaged_paks: dict[str, str] = {}
    disabled_paks: dict[str, str] = {}
    for pak in list_file_entries(paks_mods_dir):
        if pak.suffix.lower() == ".pak":
            unmanaged_paks.setdefault(pak.stem, str(pak))
    for pak in list_file_entries(paks_mods_dir):
        if not pak.name.lower().endswith(DISABLED_PAK_SUFFIX):
            continue
        stem = pak.name[: -len(DISABLED_PAK_SUFFIX)]
        if stem and stem not in unmanaged_paks:
            disabled_paks.setdefault(stem, str(pak))
    game_version, state = parse_modstate_document(read_json_file(mods_root / MODDING_DIR / MODSTATE_FILENAME))
    return DiskModsScan(
        state=state,
        unmanaged_dirs=unmanaged_dirs,
        managed_dirs=managed_dirs,
        managed_projects=managed_projects,
        temp_remnants=temp_remnants + group_temps,
        unmanaged_paks=unmanaged_paks,
        disabled_paks=disabled_paks,
        game_version=game_version,
    )


def library_entries(payload: Any) -> list:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in LIBRARY_LIST_KEYS:
            value = payload.get(key)
            if isinstance(value, list):
                return value
    return []


def first_author_name(raw: dict) -> str:
    for author in _as_list(raw.get("authors")):
        name = _as_str(_as_dict(author).get("name"))
        if name:
            return name
    return _pick_text(raw, "author", "authorName")


def folder_basename(value: str) -> str:
    return Path(value.replace("\\", "/")).name if value else ""


def parse_library_entry(raw: Any) -> LibraryEntry | None:
    if not isinstance(raw, dict):
        return None
    details = _as_dict(raw.get("details"))
    installed_file = _as_dict(_pick(raw, "installedFile", "latestUpdatedFile", "latestFile"))
    mod_id = _as_int(_pick(details, "iD", "id", "modId"))
    if mod_id is None:
        mod_id = _as_int(_pick(raw, "modId", "modID", "iD", "id"))
    path_hint = _pick_text(raw, *CFCORE_PATH_KEYS)
    if mod_id is None and path_hint:
        mod_id = _as_int(folder_basename(path_hint).partition("_")[0])
    folder = _pick_text(installed_file, "fileName") or folder_basename(path_hint)
    name = _pick_text(details, "name", "title") or _pick_text(installed_file, "name", "title")
    name = name or _pick_text(raw, "name", "title") or (f"CurseForge Mod #{mod_id}" if mod_id is not None else "")
    if not name:
        return None
    return LibraryEntry(
        mod_id=mod_id,
        name=name,
        author=first_author_name(details) or first_author_name(raw),
        status=_pick_text(raw, "status"),
        folder=folder,
    )


def parse_library(payload: Any) -> CfCoreLibrary:
    status_by_ugc: dict[int, str] = {}
    known_meta: dict[int, tuple[str, str]] = {}
    ghosts: list[GhostLibraryEntry] = []
    for raw in library_entries(payload):
        entry = parse_library_entry(raw)
        if entry is None:
            continue
        if entry.mod_id is not None:
            status_by_ugc[entry.mod_id] = entry.status
            known_meta[entry.mod_id] = (entry.name, entry.author)
        if entry.status.lower() in GHOST_STATUSES:
            ghosts.append(
                GhostLibraryEntry(mod_id=entry.mod_id, name=entry.name, status=entry.status, folder=entry.folder)
            )
    return CfCoreLibrary(status_by_ugc=status_by_ugc, known_meta=known_meta, ghost_entries=ghosts)


def scan_cfcore_library(cfcore_dir: Path) -> CfCoreLibrary:
    return parse_library(read_json_file(cfcore_dir / LIBRARY_FILENAME))


def deploy_target(item: VaultItemRecord, inzoi_docs: Path, paks_mods_dir: Path) -> Path:
    if item.kind == VaultItemKind.pak:
        for name in (f"{item.project_name}.pak", item.source_filename):
            if name and path_exists(paks_mods_dir / name):
                return paks_mods_dir / name
        return paks_mods_dir / f"{item.project_name}.pak"
    return inzoi_docs / MODS_DIR / item.project_name


def resolve_vault_items(
    items: list[VaultItemRecord],
    inzoi_docs: Path,
    paks_mods_dir: Path,
    state: dict[str, ModStateEntry],
    game_version: str = "",
) -> VaultScan:
    resolved: list[VaultItemRecord] = []
    for original in items:
        item = original.model_copy(deep=True)
        target = deploy_target(item, inzoi_docs, paks_mods_dir)
        item.deployed = dir_exists(target) if item.kind == VaultItemKind.mod_dir else path_exists(target)
        item.deploy_path = str(target) if item.deployed else None
        entry = state.get(item.project_name)
        if entry is not None:
            item.enabled = entry.enabled
            item.load_order = entry.load_order
        item.compat_status = compute_compat_status(game_version, entry)
        item.validated_game_version = entry.validated_game_version if entry else ""
        item.validation_error = entry.validation_error if entry else ""
        resolved.append(item)
    return VaultScan(items=resolved)


def ugc_key(ugc_id: int) -> str:
    return f"cf:{ugc_id}"


def local_key(project_name: str) -> str:
    return f"local:{project_name}"


def on_disk(presence: ModPresence) -> bool:
    return presence in ON_DISK_PRESENCES


def is_api_meta(meta: CurseForgeMeta | None) -> bool:
    return meta is not None and meta.source == SOURCE_API


def build_identity(ugc_id: int, agg: ModAggregate, cf_meta: CurseForgeMeta | None, library_meta: tuple[str, str] | None) -> ModIdentity:
    library_name, library_author = library_meta if library_meta is not None else ("", "")
    cf_name = _as_str(cf_meta.name) if cf_meta is not None else ""
    cf_author = _as_str(cf_meta.author) if cf_meta is not None else ""
    friendly = agg.friendly_names[0] if agg.friendly_names else ""
    preset_author = agg.preset_authors[0] if agg.preset_authors else ""
    author = next((value for value in (cf_author, preset_author, library_author) if value), "")
    api = is_api_meta(cf_meta) and cf_meta is not None
    if api and cf_name:
        name = cf_name
        url: str | None = cf_meta.website_url or fallback_url(ugc_id)
    elif friendly:
        name = friendly
        url = cf_meta.website_url if cf_meta is not None and cf_meta.website_url else fallback_url(ugc_id)
    elif library_name:
        name = library_name
        url = cf_meta.website_url if cf_meta is not None and cf_meta.website_url else fallback_url(ugc_id)
    elif cf_name:
        name = cf_name
        url = cf_meta.website_url if cf_meta is not None and cf_meta.website_url else fallback_url(ugc_id)
    else:
        name = f"CurseForge Mod #{ugc_id}"
        url = fallback_url(ugc_id)
    return ModIdentity(
        name=name,
        author=author,
        cf_url=url,
        allow_mod_distribution=cf_meta.allow_mod_distribution if api else None,
        latest_file_name=_as_str(cf_meta.latest_file_name) if cf_meta is not None else None,
        thumbnail_url=cf_meta.thumbnail_url if cf_meta is not None else None,
        cf_dependencies=list(cf_meta.dependencies) if cf_meta is not None else [],
        download_url=cf_meta.download_url if (api and cf_meta.allow_mod_distribution is not False) else None,
    )


def collect_ugc_ids(
    save_sources: Iterable[SaveSource],
    presets: Iterable[PresetDoc],
    vault_items: Iterable[VaultItemRecord],
    disk: DiskModsScan,
) -> list[int]:
    found: list[int] = []
    for save in save_sources:
        for mod in save.mods:
            if mod.ugc_id is not None:
                _add_unique(found, mod.ugc_id)
    for preset in presets:
        for ugc_id in preset.mod_ids:
            _add_unique(found, ugc_id)
    for item in vault_items:
        if item.ugc_id is not None:
            _add_unique(found, item.ugc_id)
    for ugc_id in disk.managed_dirs:
        _add_unique(found, ugc_id)
    return found


def link_names(
    save_sources: Iterable[SaveSource],
    vault_items: Iterable[VaultItemRecord],
    disk: DiskModsScan,
) -> tuple[dict[str, int], dict[int, list[str]]]:
    project_to_ugc: dict[str, int] = {}
    ugc_projects: dict[int, list[str]] = {}

    def link(project_name: str, ugc_id: int) -> None:
        if not project_name:
            return
        project_to_ugc.setdefault(project_name.lower(), ugc_id)
        _add_unique(ugc_projects.setdefault(ugc_id, []), project_name)

    for save in save_sources:
        for mod in save.mods:
            if mod.ugc_id is not None:
                link(mod.project_name, mod.ugc_id)
    for item in vault_items:
        if item.ugc_id is not None:
            link(item.project_name, item.ugc_id)
    for ugc_id, project_name in disk.managed_projects.items():
        link(project_name, ugc_id)
    return project_to_ugc, ugc_projects


def build_aggregates(
    ugc_ids: Iterable[int],
    save_sources: list[SaveSource],
    presets: list[PresetDoc],
    vault_items: list[VaultItemRecord],
    disk: DiskModsScan,
    project_to_ugc: dict[str, int],
    ugc_projects: dict[int, list[str]],
) -> dict[str, ModAggregate]:
    aggregates: dict[str, ModAggregate] = {}

    def remote(ugc_id: int) -> ModAggregate:
        agg = aggregates.get(ugc_key(ugc_id))
        if agg is None:
            agg = ModAggregate(key=ugc_key(ugc_id), ugc_id=ugc_id)
            aggregates[agg.key] = agg
        return agg

    def local(project_name: str) -> ModAggregate:
        agg = aggregates.get(local_key(project_name))
        if agg is None:
            agg = ModAggregate(key=local_key(project_name))
            aggregates[agg.key] = agg
        return agg

    for ugc_id in ugc_ids:
        remote(ugc_id)
    for ugc_id, projects in ugc_projects.items():
        agg = remote(ugc_id)
        agg.project_names.extend(name for name in projects if name not in agg.project_names)
    for save in save_sources:
        for mod in save.mods:
            ugc_id = mod.ugc_id if mod.ugc_id is not None else project_to_ugc.get(mod.project_name.lower())
            if ugc_id is None:
                local(mod.project_name).friendly_names.append(mod.friendly_name)
                continue
            agg = remote(ugc_id)
            _add_unique(agg.friendly_names, mod.friendly_name)
            if mod.version:
                _add_unique(agg.versions, mod.version)
    for preset in presets:
        for ugc_id in preset.mod_ids:
            author = preset.mod_authors.get(ugc_id)
            if author:
                _add_unique(remote(ugc_id).preset_authors, author)
    for item in vault_items:
        if item.ugc_id is not None:
            agg = remote(item.ugc_id)
        elif item.project_name.lower() in project_to_ugc:
            agg = remote(project_to_ugc[item.project_name.lower()])
        else:
            agg = local(item.project_name)
        agg.vault_item_id = item.item_id
        agg.vault_project_name = item.project_name
        agg.vault_enabled = item.enabled
        agg.vault_load_order = item.load_order
        agg.kind = item.kind
        _add_unique(agg.project_names, item.project_name)
    for name in sorted(disk.unmanaged_dirs):
        if name.lower() not in project_to_ugc:
            agg = local(name)
            _add_unique(agg.project_names, name)
    for name in sorted(disk.unmanaged_paks):
        agg = local(name) if name.lower() not in project_to_ugc else aggregates[ugc_key(project_to_ugc[name.lower()])]
        _add_unique(agg.project_names, name)
        agg.kind = VaultItemKind.pak
    for name in sorted(disk.disabled_paks):
        agg = local(name) if name.lower() not in project_to_ugc else aggregates[ugc_key(project_to_ugc[name.lower()])]
        _add_unique(agg.project_names, name)
        agg.kind = VaultItemKind.pak
    for agg in aggregates.values():
        managed_name = disk.managed_projects.get(agg.ugc_id or -1)
        if managed_name:
            _add_unique(agg.project_names, managed_name)
    return aggregates


def key_for(project_name: str, ugc_id: int | None, project_to_ugc: dict[str, int]) -> str:
    resolved = ugc_id if ugc_id is not None else project_to_ugc.get(project_name.lower())
    return ugc_key(resolved) if resolved is not None else local_key(project_name)


def compute_presence(
    in_vault: bool,
    is_deployed: bool,
    is_unmanaged: bool,
    is_managed: bool,
) -> ModPresence:
    if in_vault:
        return ModPresence.vault_deployed if is_deployed else ModPresence.vault_only
    if is_unmanaged:
        return ModPresence.unmanaged_only
    if is_managed:
        return ModPresence.managed_at_risk
    return ModPresence.missing


def compute_disk_state(
    aggregates: dict[str, ModAggregate],
    vault_items: list[VaultItemRecord],
    disk: DiskModsScan,
) -> tuple[dict[str, ModPresence], dict[str, str | None]]:
    deployed = {item.project_name.lower(): item for item in vault_items if item.deployed}
    unmanaged = {name.lower(): path for name, path in disk.unmanaged_dirs.items()}
    unmanaged.update({name.lower(): path for name, path in disk.unmanaged_paks.items()})
    for name, path in disk.disabled_paks.items():
        unmanaged.setdefault(name.lower(), path)
    presences: dict[str, ModPresence] = {}
    paths: dict[str, str | None] = {}
    for agg in aggregates.values():
        names = [name.lower() for name in agg.project_names]
        if agg.vault_item_id is None:
            hit = next((deployed[name] for name in names if name in deployed), None)
            if hit is not None:
                agg.vault_item_id = hit.item_id
                agg.vault_project_name = hit.project_name
                agg.vault_enabled = hit.enabled
                agg.vault_load_order = hit.load_order
        in_vault = agg.vault_item_id is not None
        is_deployed = in_vault and any(name in deployed for name in names)
        is_unmanaged = any(name in unmanaged for name in names)
        is_managed = agg.ugc_id is not None and agg.ugc_id in disk.managed_dirs
        presence = compute_presence(in_vault, is_deployed, is_unmanaged, is_managed)
        presences[agg.key] = presence
        path: str | None = None
        if agg.ugc_id is not None:
            path = disk.managed_dirs.get(agg.ugc_id)
        for name in names:
            if path is None:
                item = deployed.get(name)
                path = item.deploy_path if item is not None else unmanaged.get(name)
        paths[agg.key] = path
    return presences, paths


def assign_references(
    aggregates: dict[str, ModAggregate],
    save_sources: list[SaveSource],
    presets: list[PresetDoc],
    project_to_ugc: dict[str, int],
) -> None:
    for save in save_sources:
        seen: list[str] = []
        for mod in save.mods:
            key = key_for(mod.project_name, mod.ugc_id, project_to_ugc)
            if key in aggregates and key not in seen:
                seen.append(key)
                _add_unique(aggregates[key].save_refs, save.save_id)
    for preset in presets:
        for ugc_id in preset.mod_ids:
            agg = aggregates.get(ugc_key(ugc_id))
            if agg is not None:
                _add_unique(agg.preset_refs, preset.preset_key)


def resolve_project_name(agg: ModAggregate) -> str | None:
    if agg.vault_project_name:
        return agg.vault_project_name
    return agg.project_names[0] if agg.project_names else None


def save_mod_entry(
    mod: SaveModInfo,
    aggregates: dict[str, ModAggregate],
    project_to_ugc: dict[str, int],
    disk: DiskModsScan,
    identities: dict[int, ModIdentity],
    presences: dict[str, ModPresence],
) -> SaveModEntry:
    key = key_for(mod.project_name, mod.ugc_id, project_to_ugc)
    agg = aggregates.get(key)
    ugc_id = agg.ugc_id if agg is not None else mod.ugc_id
    project_name = resolve_project_name(agg) if agg is not None else None
    project_name = project_name or mod.project_name
    state_entry = disk.state.get(project_name) or disk.state.get(mod.project_name)
    identity = identities.get(ugc_id) if ugc_id is not None else None
    return SaveModEntry(
        key=key,
        ugc_id=ugc_id,
        project_name=project_name,
        friendly_name=identity.name if identity is not None else mod.friendly_name,
        version=mod.version,
        presence=presences.get(key, ModPresence.missing),
        enabled=state_entry.enabled if state_entry is not None else False,
        load_order=state_entry.load_order if state_entry is not None else 0,
        cf_url=identity.cf_url if identity is not None else None,
        compat_status=compute_compat_status(disk.game_version, state_entry),
        validated_game_version=state_entry.validated_game_version if state_entry else "",
        validation_error=state_entry.validation_error if state_entry else "",
    )


def build_save_records(
    saves: list[SaveSource],
    main_save_id: str | None,
    aggregates: dict[str, ModAggregate],
    project_to_ugc: dict[str, int],
    disk: DiskModsScan,
    identities: dict[int, ModIdentity],
    presences: dict[str, ModPresence],
) -> list[SaveRecord]:
    records: list[SaveRecord] = []
    for save in saves:
        entries = [
            save_mod_entry(mod, aggregates, project_to_ugc, disk, identities, presences) for mod in save.mods
        ]
        installed = sum(1 for entry in entries if on_disk(entry.presence))
        records.append(
            SaveRecord(
                save_id=save.save_id,
                save_group_id=save.save_group_id,
                last_modified=save.last_modified,
                has_modinfo=save.has_modinfo,
                is_autosave=is_autosave_id(save.save_id),
                is_main=save.save_id == main_save_id,
                mod_count=len(entries),
                installed_count=installed,
                missing_count=len(entries) - installed,
                mods=entries,
            )
        )
    return records


def compute_preset_health(
    is_deferred: bool,
    missing_mod_ids: list[int],
    missing_textures: list[str],
    missing_3d: list[str],
) -> PresetHealth:
    if is_deferred:
        return PresetHealth.deferred
    if missing_mod_ids:
        return PresetHealth.missing_mods
    if missing_textures or missing_3d:
        return PresetHealth.missing_assets
    return PresetHealth.complete


def missing_assets(deps: Iterable[str], known: set[str]) -> list[str]:
    missing: list[str] = []
    for dep in deps:
        if _file_key(dep) not in known:
            missing.append(dep)
    return missing


def build_presets(
    presets: list[PresetDoc],
    presences: dict[str, ModPresence],
    textures: set[str],
    printer3d: set[str],
    canvas_meta: dict[str, tuple[str, int]],
    cf_cache: dict[int, CurseForgeMeta],
) -> list[PresetRecord]:
    records: list[PresetRecord] = []
    active_ids = {(preset.category, preset.preset_id.casefold()) for preset in presets if not preset.is_deferred}
    for preset in presets:
        author_name, cached_unavailable_count = canvas_meta.get(preset.preset_id.lower(), ("", 0))
        missing_mod_ids = [
            ugc_id for ugc_id in preset.mod_ids if not on_disk(presences.get(ugc_key(ugc_id), ModPresence.missing))
        ]
        unavailable_mod_ids = [
            ugc_id
            for ugc_id in missing_mod_ids
            if (meta := cf_cache.get(ugc_id)) is not None and meta.source in (SOURCE_NOT_FOUND, SOURCE_RESTRICTED)
        ]
        missing_textures = missing_assets(preset.texture_deps, textures)
        missing_3d = missing_assets(preset.printer3d_deps, printer3d)
        has_active_duplicate = preset.is_deferred and (preset.category, preset.preset_id.casefold()) in active_ids
        records.append(
            PresetRecord(
                preset_key=preset.preset_key,
                preset_id=preset.preset_id,
                category=preset.category,
                is_deferred=preset.is_deferred,
                has_active_duplicate=has_active_duplicate,
                can_promote=preset.is_deferred and not has_active_duplicate and not missing_mod_ids,
                title=preset.title,
                author=author_name or preset.author,
                unavailable_mod_count=max(cached_unavailable_count, len(unavailable_mod_ids)),
                unavailable_mod_ids=unavailable_mod_ids,
                has_thumbnail=preset.has_thumbnail,
                thumbnail_url=preset_thumbnail_url(preset.preset_key) if preset.has_thumbnail else None,
                health=compute_preset_health(preset.is_deferred, missing_mod_ids, missing_textures, missing_3d),
                mod_ids=list(preset.mod_ids),
                missing_mod_ids=missing_mod_ids,
                texture_deps=list(preset.texture_deps),
                missing_textures=missing_textures,
                printer3d_deps=list(preset.printer3d_deps),
                missing_3d=missing_3d,
            )
        )
    return records


def pak_switch_state(project_name: str | None, project_names: Iterable[str], disk: DiskModsScan) -> bool | None:
    """Resolve a non-vault .pak enabled flag purely from file presence on disk."""
    names = {name.lower() for name in project_names}
    if project_name:
        names.add(project_name.lower())
    active_paks = {key.lower() for key in disk.unmanaged_paks}
    disabled_paks = {key.lower() for key in disk.disabled_paks}
    for name in names:
        if name in active_paks:
            return True
    for name in names:
        if name in disabled_paks:
            return False
    return None


def build_mod_record(
    agg: ModAggregate,
    disk: DiskModsScan,
    identities: dict[int, ModIdentity],
    presences: dict[str, ModPresence],
    paths: dict[str, str | None],
    status_by_ugc: dict[int, str],
    main_save_keys: set[str],
) -> ModRecord:
    presence = presences.get(agg.key, ModPresence.missing)
    identity = identities.get(agg.ugc_id) if agg.ugc_id is not None else None
    if identity is None:
        name = agg.friendly_names[0] if agg.friendly_names else (agg.project_names[0] if agg.project_names else "")
        author = agg.preset_authors[0] if agg.preset_authors else ""
        project_name = resolve_project_name(agg)
        state_entry = disk.state.get(project_name) if project_name else None
        record = ModRecord(
            key=agg.key,
            ugc_id=None,
            name=name or agg.key,
            author=author,
            presence=presence,
            disk_path=paths.get(agg.key),
            in_main_save=agg.key in main_save_keys,
            save_refs=list(agg.save_refs),
            preset_refs=list(agg.preset_refs),
            preset_ref_count=len(agg.preset_refs),
            kind=agg.kind,
            enable_on_lobby=state_entry.enable_on_lobby if state_entry is not None else False,
        )
        record.project_name = project_name
        record.vault_item_id = agg.vault_item_id
        if agg.vault_item_id is not None:
            record.enabled = bool(agg.vault_enabled)
            record.load_order = agg.vault_load_order or 0
        elif state_entry is not None:
            record.enabled = state_entry.enabled
            record.load_order = state_entry.load_order
        if agg.vault_item_id is None and agg.kind == VaultItemKind.pak:
            pak_enabled = pak_switch_state(project_name, agg.project_names, disk)
            if pak_enabled is not None:
                record.enabled = pak_enabled
        record.compat_status = compute_compat_status(disk.game_version, state_entry)
        record.validated_game_version = state_entry.validated_game_version if state_entry else ""
        record.validated_mod_version = state_entry.validated_mod_version if state_entry else ""
        record.validation_error = state_entry.validation_error if state_entry else ""
        return record
    project_name = resolve_project_name(agg)
    state_entry = disk.state.get(project_name) if project_name else None
    enabled = bool(agg.vault_enabled) if agg.vault_item_id is not None else bool(state_entry and state_entry.enabled)
    load_order = (agg.vault_load_order or 0) if agg.vault_item_id is not None else (state_entry.load_order if state_entry else 0)
    if agg.vault_item_id is None and agg.kind == VaultItemKind.pak:
        pak_enabled = pak_switch_state(project_name, agg.project_names, disk)
        if pak_enabled is not None:
            enabled = pak_enabled
    return ModRecord(
        key=agg.key,
        ugc_id=agg.ugc_id,
        project_name=project_name,
        name=identity.name,
        author=identity.author,
        thumbnail_url=identity.thumbnail_url,
        cf_url=identity.cf_url,
        allow_mod_distribution=identity.allow_mod_distribution,
        latest_file_name=identity.latest_file_name,
        version=agg.versions[0] if agg.versions else None,
        presence=presence,
        vault_item_id=agg.vault_item_id,
        disk_path=paths.get(agg.key),
        enabled=enabled,
        load_order=load_order,
        in_main_save=agg.key in main_save_keys,
        save_refs=list(agg.save_refs),
        preset_refs=list(agg.preset_refs),
        preset_ref_count=len(agg.preset_refs),
        cf_dependencies=list(identity.cf_dependencies),
        cfcore_status=status_by_ugc.get(agg.ugc_id),
        download_url=identity.download_url,
        compat_status=compute_compat_status(disk.game_version, state_entry),
        validated_game_version=state_entry.validated_game_version if state_entry else "",
        validated_mod_version=state_entry.validated_mod_version if state_entry else "",
        validation_error=state_entry.validation_error if state_entry else "",
        kind=agg.kind,
        enable_on_lobby=state_entry.enable_on_lobby if state_entry is not None else False,
    )


def mod_sort_key(record: ModRecord) -> tuple[int, int, str, str]:
    return (0 if record.in_main_save else 1, -record.preset_ref_count, record.name.lower(), record.key)


def attach_vault_references(records: list[ModRecord], vault_items: list[VaultItemRecord]) -> None:
    by_item = {record.vault_item_id: record for record in records if record.vault_item_id}
    for item in vault_items:
        record = by_item.get(item.item_id)
        item.save_refs = list(record.save_refs) if record is not None else []
        item.preset_refs = list(record.preset_refs) if record is not None else []


def build_health(
    records: list[ModRecord],
    vault_items: list[VaultItemRecord],
    saves: list[SaveRecord],
    presets: list[PresetRecord],
    library: CfCoreLibrary,
    disk: DiskModsScan,
    main_save_id: str | None,
    cf_api_key_configured: bool,
    game_running: bool = False,
) -> HealthSummary:
    main_save = next((save for save in saves if save.save_id == main_save_id), None)
    cf_records = [record for record in records if record.ugc_id is not None]
    missing_textures: list[str] = []
    missing_3d: list[str] = []
    for preset in presets:
        for name in preset.missing_textures:
            _add_unique(missing_textures, name)
        for name in preset.missing_3d:
            _add_unique(missing_3d, name)
    missing_cf = sum(1 for record in cf_records if not on_disk(record.presence))
    compat_warning_count = sum(
        1 for record in records if record.compat_status in (CompatStatus.game_mismatch, CompatStatus.validation_error)
    )
    orphan_vault_count = sum(1 for item in vault_items if not item.save_refs and not item.preset_refs)
    direct_downloadable_missing_count = sum(
        1
        for record in cf_records
        if not on_disk(record.presence)
        and record.allow_mod_distribution is True
        and bool(record.download_url)
    )
    return HealthSummary(
        vault_total=len(vault_items),
        vault_deployed=sum(1 for item in vault_items if item.deployed),
        vault_drift_count=sum(1 for item in vault_items if item.enabled and not item.deployed),
        managed_at_risk_count=sum(1 for record in records if record.presence == ModPresence.managed_at_risk),
        main_save_id=main_save_id if main_save is not None else None,
        main_save_total_mods=main_save.mod_count if main_save is not None else 0,
        main_save_installed_mods=main_save.installed_count if main_save is not None else 0,
        total_unique_cf_mods=len(cf_records),
        missing_cf_mods=missing_cf,
        total_presets=len(presets),
        complete_presets=sum(1 for preset in presets if preset.health == PresetHealth.complete),
        deferred_presets=sum(1 for preset in presets if preset.health == PresetHealth.deferred),
        deferred_ready_presets=sum(preset.can_promote for preset in presets),
        duplicate_deferred_presets=sum(preset.has_active_duplicate for preset in presets),
        missing_textures_count=len(missing_textures),
        missing_3d_count=len(missing_3d),
        ghost_library_entries=list(library.ghost_entries),
        temp_remnants=list(disk.temp_remnants),
        cf_api_key_configured=cf_api_key_configured,
        game_version=disk.game_version,
        compat_warning_count=compat_warning_count,
        orphan_vault_count=orphan_vault_count,
        direct_downloadable_missing_count=direct_downloadable_missing_count,
        game_running=game_running,
    )


def build_paths_status(inzoi_docs: Path, cfcore_dir: Path, paks_mods_dir: Path, vault_dir: Path) -> PathsStatus:
    return PathsStatus(
        inzoi_docs=str(inzoi_docs),
        cfcore_dir=str(cfcore_dir),
        paks_mods_dir=str(paks_mods_dir),
        vault_dir=str(vault_dir),
        docs_exists=dir_exists(inzoi_docs),
        cfcore_exists=dir_exists(cfcore_dir),
        paks_exists=dir_exists(paks_mods_dir),
    )


def scan(
    paths: RuntimePaths,
    settings: AppSettings,
    db: Database,
    game_running: bool = False,
) -> ScanSnapshot:
    inzoi_docs = Path(settings.inzoi_docs)
    cfcore_dir = Path(settings.cfcore_dir)
    paks_mods_dir = Path(settings.paks_mods_dir)
    vault_dir = resolve_vault_dir(paths, settings)
    save_sources, main_save_id = scan_saves(inzoi_docs, settings.main_save_id)
    preset_docs = scan_presets(inzoi_docs)
    disk = scan_disk_mods(inzoi_docs / MODS_DIR, paks_mods_dir)
    vault = resolve_vault_items(db.list_vault_items(), inzoi_docs, paks_mods_dir, disk.state, disk.game_version)
    library = scan_cfcore_library(cfcore_dir)
    textures, printer3d = scan_local_assets(inzoi_docs, (preset.preset_key for preset in preset_docs))
    ugc_ids = collect_ugc_ids(save_sources, preset_docs, vault.items, disk)
    cf_mods = db.get_cf_mods(ugc_ids) if ugc_ids else {}
    project_to_ugc, ugc_projects = link_names(save_sources, vault.items, disk)
    aggregates = build_aggregates(ugc_ids, save_sources, preset_docs, vault.items, disk, project_to_ugc, ugc_projects)
    presences, mod_paths = compute_disk_state(aggregates, vault.items, disk)
    assign_references(aggregates, save_sources, preset_docs, project_to_ugc)
    identities = {
        agg.ugc_id: build_identity(agg.ugc_id, agg, cf_mods.get(agg.ugc_id), library.known_meta.get(agg.ugc_id))
        for agg in aggregates.values()
        if agg.ugc_id is not None
    }
    save_records = build_save_records(
        save_sources, main_save_id, aggregates, project_to_ugc, disk, identities, presences,
    )
    preset_records = build_presets(
        preset_docs, presences, textures, printer3d, db.list_canvas_preset_meta(), cf_mods,
    )
    main_save_keys = {
        entry.key for record in save_records if record.save_id == main_save_id for entry in record.mods
    }
    mods = [
        build_mod_record(agg, disk, identities, presences, mod_paths, library.status_by_ugc, main_save_keys)
        for agg in aggregates.values()
    ]
    mods.sort(key=mod_sort_key)
    vault_items = vault.items
    attach_vault_references(mods, vault_items)
    health = build_health(
        mods,
        vault_items,
        save_records,
        preset_records,
        library,
        disk,
        main_save_id,
        bool(settings.cf_api_key.strip()),
        game_running=game_running,
    )
    return ScanSnapshot(
        scanned_at=now_timestamp(),
        paths=build_paths_status(inzoi_docs, cfcore_dir, paks_mods_dir, vault_dir),
        health=health,
        saves=save_records,
        presets=preset_records,
        mods=mods,
        vault_items=vault_items,
        game_running=game_running,
    )


scan_workspace = scan


def scan_runtime(paths: RuntimePaths, db: Database, game_running: bool = False) -> ScanSnapshot:
    return scan(paths, load_settings(paths), db, game_running=game_running)


def collect_known_local_meta(snapshot: ScanSnapshot) -> dict[int, tuple[str, str]]:
    known: dict[int, tuple[str, str]] = {}
    for mod in snapshot.mods:
        if mod.ugc_id is None or mod.ugc_id in known:
            continue
        name = mod.name.strip()
        if not name or name == f"CurseForge Mod #{mod.ugc_id}":
            continue
        known[mod.ugc_id] = (name, mod.author)
    return known
