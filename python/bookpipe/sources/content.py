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
from . import decorations
from .base import BookModel, Chapter, Part

def split_frontmatter(text: str) -> tuple[dict[str, str], str]:
    """Read a key/value YAML frontmatter block from a chapter file."""
    text = text.lstrip("\ufeff")
    if not text.startswith("---"):
        return {}, text
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, text
    for index in range(1, len(lines)):
        if lines[index].strip() == "---":
            return decorations.parse_frontmatter_lines(lines[1:index]), "\n".join(lines[index + 1:])
    return {}, text


def _bool_option(entry: dict, params: dict, key: str, default: bool) -> bool:
    value = entry.get(key, params.get(key, default))
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        return value.strip().lower() not in ("false", "no", "0", "off")
    return default


def _layout_option(entry: dict, params: dict) -> str:
    value = str(entry.get("layout", params.get("layout", "default")) or "default").strip().lower()
    if value in ("centered", "center"):
        return "centered"
    return "default"


MD_IMAGE = re.compile(r"(!\[[^\]]*\]\()([^)\s]+)(\))")
HTML_IMAGE = re.compile(r"(<img\b[^>]*?\bsrc=[\"'])([^\"']+)([\"'])", re.I)


def _localize_images(body: str, loaded, base_dir: Path | None) -> tuple[str, list[Path]]:
    if base_dir is None:
        return body, []
    found: list[Path] = []

    def resolve_ref(ref: str) -> Path | None:
        clean = ref.strip()
        if clean.startswith(("http://", "https://", "data:", "#", "file://")):
            return None
        if clean.startswith("<") and clean.endswith(">"):
            clean = clean[1:-1]
        if not clean:
            return None
        candidate = Path(clean)
        if not candidate.is_absolute():
            candidate = (base_dir / clean).resolve()
            if not candidate.is_file():
                try:
                    candidate = loaded.resolve(clean)
                except Exception:
                    return None
        return candidate if candidate.is_file() else None

    def md_replace(match):
        path = resolve_ref(match.group(2))
        if path is None:
            return match.group(0)
        found.append(path)
        return f"{match.group(1)}<{path.as_posix()}>{match.group(3)}"

    def html_replace(match):
        path = resolve_ref(match.group(2))
        if path is None:
            return match.group(0)
        found.append(path)
        return f"{match.group(1)}{path.resolve().as_uri()}{match.group(3)}"

    body = MD_IMAGE.sub(md_replace, body)
    body = HTML_IMAGE.sub(html_replace, body)
    return body, found


def chapter_meta_html(rules, params: dict[str, str]) -> str:
    parts: list[str] = []
    for rule in rules or []:
        if not isinstance(rule, dict):
            continue
        param = str(rule.get("param") or "")
        value = str(params.get(param) or "").strip()
        if not param or not value:
            continue
        template = str(rule.get("template") or "%key%")
        css_class = str(rule.get("class") or "chapter-metadata")
        include = rule.get("include") or []
        if "image" in include and value.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg")):
            content = f"<img src='{html.escape(value, quote=True)}'>"
        else:
            content = html.escape(template.replace("%key%", value), quote=False)
        parts.append(f'<p class="{html.escape(css_class, quote=True)}">{content}</p>')
    return "\n\n".join(parts)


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


def _normalize_heading(text: str) -> str:
    plain = re.sub(r"<[^>]+>", " ", html.unescape(str(text or "")))
    plain = re.sub(r"[*_`~]+", "", plain)
    return re.sub(r"\s+", " ", plain).strip().casefold()


def _strip_leading_heading(body: str, title: str, fmt: str) -> str:
    if fmt == "markdown":
        match = re.match(
            r"^\s*(?:#{1,2}\s+(.+?)\s*#*|<h([1-2])\b[^>]*>(.*?)</h\2>)\s*(?:\n|$)",
            body, re.I | re.S,
        )
        if match:
            candidate = match.group(1) or match.group(2) or match.group(3) or ""
            if _normalize_heading(candidate) == _normalize_heading(title):
                return body[match.end():].lstrip("\n")
    elif fmt == "html":
        match = re.match(r"^\s*<h([1-2])\b[^>]*>(.*?)</h\1>\s*", body, re.I | re.S)
        if match and _normalize_heading(match.group(2)) == _normalize_heading(title):
            return body[match.end():].lstrip()
    return body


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
        params: dict[str, str] = {}
        if fmt == "markdown":
            params, text = split_frontmatter(text)
            body = text.strip()
        elif fmt == "text":
            body = _text_body(text)
        else:
            body = text.strip()
        images: list[Path] = []
        if fmt in ("markdown", "html") and path is not None:
            body, images = _localize_images(body, self.loaded, path.parent)
        title = str(entry.get("title") or params.get("title") or "").strip()
        if not title:
            title = _first_heading(body, fmt) or str(entry.get("id") or "").strip()
        if not title:
            title = f"{part_title} {index + 1}".strip() if part_title else f"Chapter {index + 1}"
        sources = ([path] if path is not None else []) + images
        options = {
            "numbered": _bool_option(entry, params, "numbered", True),
            "heading": _bool_option(entry, params, "heading", True),
            "layout": _layout_option(entry, params),
        }
        return {
            "title": title, "body": body.strip(), "id": entry.get("id"), "part": entry.get("part"),
            "params": params, "format": fmt, "entry_config": copy.deepcopy(entry),
            "dir": path.parent if path is not None else None, **options,
        }, sources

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
        meta_rules = content.get("chapterMeta") or []
        for index, raw in enumerate(items):
            raw_part = raw.get("part") if isinstance(raw, dict) else None
            part_key = str(raw_part) if raw_part else ""
            if not groups or groups[-1][0] != part_key:
                groups.append((part_key, []))
            entry, sources = self._read_entry(raw, index, part_key)
            body = _strip_leading_heading(entry["body"], entry["title"], entry.get("format", "markdown"))
            meta_html = chapter_meta_html(meta_rules, entry.get("params") or {})
            entry["body"] = meta_html + "\n\n" + body if meta_html else body
            source_paths.extend(sources)
            groups[-1][1].append(entry)

        parts: list[Part] = []
        chapter_infos: list[dict] = []
        overall_index = 0
        for group_index, (part_title, entries) in enumerate(groups, start=1):
            part_id = slugify(part_title) if part_title else f"part-{group_index}"
            part = Part(id=part_id, title=part_title)
            if not part_title and len(groups) == 1:
                part.extra["unnamed_part"] = True
            display_number = 0
            for number, entry in enumerate(entries, start=1):
                overall_index += 1
                numbered = bool(entry.get("numbered", True))
                if numbered:
                    display_number += 1
                raw_entry = entry.get("entry_config") or {}
                chapter_id = str(raw_entry.get("id") or "").strip() or slugify(entry["title"])
                chapter = Chapter(
                    number=number,
                    title=entry["title"],
                    body=entry["body"],
                    params=entry.get("params") or {},
                    numbered=numbered,
                    display_number=display_number if numbered else None,
                    heading=bool(entry.get("heading", True)),
                    layout=str(entry.get("layout") or "default"),
                    id=chapter_id,
                )
                part.chapters.append(chapter)
                chapter_infos.append({
                    "chapter": chapter,
                    "title": entry["title"],
                    "id": chapter_id,
                    "params": entry.get("params") or {},
                    "number": number,
                    "display_number": display_number if numbered else None,
                    "index": overall_index,
                    "entry": raw_entry,
                    "dir": entry.get("dir"),
                })
            parts.append(part)

        resolved_decorations = decorations.resolve_chapter_decorations(content, chapter_infos, loaded)
        for info, resolved_item in zip(chapter_infos, resolved_decorations):
            chapter = info["chapter"]
            chapter.epitaph = resolved_item.get("epitaph")
            chapter.signoff = resolved_item.get("signoff")
            for kind in ("epitaph", "signoff"):
                item = resolved_item.get(kind)
                if item and isinstance(item.get("image"), Path):
                    source_paths.append(item["image"])
        decoration_css = decorations.decoration_stylesheet(content)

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
            extra={"canonical_key": loaded.data["id"], "decoration_css": decoration_css},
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
