"""The shared book model every source adapter returns."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Chapter:
    number: int
    title: str
    body: str
    source: Path | None = None
    params: dict = field(default_factory=dict)
    numbered: bool = True
    display_number: int | None = None
    heading: bool = True
    layout: str = "default"
    id: str = ""
    epitaph: dict | None = None
    signoff: dict | None = None

    @property
    def label(self) -> str:
        if not self.numbered:
            return self.title
        number = self.display_number if self.display_number is not None else self.number
        return f"{number}. {self.title}"


@dataclass
class Part:
    id: str
    title: str
    blurb: str = ""
    icon: Path | None = None
    chapters: list[Chapter] = field(default_factory=list)
    poem: str = ""
    meta: list[dict] = field(default_factory=list)
    meta_note: str = ""
    extra: dict = field(default_factory=dict)


@dataclass
class BookModel:
    id: str
    lang: str
    title: str
    author: str
    blurb: str = ""
    subtitle: str = ""
    series_title: str = ""
    series_number: int | None = None
    cycle: str = ""
    number: int = 0
    parts: list[Part] = field(default_factory=list)
    extra: dict = field(default_factory=dict)
    source_paths: list[Path] = field(default_factory=list)

    @property
    def story_titles(self) -> list[str]:
        return [part.title for part in self.parts]

    @property
    def chapters(self) -> list[Chapter]:
        return [chapter for part in self.parts for chapter in part.chapters]

    def chapters_of(self, part: Part) -> list[Chapter]:
        return list(part.chapters)

    def to_manifest_entry(self, slug: str) -> dict:
        extra = self.extra
        return {
            "lang": self.lang,
            "slug": slug,
            "title": self.title,
            "number": self.number,
            "cycle": self.cycle,
            "cycle_number": extra.get("cycle_number", 0),
            "period_pair": extra.get("period_pair", 0),
            "stories": [
                {
                    "title": part.title,
                    "uniqueID": part.extra.get("uniqueID", part.id),
                    "timeperiod": part.extra.get("timeperiod", ""),
                }
                for part in self.parts
            ],
        }
