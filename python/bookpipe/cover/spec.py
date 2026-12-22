"""Page trims and print cover specifications.

One target registry holds the checked print measurements and all config
overrides. Platforms, editions and wraparound file names come from the cover
config, so new stores or editions only need target numbers in the config.
"""

from __future__ import annotations

import copy
import math
import re

from ..errors import BookpipeError

TRIMS = {
    "5.5x8.5in": {"width_in": 5.5, "height_in": 8.5, "page": "half-letter", "print": True},
    "half-letter": {"width_in": 5.5, "height_in": 8.5, "page": "half-letter", "print": True},
    "6x9in": {"width_in": 6.0, "height_in": 9.0, "page": "6x9", "print": False},
    "letter": {"width_in": 8.5, "height_in": 11.0, "page": "letter", "print": False},
    "a4": {"width_in": 210.0 / 25.4, "height_in": 297.0 / 25.4, "page": "a4", "print": False},
    "a5": {"width_in": 148.0 / 25.4, "height_in": 210.0 / 25.4, "page": "a5", "print": False},
}

PAGE_NAMES = {entry["page"]: key for key, entry in TRIMS.items() if key != "half-letter"}

BARE_BARCODE = {"width": 2.0, "height": 1.2, "from_bottom": 0.25, "from_trim_right": 0.25}

BASE_TARGETS = {
    "kdp": {
        "paperback": {
            "spine_per_page": {"white": 0.002252, "cream": 0.0025, "groundwood": 0.00235},
            "spine_extra": 0.0,
            "bleed_x": 0.125,
            "bleed_y": 0.125,
            "min_pages": 24,
            "max_pages": {"white": 828, "cream": 776, "groundwood": 812},
            "spine_text_min_pages": 80,
            "papers": ("white", "cream", "groundwood"),
            "default_paper": "groundwood",
            "safe": 0.125,
            "spine_margin": 0.0625,
            "wrap": 0.0,
            "hinge": 0.0,
            "strict": True,
            "barcode": {"width": 2.0, "height": 1.2, "from_bottom": 0.25, "from_trim_right": 0.25},
        },
        "hardcover": {
            "spine_per_page": {"white": 0.002252, "cream": 0.0025},
            "spine_extra": 0.189,
            "bleed_x": 0.788,
            "bleed_y": 0.709,
            "min_pages": 75,
            "max_pages": {"white": 550, "cream": 550},
            "spine_text_min_pages": 80,
            "papers": ("white", "cream"),
            "default_paper": "white",
            "safe": 0.125,
            "spine_margin": 0.0625,
            "wrap": 0.591,
            "hinge": 0.4,
            "strict": True,
            "barcode": {"width": 2.0, "height": 1.2, "from_bottom": 0.76, "from_trim_right": 0.25},
            "board_width": 5.697,
            "board_height": 8.736,
        },
    },
    "d2d": {
        "paperback": {
            "spine_per_page": {"white": 1 / 450, "cream": 1 / 450},
            "spine_extra": 0.02,
            "bleed_x": 0.125,
            "bleed_y": 0.125,
            "min_pages": 32,
            "max_pages": {"white": 1050, "cream": 1050},
            "spine_text_min_pages": 80,
            "papers": ("white", "cream"),
            "default_paper": "cream",
            "safe": 0.25,
            "spine_margin": 0.0625,
            "wrap": 0.0,
            "hinge": 0.0,
            "strict": False,
            "barcode": {"width": 1.75, "height": 1.0, "from_bottom": 0.25, "from_trim_right": 0.25},
        },
    },
}

KDP = BASE_TARGETS["kdp"]
D2D = BASE_TARGETS["d2d"]

GENERIC_TARGET = {
    "spine_per_page": {},
    "spine_extra": 0.0,
    "bleed_x": 0.125,
    "bleed_y": 0.125,
    "min_pages": 0,
    "max_pages": {},
    "spine_text_min_pages": 0,
    "papers": ("white", "cream"),
    "default_paper": "white",
    "safe": 0.25,
    "spine_margin": 0.0625,
    "wrap": 0.0,
    "hinge": 0.0,
    "strict": False,
    "barcode": dict(BARE_BARCODE),
}

PAPER_ALIASES = {
    "white": "white",
    "cream": "cream",
    "groundwood": "groundwood",
    "ground wood": "groundwood",
}

TARGET_KEYS = {
    "spinePerPage", "spine_per_page", "spineExtra", "spine_extra", "bleed", "bleedX", "bleed_x",
    "bleedY", "bleed_y", "minPages", "min_pages", "maxPages", "max_pages", "spineTextMinPages",
    "spine_text_min_pages", "papers", "defaultPaper", "default_paper", "safe", "spineMargin",
    "spine_margin", "wrap", "hinge", "strict", "barcode", "fileName", "file_name", "fileKey", "file_key",
}


def trim_info(trim: str) -> dict:
    entry = TRIMS.get(trim)
    if entry is None:
        choices = ", ".join(sorted(TRIMS))
        raise BookpipeError(f"unknown trim '{trim}'. Use one of: {choices}")
    return entry


def page_size_inches(trim: str) -> tuple[float, float]:
    entry = trim_info(trim)
    return entry["width_in"], entry["height_in"]


def page_size_mm(trim: str) -> tuple[float, float]:
    width, height = page_size_inches(trim)
    return round(width * 25.4, 1), round(height * 25.4, 1)


def print_supported(trim: str) -> bool:
    return bool(trim_info(trim).get("print"))


def _fail(message: str) -> None:
    raise BookpipeError(message)


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _first(mapping, *keys):
    if not isinstance(mapping, dict):
        return None
    for key in keys:
        if key in mapping and mapping[key] is not None:
            return mapping[key]
    return None


def _number_map(value) -> dict | None:
    if _is_number(value):
        return {"white": float(value), "cream": float(value), "groundwood": float(value)}
    if isinstance(value, dict):
        return {str(key): float(item) for key, item in value.items() if _is_number(item)}
    return None


def _target_map(cover: dict | None) -> dict | None:
    if not isinstance(cover, dict):
        return None
    targets = cover.get("targets")
    if not isinstance(targets, dict):
        wrap = cover.get("wrap")
        targets = wrap.get("targets") if isinstance(wrap, dict) else None
    return targets if isinstance(targets, dict) else None


def _has_target_keys(block: dict) -> bool:
    return any(key in block for key in TARGET_KEYS)


def target_override(cover: dict | None, platform: str, edition: str) -> dict | None:
    targets = _target_map(cover)
    if not targets:
        return None
    platform_block = targets.get(platform)
    if isinstance(platform_block, dict):
        entry = platform_block.get(edition)
        if isinstance(entry, dict):
            return entry
        entry = platform_block.get("all")
        if isinstance(entry, dict):
            return entry
        if _has_target_keys(platform_block):
            return platform_block
    alias = targets.get(f"{platform}.{edition}")
    if isinstance(alias, dict):
        return alias
    alias = targets.get(f"{platform}.all")
    return alias if isinstance(alias, dict) else None


def _apply_override(table: dict, override: dict | None) -> dict:
    result = copy.deepcopy(table)
    result.setdefault("spine_per_page", {})
    result.setdefault("max_pages", {})
    result.setdefault("papers", ())
    result.setdefault("barcode", dict(BARE_BARCODE))
    result.setdefault("spine_extra", 0.0)
    result.setdefault("bleed_x", 0.125)
    result.setdefault("bleed_y", 0.125)
    result.setdefault("min_pages", 0)
    result.setdefault("spine_text_min_pages", 0)
    result.setdefault("safe", 0.25)
    result.setdefault("spine_margin", 0.0625)
    result.setdefault("wrap", 0.0)
    result.setdefault("hinge", 0.0)
    result.setdefault("strict", False)
    result.setdefault("default_paper", "white")
    if not isinstance(override, dict):
        return result
    per_page = _number_map(_first(override, "spinePerPage", "spine_per_page"))
    if per_page:
        merged = dict(result["spine_per_page"])
        merged.update(per_page)
        result["spine_per_page"] = merged
    extra = _first(override, "spineExtra", "spine_extra")
    if _is_number(extra):
        result["spine_extra"] = float(extra)
    bleed = _first(override, "bleed")
    if _is_number(bleed):
        result["bleed_x"] = float(bleed)
        result["bleed_y"] = float(bleed)
    bleed_x = _first(override, "bleedX", "bleed_x")
    if _is_number(bleed_x):
        result["bleed_x"] = float(bleed_x)
    bleed_y = _first(override, "bleedY", "bleed_y")
    if _is_number(bleed_y):
        result["bleed_y"] = float(bleed_y)
    for snake, camel in (("min_pages", "minPages"), ("spine_text_min_pages", "spineTextMinPages")):
        value = _first(override, snake, camel)
        if _is_number(value):
            result[snake] = int(value)
    max_pages = _number_map(_first(override, "maxPages", "max_pages"))
    if max_pages:
        merged = dict(result["max_pages"])
        merged.update({key: int(value) for key, value in max_pages.items()})
        result["max_pages"] = merged
    papers = override.get("papers")
    if isinstance(papers, list):
        result["papers"] = tuple(str(item) for item in papers)
    default_paper = _first(override, "defaultPaper", "default_paper")
    if isinstance(default_paper, str) and default_paper.strip():
        result["default_paper"] = default_paper.strip()
    safe = override.get("safe")
    if _is_number(safe):
        result["safe"] = float(safe)
    spine_margin = _first(override, "spineMargin", "spine_margin")
    if _is_number(spine_margin):
        result["spine_margin"] = float(spine_margin)
    wrap = override.get("wrap")
    if _is_number(wrap):
        result["wrap"] = float(wrap)
    hinge = override.get("hinge")
    if _is_number(hinge):
        result["hinge"] = float(hinge)
    strict = override.get("strict")
    if isinstance(strict, bool):
        result["strict"] = strict
    barcode = override.get("barcode")
    if isinstance(barcode, dict):
        merged = dict(result["barcode"])
        for camel, snake in (("width", "width"), ("height", "height"), ("fromBottom", "from_bottom"),
                             ("fromTrimRight", "from_trim_right"), ("from_bottom", "from_bottom"),
                             ("from_trim_right", "from_trim_right")):
            value = barcode.get(camel)
            if _is_number(value):
                merged[snake] = float(value)
        result["barcode"] = merged
    file_name = _first(override, "fileName", "file_name")
    if isinstance(file_name, str) and file_name.strip():
        result["file_name"] = file_name.strip()
    file_key = _first(override, "fileKey", "file_key")
    if isinstance(file_key, str) and file_key.strip():
        result["file_key"] = file_key.strip()
    return result


def target_table(platform: str, edition: str, cover: dict | None = None) -> dict | None:
    base = BASE_TARGETS.get(platform, {}).get(edition)
    override = target_override(cover, platform, edition)
    if base is None and override is None:
        return None
    table = _apply_override(copy.deepcopy(base if base is not None else GENERIC_TARGET), override)
    wrap = cover.get("wrap") if isinstance(cover, dict) else None
    if isinstance(wrap, dict):
        table = _apply_override(table, wrap)
    return table


def target_available(platform: str, edition: str, cover: dict | None = None) -> bool:
    return target_table(platform, edition, cover) is not None



def default_paper(platform: str, edition: str, cover: dict | None = None) -> str:
    table = target_table(platform, edition, cover) or GENERIC_TARGET
    return str(table.get("default_paper") or "white")


def paper_key(paper: str | None, platform: str = "kdp", edition: str = "paperback", cover: dict | None = None) -> str:
    name = str(paper or "").strip().lower()
    name = PAPER_ALIASES.get(name, name)
    table = target_table(platform, edition, cover) or GENERIC_TARGET
    if name and name in table.get("papers", ()):
        return name
    return str(table.get("default_paper") or "white")


def _require_table(platform: str, edition: str, cover: dict | None = None) -> dict:
    table = target_table(platform, edition, cover)
    if table is None:
        _fail(f"No cover target for {platform} {edition}")
    return table


def _spine_per_page(table: dict, paper: str) -> float:
    values = table.get("spine_per_page") or {}
    value = values.get(paper, values.get("white", 0.0))
    return float(value) if _is_number(value) else 0.0


def spine_width(platform: str, edition: str, pages: int, paper: str = "white", cover: dict | None = None) -> float:
    table = _require_table(platform, edition, cover)
    key = paper_key(paper, platform, edition, cover)
    return pages * _spine_per_page(table, key) + float(table.get("spine_extra", 0.0))


def cover_size(
    platform: str,
    edition: str,
    pages: int,
    trim_width: float,
    trim_height: float,
    paper: str = "white",
    cover: dict | None = None,
) -> tuple[float, float]:
    table = _require_table(platform, edition, cover)
    spine = spine_width(platform, edition, pages, paper, cover)
    width = 2 * (trim_width + float(table["bleed_x"])) + spine
    height = trim_height + 2 * float(table["bleed_y"])
    return width, height


def page_warnings(platform: str, edition: str, pages: int, paper: str = "white", cover: dict | None = None) -> list[str]:
    table = _require_table(platform, edition, cover)
    key = paper_key(paper, platform, edition, cover)
    warnings = []
    minimum = int(table.get("min_pages", 0))
    if pages < minimum:
        warnings.append(f"{pages} pages is below the minimum of {minimum}")
    maximum = int((table.get("max_pages") or {}).get(key, 0))
    if maximum > 0 and pages > maximum:
        warnings.append(f"{pages} pages is above the maximum of {maximum} for {key} paper")
    spine_min = int(table.get("spine_text_min_pages", 0))
    if pages < spine_min:
        warnings.append(f"spine text is not allowed below {spine_min} pages")
    return warnings


def _round4(value: float) -> float:
    return math.floor(value * 10000 + 0.5) / 10000


def wrap_details(
    platform: str,
    edition: str,
    pages: int,
    trim_w: float,
    trim_h: float,
    paper: str | None,
    cover: dict | None,
) -> dict:
    table = _require_table(platform, edition, cover)
    wrap = cover.get("wrap") if isinstance(cover, dict) and isinstance(cover.get("wrap"), dict) else None
    requested = paper or _first(cover or {}, "paper") or _first(wrap or {}, "paper")
    name = str(requested or "").strip().lower()
    name = PAPER_ALIASES.get(name, name)
    if name not in table["papers"]:
        name = str(table.get("default_paper") or (table["papers"][0] if table["papers"] else "white"))
    forced = _first(cover or {}, "spineWidth", "spineWidthIn", "forcedSpineSize")
    if _is_number(forced) and math.isfinite(float(forced)):
        spine = float(forced)
    else:
        spine = pages * _spine_per_page(table, name) + float(table.get("spine_extra", 0.0))
    bleed_x = float(table["bleed_x"])
    bleed_y = float(table["bleed_y"])
    panel_w = trim_w + bleed_x
    panel_h = trim_h + 2 * bleed_y
    width = 2 * panel_w + spine
    warnings = []
    minimum = int(table.get("min_pages", 0))
    if pages < minimum:
        warnings.append(f"{pages} pages is below the minimum of {minimum}")
    maximum = int((table.get("max_pages") or {}).get(name, 0))
    if maximum > 0 and pages > maximum:
        warnings.append(f"{pages} pages is above the maximum of {maximum} for {name} paper")
    spine_min = int(table.get("spine_text_min_pages", 0))
    if pages < spine_min:
        warnings.append(f"spine text is not allowed below {spine_min} pages")
    return {
        "platform": platform,
        "edition": edition,
        "paper": name,
        "pages": pages,
        "spine_in": _round4(spine),
        "width_in": _round4(width),
        "height_in": _round4(panel_h),
        "bleed_in": bleed_x,
        "bleed_x_in": bleed_x,
        "bleed_y_in": bleed_y,
        "panel_width_in": panel_w,
        "panel_height_in": panel_h,
        "safe_in": float(table.get("safe", 0.25)),
        "spine_margin_in": float(table.get("spine_margin", 0.0625)),
        "hinge_in": float(table.get("hinge", 0.0)),
        "wrap_in": float(table.get("wrap", 0.0)),
        "strict": bool(table.get("strict", False)),
        "barcode": table.get("barcode") or dict(BARE_BARCODE),
        "warnings": warnings,
        "errors": [],
    }


def safe_areas(details: dict) -> dict[str, tuple[float, float, float, float]]:
    panel_w = float(details["panel_width_in"])
    panel_h = float(details["panel_height_in"])
    spine = float(details["spine_in"])
    width = float(details["width_in"])
    height = float(details["height_in"])
    bleed_x = float(details["bleed_x_in"])
    bleed_y = float(details["bleed_y_in"])
    safe = float(details.get("safe_in", 0.25))
    spine_margin = float(details.get("spine_margin_in", 0.0625))
    hinge = float(details.get("hinge_in", 0.0))
    wrap = float(details.get("wrap_in", 0.0))
    edition = details.get("edition")
    if edition == "hardcover" and wrap > 0:
        y0 = wrap + safe
        y1 = height - wrap - safe
        back = (wrap + safe, y0, panel_w - hinge, y1)
        front = (panel_w + spine + hinge, y0, width - wrap - safe, y1)
        spine_box = (panel_w + spine_margin, y0, panel_w + spine - spine_margin, y1)
    else:
        y0 = bleed_y + safe
        y1 = height - bleed_y - safe
        back = (bleed_x + safe, y0, panel_w - safe, y1)
        front = (panel_w + spine + safe, y0, width - bleed_x - safe, y1)
        spine_box = (panel_w + spine_margin, y0, panel_w + spine - spine_margin, y1)
    return {"back": back, "spine": spine_box, "front": front}


def _text_label(text: str) -> str:
    label = " ".join(str(text or "").split())
    return label if len(label) <= 32 else label[:29] + "..."


def safe_area_issues(details: dict, boxes: list[dict]) -> tuple[list[str], list[str]]:
    areas = safe_areas(details)
    safe = float(details.get("safe_in", 0.25))
    spine_margin = float(details.get("spine_margin_in", 0.0625))
    warnings: list[str] = []
    errors: list[str] = []
    target = errors if details.get("strict") else warnings
    for box in boxes:
        panel = box.get("panel")
        area = areas.get(panel)
        if area is None:
            continue
        x0, y0, x1, y1 = area
        label = _text_label(box.get("text", ""))
        entries = (
            ("left", x0 - float(box["x0"])),
            ("right", float(box["x1"]) - x1),
            ("top", y0 - float(box["y0"])),
            ("bottom", float(box["y1"]) - y1),
        )
        for side, over in entries:
            if over <= 0.002:
                continue
            if panel == "spine" and side in ("left", "right"):
                target.append(
                    f'spine text "{label}" enters the {side} spine margin by {over:.3f} in '
                    f'(minimum {spine_margin:.3f} in); reduce the font size or add autoSize'
                )
            else:
                target.append(
                    f'{panel} text "{label}" crosses the {side} safe margin by {over:.3f} in '
                    f'(minimum {safe:.3f} in); reduce the font size or add autoSize'
                )
    return warnings, errors


def details(
    platform: str,
    edition: str,
    pages: int,
    trim_width: float,
    trim_height: float,
    paper: str = "white",
    cover: dict | None = None,
) -> dict:
    return wrap_details(platform, edition, pages, trim_width, trim_height, paper, cover)


def _clean_file_part(value: str) -> str:
    text = str(value).strip().replace("\\", "/").split("/")[-1]
    text = re.sub(r"\.(?:pdf|png)$", "", text, flags=re.I)
    return text.strip()


def _clean_key(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9_]+", "_", str(value).strip()).strip("_")


def wrap_file_base(platform: str, edition: str, table: dict | None = None) -> str:
    custom = (table or {}).get("file_name")
    if isinstance(custom, str):
        cleaned = _clean_file_part(custom)
        if cleaned:
            return cleaned
    base = f"{edition}-wraparound"
    if platform != "kdp":
        base += f"-{platform}"
    return base


def wrap_file_key(platform: str, edition: str, table: dict | None = None) -> str:
    custom = (table or {}).get("file_key")
    if isinstance(custom, str):
        cleaned = _clean_key(custom)
        if cleaned:
            return cleaned
    if platform == "kdp":
        return f"{edition}_wraparound"
    return f"{platform}_{edition}_wraparound"


def wrap_file_name(platform: str, edition: str, extension: str, table: dict | None = None) -> str:
    return f"{wrap_file_base(platform, edition, table)}.{extension}"


def configured_wraps(cover: dict | None) -> list[dict]:
    if not isinstance(cover, dict):
        return []
    editions = [item for item in (cover.get("editions") or []) if isinstance(item, str) and item != "front"]
    platforms = [item for item in (cover.get("platforms") or []) if isinstance(item, str)]
    entries: list[dict] = []
    for platform in platforms:
        for edition in editions:
            table = target_table(platform, edition, cover)
            if table is None:
                continue
            key = wrap_file_key(platform, edition, table)
            base = wrap_file_base(platform, edition, table)
            entries.append({
                "platform": platform, "edition": edition, "table": table,
                "file_key": key, "file_base": base,
                "pdf_name": f"{base}.pdf", "png_name": f"{base}.png",
            })
    return entries
