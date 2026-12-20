"""Optional per-book Python hooks."""

from __future__ import annotations

import importlib.util
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .errors import ConfigError

HOOK_NAMES = (
    "transform_book",
    "pdf_head",
    "pdf_slot",
    "epub_css",
    "epub_slot",
    "after_artifact",
)


@dataclass
class HookContext:
    """Values passed to a hook.

    Attributes: loaded config, book model, language, stage, slot, work folder,
    and a free `data` mapping for extra values. Each hook receives one context
    object. Slot hooks read the current text from `context.data["text"]` and
    return new text. A hook returns text, CSS, a modified book model, or a file
    path. A hook that returns None changes nothing.
    """

    loaded: Any
    book: Any = None
    lang: str = ""
    stage: str = ""
    slot: str = ""
    work: Path | None = None
    data: dict = field(default_factory=dict)


class Hooks:
    def __init__(self, module):
        self.module = module

    def has(self, name: str) -> bool:
        return bool(self.module and callable(getattr(self.module, name, None)))

    def call(self, name: str, *args):
        function = getattr(self.module, name, None)
        if callable(function):
            return function(*args)
        return None


def load_hooks(loaded) -> Hooks:
    value = (loaded.data.get("hooks") or {}).get("module")
    if not value:
        return Hooks(None)
    path = loaded.resolve(value)
    if not path.is_file():
        raise ConfigError(f"hook module not found: {path}")
    spec = importlib.util.spec_from_file_location(f"bookpipe_hooks_{loaded.data['id']}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return Hooks(module)
