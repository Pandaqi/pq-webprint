"""Release-date planning helpers shared by metadata, listings and store fill."""

from __future__ import annotations

import re
from datetime import date

DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def is_iso_date(value) -> bool:
    if not isinstance(value, str) or not DATE_PATTERN.match(value.strip()):
        return False
    try:
        date.fromisoformat(value.strip())
    except ValueError:
        return False
    return True


def _metadata(data: dict) -> dict:
    block = data.get("metadata")
    return block if isinstance(block, dict) else {}


def _platform_date(data: dict, platform: str) -> str | None:
    publish = data.get("publish")
    if not isinstance(publish, dict) or not platform:
        return None
    settings = publish.get(platform)
    if not isinstance(settings, dict):
        return None
    value = settings.get("releaseDate", settings.get("release_date"))
    return value.strip() if is_iso_date(value) else None


def release_date(loaded, platform: str | None = None) -> str:
    """The planned release date for one platform, falling back to metadata then today."""
    data = getattr(loaded, "data", loaded) or {}
    if not isinstance(data, dict):
        data = {}
    if platform:
        value = _platform_date(data, platform)
        if value:
            return value
    metadata = _metadata(data)
    value = metadata.get("releaseDate", metadata.get("release_date"))
    if is_iso_date(value):
        return value.strip()
    return date.today().isoformat()


def release_year(loaded, platform: str | None = None) -> int:
    return int(release_date(loaded, platform)[:4])
