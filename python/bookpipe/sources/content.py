"""Explicit-content source adapter for the shared printconfig format.

A book lists chapters directly in `content` (inline text, Markdown, HTML or
files) instead of pointing at a project adapter. This makes simple books and
configs written for the JavaScript pipeline build with the same config.
"""

from __future__ import annotations

import copy
import html
import re
from pathlib import Path

from ..config.defaults import deep_merge
from ..config.normalize import CONTENT_KEYS, slugify
from ..errors import ConfigError
from .base import BookModel, Chapter, Part

HEADING_MD = re.compile(r"^#{1,2}\s+(.+?)\s*#*\s*$", re.M)
HEADING_HTML = re.compile(r"<h[1-2][^>]*>(.*?)</h[1-2]>", re.S | re.I)
TAG = re.compile(r"<[^>]+>")


def _first_heading(text: str, fmt: str) -> str | None:
    if fmt == "markdown":
        match = HEADING_MD.search(text)
        return match.group(1).strip() if match else None
    if fmt == "html":
        match = HEADING_HTML.search(text)
        if not match:
            return None
        plain = html.unescape(TAG.sub(" ", match.group(1)))
        return re.sub(r"\s+", " ", plain).strip() or None
    return None


def _text_body(text: str) -> str:
    paragraphs = [part.strip() for part in re.split(r"\n\s*\n", text) if part.strip()]
    return "\n\n".join(
        "<p>" + html.escape(part).replace("\n", "<br />") + "</p>" for part in paragraphs
    )


def _format_of(entry: dict, path: Path | None) -> str:
    fmt = entry.get("format")
    if fmt in ("markdown", "html", "text"):
        return fmt
    if path is not None:
        suffix = path.suffix.lower()
        if suffix in (".md", ".markdown"):
            return "markdown"
        if suffix in (".html", ".htm", ".xhtml"):
            return "html"
        if suffix == ".txt":
            return "text"
    if entry.get("html") is not None:
        return "html"
    if entry.get("markdown") is not None:
        return "markdown"
    if entry.get("text") is not None:
        return "text"
    return "markdown"


def _overlay_chapters(base: list, overlay: list) -> list:
    """Merge locale chapter overrides by id, then by position (like the web pipeline)."""
    result = copy.deepcopy(base)
    for index, item in enumerate(overlay):
        if not isinstance(item, dict):
            result.append(copy.deepcopy(item))
            continue
        item_id = item.get("id")
        target = -1
        if isinstance(item_id, str) and item_id:
            for position, existing in enumerate(result):
                if isinstance(existing, dict) and existing.get("id") == item_id:
                    target = position
                    break
        if target < 0 and index < len(result) and isinstance(result[index], dict):
            existing_id = result[index].get("id")
            if not existing_id or existing_id == item_id:
                target = index
        if target >= 0:
            result[target] = deep_merge(result[target], item)
        else:
            result.append(copy.deepcopy(item))
    return result


def _locale_block(loaded, lang: str) -> dict:
    block = ((loaded.data.get("locales") or {}).get(lang)) or {}
    return block if isinstance(block, dict) else {}


def content_for(loaded, lang: str) -> dict:
    """Return the content block with language and locale chapter overlays."""
    base = loaded.data.get("content") if isinstance(loaded.data.get("content"), dict) else {}
    result = copy.deepcopy(base)
    overlays = []
    lang_entry = ((loaded.data.get("languages") or {}).get(lang)) or {}
    if isinstance(lang_entry.get("content"), dict):
        overlays.append(lang_entry["content"])
    locale_block = _locale_block(loaded, lang)
    if isinstance(locale_block.get("content"), dict):
        overlays.append(locale_block["content"])
    for overlay in overlays:
        for key in CONTENT_KEYS:
            if key not in overlay:
                continue
            if isinstance(overlay[key], list) and isinstance(result.get(key), list):
                result[key] = _overlay_chapters(result[key], overlay[key])
            else:
                result[key] = copy.deepcopy(overlay[key])
    return result


class ContentAdapter:
    name = "content"

    def __init__(self, loaded):
        self.loaded = loaded

    def _read_entry(self, entry, index: int, part_title: str) -> tuple[dict, list[Path]]:
        if isinstance(entry, str):
            entry = {"file": entry}
        if not isinstance(entry, dict):
            raise ConfigError(f"content chapter {index + 1} must be an object or file path")
        path: Path | None = None
        if entry.get("file"):
            path = self.loaded.resolve(entry["file"])
            if not path.is_file():
                raise ConfigError(f"chapter file not found: {path}")
            text = path.read_text(encoding="utf-8")
        elif entry.get("html") is not None:
            text = str(entry["html"])
        elif entry.get("markdown") is not None:
            text = str(entry["markdown"])
        else:
            text = str(entry.get("text") or "")
        fmt = _format_of(entry, path)
        body = _text_body(text) if fmt == "text" else text
        title = str(entry.get("title") or "").strip()
        if not title:
            title = _first_heading(text, fmt) or str(entry.get("id") or "").strip()
        if not title:
            title = f"{part_title} {index + 1}".strip() if part_title else f"Chapter {index + 1}"
        sources = [path] if path is not None else []
        return {"title": title, "body": body.strip(), "id": entry.get("id"), "part": entry.get("part")}, sources

    def _locale_meta(self, loaded, lang: str) -> dict:
        locale_block = _locale_block(loaded, lang)
        meta = locale_block.get("metadata") if isinstance(locale_block.get("metadata"), dict) else {}
        return meta

    def load_book(self, loaded, lang: str) -> BookModel:
        metadata = loaded.data.get("metadata") if isinstance(loaded.data.get("metadata"), dict) else {}
        locale_meta = self._locale_meta(loaded, lang)
        lang_entry = ((loaded.data.get("languages") or {}).get(lang)) or {}
        content = content_for(loaded, lang)
        items: list[dict] = []
        for key in ("frontMatter", "chapters", "backMatter"):
            values = content.get(key)
            if isinstance(values, list):
                items.extend(values)
        if not items:
            raise ConfigError(f"no content.chapters found for '{lang}'")

        source_paths: list[Path] = []
        groups: list[tuple[str, list[dict]]] = []
        for index, raw in enumerate(items):
            raw_part = raw.get("part") if isinstance(raw, dict) else None
            part_key = str(raw_part) if raw_part else ""
            if not groups or groups[-1][0] != part_key:
                groups.append((part_key, []))
            entry, sources = self._read_entry(raw, index, part_key)
            source_paths.extend(sources)
            groups[-1][1].append(entry)

        parts: list[Part] = []
        for group_index, (part_title, entries) in enumerate(groups, start=1):
            part_id = slugify(part_title) if part_title else f"part-{group_index}"
            part = Part(id=part_id, title=part_title)
            if not part_title and len(groups) == 1:
                part.extra["unnamed_part"] = True
            for number, entry in enumerate(entries, start=1):
                part.chapters.append(
                    Chapter(number=number, title=entry["title"], body=entry["body"])
                )
            parts.append(part)

        title = (
            locale_meta.get("title")
            or lang_entry.get("title")
            or metadata.get("title")
            or loaded.data["id"]
        )
        author = locale_meta.get("author") or metadata.get("author") or loaded.data.get("author") or ""
        subtitle = (
            locale_meta.get("subtitle")
            or lang_entry.get("subtitle")
            or metadata.get("subtitle")
            or ""
        )
        blurb = locale_meta.get("description") or metadata.get("description") or ""
        source = loaded.data.get("source") if isinstance(loaded.data.get("source"), dict) else {}
        series = source.get("series") or ""
        series_number = source.get("seriesNumber")
        return BookModel(
            id=loaded.data["id"],
            lang=lang,
            title=title,
            author=author,
            blurb=" ".join(str(blurb).split()),
            subtitle=subtitle,
            series_title=series,
            series_number=series_number,
            number=int(series_number or 0),
            parts=parts,
            extra={"canonical_key": loaded.data["id"]},
            source_paths=sorted({path for path in source_paths if path.is_file()}),
        )

    def source_fingerprint_files(self, loaded) -> list[Path]:
        files: list[Path] = []
        for lang in (loaded.data.get("languages") or {}):
            content = content_for(loaded, lang)
            for key in CONTENT_KEYS:
                for item in content.get(key) or []:
                    if isinstance(item, dict) and item.get("file"):
                        path = loaded.resolve(item["file"])
                        if path.is_file():
                            files.append(path)
        return sorted(set(files))
