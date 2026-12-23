"""Shared printconfig normalization and config inheritance.

One printconfig format serves both the Python book pipeline and the
TypeScript/browser pipeline. Legacy keys from earlier configs are mapped here,
so every later stage reads one normalized structure.
"""

from __future__ import annotations

import copy
import json
import os
import re
from pathlib import Path

from ..errors import ConfigError
from .defaults import deep_merge
from .pools import resolve_pool

INHERIT_KEYS = ("include", "extends")
CONTENT_KEYS = ("frontMatter", "chapters", "backMatter")
TRIM_BY_PRESET = {
    "a4": "a4",
    "a5": "a5",
    "letter": "letter",
    "half-letter": "5.5x8.5in",
    "5.5x8.5in": "5.5x8.5in",
    "6x9in": "6x9in",
}
UNIT_TO_INCHES = {"in": 1.0, "mm": 1.0 / 25.4, "cm": 1.0 / 2.54, "pt": 1.0 / 72.0, "px": 1.0 / 96.0}


def slugify(value: str) -> str:
    text = re.sub(r"[^a-z0-9]+", "-", (value or "").lower()).strip("-")
    return text or "book"


def _refs(value) -> list[str]:
    if isinstance(value, str):
        return [value] if value else []
    if isinstance(value, list):
        return [item for item in value if isinstance(item, str) and item]
    return []


def _rebase(ref, fragment_dir: Path, base_dir: Path):
    if not isinstance(ref, str) or not ref:
        return ref
    if re.match(r"^[a-z][a-z0-9+.-]*:", ref, re.I) or Path(ref).is_absolute():
        return ref
    target = (fragment_dir / ref).resolve()
    try:
        return Path(os.path.relpath(target, base_dir)).as_posix()
    except ValueError:
        return target.as_posix()


def _rebase_list(values, fragment_dir: Path, base_dir: Path):
    if not isinstance(values, list):
        return values
    return [_rebase(item, fragment_dir, base_dir) for item in values]


def _rebase_chapters(items, fragment_dir: Path, base_dir: Path):
    if not isinstance(items, list):
        return items
    result = []
    for item in items:
        if isinstance(item, str):
            result.append(_rebase(item, fragment_dir, base_dir))
        elif isinstance(item, dict):
            entry = copy.deepcopy(item)
            if entry.get("file"):
                entry["file"] = _rebase(entry["file"], fragment_dir, base_dir)
            for key in ("epitaph", "signoff"):
                block = entry.get(key)
                if isinstance(block, dict) and isinstance(block.get("image"), str):
                    block["image"] = _rebase(block["image"], fragment_dir, base_dir)
            result.append(entry)
        else:
            result.append(item)
    return result


def _rebase_source(source, fragment_dir: Path, base_dir: Path):
    if not isinstance(source, dict):
        return source
    entry = copy.deepcopy(source)
    root = source.get("root")
    has_root = isinstance(root, str) and bool(root)
    for key in ("root", "blurbFile", "poemFile", "icon"):
        if entry.get(key):
            entry[key] = _rebase(entry[key], fragment_dir, base_dir)
    if not has_root and isinstance(entry.get("chapters"), list):
        entry["chapters"] = _rebase_chapters(entry["chapters"], fragment_dir, base_dir)
    if isinstance(entry.get("parts"), list):
        parts = []
        for part in entry["parts"]:
            if not isinstance(part, dict):
                parts.append(part)
                continue
            block = copy.deepcopy(part)
            for key in ("icon", "poemFile", "blurbFile"):
                if block.get(key):
                    block[key] = _rebase(block[key], fragment_dir, base_dir)
            if not has_root and isinstance(block.get("chapters"), list):
                block["chapters"] = _rebase_chapters(block["chapters"], fragment_dir, base_dir)
            parts.append(block)
        entry["parts"] = parts
    return entry


def _rebase_block_refs(block, fragment_dir: Path, base_dir: Path):
    if not isinstance(block, dict):
        return block
    entry = copy.deepcopy(block)
    if isinstance(entry.get("css"), list):
        entry["css"] = _rebase_list(entry["css"], fragment_dir, base_dir)
    if isinstance(entry.get("cssFiles"), list):
        entry["cssFiles"] = _rebase_list(entry["cssFiles"], fragment_dir, base_dir)
    fonts = entry.get("fonts")
    if isinstance(fonts, dict):
        rebased_fonts = {}
        for name, value in fonts.items():
            if name.endswith("Family") or not isinstance(value, str) or not value:
                rebased_fonts[name] = value
            else:
                rebased_fonts[name] = _rebase(value, fragment_dir, base_dir)
        entry["fonts"] = rebased_fonts
    if isinstance(entry.get("frontMatter"), list):
        items = []
        for item in entry["frontMatter"]:
            if isinstance(item, dict):
                copy_item = copy.deepcopy(item)
                for key in ("template", "image"):
                    if copy_item.get(key):
                        copy_item[key] = _rebase(copy_item[key], fragment_dir, base_dir)
                items.append(copy_item)
            else:
                items.append(item)
        entry["frontMatter"] = items
    return entry


def _rebase_cover_refs(cover, fragment_dir: Path, base_dir: Path):
    if not isinstance(cover, dict):
        return cover
    entry = copy.deepcopy(cover)
    for map_key in ("assets", "fonts"):
        table = entry.get(map_key)
        if not isinstance(table, dict):
            continue
        rebased = {}
        for name, value in table.items():
            if isinstance(value, str):
                rebased[name] = _rebase(value, fragment_dir, base_dir)
                continue
            if isinstance(value, dict):
                item = copy.deepcopy(value)
                for ref_key in ("path", "file", "src"):
                    if isinstance(item.get(ref_key), str):
                        item[ref_key] = _rebase(item[ref_key], fragment_dir, base_dir)
                rebased[name] = item
                continue
            rebased[name] = value
        entry[map_key] = rebased
    for key in ("htmlFile", "html_file"):
        if isinstance(entry.get(key), str):
            entry[key] = _rebase(entry[key], fragment_dir, base_dir)
    for key in ("image", "sourceImage", "source_image"):
        value = entry.get(key)
        if isinstance(value, str) and not value.startswith("asset:"):
            entry[key] = _rebase(value, fragment_dir, base_dir)
    for key in ("front", "back", "spine"):
        if isinstance(entry.get(key), dict):
            entry[key] = _rebase_cover_refs(entry[key], fragment_dir, base_dir)
    return entry


def _rebase_store_refs(holder, fragment_dir: Path, base_dir: Path):
    if not isinstance(holder, dict):
        return holder
    entry = copy.deepcopy(holder)
    languages = entry.get("languages")
    if not isinstance(languages, dict):
        return entry
    for lang, lang_block in languages.items():
        if not isinstance(lang_block, dict):
            continue
        store = lang_block.get("store")
        if not isinstance(store, dict):
            continue
        description = store.get("description")
        if isinstance(description, dict) and isinstance(description.get("file"), str):
            description["file"] = _rebase(description["file"], fragment_dir, base_dir)
    return entry


def _rebase_sidecar_ref(entry, key: str, fragment_dir: Path, base_dir: Path):
    if key in ("cover", "wrap"):
        return _rebase_cover_refs(entry, fragment_dir, base_dir)
    return _rebase_store_refs(entry, fragment_dir, base_dir)


def _rebase_config_refs(data: dict, fragment_dir: Path, base_dir: Path) -> dict:
    out = copy.deepcopy(data)
    for key in ("cover", "wrap", "store"):
        value = out.get(key)
        if isinstance(value, str):
            out[key] = _rebase(value, fragment_dir, base_dir)
            continue
        if isinstance(value, dict):
            entry = copy.deepcopy(value)
            if isinstance(entry.get("file"), str):
                entry["file"] = _rebase(entry["file"], fragment_dir, base_dir)
            out[key] = _rebase_sidecar_ref(entry, key, fragment_dir, base_dir)
    if isinstance(out.get("cover"), dict):
        out["cover"] = _rebase_cover_refs(out["cover"], fragment_dir, base_dir)
    if isinstance(out.get("wrap"), dict):
        out["wrap"] = _rebase_cover_refs(out["wrap"], fragment_dir, base_dir)
    if any(key in out for key in ("front", "back", "spine", "assets", "fonts")):
        out = _rebase_cover_refs(out, fragment_dir, base_dir)
    out = _rebase_store_refs(out, fragment_dir, base_dir)
    if isinstance(out.get("source"), dict):
        out["source"] = _rebase_source(out["source"], fragment_dir, base_dir)
    if isinstance(out.get("content"), dict):
        content = out["content"]
        for key in CONTENT_KEYS:
            if isinstance(content.get(key), list):
                content[key] = _rebase_chapters(content[key], fragment_dir, base_dir)
        for key in ("epitaph", "signoff"):
            block = content.get(key)
            if isinstance(block, dict) and isinstance(block.get("image"), str):
                block["image"] = _rebase(block["image"], fragment_dir, base_dir)
    for kind in ("pdf", "epub"):
        if isinstance(out.get(kind), dict):
            out[kind] = _rebase_block_refs(out[kind], fragment_dir, base_dir)
    if isinstance(out.get("outputs"), dict):
        for kind in ("pdf", "epub"):
            if isinstance(out["outputs"].get(kind), dict):
                out["outputs"][kind] = _rebase_block_refs(out["outputs"][kind], fragment_dir, base_dir)
    if isinstance(out.get("style"), dict):
        out["style"] = _rebase_block_refs(out["style"], fragment_dir, base_dir)
    if isinstance(out.get("injections"), list):
        items = []
        for item in out["injections"]:
            if isinstance(item, dict):
                entry = copy.deepcopy(item)
                if entry.get("file"):
                    entry["file"] = _rebase(entry["file"], fragment_dir, base_dir)
                items.append(entry)
            else:
                items.append(item)
        out["injections"] = items
    if isinstance(out.get("metadata"), dict) and out["metadata"].get("cover"):
        out["metadata"]["cover"] = _rebase(out["metadata"]["cover"], fragment_dir, base_dir)
    hooks = out.get("hooks")
    if isinstance(hooks, str):
        out["hooks"] = _rebase(hooks, fragment_dir, base_dir)
    elif isinstance(hooks, list):
        out["hooks"] = _rebase_list(hooks, fragment_dir, base_dir)
    elif isinstance(hooks, dict) and hooks.get("module"):
        out["hooks"]["module"] = _rebase(hooks["module"], fragment_dir, base_dir)
    for key in ("projectFile", "storeProfile"):
        if out.get(key):
            out[key] = _rebase(out[key], fragment_dir, base_dir)
    if isinstance(out.get("languages"), dict):
        for entry in out["languages"].values():
            if isinstance(entry, dict) and isinstance(entry.get("source"), dict):
                entry["source"] = _rebase_source(entry["source"], fragment_dir, base_dir)
    if isinstance(out.get("locales"), dict):
        for locale, block in list(out["locales"].items()):
            if isinstance(block, dict):
                out["locales"][locale] = _rebase_config_refs(block, fragment_dir, base_dir)
    return out


def resolve_inheritance(data: dict, config_path: Path) -> tuple[dict, list[Path]]:
    """Apply `include` then `extends`; return merged data and parent files.

    Relative paths inside an inherited fragment are rebased to the folder of
    the main config so chapter, CSS, snippet and hook paths keep working.
    """
    base_dir = config_path.resolve().parent
    used: list[Path] = []

    def load_fragment(path: Path, stack: tuple[Path, ...]) -> dict:
        resolved = path.resolve()
        if resolved in stack:
            chain = " -> ".join(str(item) for item in (*stack, resolved))
            raise ConfigError(f"printconfig inheritance cycle: {chain}")
        try:
            raw = json.loads(resolved.read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise ConfigError(f"config fragment not found: {resolved}") from None
        except (OSError, ValueError) as error:
            raise ConfigError(f"config fragment is not valid JSON: {resolved}: {error}") from None
        if not isinstance(raw, dict):
            raise ConfigError(f"config fragment must hold a JSON object: {resolved}")
        used.append(resolved)
        merged: dict = {}
        next_stack = (*stack, resolved)
        for ref in _refs(raw.get("include")) + _refs(raw.get("extends")):
            merged = deep_merge(merged, load_fragment(resolved.parent / ref, next_stack))
        own = {key: value for key, value in raw.items() if key not in INHERIT_KEYS}
        own = _rebase_config_refs(own, resolved.parent, base_dir)
        return deep_merge(merged, own)

    merged: dict = {}
    root_stack = (config_path.resolve(),)
    for ref in _refs(data.get("include")) + _refs(data.get("extends")):
        merged = deep_merge(merged, load_fragment(base_dir / ref, root_stack))
    own = {key: value for key, value in data.items() if key not in INHERIT_KEYS}
    return deep_merge(merged, own), used


def _clean_sidecar(content: dict) -> dict:
    return {key: value for key, value in content.items() if key not in ("formatVersion", "version", "id", "$schema")}


def _read_sidecar(path: Path, stack: tuple[Path, ...]) -> tuple[dict, Path]:
    resolved = path.resolve()
    if resolved in stack:
        chain = " -> ".join(str(item) for item in (*stack, resolved))
        raise ConfigError(f"config sidecar cycle: {chain}")
    try:
        raw = json.loads(resolved.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigError(f"config sidecar not found: {resolved}") from None
    except (OSError, ValueError) as error:
        raise ConfigError(f"config sidecar is not valid JSON: {resolved}: {error}") from None
    if not isinstance(raw, dict):
        raise ConfigError(f"config sidecar must hold a JSON object: {resolved}")
    content, _ = resolve_inheritance(raw, resolved)
    content = _clean_sidecar(normalize_layer(content))
    return content, resolved


def resolve_sidecar(key: str, value, base_dir: Path, stack: tuple[Path, ...] = ()) -> dict:
    if value is None:
        return {}
    if isinstance(value, str):
        content, path = _read_sidecar(base_dir / value, stack)
        return _rebase_sidecar_ref(content, key, path.parent, base_dir)
    if not isinstance(value, dict):
        raise ConfigError(f"{key} must be a file path or object")
    file_value = value.get("file")
    inline = {item: data for item, data in value.items() if item != "file"}
    base: dict = {}
    if isinstance(file_value, str):
        content, path = _read_sidecar(base_dir / file_value, stack)
        base = _rebase_sidecar_ref(content, key, path.parent, base_dir)
    inline = _rebase_sidecar_ref(inline, key, base_dir, base_dir)
    return deep_merge(base, inline)


def resolve_sidecars(data: dict, base_dir: Path) -> dict:
    has_cover = data.get("cover") is not None
    has_wrap = data.get("wrap") is not None
    has_store = data.get("store") is not None
    if not (has_cover or has_wrap or has_store):
        return data
    result = copy.deepcopy(data)
    if has_cover or has_wrap:
        cover = resolve_sidecar("cover", data.get("cover"), base_dir)
        wrap = resolve_sidecar("wrap", data.get("wrap"), base_dir)
        result["cover"] = deep_merge(cover, wrap)
        result.pop("wrap", None)
    if has_store:
        store = resolve_sidecar("store", data.get("store"), base_dir)
        result.pop("store", None)
        result = deep_merge(result, store)
    return result


def normalize_layer(data: dict) -> dict:
    """Apply key aliases that must happen before defaults and themes merge."""
    out = copy.deepcopy(data)
    if "version" in out:
        version = out.pop("version")
        if "formatVersion" not in out:
            out["formatVersion"] = version
    outputs = out.pop("outputs", None)
    if isinstance(outputs, dict):
        for kind in ("pdf", "epub", "reader"):
            block = outputs.get(kind)
            if isinstance(block, dict):
                own = out.get(kind) if isinstance(out.get(kind), dict) else {}
                # The legacy outputs block is the base; top-level keys win.
                out[kind] = deep_merge(block, own)
    return out


def _normalize_hooks(value) -> dict:
    refs: list[str] = []
    if isinstance(value, str):
        refs = [value]
    elif isinstance(value, list):
        refs = [item for item in value if isinstance(item, str) and item]
    elif isinstance(value, dict):
        module = value.get("module")
        if isinstance(module, str) and module:
            refs = [module]
    for ref in refs:
        if ref.lower().endswith((".js", ".mjs", ".cjs")):
            continue
        return {"module": ref}
    return {}


def _style_css(style: dict, typography: dict | None = None) -> str:
    rules: list[str] = []
    body: list[str] = []
    if style.get("fontFamily"):
        body.append(f"font-family: {style['fontFamily']};")
    if style.get("fontSize") is not None:
        body.append(f"font-size: {style['fontSize']}pt;")
    if style.get("lineHeight") is not None:
        body.append(f"line-height: {style['lineHeight']};")
    colors = style.get("colors") if isinstance(style.get("colors"), dict) else {}
    if colors.get("text"):
        body.append(f"color: {colors['text']};")
    if colors.get("background"):
        body.append(f"background-color: {colors['background']};")
    typo = typography if isinstance(typography, dict) else {}
    if typo.get("fontSize") is not None:
        body.append(f"font-size: {typo['fontSize']}pt;")
    if typo.get("lineHeight") is not None:
        body.append(f"line-height: {typo['lineHeight']};")
    if typo.get("textColor"):
        body.append(f"color: {typo['textColor']};")
    if body:
        rules.append("body { " + " ".join(body) + " }")
    if style.get("paragraphSpacing") is not None:
        rules.append(f"p {{ margin: 0 0 {style['paragraphSpacing']}pt; }}")
    elif typo.get("paragraphSpacing") is not None:
        rules.append(f"p {{ margin: 0 0 {typo['paragraphSpacing']}pt; }}")
    heading = typo.get("headingColor") or colors.get("accent")
    if heading:
        rules.append(f"h1, h2, h3, a {{ color: {heading}; }}")
    muted = typo.get("mutedColor") or colors.get("muted")
    if muted:
        rules.append(f"blockquote, figcaption {{ color: {muted}; }}")
    if typo.get("align") in ("left", "center", "right"):
        rules.append(f"p {{ text-align: {typo['align']}; }}")
    if isinstance(style.get("css"), str) and style["css"].strip():
        rules.append(style["css"])
    return "\n".join(rules)


def _drop_front(block: dict, name: str) -> None:
    items = block.get("frontMatter")
    if not isinstance(items, list):
        return
    block["frontMatter"] = [
        item for item in items
        if (item if isinstance(item, str) else item.get("type")) != name
    ]


def _derived_trim(page: dict) -> str | None:
    preset = page.get("preset")
    if isinstance(preset, str) and preset.lower() in TRIM_BY_PRESET:
        return TRIM_BY_PRESET[preset.lower()]
    width = page.get("width")
    height = page.get("height")
    unit = page.get("unit") or "pt"
    if not isinstance(width, (int, float)) or not isinstance(height, (int, float)):
        return None
    factor = UNIT_TO_INCHES.get(unit)
    if factor is None:
        return None
    width_in, height_in = width * factor, height * factor
    from ..cover.spec import TRIMS

    for name, entry in TRIMS.items():
        if abs(entry["width_in"] - width_in) < 0.02 and abs(entry["height_in"] - height_in) < 0.02:
            return name
    return None


def _join_root(root: str, file: str) -> str:
    if not root or root == ".":
        return file
    return root.rstrip("/") + "/" + file.lstrip("/")


def _source_chapters(source: dict) -> list:
    """Derive content chapters from a bookpipe-style `source` block."""
    root = source.get("root") if isinstance(source.get("root"), str) else ""
    entries: list = []
    parts = source.get("parts")
    if isinstance(parts, list):
        for part in parts:
            if isinstance(part, dict) and isinstance(part.get("chapters"), list):
                entries.extend(part["chapters"])
    elif isinstance(source.get("chapters"), list):
        entries.extend(source["chapters"])
    result = []
    for item in entries:
        if isinstance(item, str):
            result.append({"file": _join_root(root, item)})
            continue
        if not isinstance(item, dict):
            continue
        entry = copy.deepcopy(item)
        if isinstance(entry.get("file"), str):
            entry["file"] = _join_root(root, entry["file"])
        result.append(entry)
    return result


def normalize_resolved(data: dict, explicit_adapter: bool = False, explicit_trim: bool = False) -> dict:
    """Normalize the fully merged config into the canonical shared shape."""
    out = normalize_layer(data)
    if out.get("formatVersion") != 1:
        raise ConfigError("formatVersion must be 1")
    metadata = out.get("metadata") if isinstance(out.get("metadata"), dict) else {}
    metadata = copy.deepcopy(metadata)
    source_raw = out.get("source") if isinstance(out.get("source"), dict) else {}
    for key, source_key in (("title", "title"), ("subtitle", "subtitle"), ("description", "blurb"), ("author", "author")):
        if not metadata.get(key) and source_raw.get(source_key):
            metadata[key] = source_raw[source_key]
    author = out.get("author") or metadata.get("author") or ""
    if author and not metadata.get("author"):
        metadata["author"] = author
    out["author"] = author
    out["metadata"] = metadata
    out["id"] = slugify(str(out.get("id") or metadata.get("title") or "book"))

    for kind in ("pdf", "epub", "reader"):
        if not isinstance(out.get(kind), dict):
            out[kind] = {}
    pdf = out["pdf"]
    epub = out["epub"]

    for block in (pdf, epub):
        css = block.get("css")
        if isinstance(css, str):
            block["css"] = []
            inline = block.get("inlineCss") or ""
            block["inlineCss"] = (inline + "\n" + css).strip()
        elif not isinstance(css, list):
            block["css"] = []
    style = out.get("style") if isinstance(out.get("style"), dict) else {}
    typography = pdf.get("typography") if isinstance(pdf.get("typography"), dict) else None
    style_css = _style_css(style, typography)
    style_files = [item for item in (style.get("cssFiles") or []) if isinstance(item, str)]
    for block in (pdf, epub):
        files = block["css"]
        for item in style_files:
            if item not in files:
                files.append(item)
        inline = block.get("inlineCss") or ""
        if style_css:
            inline = (inline + "\n" + style_css).strip()
        if inline:
            block["inlineCss"] = inline

    features = out.get("features") if isinstance(out.get("features"), dict) else {}
    if features.get("toc") is False:
        for block in (pdf, epub):
            setting = block.get("toc")
            if setting is None or setting is False:
                _drop_front(block, "toc")
    if features.get("cover") is False:
        epub["cover"] = False
    if features.get("outline") is False:
        pdf["outline"] = False

    ptoc = pdf.get("toc")
    if isinstance(ptoc, bool):
        if not ptoc:
            _drop_front(pdf, "toc")
        pdf["toc"] = {"pageNumbers": bool(ptoc), "icons": False}
    elif isinstance(ptoc, dict) and ptoc.get("enabled") is False:
        _drop_front(pdf, "toc")
        ptoc["pageNumbers"] = False
    etoc = epub.get("toc")
    if isinstance(etoc, bool):
        epub["toc"] = {"depth": 2, "visible": bool(etoc)}
    elif isinstance(etoc, dict) and etoc.get("enabled") is False:
        etoc["visible"] = False

    page = pdf.get("page") if isinstance(pdf.get("page"), dict) else {}
    if not explicit_trim:
        derived = _derived_trim(page)
        if derived:
            pdf["trim"] = derived

    content = out.get("content") if isinstance(out.get("content"), dict) else {}
    has_content = any(content.get(key) for key in CONTENT_KEYS)
    source_block = out.get("source") if isinstance(out.get("source"), dict) else None
    if not has_content and isinstance(source_block, dict):
        derived = _source_chapters(source_block)
        if derived:
            content = {**content, "chapters": derived}
            out["content"] = content
            has_content = True
    if isinstance(out.get("source"), dict):
        if not explicit_adapter and not out["source"].get("adapter"):
            out["source"]["adapter"] = "content" if has_content else "markdown"
    elif not explicit_adapter:
        out["source"] = {"adapter": "content" if has_content else "markdown"}

    languages = out.get("languages") if isinstance(out.get("languages"), dict) else {}
    if not languages:
        lang = metadata.get("language") or "en"
        languages = {str(lang): {"slug": out["id"]}}
    else:
        languages = copy.deepcopy(languages)
        for code, entry in list(languages.items()):
            if not isinstance(entry, dict):
                entry = {}
                languages[code] = entry
            entry.setdefault("slug", out["id"])
    out["languages"] = languages

    meta_lang = metadata.get("language") or next(iter(languages), "en")
    lang_block = languages.get(meta_lang) if isinstance(languages.get(meta_lang), dict) else {}
    store_block = lang_block.get("store") if isinstance(lang_block.get("store"), dict) else {}
    for key in ("keywords", "publisher", "subtitle", "title", "author"):
        if store_block.get(key) and not metadata.get(key):
            value = store_block[key]
            if key == "keywords" and isinstance(value, dict):
                value = resolve_pool(value, f"{out['id']}:{meta_lang}:keywords")
            metadata[key] = copy.deepcopy(value)
    if isinstance(store_block.get("description"), str) and not metadata.get("description"):
        metadata["description"] = store_block["description"]

    out["hooks"] = _normalize_hooks(out.get("hooks"))
    layout = epub.get("layout")
    if layout not in (None, "reflowable"):
        raise ConfigError(
            "epub.layout 'fixed' is not supported by bookpipe; use reflowable or the JavaScript package"
        )
    return out
