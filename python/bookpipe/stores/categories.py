"""Resolve configured store category paths for one language and platform.

The project file holds shared tables under `stores.categoryPaths`. A store
profile can add or override the same structure in `languages.<lang>.store`.
The shared form is:

    "kdp": {"ebook": {"en": {"fantasy": ["Science Fiction & Fantasy", ...]}},
            "print": {"en": {...}}}
    "d2d": {"en": {"fantasy": {"code": "FIC009000",
                               "path": "FICTION / Fantasy / General"}}}
"""

from __future__ import annotations

from ..config.defaults import deep_merge


def merged_paths(loaded, store: dict | None = None) -> dict:
    project = ((loaded.project.get("stores") or {}).get("categoryPaths")) or {}
    override = (store or {}).get("categoryPaths") or {}
    return deep_merge(project, override)


def _path_list(entry) -> list[str]:
    if isinstance(entry, str):
        return [part.strip() for part in entry.split(" / ") if part.strip()]
    if isinstance(entry, (list, tuple)):
        return [str(part).strip() for part in entry if str(part).strip()]
    if isinstance(entry, dict):
        return _path_list(entry.get("path"))
    return []


def kdp_tree(loaded, lang: str, store: dict | None, mode: str = "ebook") -> dict:
    """Return the configured KDP category map for a language and form."""
    paths = merged_paths(loaded, store)
    kdp = paths.get("kdp") or {}
    mode_table = kdp.get(mode) or {}
    if not isinstance(mode_table, dict):
        return {}
    tree = mode_table.get(lang) or {}
    return tree if isinstance(tree, dict) else {}


def kdp_category_paths(
    loaded, lang: str, store: dict | None, categories, mode: str = "ebook"
) -> tuple[bool, list[tuple[str, ...]]]:
    """Return (has_tree, paths) for up to three matching KDP placements."""
    tree = kdp_tree(loaded, lang, store, mode)
    if not tree:
        return False, []
    result: list[tuple[str, ...]] = []
    seen: set[tuple[str, ...]] = set()
    for category in categories or []:
        entry = tree.get(str(category).strip().casefold())
        path = tuple(_path_list(entry))
        if not path or path in seen:
            continue
        seen.add(path)
        result.append(path)
        if len(result) >= 3:
            break
    return True, result


def d2d_bisac(loaded, lang: str, store: dict | None, categories) -> list[dict]:
    """Return up to five D2D BISAC subjects with a code and literal path."""
    paths = merged_paths(loaded, store)
    d2d = paths.get("d2d") or {}
    table = d2d.get(lang) or {}
    if not isinstance(table, dict):
        return []
    wanted: list[dict] = []
    seen: set[str] = set()
    for category in categories or []:
        if len(wanted) >= 5:
            break
        entry = table.get(str(category).strip().casefold())
        if isinstance(entry, str):
            entry = {"path": entry}
        if not isinstance(entry, dict):
            continue
        code = str(entry.get("code") or "").strip()
        parts = _path_list(entry)
        if not code or not parts or code in seen:
            continue
        seen.add(code)
        wanted.append({
            "name": str(category),
            "code": code,
            "segments": parts,
            "literal": " / ".join(parts),
        })
    return wanted
