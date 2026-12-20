"""Built-in defaults for a standalone book."""

from __future__ import annotations

import copy

DEFAULTS: dict = {
    "formatVersion": 1,
    "author": "",
    "metadata": {},
    "source": {},
    "content": {},
    "languages": {},
    "strings": {},
    "pdf": {
        "theme": "plain",
        "trim": "5.5x8.5in",
        "frontMatter": ["title", "copyright", "toc"],
        "runningHeaders": {"enabled": True, "show": ["part", "chapter"], "outside": True},
        "toc": {"pageNumbers": True, "icons": False},
        "pageNumbers": True,
        "rectoStarts": ["title", "toc", "part", "chapter:first"],
        "dropCaps": True,
        "chapterDividers": True,
        "sceneBreaks": True,
        "authorDetails": True,
        "css": [],
    },
    "epub": {
        "theme": "plain",
        "frontMatter": ["title", "copyright"],
        "toc": {"depth": 2, "visible": True},
        "cover": True,
        "embedFonts": False,
        "splitLevel": 2,
        "authorDetails": True,
        "css": [],
    },
    "cover": {
        "theme": "plain",
        "editions": ["front"],
        "platforms": ["kdp"],
        "lossless": False,
    },
    "injections": [],
    "hooks": {},
    "publish": {
        "kdp": {
            "editions": ["ebook", "paperback", "hardcover"],
            "allowCreateNew": False,
        },
        "d2d": {"editions": ["ebook", "paperback"]},
    },
}

DEFAULT_PROJECT = {
    "formatVersion": 1,
    "outputDir": "deliverables",
    "plugins": [],
    "adapters": {},
    "themes": {},
    "storeDir": "",
    "defaults": {},
}


def deep_merge(base, override):
    """Merge mappings recursively. Lists and scalar values are replaced."""
    if isinstance(base, dict) and isinstance(override, dict):
        result = copy.deepcopy(base)
        for key, value in override.items():
            if key in result and isinstance(result[key], dict) and isinstance(value, dict):
                result[key] = deep_merge(result[key], value)
            else:
                result[key] = copy.deepcopy(value)
        return result
    return copy.deepcopy(override)
