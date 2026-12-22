from __future__ import annotations

import copy
import html
import re
from pathlib import Path

from ..errors import ConfigError
from ..config.normalize import slugify

TOKEN = re.compile(r"\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}")
LEGACY_TOKEN = re.compile(r"%key%")
IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif")
IMAGE_EXT = re.compile(r"\.(?:png|jpe?g|webp|gif|svg|avif)(?:[?#].*)?$", re.I)
MARKDOWN_IMAGE = re.compile(r"^!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+[^)]*)?\)$")
FALSE_VALUES = ("false", "off", "none", "no", "0")

FIELD_NAMES = {
    "text": "text", "template": "template", "image": "image", "imagealt": "imageAlt",
    "alt": "imageAlt", "html": "html", "layout": "layout", "placement": "placement",
    "class": "class", "param": "param", "values": "values", "counter": "counter",
    "chapternumber": "chapterNumber", "indexby": "indexBy", "enabled": "enabled",
}


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def _looks_like_mapping(block: list[str]) -> bool:
    for line in block:
        stripped = line.strip()
        if not stripped or stripped.startswith(("#", "<")):
            continue
        if not re.match(r"^[A-Za-z0-9_.-]+\s*:", stripped):
            return False
    return True


def _parse_map(lines: list[str], start: int, end: int, prefix: str = "", indent: int = 0) -> dict[str, str]:
    result: dict[str, str] = {}
    index = start
    while index < end:
        raw = lines[index]
        if not raw.strip() or raw.lstrip().startswith("#"):
            index += 1
            continue
        current_indent = len(raw) - len(raw.lstrip())
        if current_indent < indent:
            break
        if current_indent > indent:
            index += 1
            continue
        stripped = raw.strip()
        if ":" not in stripped:
            index += 1
            continue
        key, value = stripped.split(":", 1)
        key = key.strip()
        value = value.strip()
        index += 1
        full = f"{prefix}.{key}" if prefix else key
        if value in ("|", ">") or value == "":
            block: list[str] = []
            while index < end:
                line = lines[index]
                if not line.strip():
                    block.append("")
                    index += 1
                    continue
                line_indent = len(line) - len(line.lstrip())
                if line_indent <= indent:
                    break
                block.append(line)
                index += 1
            while block and not block[-1].strip():
                block.pop()
            if value in ("|", ">"):
                if block:
                    minimum = min(len(item) - len(item.lstrip()) for item in block if item.strip())
                    cleaned = [item[minimum:] if item.strip() else "" for item in block]
                    result[full] = "\n".join(cleaned) if value == "|" else " ".join(
                        part.strip() for part in cleaned if part.strip()
                    )
                else:
                    result[full] = ""
            elif block:
                if _looks_like_mapping(block):
                    minimum = min(len(item) - len(item.lstrip()) for item in block if item.strip())
                    result.update(_parse_map(block, 0, len(block), full, minimum))
                else:
                    result[full] = " ".join(item.strip() for item in block if item.strip())
        else:
            result[full] = _unquote(value)
    return result


def parse_frontmatter_lines(lines: list[str]) -> dict[str, str]:
    return _parse_map(lines, 0, len(lines), "", 0)


def _string_content(value: str) -> dict:
    text = str(value).strip()
    if not text:
        return {}
    if text.lower() in FALSE_VALUES:
        return {"enabled": False}
    if text.startswith("<"):
        return {"html": text}
    match = MARKDOWN_IMAGE.match(text)
    if match:
        return {"image": match.group(2), "imageAlt": match.group(1)}
    if IMAGE_EXT.search(text):
        return {"image": text}
    return {"text": text}


def _normalize_content_dict(value: dict) -> dict:
    result: dict = {}
    for key, item in value.items():
        field = FIELD_NAMES.get(str(key).strip().lower())
        if field is None:
            if str(key) == "style" and isinstance(item, dict):
                result["style"] = copy.deepcopy(item)
            continue
        if field == "enabled" and isinstance(item, str):
            result[field] = item.strip().lower() not in FALSE_VALUES
        else:
            result[field] = copy.deepcopy(item)
    return result


def _chapter_spec(entry: dict, params: dict[str, str], kind: str) -> tuple[dict, bool, bool, bool]:
    spec: dict = {}
    present = False
    disabled = False
    image_from_chapter = False
    entry = entry if isinstance(entry, dict) else {}
    if kind in entry:
        present = True
        value = entry[kind]
        if value is False:
            disabled = True
        elif isinstance(value, dict):
            spec.update(_normalize_content_dict(value))
            if value.get("enabled") is False:
                disabled = True
            if "image" in spec:
                image_from_chapter = True
        elif value is not None:
            parsed = _string_content(str(value))
            spec.update(parsed)
            if parsed.get("enabled") is False:
                disabled = True
            if "image" in parsed:
                image_from_chapter = True
    for raw_key, raw_value in params.items():
        raw_text = str(raw_key).strip()
        key = raw_text.lower()
        if key == kind:
            present = True
            parsed = _string_content(str(raw_value))
            spec.update(parsed)
            if parsed.get("enabled") is False:
                disabled = True
            if "image" in parsed:
                image_from_chapter = True
            continue
        if not (key.startswith(kind + "-") or key.startswith(kind + ".") or key.startswith(kind + "_")):
            continue
        suffix = key[len(kind) + 1:]
        raw_suffix = raw_text[len(kind) + 1:]
        present = True
        if raw_suffix.lower().startswith(("style.", "style-", "style_")):
            style_key = raw_suffix[6:]
            parts = [part for part in re.split(r"[._-]+", style_key) if part]
            if parts:
                camel = parts[0][:1].lower() + parts[0][1:] + "".join(
                    part[:1].upper() + part[1:] for part in parts[1:]
                )
                spec.setdefault("style", {})[camel] = _unquote(str(raw_value))
            continue
        field = FIELD_NAMES.get(suffix.replace("_", "").replace("-", ""))
        if field is None:
            continue
        if field == "enabled":
            enabled = _unquote(str(raw_value)).lower() not in FALSE_VALUES
            spec[field] = enabled
            if not enabled:
                disabled = True
            continue
        spec[field] = _unquote(str(raw_value))
        if field == "image":
            image_from_chapter = True
    return spec, present, disabled, image_from_chapter


def _join_value(value) -> str:
    if value is None:
        return ""
    if isinstance(value, dict):
        return str(value.get("value", ""))
    return str(value)


def _lookup_value(source, context: dict):
    if isinstance(source, list):
        try:
            position = int(context["index"]) - 1
        except (TypeError, ValueError):
            return None
        return source[position] if 0 <= position < len(source) else None
    if not isinstance(source, dict):
        return None
    candidates = (
        context.get("number", ""), context.get("raw_number", ""),
        context.get("id", ""), context.get("title", ""), context.get("index", ""),
    )
    for candidate in candidates:
        if candidate is None:
            continue
        text = str(candidate)
        if text and text in source:
            return source[text]
    for candidate in candidates:
        if candidate is None:
            continue
        text = str(candidate)
        for key, value in source.items():
            if text and str(key).casefold() == text.casefold():
                return value
    return None


def _token_lookup(context: dict, key: str) -> str:
    if key in context:
        return str(context[key] if context[key] is not None else "")
    for prefix in ("param.", "params."):
        if key.startswith(prefix):
            name = key[len(prefix):]
            return str(context.get("params", {}).get(name, ""))
    params = context.get("params") or {}
    if key in params:
        return str(params[key])
    return ""


def _replace_tokens(value, context: dict, escape: bool = False) -> str:
    def replace(match):
        text = _token_lookup(context, match.group(1))
        return html.escape(text) if escape else text

    text = TOKEN.sub(replace, str(value if value is not None else ""))
    replacement = html.escape(_token_lookup(context, "value")) if escape else _token_lookup(context, "value")
    return LEGACY_TOKEN.sub(lambda _match: replacement, text)


def _localize_html_images(markup: str, loaded, directory: Path | None) -> str:
    pattern = re.compile(r'(<img\b[^>]*?\bsrc=["\'])([^"\']+)(["\'])', re.I)

    def replace(match):
        src = match.group(2).strip()
        if re.match(r"^(?:https?:|data:|#)", src, re.I):
            return match.group(0)
        clean = src[1:-1] if src.startswith("<") and src.endswith(">") else src
        candidate: Path | None = None
        if clean.startswith("file://"):
            return match.group(0)
        path = Path(clean)
        if path.is_absolute():
            candidate = path
        elif directory is not None and (directory / clean).is_file():
            candidate = (directory / clean).resolve()
        else:
            try:
                resolved = loaded.resolve(clean)
            except Exception:
                resolved = None
            if resolved is not None and resolved.is_file():
                candidate = resolved
        if candidate is None or not candidate.is_file():
            return match.group(0)
        return f"{match.group(1)}{candidate.resolve().as_uri()}{match.group(3)}"

    return pattern.sub(replace, markup)


def _resolve_image_path(image: str, loaded, directory: Path | None, chapter_image: bool, kind: str, title: str):
    clean = image.strip()
    if re.match(r"^(?:https?:|data:|file:)", clean, re.I):
        return clean
    if clean.startswith("<") and clean.endswith(">"):
        clean = clean[1:-1].strip()
    path = Path(clean)
    candidates: list[Path] = []
    if path.is_absolute():
        candidates.append(path)
    else:
        if chapter_image and directory is not None:
            candidates.append((directory / clean).resolve())
        try:
            candidates.append(loaded.resolve(clean))
        except Exception:
            pass
        if directory is not None and not chapter_image:
            candidates.append((directory / clean).resolve())
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise ConfigError(f"{kind} image not found for chapter '{title}': {clean}")


def _counter_settings(value):
    if isinstance(value, str):
        text = value.strip().lower()
        if not text or text in FALSE_VALUES:
            return None
        if text in ("true", "on", "yes"):
            return 1, 1
        parts = [part for part in re.split(r"[,;:\s]+", text) if part]
        try:
            start = int(float(parts[0]))
            step = int(float(parts[1])) if len(parts) > 1 else 1
        except (ValueError, IndexError):
            return None
        return start, step
    if value is True:
        return 1, 1
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value), 1
    if isinstance(value, dict):
        start = value.get("start", 1)
        step = value.get("step", 1)
        try:
            return int(start), int(step)
        except (TypeError, ValueError):
            return 1, 1
    return None


def _values_from_string(value: str):
    import json
    text = str(value).strip()
    if not text:
        return None
    try:
        parsed = json.loads(text)
        if isinstance(parsed, (list, dict)):
            return parsed
    except Exception:
        return [part.strip() for part in text.split(",")] if "," in text else [text]
    return [text]


def _resolve_one(kind: str, content: dict, info: dict, loaded, counters: dict):
    raw_config = content.get(kind)
    config_spec = copy.deepcopy(raw_config) if isinstance(raw_config, dict) else {}
    entry = info.get("entry") or {}
    params = info.get("params") or {}
    directory = info.get("dir")
    chapter_spec, present, disabled, chapter_image = _chapter_spec(entry, params, kind)
    mode = str(config_spec.get("mode") or "explicit").strip().lower()
    if config_spec.get("enabled") is False or disabled:
        return None
    if mode != "all" and not present:
        return None
    merged = {key: copy.deepcopy(value) for key, value in config_spec.items() if key not in ("mode", "enabled")}
    style = dict(merged.get("style") or {}) if isinstance(merged.get("style"), dict) else {}
    chapter_style = chapter_spec.get("style")
    if isinstance(chapter_style, dict):
        style.update(chapter_style)
    image_from_chapter = False
    for key, value in chapter_spec.items():
        if key in ("imageAlt", "image"):
            merged[key] = value
            if key == "image":
                image_from_chapter = chapter_image
        elif key != "style":
            merged[key] = value
    if style:
        merged["style"] = style
    context = {
        "index": str(info.get("index", "")),
        "number": str(info.get("display_number") if info.get("display_number") is not None else info.get("number", "")),
        "raw_number": str(info.get("number", "")),
        "chapter": str(info.get("display_number") if info.get("display_number") is not None else ""),
        "title": str(info.get("title", "")),
        "id": str(info.get("id", "")),
        "params": params,
        "value": "",
        "count": "",
    }
    for key, value in params.items():
        if key not in context:
            context[key] = value
    value = None
    if merged.get("param"):
        value = str(params.get(str(merged["param"]), "")).strip()
    elif "values" in merged:
        source = merged.get("values")
        if isinstance(source, str):
            source = _values_from_string(source)
        value = _lookup_value(source, context)
    if isinstance(value, dict):
        for field in ("text", "image", "html", "alt", "imageAlt", "layout", "placement", "class"):
            if field in value:
                target = "imageAlt" if field == "alt" else field
                merged[target] = value[field]
                if target == "image":
                    image_from_chapter = False
        if isinstance(value.get("style"), dict):
            merged.setdefault("style", {}).update(value["style"])
        value = value.get("value", "")
    value_text = _join_value(value).strip()
    if merged.get("param") and not value_text:
        return None
    if not value_text and merged.get("chapterNumber"):
        value_text = context["number"] or context["raw_number"]
    context["value"] = value_text
    counter = _counter_settings(merged.get("counter"))
    counter_candidate = None
    if counter is not None:
        start, step = counter
        state = counters.get(kind)
        counter_candidate = start if state is None else state + step
        context["count"] = str(counter_candidate)
    html_value = merged.get("html")
    text_value = merged.get("text")
    if text_value is None:
        text_value = merged.get("template")
    image_value = merged.get("image")
    if not html_value and not image_value and text_value is None:
        if counter_candidate is not None:
            text_value = "{{count}}"
        elif value_text:
            text_value = value_text
    resolved_html = _replace_tokens(html_value, context, escape=True) if html_value else ""
    resolved_text = _replace_tokens(text_value, context, escape=False) if text_value is not None else ""
    resolved_image = _replace_tokens(image_value, context, escape=False) if image_value else ""
    if not resolved_html.strip() and not resolved_text.strip() and not resolved_image.strip():
        return None
    if resolved_html.strip() and not resolved_html.strip().startswith("<"):
        resolved_html = f"<p>{resolved_html}</p>"
    if resolved_html:
        resolved_html = _localize_html_images(resolved_html, loaded, directory)
    resolved_alt = _replace_tokens(merged.get("imageAlt", ""), context, escape=False)
    image_target = None
    if resolved_image.strip():
        image_target = _resolve_image_path(
            resolved_image, loaded, directory, image_from_chapter or bool(chapter_spec.get("image")), kind,
            str(info.get("title", "")),
        )
    if counter_candidate is not None:
        counters[kind] = counter_candidate
    placement = str(merged.get("placement") or "below").strip().lower()
    if placement in ("above", "before", "before-heading", "above-heading"):
        placement = "above"
    else:
        placement = "below"
    if kind == "signoff":
        placement = "below"
    layout = str(merged.get("layout") or "stack").strip().lower()
    if layout not in ("stack", "inline"):
        layout = "stack"
    return {
        "kind": kind,
        "placement": placement,
        "layout": layout,
        "class": str(merged.get("class") or "").strip(),
        "style": copy.deepcopy(merged.get("style") or {}),
        "html": resolved_html.strip(),
        "text": resolved_text.strip(),
        "image": image_target,
        "imageAlt": resolved_alt,
    }


def resolve_chapter_decorations(content: dict, infos: list[dict], loaded) -> list[dict]:
    counters: dict[str, int | None] = {"epitaph": None, "signoff": None}
    results: list[dict] = []
    for info in infos:
        entry = {
            "epitaph": _resolve_one("epitaph", content, info, loaded, counters),
            "signoff": _resolve_one("signoff", content, info, loaded, counters),
        }
        results.append(entry)
    return results


def decoration_stylesheet(content: dict) -> str:
    parts: list[str] = []
    for kind in ("epitaph", "signoff"):
        spec = content.get(kind)
        if isinstance(spec, dict) and isinstance(spec.get("css"), str) and spec["css"].strip():
            parts.append(spec["css"])
    return "\n".join(parts)
