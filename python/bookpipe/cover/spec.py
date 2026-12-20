"""Page trims and print cover specifications.

Only trims with checked print measurements can make cover files. The print
numbers below come from the KDP and Draft2Digital help pages and cover
templates (checked December 2026). A new trim needs its own checked row before
it can build a wraparound.
"""

from __future__ import annotations

from ..errors import BookpipeError

# Page sizes for interiors, in inches. `page` is the legacy page-size name
# that the old CLI uses.
TRIMS = {
    "5.5x8.5in": {"width_in": 5.5, "height_in": 8.5, "page": "half-letter", "print": True},
    "half-letter": {"width_in": 5.5, "height_in": 8.5, "page": "half-letter", "print": True},
    "6x9in": {"width_in": 6.0, "height_in": 9.0, "page": "6x9", "print": False},
    "letter": {"width_in": 8.5, "height_in": 11.0, "page": "letter", "print": False},
    "a4": {"width_in": 210.0 / 25.4, "height_in": 297.0 / 25.4, "page": "a4", "print": False},
    "a5": {"width_in": 148.0 / 25.4, "height_in": 210.0 / 25.4, "page": "a5", "print": False},
}

PAGE_NAMES = {entry["page"]: key for key, entry in TRIMS.items() if key != "half-letter"}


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


# KDP and D2D tables. All values are inches. Keep the tables separate.
KDP = {
    "paperback": {
        "spine_per_page": {"white": 0.002252, "cream": 0.0025, "groundwood": 0.00235},
        "bleed": 0.125,
        "min_pages": 24,
        "max_pages": {"white": 828, "cream": 776, "groundwood": 812},
        "papers": ("white", "cream", "groundwood"),
        "spine_text_min_pages": 80,
        "safe": 0.25,
        "barcode": {"width": 2.0, "height": 1.2, "from_bottom": 0.25, "from_trim_right": 0.25},
    },
    "hardcover": {
        "spine_per_page": {"white": 0.002252, "cream": 0.0025},
        "spine_extra": 0.189,
        "board_width": 5.697,
        "board_height": 8.736,
        "wrap": 0.591,
        "bleed": 0.591,
        "hinge": 0.4,
        "min_pages": 75,
        "max_pages": {"white": 550, "cream": 550},
        "papers": ("white", "cream"),
        "spine_text_min_pages": 80,
        "safe": 0.635,
        "barcode": {"width": 2.0, "height": 1.2, "from_bottom": 0.76, "from_trim_right": 0.25},
    },
}

D2D = {
    "paperback": {
        "spine_per_page": {"white": 1 / 450, "cream": 1 / 450},
        "spine_extra": 0.02,
        "bleed": 0.125,
        "min_pages": 32,
        "max_pages": {"white": 1050, "cream": 1050},
        "papers": ("white", "cream"),
        "spine_text_min_pages": 80,
        "safe": 0.25,
        "barcode": {"width": 1.75, "height": 1.0, "from_bottom": 0.25, "from_trim_right": 0.25},
    },
}

DEFAULT_PAPER = {
    ("kdp", "paperback"): "groundwood",
    ("kdp", "hardcover"): "white",
    ("d2d", "paperback"): "cream",
}

PAPER_ALIASES = {
    "white": "white",
    "cream": "cream",
    "groundwood": "groundwood",
    "ground wood": "groundwood",
}


def platforms(edition: str) -> list[str]:
    return ["kdp", "d2d"] if edition == "paperback" else ["kdp"]


def _table(platform: str, edition: str) -> dict:
    if platform == "d2d":
        if edition != "paperback":
            raise BookpipeError("Draft2Digital does not offer hardcover")
        return D2D["paperback"]
    if edition not in KDP:
        raise BookpipeError(f"unknown print edition: {edition}")
    return KDP[edition]


def default_paper(platform: str, edition: str) -> str:
    return DEFAULT_PAPER.get((platform, edition), "cream")


def paper_key(paper: str, platform: str = "kdp", edition: str = "paperback") -> str:
    name = PAPER_ALIASES.get(str(paper or "").strip().lower(), "")
    table = _table(platform, edition)
    if name and name in table.get("papers", ()):
        return name
    return default_paper(platform, edition)


def spine_width(platform: str, edition: str, pages: int, paper: str = "white") -> float:
    table = _table(platform, edition)
    width = pages * table["spine_per_page"][paper_key(paper)]
    return width + table.get("spine_extra", 0)


def cover_size(
    platform: str,
    edition: str,
    pages: int,
    trim_width: float,
    trim_height: float,
    paper: str = "white",
) -> tuple[float, float]:
    table = _table(platform, edition)
    spine = spine_width(platform, edition, pages, paper)
    if edition == "hardcover":
        if (round(trim_width, 2), round(trim_height, 2)) != (5.5, 8.5):
            raise BookpipeError(
                "hardcover cover measurements are only checked for the 5.5 x 8.5 in trim"
            )
        width = 2 * table["board_width"] + spine + 2 * table["wrap"]
        height = table["board_height"] + 2 * table["wrap"]
    else:
        width = 2 * trim_width + spine + 2 * table["bleed"]
        height = trim_height + 2 * table["bleed"]
    return width, height


def page_warnings(platform: str, edition: str, pages: int, paper: str = "white") -> list[str]:
    table = _table(platform, edition)
    warnings = []
    if pages < table["min_pages"]:
        warnings.append(f"{pages} pages is below the minimum of {table['min_pages']}")
    maximum = table["max_pages"][paper_key(paper)]
    if pages > maximum:
        warnings.append(f"{pages} pages is above the maximum of {maximum} for {paper_key(paper)} paper")
    if pages < table.get("spine_text_min_pages", 0):
        warnings.append(f"spine text is not allowed below {table['spine_text_min_pages']} pages")
    return warnings


def details(
    platform: str,
    edition: str,
    pages: int,
    trim_width: float,
    trim_height: float,
    paper: str = "white",
) -> dict:
    table = _table(platform, edition)
    paper = paper_key(paper, platform, edition)
    spine = spine_width(platform, edition, pages, paper)
    width, height = cover_size(platform, edition, pages, trim_width, trim_height, paper)
    return {
        "platform": platform,
        "edition": edition,
        "paper": paper,
        "pages": pages,
        "spine_in": round(spine, 4),
        "width_in": round(width, 4),
        "height_in": round(height, 4),
        "bleed_in": table["bleed"],
        "safe_in": table["safe"],
        "barcode": table["barcode"],
        "warnings": page_warnings(platform, edition, pages, paper),
    }
