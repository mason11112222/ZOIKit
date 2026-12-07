from __future__ import annotations

import asyncio
import re
from datetime import datetime, timezone
from time import monotonic
from urllib.parse import unquote

import httpx

from backend.models import UpdateCheckResult

GITHUB_REPO = "mason11112222/ZOIKit"
GITHUB_LATEST_RELEASE_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
GITHUB_RELEASES_PAGE = f"https://github.com/{GITHUB_REPO}/releases"
GITHUB_LATEST_WEB_URL = f"{GITHUB_RELEASES_PAGE}/latest"
CACHE_TTL = 30 * 60


def parse_version(version: str) -> tuple[int, ...]:
    match = re.fullmatch(r"v?([0-9]+(?:\.[0-9]+)*)(?:[-+][\w.+-]+)?", version.strip(), re.IGNORECASE)
    return tuple(map(int, match[1].split("."))) if match else ()


def is_newer_version(latest: str, current: str) -> bool:
    candidate, installed = parse_version(latest), parse_version(current)
    width = max(len(candidate), len(installed))
    return bool(candidate and installed and (
        candidate + (0,) * (width - len(candidate)) > installed + (0,) * (width - len(installed))
    ))


class ReleaseUpdateChecker:
    def __init__(self, version: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.version = version
        self.transport = transport
        self.cached: UpdateCheckResult | None = None
        self.expires_at = 0.0
        self.lock = asyncio.Lock()

    async def check(self, force: bool = False) -> UpdateCheckResult:
        async with self.lock:
            if not force and self.cached is not None and monotonic() < self.expires_at:
                return self.cached
            result = await self._fetch()
            if not result.error:
                self.cached = result
                self.expires_at = monotonic() + CACHE_TTL
            return result

    async def _fetch_via_web_redirect(self, client: httpx.AsyncClient, result: UpdateCheckResult) -> bool:
        response = await client.head(
            GITHUB_LATEST_WEB_URL,
            follow_redirects=False,
            headers={"User-Agent": f"ZOIKit/{self.version}"},
        )
        if response.status_code not in (301, 302, 303, 307, 308):
            return False
        location = response.headers.get("location", "").strip()
        prefix = f"{GITHUB_RELEASES_PAGE}/tag/"
        if not location.startswith(prefix):
            return False
        tag = unquote(location[len(prefix):].split("?", 1)[0].split("#", 1)[0]).strip()
        if not parse_version(tag):
            return False
        result.latest_version = tag.lstrip("vV")
        result.has_update = is_newer_version(tag, self.version)
        result.release_url = location
        result.release_name = f"ZOIKit {tag}"
        result.error = None
        return True

    async def _fetch(self) -> UpdateCheckResult:
        result = UpdateCheckResult(
            current_version=self.version,
            release_url=GITHUB_RELEASES_PAGE,
            checked_at=datetime.now(timezone.utc).isoformat(),
        )
        try:
            async with httpx.AsyncClient(timeout=8.0, transport=self.transport) as client:
                response = await client.get(GITHUB_LATEST_RELEASE_URL, headers={
                    "Accept": "application/vnd.github+json",
                    "User-Agent": f"ZOIKit/{self.version}",
                })
                if response.status_code != 200:
                    if await self._fetch_via_web_redirect(client, result):
                        return result
                    result.error = "GitHub 暂时无法提供版本信息，请稍后重试。"
                    return result
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("Invalid release")
            tag = data.get("tag_name")
            if not isinstance(tag, str) or not parse_version(tag):
                raise ValueError("Invalid release tag")
            result.latest_version = tag.strip().lstrip("vV")
            result.has_update = is_newer_version(tag, self.version)
            for field, key in (("release_name", "name"), ("published_at", "published_at"), ("release_notes", "body")):
                if isinstance(data.get(key), str):
                    setattr(result, field, data[key])
            url = data.get("html_url")
            if isinstance(url, str) and url.startswith("https://github.com/"):
                result.release_url = url
        except (httpx.HTTPError, OSError):
            result.error = "无法连接 GitHub，请检查网络后重试。"
        except (ValueError, RecursionError):
            result.error = "GitHub 返回的版本信息无法读取，请稍后重试。"
        return result
