"""Snippet loading and slot insertion."""

from __future__ import annotations

import html
import re
from pathlib import Path

from .errors import ConfigError
from .hooks import HookContext, load_hooks
from .render import common

PLACEHOLDER = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def values_for(model, lang: str, part=None, chapter=None) -> dict[str, str]:
    values = {
        "title": getattr(model, "title", "") if model else "",
        "subtitle": getattr(model, "subtitle", "") if model else "",
        "author": getattr(model, "author", "") if model else "",
        "language": lang or "",
        "series": getattr(model, "series_title", "") if model else "",
        "series_number": str(getattr(model, "series_number", "") or "") if model else "",
        "cycle": getattr(model, "cycle", "") if model else "",
        "number": str(getattr(model, "number", "") or "") if model else "",
        "part": getattr(part, "title", "") if part else "",
        "chapter": getattr(chapter, "title", "") if chapter else "",
    }
    return values


def render_snippet(
    text: str,
    values: dict[str, str],
    target: str,
    escape: bool = True,
) -> str:
    def replace(match):
        key = match.group(1)
        value = values.get(key, "")
        if target == "html" and escape:
            return html.escape(value, quote=False)
        return value
    return PLACEHOLDER.sub(replace, text)


def slot_text(
    loaded,
    slot: str,
    values: dict[str, str],
    target: str,
    work: Path | None = None,
    model=None,
    lang: str = "",
) -> str:
    """Return the combined snippet and hook text for a slot.

    `target` is `html` (PDF page), `epub` (EPUB Markdown body) or
    `epub-html` (EPUB XHTML head or navigation page). Markdown snippets are
    converted to HTML for the two HTML targets. The slot hook (`pdf_slot` for
    `html`, `epub_slot` for both EPUB targets) runs once per slot, also when no
    snippet is configured for that slot, and receives the combined text.
    """
    html_target = target in ("html", "epub-html")
    chunks: list[str] = []
    for injection in loaded.data.get("injections") or []:
        if injection.get("slot") != slot:
            continue
        path = loaded.resolve(injection["file"])
        if not path.is_file():
            raise ConfigError(f"injection file not found: {path}")
        raw = path.read_text(encoding="utf-8")
        fmt = injection.get("format", "html")
        if html_target:
            if fmt == "markdown":
                if work is None:
                    raise ConfigError("a work folder is needed to render a Markdown injection")
                text = render_snippet(raw, values, "markdown", escape=False)
                text = common.markdown_to_html(text, work, f"slot-{slot}-{len(chunks)}")
            else:
                text = render_snippet(raw, values, "html")
            chunks.append(text.strip())
        else:
            text = render_snippet(raw, values, "markdown", escape=False)
            chunks.append(text.strip())
    combined = "\n".join(chunk for chunk in chunks if chunk.strip())

    hooks = load_hooks(loaded)
    if html_target:
        hook_name = "pdf_slot" if target == "html" else "epub_slot"
        if hooks.has(hook_name):
            context = HookContext(
                loaded=loaded, book=model, lang=lang,
                stage="pdf" if target == "html" else "epub",
                slot=slot, work=work,
                data={"values": values, "html": combined, "text": combined},
            )
            changed = hooks.call(hook_name, context)
            if changed is not None:
                combined = str(changed).strip()
        return combined
    if hooks.has("epub_slot"):
        context = HookContext(
            loaded=loaded, book=model, lang=lang, stage="epub",
            slot=slot, work=work,
            data={"values": values, "markdown": combined, "text": combined},
        )
        changed = hooks.call("epub_slot", context)
        if changed is not None:
            combined = str(changed).strip()
    return combined
