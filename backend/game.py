from __future__ import annotations

import ctypes
import os
import subprocess
from pathlib import Path

from backend.models import LaunchGameResult

GAME_PROCESS_NAME = "inZOI-Win64-Shipping.exe"
STEAM_LAUNCH_URI = "steam://run/2456740"

TH32CS_SNAPPROCESS = 0x00000002
MAX_PATH = 260
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", ctypes.c_uint32),
        ("cntUsage", ctypes.c_uint32),
        ("th32ProcessID", ctypes.c_uint32),
        ("th32DefaultHeapID", ctypes.c_size_t),
        ("th32ModuleID", ctypes.c_uint32),
        ("cntThreads", ctypes.c_uint32),
        ("th32ParentProcessID", ctypes.c_uint32),
        ("pcPriClassBase", ctypes.c_long),
        ("dwFlags", ctypes.c_uint32),
        ("szExeFile", ctypes.c_wchar * MAX_PATH),
    ]


def is_game_running(process_name: str = GAME_PROCESS_NAME) -> bool:
    """轻量检测指定进程是否在运行（仅 Windows，使用 Toolhelp32 快照）。"""
    if os.name != "nt":
        return False
    target = (process_name or "").strip().casefold()
    if not target:
        return False

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [ctypes.c_uint32, ctypes.c_uint32]
    kernel32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    kernel32.Process32FirstW.argtypes = [ctypes.c_void_p, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = ctypes.c_int
    kernel32.Process32NextW.argtypes = [ctypes.c_void_p, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = ctypes.c_int
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel32.CloseHandle.restype = ctypes.c_int

    snapshot = None
    try:
        snapshot = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
        if not snapshot or snapshot == INVALID_HANDLE_VALUE:
            return False
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        if not kernel32.Process32FirstW(snapshot, ctypes.byref(entry)):
            return False
        while True:
            if (entry.szExeFile or "").strip().casefold() == target:
                return True
            entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            if not kernel32.Process32NextW(snapshot, ctypes.byref(entry)):
                return False
    except Exception:
        return False
    finally:
        if snapshot:
            try:
                kernel32.CloseHandle(snapshot)
            except Exception:
                pass


def launch_game(
    executable_path: str = "",
    steam_uri: str = STEAM_LAUNCH_URI,
) -> LaunchGameResult:
    """启动游戏：优先可配置可执行文件路径，否则回退 Steam URI。"""
    if (executable_path or "").strip():
        exe_path = Path(executable_path.strip())
        if not exe_path.is_file():
            raise FileNotFoundError(f"游戏可执行文件不存在：{exe_path}")
        subprocess.Popen([str(exe_path)], cwd=str(exe_path.parent))
        return LaunchGameResult(
            launched=True,
            method="executable",
            target=str(exe_path),
            message="已启动游戏程序",
        )

    if os.name != "nt":
        return LaunchGameResult(
            launched=False,
            method="steam_uri",
            target=steam_uri,
            message="当前平台不支持通过 Steam URI 启动游戏",
        )
    os.startfile(steam_uri)  # type: ignore[attr-defined]
    return LaunchGameResult(
        launched=True,
        method="steam_uri",
        target=steam_uri,
        message="已通过 Steam 启动 inZOI",
    )


def open_allowed_path(target_path: str, allowed_roots: list[Path]) -> str:
    """在系统文件管理器中打开受限目录（路径必须位于允许范围内）。"""
    raw = (target_path or "").strip()
    if not raw:
        raise FileNotFoundError(f"路径不存在：{raw}")
    candidate = Path(raw)
    if not candidate.exists():
        raise FileNotFoundError(f"路径不存在：{candidate}")
    resolved = candidate.resolve()
    if resolved.is_file():
        resolved = resolved.parent

    def _norm(path: Path) -> str:
        return os.path.normcase(os.path.normpath(str(path)))

    resolved_norm = _norm(resolved)
    allowed = False
    for root in allowed_roots or []:
        try:
            root_str = str(root) if root is not None else ""
        except Exception:
            root_str = ""
        if not root_str.strip():
            continue
        try:
            root_resolved = Path(root).resolve()
        except OSError:
            continue
        root_norm = _norm(root_resolved)
        if resolved_norm == root_norm or resolved_norm.startswith(root_norm.rstrip("\\/") + os.sep):
            allowed = True
            break
    if not allowed:
        raise PermissionError("路径不在允许访问的目录范围内")

    if os.name == "nt":
        os.startfile(str(resolved))  # type: ignore[attr-defined]
    return str(resolved)
