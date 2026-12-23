"""Listing values, platform prices and file lists for the store forms."""

from __future__ import annotations

import copy
from pathlib import Path

from .. import release
from ..config.defaults import deep_merge
from ..errors import StoreError
from ..listing import generate as listing_generate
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


PRINT_FIELD_MAP = {
    "trimSize": "trim_size",
    "trim_size": "trim_size",
    "bleed": "bleed",
    "paper": "paper",
    "paperKdp": "paper_kdp",
    "paper_kdp": "paper_kdp",
    "paperHardcover": "paper_hardcover",
    "paper_hardcover": "paper_hardcover",
    "coverFinish": "cover_finish",
    "cover_finish": "cover_finish",
}


def edition_overrides(loaded, lang: str, platform: str, edition: str) -> dict:
    """Per-edition store settings from `languages.<lang>.store.editions`.

    An edition block can hold any store field (description, print, keywords,
    prices and so on). A platform block inside the edition applies only to
    that store, so one paperback can use Groundwood on KDP and Cream on D2D:

        "editions": {
            "paperback": {"kdp": {"print": {"paper": "Groundwood"}}},
            "hardcover": {"print": {"paper": "White"}}
        }
    """
    store = store_for(loaded, lang)
    editions = store.get("editions")
    if not isinstance(editions, dict):
        return {}
    raw = editions.get(edition)
    if not isinstance(raw, dict):
        return {}
    base = {
        key: value
        for key, value in raw.items()
        if not (key in ("kdp", "d2d") and isinstance(value, dict))
    }
    merged = copy.deepcopy(base)
    platform_block = raw.get(platform)
    if isinstance(platform_block, dict):
        merged = deep_merge(merged, platform_block)
    return merged


def expanded_distribution(loaded, lang: str, platform: str, edition: str) -> bool:
    """Whether this edition should enroll in KDP Expanded Distribution.

    KDP offers Expanded Distribution on its print pricing page; the header
    box ticks every marketplace below it. Default: on for KDP paperbacks, off
    for eBooks, hardcovers and other stores. Override it with
    `store.expandedDistribution` or an edition block such as
    `editions.paperback.kdp.expandedDistribution: false`.
    """
    if platform != "kdp":
        return False
    store = store_for(loaded, lang)
    overrides = edition_overrides(loaded, lang, platform, edition)
    value = None
    for source in (store, overrides):
        for key in ("expandedDistribution", "expanded_distribution"):
            if isinstance(source.get(key), bool):
                value = source[key]
    if value is None:
        value = edition == "paperback"
    return bool(value)


def _description_tokens(loaded, lang: str, entry: dict, overrides: dict) -> dict:
    store = store_for(loaded, lang)
    series = entry.get("series") or {}
    number = series.get("number")
    number_value = "" if number in (None, "") else number
    blurb = (
        overrides.get("descriptionBlurb")
        or store.get("descriptionBlurb")
        or entry.get("description")
        or ""
    )
    return {
        "title": entry.get("title") or "",
        "subtitle": entry.get("subtitle") or "",
        "author": entry.get("author") or "",
        "series": series.get("title") or "",
        "seriesNumber": number_value,
        "number": number_value,
        "blurb": blurb,
        "descriptionBlurb": blurb,
        "shortBlurb": store.get("descriptionBlurb") or "",
        "publisher": entry.get("publisher") or "",
        "language": lang,
    }


def apply_edition_overrides(
    loaded, lang: str, platform: str, edition: str, entry: dict
) -> dict:
    """Merge per-edition store settings into a copy of the platform entry."""
    result = copy.deepcopy(entry)
    overrides = edition_overrides(loaded, lang, platform, edition)
    for key in ("title", "subtitle", "author", "publisher", "language"):
        if isinstance(overrides.get(key), str):
            result[key] = overrides[key]
    if isinstance(overrides.get("keywords"), (list, dict)):
        result["keywords"] = listing_generate.resolve_keywords(
            overrides["keywords"], str(loaded.data.get("id") or ""), lang
        )
    if isinstance(overrides.get("categories"), (list, dict)):
        result["categories"] = listing_generate.resolve_categories(
            overrides["categories"], str(loaded.data.get("id") or ""), lang
        )
    for key in ("series", "isbn", "reading_age"):
        if isinstance(overrides.get(key), dict):
            result[key] = {**(result.get(key) or {}), **overrides[key]}
    if isinstance(overrides.get("readingAge"), dict):
        result["reading_age"] = dict(overrides["readingAge"])
    if "description" in overrides:
        tokens = _description_tokens(loaded, lang, result, overrides)
        result["description"] = listing_generate.resolve_text(
            loaded, lang, overrides["description"], tokens
        )
    prices = overrides.get("prices")
    if isinstance(prices, dict):
        result["prices"] = {**(result.get("prices") or {}), **prices}
    elif isinstance(prices, (int, float)) and not isinstance(prices, bool):
        result["prices"] = {**(result.get("prices") or {}), edition: round(float(prices), 2)}
    price = overrides.get("price")
    if isinstance(price, (int, float)) and not isinstance(price, bool):
        result["prices"] = {**(result.get("prices") or {}), edition: round(float(price), 2)}
    date = overrides.get("releaseDate", overrides.get("release_date"))
    if isinstance(date, str) and date:
        result["release_date"] = date

    print_override = overrides.get("print")
    print_options = dict(result.get("print") or {})
    explicit_paper = False
    if isinstance(print_override, dict):
        for key, value in print_override.items():
            if key == "paper":
                explicit_paper = True
            print_options[PRINT_FIELD_MAP.get(key, key)] = value
    if not explicit_paper and platform == "kdp":
        if edition == "paperback":
            print_options["paper"] = print_options.get("paper_kdp") or print_options.get("paper") or ""
        elif edition == "hardcover":
            print_options["paper"] = print_options.get("paper_hardcover") or print_options.get("paper") or "White"
    result["print"] = print_options
    return result


def kdp_options(loaded, lang: str) -> dict:
    """KDP form answers from `store.kdp`.

    `store.kdp` holds the answers the KDP driver gives on the eBook and print
    forms: accessibility, AI content, DRM, adult content, public domain,
    low-content and large-print flags, KDP Select and the royalty rate. The
    answers apply to the whole KDP listing entry, not to one edition.
    """
    value = store_for(loaded, lang).get("kdp")
    return copy.deepcopy(value) if isinstance(value, dict) else {}


def entry_for_platform(
    loaded, lang: str, platform: str, listing: dict, entry: dict, edition: str | None = None
) -> dict:
    """A copy of the listing entry with this platform's prices and edition overrides."""
    result = copy.deepcopy(entry)
    result["prices"] = platform_prices(loaded, lang, platform, entry.get("prices") or {})
    result["release_date"] = release.release_date(loaded, platform)
    per_platform = (entry.get("keywords_by_platform") or {}).get(platform)
    if isinstance(per_platform, list) and per_platform:
        result["keywords"] = list(per_platform)
    if edition:
        result = apply_edition_overrides(loaded, lang, platform, edition, result)
        result["expanded_distribution"] = expanded_distribution(loaded, lang, platform, edition)
    if platform == "kdp":
        result["kdp_options"] = kdp_options(loaded, lang)
    return result


def reading_age_label(age) -> str:
    """Map readingAge {min, max} to Draft2Digital's age-range options.

    With both ends set, the band closest to the midpoint wins, so a wide range
    such as 8-17 still maps to the main 9-12 audience. With only a minimum,
    the first band that reaches it wins.
    """
    if not isinstance(age, dict):
        return ""
    bands = ((1, "0-2"), (4, "3-5"), (7, "6-8"), (10.5, "9-12"), (15, "13 and Up"))
    try:
        low = int(age.get("min"))
    except (TypeError, ValueError):
        low = None
    try:
        high = int(age.get("max"))
    except (TypeError, ValueError):
        high = None
    if low is not None and high is not None and high >= low:
        middle = (low + high) / 2
        return min(bands, key=lambda band: abs(band[0] - middle))[1]
    if low is None:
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
        "expanded_distribution": "yes" if entry.get("expanded_distribution") else "",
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
