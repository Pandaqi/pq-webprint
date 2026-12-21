"""Markdown source adapter.

A standalone book lists its parts and chapters in the config. Each chapter is
a Markdown file. Front matter in a chapter file can set its title.

    "source": {
      "adapter": "markdown",
      "root": "book",
      "title": "A Small Example",
      "blurb": "One short example book.",
      "parts": [
        {"title": "Part One", "chapters": [
          {"file": "chapters/01.md"},
          {"file": "chapters/02.md", "title": "The Second Chapter"}
        ]}
      ]
    }
"""

from __future__ import annotations

import re
from pathlib import Path

from ..config.defaults import deep_merge
from ..errors import ConfigError
from .base import BookModel, Chapter, Part
from .content import _bool_option as _option_bool, _layout_option as _option_layout


def split_frontmatter(text: str) -> tuple[dict[str, str], str]:
    text = text.lstrip("\ufeff")
    if not text.startswith("---"):
        return {}, text
    end = re.search(r"\n---\s*\n", text[3:])
    if not end:
        return {}, text
    raw = text[3:3 + end.start()]
    body = text[3 + end.end():]
    data: dict[str, str] = {}
    for line in raw.splitlines():
        match = re.match(r"^([A-Za-z0-9_-]+):\s*(.*)$", line)
        if not match:
            continue
        key, value = match.group(1), match.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        data[key] = value
    return data, body


class MarkdownAdapter:
    name = "markdown"

    def __init__(self, loaded):
        self.loaded = loaded

    def _source(self, lang: str) -> dict:
        base = dict(self.loaded.data.get("source") or {})
        lang_source = ((self.loaded.data.get("languages") or {}).get(lang) or {}).get("source") or {}
        locale_source = (((self.loaded.data.get("locales") or {}).get(lang) or {}).get("source")) or {}
        return deep_merge(deep_merge(base, lang_source), locale_source)

    def _root(self, source: dict) -> Path:
        root = source.get("root") or "."
        return self.loaded.resolve(root)

    def _read_file(self, path: Path, fallback_title: str) -> tuple[str, str]:
        if not path.is_file():
            raise ConfigError(f"chapter file not found: {path}")
        meta, body = split_frontmatter(path.read_text(encoding="utf-8"))
        return meta.get("title") or fallback_title, body.strip()

    def _part_from(self, part_spec: dict, root: Path, index: int, source: dict) -> Part:
        title = part_spec.get("title") or f"Part {roman(index)}"
        part_id = part_spec.get("id") or f"part-{index}"
        chapters_spec = part_spec.get("chapters") or []
        chapters: list[Chapter] = []
        sources: list[Path] = []
        display_number = 0
        for number, item in enumerate(chapters_spec, start=1):
            if isinstance(item, str):
                item = {"file": item}
            file_value = item.get("file")
            if not file_value:
                raise ConfigError(f"source.parts[{index - 1}] chapter {number} has no file")
            path = (root / file_value).resolve()
            title_fallback = item.get("title") or f"Chapter {number}"
            read_title, body = self._read_file(path, title_fallback)
            meta, _body = split_frontmatter(path.read_text(encoding="utf-8"))
            numbered = _option_bool(item, meta, "numbered", True)
            if numbered:
                display_number += 1
            chapters.append(Chapter(
                number=int(item.get("number") or number),
                title=item.get("title") or read_title,
                body=body,
                source=path,
                params=meta,
                numbered=numbered,
                display_number=display_number if numbered else None,
                heading=_option_bool(item, meta, "heading", True),
                layout=_option_layout(item, meta),
            ))
            sources.append(path)
        if not chapters:
            raise ConfigError(f"part '{title}' has no chapters")
        blurb = part_spec.get("blurb") or ""
        if part_spec.get("blurbFile"):
            blurb_path = (root / part_spec["blurbFile"]).resolve()
            blurb = blurb_path.read_text(encoding="utf-8").strip()
            sources.append(blurb_path)
        poem = ""
        if part_spec.get("poemFile"):
            poem_path = (root / part_spec["poemFile"]).resolve()
            _meta, poem = self._read_file(poem_path, "")
            sources.append(poem_path)
        part = Part(
            id=part_id,
            title=title,
            blurb=blurb,
            chapters=chapters,
            poem=poem,
            extra={"sources": sources},
        )
        if part_spec.get("icon"):
            icon_path = (root / part_spec["icon"]).resolve()
            part.icon = icon_path
            sources.append(icon_path)
        part.extra["source_paths"] = list(sources)
        return part

    def load_book(self, loaded, lang: str) -> BookModel:
        source = self._source(lang)
        root = self._root(source)
        lang_config = (loaded.data.get("languages") or {}).get(lang) or {}
        parts_spec = source.get("parts")
        if not parts_spec and source.get("chapters"):
            parts_spec = [{
                "title": source.get("partTitle") or "",
                "chapters": source.get("chapters"),
            }]
        if not parts_spec:
            files = sorted(
                path for path in root.glob("*.md")
                if path.name.lower() not in ("readme.md",)
            ) if root.is_dir() else []
            if not files:
                raise ConfigError(f"no chapters found for '{lang}' in {root}")
            parts_spec = [{
                "title": source.get("partTitle") or "",
                "chapters": [path.name for path in files],
            }]
        parts = [self._part_from(spec, root, index, source) for index, spec in enumerate(parts_spec, start=1)]
        if len(parts) == 1 and not parts[0].title and not source.get("partTitle"):
            # A single undivided book needs no part opener or part navigation.
            parts[0].extra["unnamed_part"] = True

        metadata = loaded.data.get("metadata") if isinstance(loaded.data.get("metadata"), dict) else {}
        locale_meta = (((loaded.data.get("locales") or {}).get(lang) or {}).get("metadata")) or {}
        title = (
            lang_config.get("title")
            or locale_meta.get("title")
            or source.get("title")
            or metadata.get("title")
            or loaded.data["id"]
        )
        blurb = locale_meta.get("description") or source.get("blurb") or metadata.get("description") or ""
        extra_sources: list[Path] = []
        if source.get("blurbFile"):
            blurb_path = (root / source["blurbFile"]).resolve()
            blurb = blurb_path.read_text(encoding="utf-8").strip()
            extra_sources.append(blurb_path)
        series = source.get("series") or ""
        series_number = source.get("seriesNumber")
        number = int(series_number or 0)
        if not series:
            series = ""
        author = locale_meta.get("author") or metadata.get("author") or loaded.data.get("author") or ""
        subtitle = (
            source.get("subtitle")
            or lang_config.get("subtitle")
            or locale_meta.get("subtitle")
            or metadata.get("subtitle")
            or ""
        )
        model = BookModel(
            id=loaded.data["id"],
            lang=lang,
            title=title,
            author=author,
            blurb=" ".join(str(blurb).split()),
            subtitle=subtitle,
            series_title=series,
            series_number=series_number,
            number=number,
            parts=parts,
            extra={"canonical_key": loaded.data["id"]},
            source_paths=[
                path for part in parts
                for path in part.extra.pop("sources", part.extra.pop("source_paths", []))
            ] + extra_sources,
        )
        return model


def roman(number: int) -> str:
    values = ((10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"))
    out = ""
    for value, symbol in values:
        while number >= value:
            out += symbol
            number -= value
    return out
