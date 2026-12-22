"""Listing values, platform prices and file lists for the store forms."""

from __future__ import annotations

import copy
from pathlib import Path

from .. import release
from ..errors import StoreError
from .locales import locale_for

ALLOWED_EDITIONS = {
    "kdp": ("ebook", "paperback", "hardcover"),
    "d2d": ("ebook", "paperback"),
}

UPLOAD_FILES = (
    "interior_pdf",
    "epub",
    "cover_jpg",
    "paperback_wraparound_pdf",
    "d2d_paperback_wraparound_pdf",
    "hardcover_wraparound_pdf",
)

EDITION_FILES = {
    "paperback": ("interior_pdf", "paperback_wraparound_pdf"),
    "hardcover": ("interior_pdf", "hardcover_wraparound_pdf"),
    "ebook": ("epub", "cover_jpg"),
}

EDITION_LABEL = {
    "kdp": {"paperback": "Paperback", "hardcover": "Hardcover", "ebook": "Kindle eBook"},
    "d2d": {"paperback": "Paperback", "ebook": "Ebook"},
}


def store_for(loaded, lang: str) -> dict:
    return (((loaded.data.get("languages") or {}).get(lang) or {}).get("store") or {})


def edition_files(platform: str, edition: str) -> tuple[str, ...]:
    """The files for one edition on one platform.

    Draft2Digital and KDP use different paperback wraps: each store has its
    own spine width, so each store gets its own file.
    """
    if platform == "d2d" and edition == "paperback":
        return ("interior_pdf", "d2d_paperback_wraparound_pdf")
    return EDITION_FILES[edition]


def platform_prices(loaded, lang: str, platform: str, listing_prices: dict | None = None) -> dict:
    """Prices for one platform from the config, with listing prices as fallback."""
    store = store_for(loaded, lang)
    table = ((store.get("prices") or {}).get(platform)) or {}
    listing_prices = listing_prices or {}
    prices: dict[str, float] = {}
    editions = ("ebook", "paperback") if platform == "d2d" else ("ebook", "paperback", "hardcover")
    for edition in editions:
        value = table.get(edition)
        if value is None:
            value = listing_prices.get(edition)
        if value is not None:
            prices[edition] = round(float(value), 2)
    return prices


def entry_for_platform(loaded, lang: str, platform: str, listing: dict, entry: dict) -> dict:
    """A copy of the listing entry with this platform's prices."""
    result = copy.deepcopy(entry)
    result["prices"] = platform_prices(loaded, lang, platform, entry.get("prices") or {})
    result["release_date"] = release.release_date(loaded, platform)
    per_platform = (entry.get("keywords_by_platform") or {}).get(platform)
    if isinstance(per_platform, list) and per_platform:
        result["keywords"] = list(per_platform)
    return result


def reading_age_label(age) -> str:
    """Map readingAge {min, max} to Draft2Digital's age-range options."""
    if not isinstance(age, dict):
        return ""
    try:
        low = int(age.get("min"))
    except (TypeError, ValueError):
        return ""
    for upper, label in ((2, "0-2"), (5, "3-5"), (8, "6-8"), (12, "9-12")):
        if low <= upper:
            return label
    return "13 and Up"


def field_values(loaded, lang: str, entry: dict, platform: str, edition: str) -> dict:
    """The field map for the store forms, with only this edition's values."""
    locale = locale_for(loaded, lang)
    prices = entry.get("prices") or {}
    isbn = entry.get("isbn") or {}
    series = entry.get("series") or {}
    print_options = entry.get("print") or {}
    language = entry.get("language") or lang
    values = {
        "title": entry.get("title") or "",
        "subtitle": entry.get("subtitle") or "",
        "author": entry.get("author") or "",
        "description": entry.get("description") or "",
        "keywords": ", ".join(entry.get("keywords") or []),
        "language": locale.get("label") or language,
        "isbn_paperback": isbn.get("paperback") or "",
        "isbn_hardcover": isbn.get("hardcover") or "",
        "price_ebook": str(prices.get("ebook") or ""),
        "price_paperback": str(prices.get("paperback") or ""),
        "price_hardcover": str(prices.get("hardcover") or ""),
        "series_title": series.get("title") or "",
        "series_number": str(series.get("number") or ""),
        "reading_age": reading_age_label(entry.get("reading_age")),
        "trim_size": print_options.get("trim_size") or "",
        "bleed": print_options.get("bleed") or "",
        "paper": print_options.get("paper") or "",
        "cover_finish": print_options.get("cover_finish") or "",
        "release_date": entry.get("release_date") or release.release_date(loaded, platform),
    }
    if edition == "ebook":
        drop = ("price_paperback", "price_hardcover", "isbn_paperback", "isbn_hardcover")
    elif edition == "paperback":
        drop = ("price_ebook", "price_hardcover", "isbn_hardcover")
    else:
        drop = ("price_ebook", "price_paperback", "isbn_paperback")
    for key in drop:
        values.pop(key, None)
    return values


def available_files(entry: dict, bundle_dir: Path) -> dict[str, Path]:
    files: dict[str, Path] = {}
    for name, relative in (entry.get("files") or {}).items():
        if relative and (bundle_dir / relative).is_file():
            files[name] = bundle_dir / relative
    return files


def job_files(
    book_id: str,
    lang: str,
    platform: str,
    edition: str,
    entry: dict,
    bundle_dir: Path,
    override: list[str] | None = None,
) -> tuple[dict[str, Path], tuple[str, ...]]:
    """Check and return the upload files for one edition."""
    available = available_files(entry, bundle_dir)
    wanted = tuple(override) if override else edition_files(platform, edition)
    unknown = [key for key in wanted if key not in UPLOAD_FILES]
    if unknown:
        raise StoreError(f"unknown upload file key(s): {', '.join(unknown)}")
    absent = sorted(set(wanted) - set(available))
    if absent:
        raise StoreError(
            f"files are not made for {book_id} ({lang}): {', '.join(absent)}"
        )
    return {key: available[key] for key in wanted}, wanted


def validate_values(book_id: str, lang: str, values: dict) -> None:
    for key in ("title", "author", "description", "language"):
        if not values.get(key):
            raise StoreError(f"listing is missing '{key}' for {book_id} ({lang})")
