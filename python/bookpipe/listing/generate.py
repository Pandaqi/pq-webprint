"""Build the generated publish.json listing from config, source and artifacts."""

from __future__ import annotations

import html
import json
import re
from datetime import datetime
from pathlib import Path

from ..artifacts import allowed_file_keys, bundle_dir, file_sha256, language_slug, read_json, read_manifest
from ..config.defaults import deep_merge
from ..errors import BuildError
from . import pricing

FILE_KEYS = {
    "interior_pdf": "pdf",
    "epub": "epub",
    "cover_jpg": "cover_jpg",
    "paperback_wraparound_pdf": "paperback_wraparound_pdf",
    "d2d_paperback_wraparound_pdf": "d2d_paperback_wraparound_pdf",
    "hardcover_wraparound_pdf": "hardcover_wraparound_pdf",
}

DEFAULT_PRINT = {
    "trim_size": "5.5 x 8.5",
    "bleed": "No bleed",
    "paper": "Cream",
    "paper_kdp": "Groundwood",
    "paper_hardcover": "White",
    "cover_finish": "Matte",
}


def resolve_text(loaded, language: str, value) -> str:
    if value is None:
        return ""
    if isinstance(value, dict):
        file_value = value.get("file")
        if not file_value:
            return ""
        path = loaded.resolve(file_value, "store")
        if not path.is_file():
            path = loaded.resolve(file_value)
        text = path.read_text(encoding="utf-8").strip()
        fmt = value.get("format", "html")
        if fmt == "markdown":
            # Keep the listing simple: paragraphs and bold marks.
            text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
            text = re.sub(r"(?<!\w)_(.+?)_(?!\w)", r"<i>\1</i>", text)
            text = "".join(f"<p>{html.escape(part.strip(), quote=False)}</p>"
                           for part in text.split("\n\n") if part.strip())
        elif fmt == "text":
            text = "".join(f"<p>{html.escape(part.strip(), quote=False)}</p>"
                           for part in text.split("\n\n") if part.strip())
        return text
    return str(value)


def _default_store(loaded, model, language: str) -> dict:
    """Values a simple Markdown book needs without any store profile."""
    title = model.title
    author = model.author
    keywords = [item for item in (title, author, model.series_title) if item]
    categories: list[str] = []
    subtitle = model.subtitle
    description = model.blurb
    series = {}
    if model.series_title:
        series = {"title": model.series_title}
        if model.series_number is not None:
            series["number"] = int(model.series_number)
    return {
        "title": title,
        "subtitle": subtitle,
        "description": description,
        "keywords": keywords,
        "categories": categories,
        "series": series,
        "publisher": loaded.data.get("author", ""),
        "isbn": {"paperback": "", "hardcover": ""},
        "readingAge": {},
        "print": {},
        "prices": {},
    }


def _manifest_files(loaded, bundle_path: Path, manifest: dict, lang: str) -> tuple[dict[str, str], list[str]]:
    stored = ((manifest.get("languages") or {}).get(lang) or {}).get("files") or {}
    allowed = allowed_file_keys(loaded)
    files: dict[str, str] = {}
    missing: list[str] = []
    for name, key in FILE_KEYS.items():
        value = stored.get(key) or ""
        if value and (bundle_path / value).is_file():
            files[name] = value
        elif key in allowed:
            files[name] = ""
            missing.append(f"{lang}: {name}")
    return files, missing


def _prices_for(store: dict, pages: int, epub_size: int) -> tuple[dict, dict, dict, list[str]]:
    tables = store.get("prices") or {}
    kdp = tables.get("kdp") or {}
    d2d = tables.get("d2d") or {}
    prices: dict[str, float] = {}
    royalties: dict[str, float] = {}
    minimums: dict[str, float] = {}
    warnings: list[str] = []

    preferred_ebook = kdp.get("ebook", d2d.get("ebook"))
    ebook_price = round(float(preferred_ebook if preferred_ebook is not None else 4.99), 2)
    prices["ebook"] = ebook_price
    royalties["ebook"] = pricing.ebook_royalty("kdp", ebook_price, epub_size / (1024 * 1024))
    minimums["ebook"] = 0.0

    if pages:
        for edition in ("paperback", "hardcover"):
            explicit = kdp.get(edition, d2d.get(edition) if edition == "paperback" else None)
            report = pricing.report("kdp", edition, pages, price=explicit)
            price = round(float(report["suggested_price"]), 2)
            prices[edition] = price
            royalties[edition] = pricing.royalty("kdp", edition, pages, price)
            minimums[edition] = report["minimum_price"]
            if explicit is not None and price < report["minimum_price"]:
                warnings.append(
                    f"price {price:.2f} is below the minimum {report['minimum_price']:.2f}"
                )
    return prices, royalties, minimums, warnings


def _print_options(store: dict) -> dict:
    raw = store.get("print") or {}
    options = dict(DEFAULT_PRINT)
    mapping = {
        "trimSize": "trim_size",
        "bleed": "bleed",
        "paper": "paper",
        "paperKdp": "paper_kdp",
        "paperHardcover": "paper_hardcover",
        "coverFinish": "cover_finish",
    }
    for camel, snake in mapping.items():
        if camel in raw:
            options[snake] = raw[camel]
    return options


def build_listing(
    loaded,
    models: dict,
    adapter=None,
    bundle_path: Path | None = None,
    now: str | None = None,
    skip_plugin_defaults: bool = False,
    languages: list[str] | None = None,
) -> tuple[dict, list[str], list[dict]]:
    """Return the publish.json object, missing files and skipped languages."""
    bundle_path = bundle_path or bundle_dir(loaded)
    manifest = read_manifest(bundle_path)
    data = loaded.data
    entries: dict[str, dict] = {}
    missing: list[str] = []
    skipped: list[dict] = []
    warnings: list[str] = []

    configured = list((data.get("languages") or {}).keys())
    selected = [lang for lang in configured if languages is None or lang in languages]
    for lang in selected:
        model = models.get(lang)
        lang_dir_config = data["languages"][lang] or {}
        if model is None and adapter is not None:
            try:
                model = adapter.load_book(loaded, lang)
            except Exception:
                model = None
        if model is None:
            skipped.append({"language": lang, "reason": "no source"})
            continue
        stored = (manifest.get("languages") or {}).get(lang) or {}
        files, file_missing = _manifest_files(loaded, bundle_path, manifest, lang)
        has_interior = bool(files.get("interior_pdf") or files.get("epub"))
        has_cover = bool(
            files.get("cover_jpg")
            or files.get("paperback_wraparound_pdf")
            or files.get("d2d_paperback_wraparound_pdf")
            or files.get("hardcover_wraparound_pdf")
        )
        if not has_interior or not has_cover:
            skipped.append({
                "language": lang,
                "reason": "no interior" if not has_interior else "no cover",
            })
            continue

        default_store = _default_store(loaded, model, lang)
        if not skip_plugin_defaults and adapter is not None and hasattr(adapter, "store_defaults"):
            try:
                plugin_store = adapter.store_defaults(loaded, model, lang) or {}
            except Exception:
                plugin_store = {}
            default_store = deep_merge(default_store, plugin_store)
        stored_store = lang_dir_config.get("store") or {}
        store = deep_merge(default_store, stored_store)

        pages = int(stored.get("page_count") or 0)
        epub_size = (bundle_path / files["epub"]).stat().st_size if files.get("epub") else 0
        prices, royalties, minimums, price_warnings = _prices_for(store, pages, epub_size)
        for warning in price_warnings:
            warnings.append(f"{lang}: {warning}")

        title = store.get("title") or model.title
        series = store.get("series") or {}
        series_title = series.get("title") or model.series_title or ""
        series_number = series.get("number", model.series_number)
        cycle = store.get("cycle") or model.cycle or model.extra.get("cycle_title", "")
        description = resolve_text(loaded, lang, store.get("description"))
        keywords = list(store.get("keywords") or [])
        keywords_by_platform = store.get("keywordsByPlatform") or {}
        categories = list(store.get("categories") or [])
        isbn = store.get("isbn") or {"paperback": "", "hardcover": ""}
        entry = {
            "title": title,
            "cycle": cycle,
            "subtitle": store.get("subtitle", ""),
            "author": store.get("author") or model.author or data.get("author", ""),
            "description": description,
            "keywords": keywords,
            "keywords_by_platform": {str(key): list(value) for key, value in keywords_by_platform.items() if isinstance(value, list)},
            "categories": categories,
            "language": lang,
            "series": {"title": series_title, "number": int(series_number or 0)},
            "reading_age": dict(store.get("readingAge") or {}),
            "publisher": store.get("publisher", ""),
            "isbn": {"paperback": isbn.get("paperback", ""), "hardcover": isbn.get("hardcover", "")},
            "print": _print_options(store),
            "pages": pages,
            "prices": prices,
            "royalties": royalties,
            "minimum_prices": minimums,
            "files": files,
        }
        entries[lang] = entry
        missing.extend(file_missing)

    # Languages configured but absent from the source adapter still appear in
    # the skipped list, as they did before.
    for lang in selected:
        if any(item["language"] == lang for item in skipped):
            continue
        if lang not in entries:
            skipped.append({"language": lang, "reason": "no interior"})

    if not entries:
        raise BuildError(f"no language of '{data['id']}' has exported files")

    first = next(iter(entries.values()))
    listing = {
        "bundle": data["id"],
        "title": first["title"],
        "author": first["author"],
        "number": first["series"]["number"],
        "cycle": first.get("cycle", ""),
        "status": "draft",
        "generated": now or datetime.now().isoformat(timespec="seconds"),
        "languages": entries,
        "missing": missing,
        "skipped": skipped,
    }
    return listing, warnings, skipped


def listing_paths(loaded, bundle_path: Path | None = None) -> Path:
    return (bundle_path or bundle_dir(loaded)) / "publish.json"


def compare_listings(expected: dict, actual: dict) -> list[str]:
    """Compare two listings, ignoring the generated timestamp."""
    left = json.loads(json.dumps(expected))
    right = json.loads(json.dumps(actual))
    left.pop("generated", None)
    right.pop("generated", None)
    diffs: list[str] = []

    def walk(a, b, where: str = "") -> None:
        if type(a) is not type(b):
            diffs.append(f"{where or '<root>'}: type {type(b).__name__} != {type(a).__name__}")
            return
        if isinstance(a, dict):
            for key in sorted(set(a) | set(b)):
                child = f"{where}.{key}" if where else str(key)
                if key not in a:
                    diffs.append(f"{child}: extra value in publish.json")
                elif key not in b:
                    diffs.append(f"{child}: missing from publish.json")
                else:
                    walk(a[key], b[key], child)
        elif isinstance(a, list):
            if a != b:
                diffs.append(f"{where}: list differs")
        elif a != b:
            diffs.append(f"{where}: publish.json has {b!r}, config gives {a!r}")

    walk(left, right)
    return diffs


def listing_drift_message(diffs: list[str], loaded) -> str:
    shown = "\n".join(f"  - {item}" for item in diffs[:20])
    if len(diffs) > 20:
        shown += f"\n  ... and {len(diffs) - 20} more"
    return (
        "publish.json does not match the values generated by the config:\n"
        f"{shown}\n"
        "If you edited publish.json by hand, move these values into the store profile "
        f"or book config, then run: bookpipe build {loaded.path}"
    )


def check_listing_not_edited(
    loaded,
    bundle_path: Path,
    previous_hash: str | None,
    adapter=None,
    models: dict | None = None,
) -> None:
    """Stop when publish.json no longer matches the recorded build hash."""
    if not previous_hash:
        return
    path = listing_paths(loaded, bundle_path)
    if not path.is_file() or file_sha256(path) == previous_hash:
        return
    expected, _warnings, _skipped = build_listing(
        loaded, models or {}, adapter, bundle_path=bundle_path
    )
    existing = read_json(path)
    raise BuildError(listing_drift_message(compare_listings(expected, existing), loaded))


def write_listing(
    loaded,
    models: dict,
    adapter=None,
    bundle_path: Path | None = None,
    languages: list[str] | None = None,
    previous_hash: str | None = None,
) -> tuple[Path, dict]:
    listing, warnings, _skipped = build_listing(loaded, models, adapter, bundle_path, languages=languages)
    for warning in warnings:
        print(f"WARNING: {warning}")
    path = listing_paths(loaded, bundle_path)
    if path.is_file() and previous_hash:
        if file_sha256(path) != previous_hash:
            existing = read_json(path)
            diffs = compare_listings(listing, existing)
            raise BuildError(listing_drift_message(diffs, loaded))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(listing, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path, listing
