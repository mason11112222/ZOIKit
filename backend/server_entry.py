"""Standalone entry point for the packaged ZOIKit backend executable (PyInstaller)."""
from __future__ import annotations

import argparse
import multiprocessing

import uvicorn

from backend.app import create_app


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="ZOIKit local FastAPI backend")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=18849, help="Bind port (default: 18849)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    multiprocessing.freeze_support()
    args = parse_args(argv)
    application = create_app()
    uvicorn.run(
        application,
        host=args.host,
        port=args.port,
        log_level="info",
        access_log=False,
    )


if __name__ == "__main__":
    main()
