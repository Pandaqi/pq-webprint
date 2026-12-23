"""Declarative cover design engine.

Compiles the `cover` design config (panels, layers, fonts, assets, raw HTML and
template tokens) into an SVG scene, mirrors the TypeScript cover engine, and
rasterizes it with headless Chrome. All numbers in the spec are in inches or
300-DPI design pixels, like the TypeScript engine.
"""

from __future__ import annotations

import base64
import io
import math
import re
import struct
from pathlib import Path

from PIL import Image

from ..errors import BookpipeError, BuildError
from . import render, spec

def _fail(message: str) -> None:
    raise BuildError(message)


def _num(value, fallback: float = 0.0) -> float:
    if isinstance(value, bool):
        return fallback
    if isinstance(value, (int, float)) and math.isfinite(value):
        return float(value)
    if isinstance(value, str) and value.strip():
        try:
            number = float(value)
        except ValueError:
            return fallback
        return number if math.isfinite(number) else fallback
    return fallback


def _pick(mapping: dict, *keys, fallback=None):
    if not isinstance(mapping, dict):
        return fallback
    flat: list = []
    for key in keys:
        if isinstance(key, list):
            flat.extend(key)
        else:
            flat.append(key)
    for key in flat:
        if key in mapping and mapping[key] is not None:
            return mapping[key]
    return fallback


def _record(value) -> dict | None:
    return value if isinstance(value, dict) else None


def parse_trim(value: str | None) -> tuple[float, float]:
    raw = str(value or "5.5x8.5in").strip().lower().replace(" ", "")
    entry = spec.TRIMS.get(raw)
    if entry:
        return entry["width_in"], entry["height_in"]
    match = re.match(r"^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:in)?$", raw)
    if match:
        return float(match.group(1)), float(match.group(2))
    _fail(f"Unknown cover trim: {value}")
    return 5.5, 8.5


def wrap_details(platform: str, edition: str, pages: int, trim_w: float, trim_h: float, paper: str | None, cover: dict | None) -> dict:
    try:
        return spec.wrap_details(platform, edition, pages, trim_w, trim_h, paper, cover)
    except BookpipeError as error:
        _fail(str(error))
    return {}


def pixel_size(inches: float, dpi: float) -> int:
    return max(1, math.ceil(inches * dpi - 1e-6))


def _round(value: float, digits: int = 2) -> float:
    factor = 10 ** digits
    return math.floor(value * factor + 0.5) / factor


def _fmt_number(value: float) -> str:
    if float(value).is_integer():
        return str(int(value))
    return str(value)


def _format_value(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list):
        return ", ".join(_format_value(item) for item in value)
    if isinstance(value, (int, float)):
        return _fmt_number(value)
    if isinstance(value, dict):
        return ""
    return str(value)


def _apply_filter(value: str, spec_text: str) -> str:
    head, _, arg = spec_text.partition(":")
    name = head.strip()
    if name == "upper":
        return value.upper()
    if name == "lower":
        return value.lower()
    if name == "trim":
        return value.strip()
    if name == "title":
        return re.sub(r"\b\w", lambda match: match.group(0).upper(), value)
    if name == "default":
        return value if value else arg
    if name == "add":
        try:
            total = float(value) + float(arg)
        except ValueError:
            return value
        return _fmt_number(round(total, 6))
    if name == "binary":
        try:
            numeric = int(float(value))
        except ValueError:
            return value
        text = format(numeric & 0xFFFFFFFF, "b") if numeric < 0 else format(numeric, "b")
        try:
            width = int(float(arg))
        except ValueError:
            width = 0
        return text.zfill(width) if width > 0 else text
    if name == "pad":
        try:
            width = int(float(arg))
        except ValueError:
            width = 0
        return value.zfill(width) if width > 0 else value
    if name == "replace" and "=" in arg:
        old, new = arg.split("=", 1)
        return value.replace(old, new)
    return value


def render_template(text: str, context: dict) -> str:
    def replace(match):
        expression = match.group(1)
        parts = expression.split("|")
        current = context
        for part in parts[0].strip().split("."):
            if isinstance(current, dict) and part in current:
                current = current[part]
            else:
                current = None
                break
        value = _format_value(current)
        for item in parts[1:]:
            value = _apply_filter(value, item)
        return value
    return re.sub(r"\{\{\s*([^{}]+?)\s*\}\}", replace, text)


TEMPLATE_LAYER_KEYS = {
    "x", "y", "dx", "dy", "anchorX", "anchorY", "anchor_x", "anchor_y", "w", "h", "wPx", "hPx",
    "width", "height", "scale", "rotate", "rotation", "opacity", "size", "fontSize", "font_size",
    "lineHeight", "line_height", "lineHeightLowercase", "line_height_lowercase", "strokeWidth", "stroke_width",
    "smallCaps", "small_caps", "when", "if", "image", "src", "asset", "space", "align", "fill", "color",
    "stroke", "font", "blendMode", "composite", "flipX", "flipY", "wrap", "fit",
}


def resolve_layer_fields(value, context: dict):
    if isinstance(value, list):
        return [resolve_layer_fields(item, context) for item in value]
    if not isinstance(value, dict):
        return value
    output = {}
    for key, item in value.items():
        if item is None:
            continue
        if isinstance(item, str) and key in TEMPLATE_LAYER_KEYS:
            output[key] = render_template(item, context)
        elif key in ("text", "html") or not isinstance(item, dict):
            output[key] = item
        elif isinstance(item, dict):
            output[key] = resolve_layer_fields(item, context)
        else:
            output[key] = item
    return output


def build_context(loaded, model, lang: str, cover: dict, extra_vars: dict | None = None) -> dict:
    metadata = loaded.data.get("metadata") if isinstance(loaded.data.get("metadata"), dict) else {}
    source = loaded.data.get("source") if isinstance(loaded.data.get("source"), dict) else {}
    texts = _record(cover.get("texts")) or {}
    vars_table = {**(_record(cover.get("vars")) or {}), **(extra_vars or {})}
    description = metadata.get("description") or ""
    blurb = cover.get("blurb") if isinstance(cover.get("blurb"), str) and cover.get("blurb") else (model.blurb or description)
    base = {
        **metadata,
        "title": model.title or metadata.get("title") or "",
        "author": model.author or metadata.get("author") or cover.get("author") or "",
        "subtitle": model.subtitle or metadata.get("subtitle") or "",
        "description": description,
        "blurb": blurb,
        "series": model.series_title or source.get("series") or cover.get("series") or "",
        "number": model.series_number if model.series_number is not None else source.get("seriesNumber", cover.get("number", 0)),
        "locale": lang or "",
        "metadata": metadata, "source": source, "texts": texts, "vars": vars_table, "year": metadata.get("year", ""),
    }
    for key, value in vars_table.items():
        base[key] = value
    return base


def _mime_for(bytes_data: bytes, ref: str) -> str | None:
    try:
        with Image.open(io.BytesIO(bytes_data)) as image:
            fmt = (image.format or "").upper()
        if fmt in ("WEBP", "PNG", "JPEG", "GIF"):
            return {"WEBP": "image/webp", "PNG": "image/png", "JPEG": "image/jpeg", "GIF": "image/gif"}[fmt]
    except Exception:
        pass
    lower = ref.lower().split("?")[0]
    if lower.endswith(".webp"):
        return "image/webp"
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith((".jpg", ".jpeg")):
        return "image/jpeg"
    return None


def _read_ref_bytes(loaded, ref: str) -> bytes:
    if re.match(r"^https?://", ref, re.I):
        import urllib.request
        with urllib.request.urlopen(ref, timeout=30) as response:
            return response.read()
    if ref.startswith("file://"):
        from urllib.parse import unquote, urlparse
        path = Path(unquote(urlparse(ref).path))
        if re.match(r"^/[A-Za-z]:", str(path)):
            path = Path(str(path)[1:])
        return path.read_bytes()
    if ref.startswith("data:"):
        header, _, payload = ref.partition(",")
        return base64.b64decode(payload) if ";base64" in header else payload.encode("utf-8")
    path = Path(ref)
    if not path.is_absolute():
        path = loaded.resolve(ref)
    if not path.is_file():
        _fail(f"cover file not found: {ref}")
    return path.read_bytes()


def _collect_panels(cover: dict) -> list[dict]:
    panels = [cover]
    for key in ("front", "back", "spine"):
        panel = _record(cover.get(key))
        if panel is not None:
            panels.append(panel)
    return panels


def _load_assets(loaded, cover: dict) -> dict:
    result: dict = {}
    for source in _collect_panels(cover):
        table = _record(source.get("assets"))
        if not table:
            continue
        for name, value in table.items():
            ref = ""
            width = height = None
            if isinstance(value, str):
                ref = value
            elif isinstance(value, dict):
                ref = str(_pick(value, "path", "file", "src", fallback="") or "")
                width = value.get("width") if isinstance(value.get("width"), (int, float)) else None
                height = value.get("height") if isinstance(value.get("height"), (int, float)) else None
            if not ref:
                continue
            existing = result.get(name)
            if existing and existing["ref"] == ref:
                continue
            try:
                data = _read_ref_bytes(loaded, ref)
            except Exception:
                continue
            mime = _mime_for(data, ref)
            if not mime:
                _fail(f"Unsupported cover asset format for '{name}': {ref}")
            try:
                with Image.open(io.BytesIO(data)) as image:
                    size = image.size
            except Exception:
                size = (None, None)
            result[name] = {
                "ref": ref, "bytes": data, "data_url": f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}",
                "width": width if width is not None else size[0], "height": height if height is not None else size[1],
            }
    return result


def _font_format(ref: str) -> str:
    lower = ref.lower().split("?")[0].split("#")[0]
    if lower.endswith(".otf"):
        return "opentype"
    if lower.endswith(".woff2"):
        return "woff2"
    if lower.endswith(".woff"):
        return "woff"
    return "truetype"


def _font_tables(data: bytes) -> dict[str, tuple[int, int]]:
    tables: dict[str, tuple[int, int]] = {}
    if len(data) < 12:
        return tables
    count = struct.unpack(">H", data[4:6])[0]
    for index in range(count):
        base = 12 + index * 16
        if base + 16 > len(data):
            break
        tag = data[base:base + 4].decode("latin1")
        offset, length = struct.unpack(">II", data[base + 8:base + 16])
        tables[tag] = (offset, length)
    return tables


def _cmap_format4(data: bytes, offset: int, codepoint: int) -> int:
    if offset + 14 > len(data):
        return 0
    seg_count = struct.unpack(">H", data[offset + 6:offset + 8])[0] // 2
    end_base = offset + 14
    start_base = end_base + seg_count * 2 + 2
    delta_base = start_base + seg_count * 2
    range_base = delta_base + seg_count * 2
    if range_base + seg_count * 2 > len(data):
        return 0
    for index in range(seg_count):
        end = struct.unpack(">H", data[end_base + index * 2:end_base + index * 2 + 2])[0]
        if codepoint > end:
            continue
        start = struct.unpack(">H", data[start_base + index * 2:start_base + index * 2 + 2])[0]
        if codepoint < start:
            return 0
        delta = struct.unpack(">h", data[delta_base + index * 2:delta_base + index * 2 + 2])[0]
        range_offset = struct.unpack(">H", data[range_base + index * 2:range_base + index * 2 + 2])[0]
        if range_offset == 0:
            return (codepoint + delta) & 0xFFFF
        address = range_base + index * 2 + range_offset + 2 * (codepoint - start)
        if address + 2 > len(data):
            return 0
        glyph = struct.unpack(">H", data[address:address + 2])[0]
        return (glyph + delta) & 0xFFFF if glyph else 0
    return 0


def _cmap_format12(data: bytes, offset: int, codepoint: int) -> int:
    if offset + 16 > len(data):
        return 0
    groups = struct.unpack(">I", data[offset + 12:offset + 16])[0]
    low, high = 0, groups
    while low < high:
        middle = (low + high) // 2
        group = offset + 16 + middle * 12
        if group + 12 > len(data):
            return 0
        start, end, glyph = struct.unpack(">III", data[group:group + 12])
        if codepoint < start:
            high = middle
        elif codepoint > end:
            low = middle + 1
        else:
            return glyph + codepoint - start
    return 0


def _font_advances(data: bytes) -> list[float] | None:
    tables = _font_tables(data)
    if not all(tag in tables for tag in ("head", "hhea", "hmtx", "cmap")):
        return None
    head, hhea, hmtx = tables["head"][0], tables["hhea"][0], tables["hmtx"][0]
    cmap = tables["cmap"][0]
    if head + 20 > len(data) or hhea + 36 > len(data) or cmap + 4 > len(data):
        return None
    units = struct.unpack(">H", data[head + 18:head + 20])[0]
    count = struct.unpack(">H", data[hhea + 34:hhea + 36])[0]
    if not units or not count or hmtx + count * 4 > len(data):
        return None
    records = struct.unpack(">H", data[cmap + 2:cmap + 4])[0]
    choices: list[tuple[int, int, int, int]] = []
    for index in range(records):
        base = cmap + 4 + index * 8
        if base + 8 > len(data):
            break
        platform, encoding, offset = struct.unpack(">HHI", data[base:base + 8])
        sub = cmap + offset
        if sub + 2 > len(data):
            continue
        fmt = struct.unpack(">H", data[sub:sub + 2])[0]
        if fmt in (4, 12):
            choices.append((0 if fmt == 12 else 1, platform, encoding, sub))
    if not choices:
        return None
    choices.sort()
    sub = choices[0][3]
    fmt = struct.unpack(">H", data[sub:sub + 2])[0]
    lookup = _cmap_format12 if fmt == 12 else _cmap_format4
    advances = [0.0] * 127
    for codepoint in range(32, 127):
        glyph = lookup(data, sub, codepoint)
        if glyph <= 0:
            continue
        address = hmtx + (glyph if glyph < count else count - 1) * 4
        advances[codepoint] = struct.unpack(">H", data[address:address + 2])[0] / units
    return advances


def _font_cap_ratio(data: bytes) -> float:
    fallback = 0.7
    if len(data) < 12:
        return fallback
    count = struct.unpack(">H", data[4:6])[0]
    head = os2 = None
    for index in range(count):
        base = 12 + index * 16
        if base + 16 > len(data):
            break
        tag = data[base:base + 4]
        offset = struct.unpack(">I", data[base + 8:base + 12])[0]
        if tag == b"head":
            head = offset
        elif tag == b"OS/2":
            os2 = offset
    if head is None or head + 20 > len(data):
        return fallback
    units = struct.unpack(">H", data[head + 18:head + 20])[0]
    if not units:
        return fallback
    if os2 is not None and os2 + 90 <= len(data):
        version = struct.unpack(">H", data[os2:os2 + 2])[0]
        if version >= 2:
            cap_height = struct.unpack(">h", data[os2 + 88:os2 + 90])[0]
            if cap_height > 0:
                return cap_height / units
    return fallback


def _load_fonts(loaded, cover: dict) -> dict:
    result: dict = {}
    for source in _collect_panels(cover):
        table = _record(source.get("fonts"))
        if not table:
            continue
        for name, value in table.items():
            ref = family = ""
            weight, style, fmt = "400", "normal", ""
            if isinstance(value, str):
                ref, family = value, name
            elif isinstance(value, dict):
                ref = str(_pick(value, "path", "file", "src", fallback="") or "")
                family = str(value.get("family") or name)
                weight_value = value.get("weight")
                if isinstance(weight_value, (int, float, str)):
                    weight = str(weight_value)
                style = str(value.get("style") or "normal")
                fmt = str(value.get("format") or "")
            if not ref:
                continue
            data = _read_ref_bytes(loaded, ref)
            fmt = fmt or _font_format(ref)
            mime = {"opentype": "font/otf", "woff2": "font/woff2", "woff": "font/woff"}.get(fmt, "font/ttf")
            result[name] = {
                "family": family, "ref": ref, "weight": weight, "style": style, "format": fmt,
                "data_url": f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}",
                "cap_ratio": _font_cap_ratio(data), "advances": _font_advances(data),
            }
    return result


def _escape_xml(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


class State:
    def __init__(self, loaded, cover: dict, frame: dict, template: dict, assets: dict, fonts: dict, prefix: str):
        self.loaded = loaded
        self.cover = cover
        self.frame = frame
        self.template = template
        self.assets = assets
        self.fonts = fonts
        self.prefix = prefix
        self.defs: list[str] = []
        self.counter = 0
        self.panel_key = ""
        self.text_boxes: list[dict] = []

    def next_id(self, label: str) -> str:
        value = self.counter
        self.counter += 1
        return f"{self.prefix}-{label}-{value}"


def _anchor_point(layer: dict, frame: dict, default_x: float = 0.5, default_y: float = 0.5) -> tuple[float, float]:
    panel_space = _pick(layer, "space") == "panel"
    origin_x = frame["panelX"] if panel_space else frame["contentX"]
    origin_y = frame["panelY"] if panel_space else frame["contentY"]
    width = frame["panelW"] if panel_space else frame["contentW"]
    height = frame["panelH"] if panel_space else frame["contentH"]
    x = _num(_pick(layer, "x"), default_x)
    y = _num(_pick(layer, "y"), default_y)
    dx = _num(_pick(layer, "dx"), 0)
    dy = _num(_pick(layer, "dy"), 0)
    return origin_x + x * width + dx * frame["scale"], origin_y + y * height + dy * frame["scale"]


def _anchor_ratio(layer: dict, default_x: float, default_y: float) -> tuple[float, float]:
    return _num(_pick(layer, "anchorX", "anchor_x"), default_x), _num(_pick(layer, "anchorY", "anchor_y"), default_y)


def _space_box(layer: dict, frame: dict) -> tuple[float, float, float, float]:
    if _pick(layer, "space") == "panel":
        return frame["panelX"], frame["panelY"], frame["panelW"], frame["panelH"]
    return frame["contentX"], frame["contentY"], frame["contentW"], frame["contentH"]


def _dimension(layer: dict, keys: tuple[str, str, str], space_width: float, scale: float):
    fraction = _pick(layer, keys[0], keys[1])
    if isinstance(fraction, (int, float)) and not isinstance(fraction, bool):
        return float(fraction) * space_width
    pixels = layer.get(keys[2])
    if isinstance(pixels, (int, float)) and not isinstance(pixels, bool):
        return float(pixels) * scale
    if isinstance(pixels, str) and pixels.strip():
        try:
            return float(pixels) * scale
        except ValueError:
            return None
    return None


BLEND_MODES = {
    "source-over": "normal", "normal": "normal", "multiply": "multiply", "screen": "screen",
    "overlay": "overlay", "darken": "darken", "lighten": "lighten", "color-dodge": "color-dodge",
    "color-burn": "color-burn", "hard-light": "hard-light", "soft-light": "soft-light",
    "difference": "difference", "exclusion": "exclusion", "hue": "hue", "saturation": "saturation",
    "color": "color", "luminosity": "luminosity",
}


def _blend_mode(layer: dict) -> str | None:
    raw = _pick(layer, "blendMode", "blend_mode", "composite")
    if not isinstance(raw, str):
        return None
    mapped = BLEND_MODES.get(raw)
    return mapped if mapped and mapped != "normal" else None


def _glow_css(layer: dict, scale: float) -> str | None:
    raw = layer.get("glow")
    if raw is None or raw is False:
        return None
    blur, color = 24.0, "#FFFFFF"
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        blur = float(raw)
    elif isinstance(raw, dict):
        blur = _num(_pick(raw, "blur", "radius", "blurRadius"), 24)
        color = str(raw.get("color") or "#FFFFFF")
    base = f"drop-shadow(0px 0px {int(blur * scale * 100 + 0.5) / 100}px {color})"
    extra = layer.get("filter")
    return f"{base} {extra}" if isinstance(extra, str) and extra else base


def _bool_field(layer: dict, keys, fallback: bool = False) -> bool:
    raw = _pick(layer, *keys, fallback=fallback)
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return bool(raw)
    if isinstance(raw, str):
        return raw.strip().lower() not in ("", "false", "0", "no", "off", "null", "undefined")
    return bool(raw)


def _gradient_coords(x1: float, y1: float, x2: float, y2: float, direction: str) -> str:
    mid_y = _round((y1 + y2) / 2)
    mid_x = _round((x1 + x2) / 2)
    if direction == "horizontal":
        return f'x1="{_round(x1)}" y1="{mid_y}" x2="{_round(x2)}" y2="{mid_y}"'
    if direction == "diagonal":
        return f'x1="{_round(x1)}" y1="{_round(y1)}" x2="{_round(x2)}" y2="{_round(y2)}"'
    return f'x1="{mid_x}" y1="{_round(y1)}" x2="{mid_x}" y2="{_round(y2)}"'


def build_gradient(gradient_id: str, colors: list[str], direction: str, x1: float, y1: float, x2: float, y2: float) -> str:
    palette = colors if colors else ["#000000", "#000000"]
    stops = []
    for index, color in enumerate(palette):
        offset = 0 if len(palette) == 1 else (index / (len(palette) - 1)) * 100
        stops.append(f'<stop offset="{_round(offset)}%" stop-color="{_escape_xml(color)}"/>')
    return f'<linearGradient id="{gradient_id}" gradientUnits="userSpaceOnUse" {_gradient_coords(x1, y1, x2, y2, direction)}>{"".join(stops)}</linearGradient>'


def _font_info(state: State, layer: dict) -> dict:
    raw = _pick(layer, ["font", "fontFamily", "font_family"])
    name = raw if isinstance(raw, str) and raw else "Karla"
    font = state.fonts.get(name)
    family = font["family"] if font else name
    weight_raw = _pick(layer, ["weight", "fontWeight", "font_weight"])
    fallback_weight = font["weight"] if font else "400"
    fallback_style = font["style"] if font else "normal"
    style_raw = _pick(layer, ["fontStyle", "font_style"])
    if _bool_field(layer, ["italic"]):
        style = "italic"
    else:
        style = style_raw if isinstance(style_raw, str) else fallback_style
    weight = _format_value(weight_raw) if weight_raw is not None else fallback_weight
    cap_ratio = float(font.get("cap_ratio", 0.7)) if font else 0.7
    advances = font.get("advances") if font else None
    return {"family": family, "weight": weight, "style": style, "capRatio": cap_ratio, "advances": advances}


def _rotation_transform(layer: dict, frame: dict) -> str | None:
    rotate = _num(_pick(layer, ["rotate", "rotation"]), 0)
    if rotate == 0:
        return None
    x, y = _anchor_point(layer, frame, 0.5, 0.5)
    return f"rotate({_round(rotate)} {_round(x)} {_round(y)})"


def _default_align(ratio_x: float) -> str:
    if ratio_x <= 0.25:
        return "left"
    if ratio_x >= 0.75:
        return "right"
    return "center"


def _css_align(raw: str, ratio_x: float) -> str:
    value = raw if raw else _default_align(ratio_x)
    if value in ("left", "start"):
        return "left"
    if value in ("right", "end"):
        return "right"
    return "center"


def _svg_anchor(raw: str, ratio_x: float) -> str:
    value = raw if raw else _default_align(ratio_x)
    if value in ("left", "start"):
        return "start"
    if value in ("right", "end"):
        return "end"
    return "middle"


def _small_caps_segments(word: str, scale: float) -> list[tuple[str, float]]:
    if not word:
        return []
    first, rest = word[0], word[1:]
    capital = first != first.lower()
    return [(first.upper(), scale if capital else 1.0), (rest.upper(), 1.0)]


def _small_caps_option(layer: dict) -> float | None:
    raw = _pick(layer, ["smallCaps", "small_caps"])
    if raw is True:
        return 1.215
    record = _record(raw)
    if record:
        return _num(_pick(record, ["scale"]), 1.215)
    return None


DEFAULT_SMALL_WORDS = ("a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with")


def _small_words_option(layer: dict) -> tuple[frozenset[str], float]:
    raw = _pick(layer, ["smallWords", "small_words"])
    if raw is True:
        return frozenset(DEFAULT_SMALL_WORDS), 0.6
    record = _record(raw)
    if not record:
        return frozenset(), 1.0
    raw_words = _pick(record, ["words", "list"], fallback=DEFAULT_SMALL_WORDS)
    words = frozenset(str(word).strip().lower() for word in raw_words if isinstance(word, str) and word.strip()) if isinstance(raw_words, (list, tuple)) else frozenset(DEFAULT_SMALL_WORDS)
    scale = _num(_pick(record, ["scale"], fallback=0.6), 0.6)
    if not words or scale <= 0 or scale >= 1:
        return frozenset(), 1.0
    return words, scale


def _split_text_lines(text: str, split_words: bool, size: float, line_height: float, line_height_low: float,
                      small_words: tuple[frozenset[str], float] | None = None) -> list[tuple[str, float, float]]:
    words, small_scale = small_words if small_words else (frozenset(), 1.0)
    if split_words:
        output = []
        for word in re.split(r"\s+", text):
            if not word:
                continue
            capital = word[0] != word[0].lower()
            scale = small_scale if word.lower() in words else 1.0
            height = line_height_low * size * scale if scale != 1.0 else (line_height if capital else line_height_low) * size
            output.append((word, height, scale))
        return output
    return [(line, line_height * size, 1.0) for line in text.split("\n")]


def _centered_cap_factor(line: str, small_caps_scale: float | None) -> float:
    if small_caps_scale is None:
        return 1.0
    if not any(ch.islower() for ch in line):
        return 1.0
    if any(ch.isupper() for ch in line):
        return max(1.0, small_caps_scale)
    return small_caps_scale


def _small_caps_inner(line: str, scale: float) -> str:
    parts = []
    for index, word in enumerate(line.split(" ")):
        if index > 0:
            parts.append(" ")
        for segment_text, segment_scale in _small_caps_segments(word, scale):
            size_part = f' font-size="{_round(segment_scale, 3)}em"' if segment_scale != 1 else ""
            parts.append(f"<tspan{size_part}>{_escape_xml(segment_text)}</tspan>")
    return "".join(parts)


def _gradient_colors(layer: dict) -> tuple[list[str], str, float]:
    gradient = _record(_pick(layer, ["fillGradient", "fill_gradient", "gradient"]))
    if not gradient:
        return [], "vertical", 0.0
    raw = _pick(gradient, ["colors", "stops"])
    colors = [item for item in raw if isinstance(item, str)] if isinstance(raw, list) else []
    return colors, str(_pick(gradient, ["direction"], fallback="vertical")), _num(_pick(layer, ["gradientHeight", "gradient_height"]), 0)


def _text_style(layer: dict, scale: float) -> str:
    parts = ["white-space:pre"]
    opacity = _num(_pick(layer, ["opacity"]), 1)
    if opacity != 1:
        parts.append(f"opacity:{_format_value(opacity)}")
    blend = _blend_mode(layer)
    if blend:
        parts.append(f"mix-blend-mode:{blend}")
    glow = _glow_css(layer, scale)
    if glow:
        parts.append(f"filter:{glow}")
    return ";".join(parts)


def _text_stroke_attrs(layer: dict, frame: dict) -> list[str]:
    stroke = _pick(layer, ["stroke"], fallback="")
    stroke_width = _num(_pick(layer, ["strokeWidth", "stroke_width"]), 0) * frame["scale"]
    if not isinstance(stroke, str) or not stroke or stroke_width <= 0:
        return []
    align = str(_pick(layer, ["strokeAlign", "stroke_align"], fallback="outside"))
    width = stroke_width if align == "center" else stroke_width * 2
    return [f'stroke="{_escape_xml(stroke)}"', f'stroke-width="{_round(width)}"', 'stroke-linejoin="round"',
            'stroke-linecap="round"', 'paint-order="stroke fill"']


def _char_advance(ch: str) -> float:
    if ch == " ":
        return 0.28
    if ch in "ilI!|.,;:'`":
        return 0.28
    if ch in "fjrt()-[]/\\\"":
        return 0.37
    if ch in "mwMW":
        return 0.86
    if ch.isupper():
        return 0.67
    if ch.isdigit():
        return 0.57
    if ch.islower():
        return 0.52
    return 0.40


def _line_width(text: str, size: float, small_caps_scale: float | None = None) -> float:
    total = 0.0
    if small_caps_scale is None:
        for ch in text:
            total += _char_advance(ch) * size
        return total * 1.04
    for word_index, word in enumerate(text.split(" ")):
        if word_index > 0:
            total += 0.28 * size
        if not word:
            continue
        for index, ch in enumerate(word):
            scale = small_caps_scale if index == 0 and ch != ch.lower() else 1.0
            total += _char_advance(ch.upper()) * size * scale
    return total * 1.04


def _advance_width(ch: str, size: float, advances: list[float] | None) -> float:
    if advances is not None:
        codepoint = ord(ch)
        if 0 <= codepoint < len(advances) and advances[codepoint] > 0:
            return advances[codepoint] * size
    return _char_advance(ch) * size


def _metric_line_width(text: str, size: float, small_caps_scale: float | None,
                       advances: list[float] | None) -> float:
    if advances is None:
        return _line_width(text, size, small_caps_scale)
    total = 0.0
    if small_caps_scale is None:
        for ch in text:
            total += _advance_width(ch, size, advances)
        return total
    for word_index, word in enumerate(text.split(" ")):
        if word_index > 0:
            total += _advance_width(" ", size, advances)
        for index, ch in enumerate(word):
            scale = small_caps_scale if index == 0 and ch != ch.lower() else 1.0
            total += _advance_width(ch.upper(), size * scale, advances)
    return total


def _has_descender(text: str) -> bool:
    return any(ch in "gjpqy" for ch in text)


def _rotate_box(x0: float, y0: float, x1: float, y1: float, px: float, py: float, angle: float) -> tuple[float, float, float, float]:
    if not angle:
        return x0, y0, x1, y1
    radians = math.radians(angle)
    cosine, sine = math.cos(radians), math.sin(radians)
    points = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    rotated = [(px + (x - px) * cosine - (y - py) * sine, py + (x - px) * sine + (y - py) * cosine) for x, y in points]
    return (min(point[0] for point in rotated), min(point[1] for point in rotated),
            max(point[0] for point in rotated), max(point[1] for point in rotated))


def _add_text_box(state: State, frame: dict, text: str, x0: float, y0: float, x1: float, y1: float) -> None:
    dpi = 300.0 * frame["scale"]
    state.text_boxes.append({
        "panel": state.panel_key, "text": text,
        "x0": x0 / dpi, "y0": y0 / dpi, "x1": x1 / dpi, "y1": y1 / dpi,
    })


def _wrapped_lines(text: str, size: float, width: float) -> tuple[int, float]:
    lines = 0
    widest = 0.0
    for paragraph in re.split(r"\n{2,}", text):
        for raw_line in paragraph.split("\n"):
            words = raw_line.split()
            if not words:
                lines += 1
                continue
            current = ""
            for word in words:
                candidate = word if not current else current + " " + word
                if current and _line_width(candidate, size) > width:
                    lines += 1
                    widest = max(widest, _line_width(current, size))
                    current = word
                else:
                    current = candidate
            if current:
                lines += 1
                widest = max(widest, _line_width(current, size))
    return max(1, lines), min(width, widest)


def _record_wrapped_box(state: State, layer: dict, frame: dict, text: str, left: float, top: float,
                        width: float, height: float, align: str, size: float) -> None:
    line_height = _num(_pick(layer, ["lineHeight", "line_height"]), 1.2)
    stroke_width = _num(_pick(layer, ["strokeWidth", "stroke_width"]), 0) * frame["scale"]
    stroke = _pick(layer, ["stroke"], fallback="")
    pad = stroke_width / 2 if isinstance(stroke, str) and stroke and stroke_width > 0 else 0.0
    count, widest = _wrapped_lines(text, size, max(1.0, width - pad * 2))
    content_h = min(height, count * line_height * size)
    if align == "left":
        x0, x1 = left, left + widest
    elif align == "right":
        x0, x1 = left + width - widest, left + width
    else:
        middle = left + width / 2
        x0, x1 = middle - widest / 2, middle + widest / 2
    x0 = max(left, x0) - pad
    x1 = min(left + width, x1) + pad
    y0 = top - pad
    y1 = top + content_h + pad
    _add_text_box(state, frame, text, x0, y0, x1, y1)


def _record_svg_box(state: State, layer: dict, frame: dict, text: str, px: float, py: float,
                    size: float, font: dict, lines: list[tuple[str, float]], small_caps_scale: float | None,
                    anchor: str, centered: bool, top: float) -> None:
    stroke_width = _num(_pick(layer, ["strokeWidth", "stroke_width"]), 0) * frame["scale"]
    stroke = _pick(layer, ["stroke"], fallback="")
    pad = 0.0
    if isinstance(stroke, str) and stroke and stroke_width > 0:
        align = str(_pick(layer, ["strokeAlign", "stroke_align"], fallback="outside"))
        pad = stroke_width / 2 if align == "center" else stroke_width
    letter_spacing = _num(_pick(layer, ["letterSpacing", "letter_spacing"]), 0) * frame["scale"]
    x0, y0, x1, y1 = float("inf"), float("inf"), float("-inf"), float("-inf")
    cursor = 0.0
    for index, (line_text, line_height_px, line_scale) in enumerate(lines):
        line_size = size * line_scale
        width = _metric_line_width(line_text, line_size, small_caps_scale, font.get("advances")) + letter_spacing * max(0, len(line_text) - 1)
        if anchor == "start":
            line_x0, line_x1 = px, px + width
        elif anchor == "end":
            line_x0, line_x1 = px - width, px
        else:
            line_x0, line_x1 = px - width / 2, px + width / 2
        if centered:
            cap_factor = _centered_cap_factor(line_text, small_caps_scale)
            baseline = py + line_size * font["capRatio"] * cap_factor * 0.5
            line_y0 = baseline - line_size * font["capRatio"] * cap_factor
            descender = 0.0 if small_caps_scale is not None or not _has_descender(text) else 0.22 * line_size
            line_y1 = baseline + descender
        else:
            line_y = top + cursor
            scale = max(1.0, small_caps_scale) if small_caps_scale is not None else 1.0
            line_y0, line_y1 = line_y - 0.02 * line_size, line_y + line_size * scale
        x0, y0 = min(x0, line_x0), min(y0, line_y0)
        x1, y1 = max(x1, line_x1), max(y1, line_y1)
        cursor += line_height_px
    x0, y0, x1, y1 = x0 - pad, y0 - pad, x1 + pad, y1 + pad
    angle = _num(_pick(layer, ["rotate", "rotation"]), 0)
    x0, y0, x1, y1 = _rotate_box(x0, y0, x1, y1, px, py, angle)
    _add_text_box(state, frame, text, x0, y0, x1, y1)


def _paragraph_style(state: State, layer: dict, frame: dict, font: dict, align: str) -> str:
    size = _num(_pick(layer, ["size", "fontSize", "font_size"]), 32) * frame["scale"]
    fill = str(_pick(layer, ["fill", "color"], fallback="#FFFFFF"))
    line_height = _num(_pick(layer, ["lineHeight", "line_height"]), 1.2)
    letter_spacing = _num(_pick(layer, ["letterSpacing", "letter_spacing"]), 0)
    stroke = _pick(layer, ["stroke"], fallback="")
    stroke_width = _num(_pick(layer, ["strokeWidth", "stroke_width"]), 0) * frame["scale"]
    family = str(font["family"]).replace("'", "")
    styles = [f"font-family:'{family}'", f"font-size:{_round(size)}px", f"font-weight:{font['weight']}",
              f"font-style:{font['style']}", f"line-height:{line_height}", f"color:{fill}", f"text-align:{align}",
              "margin:0", "padding:0", "white-space:pre-wrap", "overflow-wrap:break-word", "box-sizing:border-box"]
    if letter_spacing:
        styles.append(f"letter-spacing:{_round(letter_spacing * frame['scale'])}px")
    if isinstance(stroke, str) and stroke and stroke_width > 0:
        styles.append(f"-webkit-text-stroke:{_round(stroke_width)}px {stroke}")
        styles.append("paint-order:stroke fill")
    return ";".join(styles)


def _render_wrapped_text(state: State, layer: dict, frame: dict, text: str, prefix: str) -> str:
    box_w, box_h = _space_box(layer, frame)[2:]
    font = _font_info(state, layer)
    px, py = _anchor_point(layer, frame, 0.5, 0.5)
    rx, ry = _anchor_ratio(layer, 0.5, 0)
    width = _dimension(layer, ("w", "width", "wPx"), box_w, frame["scale"])
    if width is None:
        width = box_w
    height = _dimension(layer, ("h", "height", "hPx"), box_h, frame["scale"])
    height = max(0.0, height if height is not None else frame["contentH"])
    left = px - rx * width
    top = py - ry * height
    align = _css_align(str(_pick(layer, ["align"], fallback="")), rx)
    style = _paragraph_style(state, layer, frame, font, align)
    paragraphs = [_escape_xml(part).replace("\n", "<br/>") for part in re.split(r"\n{2,}", text)]
    paragraph_html = "".join(f'<p style="{style}">{part}</p>' for part in paragraphs)
    size = _num(_pick(layer, ["size", "fontSize", "font_size"]), 32) * frame["scale"]
    _record_wrapped_box(state, layer, frame, text, left, top, width, height, align, size)
    parts = ["overflow:hidden"]
    opacity = _num(_pick(layer, ["opacity"]), 1)
    if opacity != 1:
        parts.append(f"opacity:{_format_value(opacity)}")
    blend = _blend_mode(layer)
    if blend:
        parts.append(f"mix-blend-mode:{blend}")
    glow = _glow_css(layer, frame["scale"])
    if glow:
        parts.append(f"filter:{glow}")
    style_attr = ";".join(parts)
    return (f'<g id="{prefix}-wrap"><foreignObject x="{_round(left)}" y="{_round(top)}" width="{_round(width)}" height="{_round(height)}" style="{_escape_xml(style_attr)}">'
            f'<div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;margin:0;padding:0;overflow:hidden">{paragraph_html}</div>'
            "</foreignObject></g>")


def _auto_size_spec(layer: dict) -> tuple[list[float], float]:
    raw = _pick(layer, ["autoSize", "auto_size"])
    record = _record(raw)
    raw_sizes = raw if isinstance(raw, list) else (_pick(record, ["sizes", "steps"]) if record else None)
    sizes = []
    if isinstance(raw_sizes, list):
        sizes = [float(value) for value in raw_sizes if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0]
    if not sizes:
        return [], 1.0
    max_width = _num(_pick(record, ["maxWidth", "max_width"]), 1.0) if record else 1.0
    return sorted(set(sizes), reverse=True), max_width if max_width > 0 else 1.0


def _fitted_svg_size(layer: dict, frame: dict, text: str, base_size: float, split_words: bool,
                     line_height: float, line_height_low: float, small_caps_scale: float | None,
                     advances: list[float] | None, small_words: tuple[frozenset[str], float] | None = None) -> float:
    sizes, max_width = _auto_size_spec(layer)
    if not sizes:
        return base_size
    limit = _space_box(layer, frame)[2] * max_width
    for candidate in sizes:
        size = candidate * frame["scale"]
        lines = _split_text_lines(text, split_words, size, line_height, line_height_low, small_words)
        widest = max((_metric_line_width(line_text, size * line_scale, small_caps_scale, advances) for line_text, _height, line_scale in lines), default=0.0)
        if widest <= limit + 1e-6:
            return size
    return sizes[-1] * frame["scale"]


def _render_svg_text(state: State, layer: dict, frame: dict, text: str, prefix: str) -> str:
    base_size = _num(_pick(layer, ["size", "fontSize", "font_size"]), 32) * frame["scale"]
    font = _font_info(state, layer)
    fill = str(_pick(layer, ["fill", "color"], fallback="#FFFFFF"))
    px, py = _anchor_point(layer, frame, 0.5, 0.5)
    rx, ry = _anchor_ratio(layer, 0.5, 0)
    line_height = _num(_pick(layer, ["lineHeight", "line_height"]), 1.2)
    line_height_low = _num(_pick(layer, ["lineHeightLowercase", "line_height_lowercase"]), line_height)
    split_words = _bool_field(layer, ["splitWords", "split_words"])
    small_caps_scale = _small_caps_option(layer)
    small_words = _small_words_option(layer)
    size = _fitted_svg_size(layer, frame, text, base_size, split_words, line_height, line_height_low,
                            small_caps_scale, font.get("advances"), small_words)
    anchor = _svg_anchor(str(_pick(layer, ["align"], fallback="")), rx)
    transform = _rotation_transform(layer, frame)
    lines = _split_text_lines(text, split_words, size, line_height, line_height_low, small_words)
    total = sum(height for _, height, _scale in lines)
    centered = len(lines) == 1 and 0.25 < ry < 0.75
    top = py if centered else py - ry * total
    _record_svg_box(state, layer, frame, text, px, py, size, font, lines, small_caps_scale, anchor, centered, top)
    colors, direction, gradient_height = _gradient_colors(layer)
    body = []
    cursor = 0.0
    for index, (line_text, line_height_px, line_scale) in enumerate(lines):
        line_size = size * line_scale
        inner = _small_caps_inner(line_text, small_caps_scale) if small_caps_scale is not None else _escape_xml(line_text)
        cap_factor = _centered_cap_factor(line_text, small_caps_scale) if centered else 1.0
        y = py + line_size * font["capRatio"] * cap_factor * 0.5 if centered else top + cursor
        gradient_attr = f' fill="url(#{prefix}-grad-{index})"' if colors else ""
        baseline = "alphabetic" if centered else "text-before-edge"
        size_attr = f' font-size="{_round(line_size)}"' if line_scale != 1.0 else ""
        body.append(f'<text x="{_round(px)}" y="{_round(y)}"{size_attr} text-anchor="{anchor}" dominant-baseline="{baseline}" xml:space="preserve"{gradient_attr}>{inner}</text>')
        if colors:
            span = gradient_height * frame["scale"] if gradient_height > 0 else line_height_px
            state.defs.append(build_gradient(f"{prefix}-grad-{index}", colors, direction,
                                             px - 150 * frame["scale"], top + cursor, px + 150 * frame["scale"], top + cursor + span))
        cursor += line_height_px
    attrs = [f'font-family="{_escape_xml(str(font["family"]))}"', f'font-size="{_round(size)}"', f'font-weight="{_escape_xml(str(font["weight"]))}"']
    if font["style"] != "normal":
        attrs.append(f'font-style="{_escape_xml(str(font["style"]))}"')
    if not colors:
        attrs.append(f'fill="{_escape_xml(fill)}"')
    attrs.extend(_text_stroke_attrs(layer, frame))
    letter_spacing = _num(_pick(layer, ["letterSpacing", "letter_spacing"]), 0)
    if letter_spacing:
        attrs.append(f'letter-spacing="{_round(letter_spacing * frame["scale"])}"')
    transform_attr = f' transform="{transform}"' if transform else ""
    return f'<g style="{_escape_xml(_text_style(layer, frame["scale"]))}"{transform_attr}><g {" ".join(attrs)}>{"".join(body)}</g></g>'


def render_text_layer(state: State, layer: dict, frame: dict, prefix: str) -> str:
    raw_text = _pick(layer, ["text", "value"])
    text = raw_text if isinstance(raw_text, str) else ""
    if _bool_field(layer, ["template"], True):
        text = render_template(text, state.template)
    transform_case = str(_pick(layer, ["textTransform", "text_transform"], fallback=""))
    if transform_case == "uppercase":
        text = text.upper()
    if transform_case == "lowercase":
        text = text.lower()
    if _bool_field(layer, ["wrap"], False):
        return _render_wrapped_text(state, layer, frame, text, prefix)
    return _render_svg_text(state, layer, frame, text, prefix)


def _layer_style(layer: dict, frame: dict, extra: list[str] | None = None) -> str:
    parts: list[str] = []
    opacity = _num(_pick(layer, ["opacity"]), 1)
    if opacity != 1:
        parts.append(f"opacity:{_format_value(opacity)}")
    blend = _blend_mode(layer)
    if blend:
        parts.append(f"mix-blend-mode:{blend}")
    glow = _glow_css(layer, frame["scale"])
    if glow:
        parts.append(f"filter:{glow}")
    parts.extend(extra or [])
    return f' style="{_escape_xml(";".join(parts))}"' if parts else ""


def _layer_transform(layer: dict, point: tuple[float, float]) -> str | None:
    parts: list[str] = []
    flip_x = _bool_field(layer, ["flipX", "flip_x"])
    flip_y = _bool_field(layer, ["flipY", "flip_y"])
    rotate = _num(_pick(layer, ["rotate", "rotation"]), 0)
    if flip_x or flip_y:
        parts.append(f"translate({_round(point[0])} {_round(point[1])})")
        parts.append(f"scale({-1 if flip_x else 1} {-1 if flip_y else 1})")
        parts.append(f"translate({_round(-point[0])} {_round(-point[1])})")
    if rotate != 0:
        parts.append(f"rotate({_round(rotate)} {_round(point[0])} {_round(point[1])})")
    return " ".join(parts) if parts else None


def _fit_rect(image_w: float, image_h: float, box_w: float, box_h: float, fit: str) -> tuple[float, float, float, float, bool]:
    if fit == "fill" or image_w <= 0 or image_h <= 0:
        return 0.0, 0.0, box_w, box_h, False
    image_ratio = image_w / image_h
    box_ratio = box_w / box_h
    if fit == "cover":
        scale = box_w / image_w if box_ratio > image_ratio else box_h / image_h
        w, h = image_w * scale, image_h * scale
        return (box_w - w) / 2, (box_h - h) / 2, w, h, True
    scale = box_h / image_h if box_ratio > image_ratio else box_w / image_w
    w, h = image_w * scale, image_h * scale
    return (box_w - w) / 2, (box_h - h) / 2, w, h, False


def _clip_markup(state: State, layer: dict, frame: dict, point: tuple[float, float], box_w: float, box_h: float) -> str | None:
    clip = _record(_pick(layer, ["clip"]))
    if not clip:
        return None
    width = _dimension(clip, ("w", "width", "wPx"), box_w, frame["scale"])
    height = _dimension(clip, ("h", "height", "hPx"), box_h, frame["scale"])
    if width is None or height is None:
        return None
    rx, ry = _anchor_ratio(clip, 0.5, 0.5)
    dx = _num(_pick(clip, ["dx"]), 0) * frame["scale"]
    dy = _num(_pick(clip, ["dy"]), 0) * frame["scale"]
    left = point[0] + dx - rx * width
    top = point[1] + dy - ry * height
    clip_id = state.next_id("clip")
    state.defs.append(f'<clipPath id="{clip_id}"><rect x="{_round(left)}" y="{_round(top)}" width="{_round(width)}" height="{_round(height)}"/></clipPath>')
    return clip_id


def _render_image(state: State, layer: dict, frame: dict) -> str:
    name = str(_pick(layer, ["image", "src", "asset"], fallback=""))
    asset = state.assets.get(name)
    if not asset:
        _fail(f"Unknown cover asset: {name}")
    box_w, box_h = _space_box(layer, frame)[2:]
    point = _anchor_point(layer, frame, 0.5, 0.5)
    rx, ry = _anchor_ratio(layer, 0.5, 0.5)
    asset_w = asset["width"] or 1
    asset_h = asset["height"] or 1
    multiplier = _num(_pick(layer, ["scale"]), 1) * frame["scale"]
    explicit_w = _dimension(layer, ("w", "width", "wPx"), box_w, frame["scale"])
    explicit_h = _dimension(layer, ("h", "height", "hPx"), box_h, frame["scale"])
    width, height = explicit_w, explicit_h
    if width is None and height is None:
        width, height = asset_w * multiplier, asset_h * multiplier
    elif width is None and height is not None:
        width = height * (asset_w / asset_h)
    elif height is None and width is not None:
        height = width * (asset_h / asset_w)
    w = width if width is not None else asset_w * multiplier
    h = height if height is not None else asset_h * multiplier
    left = point[0] - rx * w
    top = point[1] - ry * h
    fit = str(_pick(layer, ["fit"], fallback="fill"))
    fit_x, fit_y, fit_w, fit_h, needs_clip = _fit_rect(asset_w, asset_h, w, h, fit)
    clips: list[str] = []
    if needs_clip:
        fit_id = state.next_id("fit")
        state.defs.append(f'<clipPath id="{fit_id}"><rect x="{_round(left)}" y="{_round(top)}" width="{_round(w)}" height="{_round(h)}"/></clipPath>')
        clips.append(fit_id)
    clip_id = _clip_markup(state, layer, frame, point, box_w, box_h)
    if clip_id:
        clips.append(clip_id)
    image = (f'<image href="{asset["data_url"]}" x="{_round(left + fit_x)}" y="{_round(top + fit_y)}" '
             f'width="{_round(fit_w)}" height="{_round(fit_h)}" preserveAspectRatio="none"/>')
    clip_attr = f' clip-path="url(#{clips[-1]})"' if clips else ""
    transform = _layer_transform(layer, point)
    transform_attr = f' transform="{transform}"' if transform else ""
    return f'<g{_layer_style(layer, frame)}{transform_attr}{clip_attr}>{image}</g>'


def _render_rect(state: State, layer: dict, frame: dict) -> str:
    box_w, box_h = _space_box(layer, frame)[2:]
    point = _anchor_point(layer, frame, 0.5, 0.5)
    rx, ry = _anchor_ratio(layer, 0.5, 0.5)
    w = _dimension(layer, ("w", "width", "wPx"), box_w, frame["scale"])
    h = _dimension(layer, ("h", "height", "hPx"), box_h, frame["scale"])
    w = box_w if w is None else w
    h = box_h if h is None else h
    left = point[0] - rx * w
    top = point[1] - ry * h
    radius = _num(_pick(layer, ["radius", "rx"]), 0) * frame["scale"]
    gradient = _record(_pick(layer, ["fillGradient", "fill_gradient", "gradient"]))
    raw_colors = _pick(gradient, ["colors", "stops"]) if gradient else None
    colors = [item for item in raw_colors if isinstance(item, str)] if isinstance(raw_colors, list) else []
    fill = str(_pick(layer, ["fill", "color"], fallback="#000000"))
    if colors:
        gradient_id = state.next_id("rectgrad")
        direction = str(_pick(gradient, ["direction"], fallback="vertical")) if gradient else "vertical"
        state.defs.append(build_gradient(gradient_id, colors, direction, left, top, left + w, top + h))
        fill = f"url(#{gradient_id})"
    stroke = _pick(layer, ["stroke"], fallback="")
    stroke_width = _num(_pick(layer, ["strokeWidth", "stroke_width"]), 0) * frame["scale"]
    attrs = [f'x="{_round(left)}"', f'y="{_round(top)}"', f'width="{_round(w)}"', f'height="{_round(h)}"', f'fill="{_escape_xml(fill)}"']
    if radius > 0:
        attrs.append(f'rx="{_round(radius)}"')
    if isinstance(stroke, str) and stroke and stroke_width > 0:
        align = str(_pick(layer, ["strokeAlign", "stroke_align"], fallback="center"))
        attrs.append(f'stroke="{_escape_xml(stroke)}"')
        attrs.append(f'stroke-width="{_round(stroke_width * 2 if align == "outside" else stroke_width)}"')
    transform = _layer_transform(layer, point)
    transform_attr = f' transform="{transform}"' if transform else ""
    return f'<g{_layer_style(layer, frame)}{transform_attr}><rect {" ".join(attrs)}/></g>'


def _foreign_object(box_html: str, left: float, top: float, width: float, height: float, style: str = "") -> str:
    style_attr = f' style="{_escape_xml(style)}"' if style else ""
    return (f'<foreignObject x="{_round(left)}" y="{_round(top)}" width="{_round(width)}" height="{_round(height)}"{style_attr}>'
            f'<div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;margin:0;padding:0;box-sizing:border-box;overflow:hidden">{box_html}</div>'
            "</foreignObject>")


def _html_context(state: State) -> dict:
    return {**state.template, "assets": {name: asset["data_url"] for name, asset in state.assets.items()}}


def _detect_layer_type(layer: dict) -> str:
    explicit = str(_pick(layer, ["type"], fallback=""))
    if explicit:
        return explicit
    if _pick(layer, ["image", "src", "asset"]) is not None:
        return "image"
    if _pick(layer, ["text", "value"]) is not None:
        return "text"
    if _pick(layer, ["html"]) is not None:
        return "html"
    if isinstance(_pick(layer, ["children", "layers", "elements"]), list):
        return "group"
    return "rect"


def _render_element(state: State, layer: dict, frame: dict, prefix: str) -> str:
    layer_type = _detect_layer_type(layer)
    if layer_type == "image":
        return _render_image(state, layer, frame)
    if layer_type == "text":
        return render_text_layer(state, layer, frame, prefix)
    if layer_type in ("rect", "shape"):
        return _render_rect(state, layer, frame)
    if layer_type in ("html", "rawHtml", "rawhtml"):
        markup = str(_pick(layer, ["html"], fallback=""))
        box_w, box_h = _space_box(layer, frame)[2:]
        point = _anchor_point(layer, frame, 0.5, 0.5)
        rx, ry = _anchor_ratio(layer, 0.5, 0.5)
        w = _dimension(layer, ("w", "width", "wPx"), box_w, frame["scale"])
        h = _dimension(layer, ("h", "height", "hPx"), box_h, frame["scale"])
        w = box_w if w is None else w
        h = box_h if h is None else h
        rendered = render_template(markup, _html_context(state)) if _bool_field(layer, ["template"], True) else markup
        opacity = _num(_pick(layer, ["opacity"]), 1)
        style = f"opacity:{_format_value(opacity)}" if opacity != 1 else ""
        return f'<g>{_foreign_object(rendered, point[0] - rx * w, point[1] - ry * h, w, h, style)}</g>'
    if layer_type == "group":
        raw_children = _pick(layer, ["children", "layers", "elements"])
        children = [item for item in raw_children if isinstance(item, dict)] if isinstance(raw_children, list) else []
        body = "".join(_render_element(state, child, frame, prefix) for child in children)
        point = _anchor_point(layer, frame, 0.5, 0.5)
        transform = _layer_transform(layer, point)
        transform_attr = f' transform="{transform}"' if transform else ""
        return f'<g{_layer_style(layer, frame)}{transform_attr}>{body}</g>'
    return ""


def _panel_layers(panel: dict, cover: dict, key: str) -> list[dict]:
    raw = _pick(panel, ["layers", "elements"])
    if isinstance(raw, list) and raw:
        return [item for item in raw if isinstance(item, dict)]
    text_color = str(_pick(panel, ["textColor", "text_color"], fallback="#f6efe0"))
    fonts = _record(_pick(cover, ["fonts"])) or {}
    heading = "heading" if "heading" in fonts else "Georgia, 'Times New Roman', serif"
    body = "body" if "body" in fonts else "Georgia, 'Times New Roman', serif"
    if key == "front":
        return [
            {"type": "text", "text": "{{title}}", "font": heading, "size": 168, "fill": text_color, "x": 0.5, "y": 0.31, "anchorX": 0.5, "anchorY": 0.5, "align": "center"},
            {"type": "text", "text": "{{subtitle}}", "font": body, "size": 54, "fill": text_color, "x": 0.5, "y": 0.45, "anchorX": 0.5, "anchorY": 0.5, "align": "center", "italic": True},
            {"type": "text", "text": "{{author}}", "font": body, "size": 60, "fill": text_color, "x": 0.5, "y": 0.89, "anchorX": 0.5, "anchorY": 0.5, "align": "center"},
        ]
    if key == "back":
        return [
            {"type": "text", "text": "{{title}}", "font": heading, "size": 96, "fill": text_color, "x": 0.5, "y": 0.08, "anchorX": 0.5, "anchorY": 0.5, "align": "center"},
            {"type": "text", "text": "{{blurb}}", "font": body, "size": 44, "fill": text_color, "x": 0.5, "y": 0.17, "anchorX": 0.5, "anchorY": 0, "w": 0.78, "h": 0.72, "wrap": True, "lineHeight": 1.35, "align": "left"},
            {"type": "text", "text": "{{author}}", "font": body, "size": 48, "fill": text_color, "x": 0.5, "y": 0.93, "anchorX": 0.5, "anchorY": 0.5, "align": "center"},
        ]
    return [
        {"type": "text", "text": "{{title}}", "font": heading, "size": 72, "fill": text_color, "x": 0.5, "y": 0.4, "anchorX": 0.5, "anchorY": 0.5, "align": "center", "rotate": 90},
        {"type": "text", "text": "{{author}}", "font": body, "size": 54, "fill": text_color, "x": 0.5, "y": 0.85, "anchorX": 0.5, "anchorY": 0.5, "align": "center", "rotate": 90},
    ]


def _base_rect(frame: dict, fill: str) -> str:
    return f'<rect x="{frame["panelX"]}" y="{frame["panelY"]}" width="{frame["panelW"]}" height="{frame["panelH"]}" fill="{_escape_xml(fill)}"/>'


def _background_markup(state: State, panel: dict, cover: dict, frame: dict, prefix: str) -> str:
    raw = _pick(panel, ["background"])
    if raw is None:
        raw = _pick(cover, ["background"], fallback="#ffffff")
    if isinstance(raw, str):
        return _base_rect(frame, raw)
    block = _record(raw) or {}
    color = str(_pick(block, ["color"], fallback="#ffffff"))
    output = [_base_rect(frame, color)]
    gradient = _record(_pick(block, ["gradient"]))
    if gradient:
        colors_raw = _pick(gradient, ["colors", "stops"])
        colors = [item for item in colors_raw if isinstance(item, str)] if isinstance(colors_raw, list) else []
        if colors:
            gradient_id = state.next_id("bg")
            state.defs.append(build_gradient(gradient_id, colors, str(_pick(gradient, ["direction"], fallback="vertical")),
                                             frame["panelX"], frame["panelY"], frame["panelX"] + frame["panelW"], frame["panelY"] + frame["panelH"]))
            output.append(_base_rect(frame, f"url(#{gradient_id})"))
    image_name = str(_pick(block, ["image", "asset"], fallback=""))
    if image_name:
        asset = state.assets.get(image_name)
        if not asset:
            _fail(f"Unknown cover background asset: {image_name}")
        fit = str(_pick(block, ["fit"], fallback="cover"))
        preserve = "none" if fit == "fill" else ("xMidYMid meet" if fit == "contain" else "xMidYMid slice")
        opacity = _num(_pick(block, ["opacity"]), 1)
        opacity_attr = f' opacity="{_format_value(opacity)}"' if opacity != 1 else ""
        output.append(f'<image href="{asset["data_url"]}" x="{frame["panelX"]}" y="{frame["panelY"]}" width="{frame["panelW"]}" height="{frame["panelH"]}" preserveAspectRatio="{preserve}"{opacity_attr}/>')
    return "".join(output)


def _layer_visible(layer: dict) -> bool:
    when = _pick(layer, ["when", "if"])
    if when is None:
        return True
    flag = _format_value(when).strip().lower()
    return flag not in ("", "false", "0", "no", "off", "null", "undefined")


def _panel_html(state: State, panel: dict) -> str | None:
    html_value = _pick(panel, ["html"])
    html_file = _pick(panel, ["htmlFile", "html_file"])
    templated = _bool_field(panel, ["template"], True)
    source = None
    if isinstance(html_file, str) and html_file:
        path = Path(html_file)
        if not path.is_absolute():
            path = state.loaded.resolve(html_file)
        source = path.read_text(encoding="utf-8")
    elif isinstance(html_value, str) and html_value:
        source = html_value
    if source is None:
        return None
    return render_template(source, _html_context(state)) if templated else source


def _render_panel(state: State, key: str, panel: dict, cover: dict, frame: dict, prefix: str, css: list[str]) -> str:
    body = [_background_markup(state, panel, cover, frame, prefix)]
    panel_css = panel.get("css")
    if isinstance(panel_css, str) and panel_css.strip():
        css.append(panel_css)
    raw_html = _panel_html(state, panel)
    if raw_html is not None:
        body.append(f'<g style="isolation:isolate">{_foreign_object(raw_html, frame["panelX"], frame["panelY"], frame["panelW"], frame["panelH"], "overflow:hidden")}</g>')
        return f'<g clip-path="url(#{prefix}-panel)" style="isolation:isolate">{"".join(body)}</g>'
    for raw_layer in _panel_layers(panel, cover, key):
        layer = resolve_layer_fields(raw_layer, state.template)
        if not isinstance(layer, dict) or not _layer_visible(layer):
            continue
        body.append(_render_element(state, layer, frame, prefix))
    return f'<g clip-path="url(#{prefix}-panel)" style="isolation:isolate">{"".join(body)}</g>'


def _font_face_css(fonts: dict) -> str:
    rules = []
    for font in fonts.values():
        family = str(font["family"]).replace('"', "").replace("'", "")
        rules.append(f'@font-face{{font-family:"{family}";src:url("{font["data_url"]}") format("{font["format"]}");font-weight:{font["weight"]};font-style:{font["style"]};}}')
    return "\n".join(rules)


def _assemble_scene(width: int, height: int, kind: str, defs: list[str], font_css: str, css: list[str],
                    panels: list[tuple[str, dict, str]], platform: str | None = None, edition: str | None = None,
                    paper: str | None = None, pages: int | None = None) -> dict:
    all_defs = []
    for prefix, frame, _body in panels:
        all_defs.append(f'<clipPath id="{prefix}-panel"><rect x="{frame["panelX"]}" y="{frame["panelY"]}" width="{frame["panelW"]}" height="{frame["panelH"]}"/></clipPath>')
    all_defs.extend(defs)
    style = "\n".join([font_css, *css])
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">'
           f'<defs><style>{style}</style>{"".join(all_defs)}</defs>'
           f'{"".join(body for _p, _f, body in panels)}</svg>')
    return {"svg": svg, "width": width, "height": height, "kind": kind, "platform": platform,
            "edition": edition, "paper": paper, "pages": pages, "panels": panels}


def _cover_block(cover: dict) -> dict:
    merged = {**cover}
    extra = _record(cover.get("wrap"))
    if extra:
        for key in ("editions", "platforms", "paper", "pages", "lossless", "targets", "front", "back", "spine", "dpi", "trim"):
            if key in extra and key not in merged:
                merged[key] = extra[key]
    return merged


def _trim_of(loaded, cover: dict) -> tuple[float, float]:
    cover_trim = cover.get("trim")
    if isinstance(cover_trim, str) and cover_trim:
        return parse_trim(cover_trim)
    pdf = _record(loaded.data.get("pdf")) or (loaded.data.get("pdf") if isinstance(loaded.data.get("pdf"), dict) else None)
    if not pdf:
        outputs = _record(loaded.data.get("outputs")) or {}
        pdf = _record(outputs.get("pdf"))
    if isinstance(pdf, dict):
        trim = pdf.get("trim")
        if isinstance(trim, str) and trim:
            return parse_trim(trim)
        page = _record(pdf.get("page"))
        if page:
            width, height = page.get("width"), page.get("height")
            if isinstance(width, (int, float)) and isinstance(height, (int, float)):
                unit = str(page.get("unit") or "in")
                factor = {"mm": 1 / 25.4, "cm": 1 / 2.54, "pt": 1 / 72, "px": 1 / 96}.get(unit, 1.0)
                return width * factor, height * factor
            preset = page.get("preset")
            if isinstance(preset, str) and preset:
                return parse_trim(preset)
    return parse_trim("5.5x8.5in")


def _state_for(loaded, cover: dict, frame: dict, extra_vars: dict | None, lang: str, model, assets: dict, fonts: dict, prefix: str) -> State:
    context = build_context(loaded, model, lang, cover, extra_vars)
    context["assets"] = {name: asset["data_url"] for name, asset in assets.items()}
    state = State(loaded, cover, frame, context, assets, fonts, prefix)
    return state


def _dpi_of(cover: dict) -> float:
    value = cover.get("dpi")
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0 else 300.0


def has_design(loaded) -> bool:
    cover = loaded.data.get("cover") if isinstance(loaded.data, dict) else None
    if not isinstance(cover, dict):
        return False
    for panel in _collect_panels(cover):
        if any(panel.get(key) for key in ("layers", "elements", "html", "htmlFile", "html_file")):
            return True
    return False


def _load_design_media(loaded, cover: dict) -> tuple[dict, dict]:
    return _load_assets(loaded, cover), _load_fonts(loaded, cover)


def _apply_front_image(loaded, cover: dict, assets: dict, panel: dict) -> dict:
    image_name = _pick(cover, "image", "sourceImage", "source_image")
    if not isinstance(image_name, str) or not image_name:
        return panel
    if image_name.startswith("asset:"):
        asset_name = image_name[6:]
    else:
        asset_name = "__front_image__"
        if asset_name not in assets:
            data = _read_ref_bytes(loaded, image_name)
            mime = _mime_for(data, image_name)
            if not mime:
                _fail(f"Unsupported cover image: {image_name}")
            try:
                with Image.open(io.BytesIO(data)) as image:
                    size = image.size
            except Exception:
                size = (None, None)
            assets[asset_name] = {"ref": image_name, "bytes": data, "data_url": f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}", "width": size[0], "height": size[1]}
    return {"background": "#ffffff", "layers": [{"type": "image", "image": asset_name, "x": 0.5, "y": 0.5, "w": 1, "h": 1, "fit": "fill"}]}


def compile_front_scene(loaded, model, lang: str = "en", extra_vars: dict | None = None) -> dict:
    cover = _cover_block(loaded.data.get("cover") or {})
    dpi = _dpi_of(cover)
    trim_w, trim_h = _trim_of(loaded, cover)
    assets, fonts = _load_design_media(loaded, cover)
    width = pixel_size(trim_w, dpi)
    height = pixel_size(trim_h, dpi)
    frame = {"panelX": 0.0, "panelY": 0.0, "panelW": float(width), "panelH": float(height),
             "contentX": 0.0, "contentY": 0.0, "contentW": trim_w * dpi, "contentH": trim_h * dpi, "scale": dpi / 300}
    state = _state_for(loaded, cover, frame, extra_vars, lang, model, assets, fonts, "p0")
    state.panel_key = "front"
    css: list[str] = []
    shared = cover.get("css")
    if isinstance(shared, str) and shared.strip():
        css.append(shared)
    panel = _record(cover.get("front")) or {}
    panel = _apply_front_image(loaded, cover, assets, panel)
    state.template["assets"] = {name: asset["data_url"] for name, asset in assets.items()}
    body = _render_panel(state, "front", panel, cover, frame, "p0", css)
    scene = _assemble_scene(width, height, "front", state.defs, _font_face_css(fonts), css, [("p0", frame, body)])
    scene["text_boxes"] = state.text_boxes
    return scene


def compile_wrap_scene(loaded, model, lang: str, platform: str, edition: str, pages: int, paper: str | None = None,
                       extra_vars: dict | None = None) -> dict:
    cover = _cover_block(loaded.data.get("cover") or {})
    dpi = _dpi_of(cover)
    trim_w, trim_h = _trim_of(loaded, cover)
    if pages <= 0:
        _fail("A wraparound needs a page count (cover.pages or the built interior PDF)")
    details = wrap_details(platform, edition, pages, trim_w, trim_h, paper, cover)
    assets, fonts = _load_design_media(loaded, cover)
    width = pixel_size(details["width_in"], dpi)
    height = pixel_size(details["height_in"], dpi)
    scale = dpi / 300
    panel_w = details["panel_width_in"] * dpi
    spine_w = details["spine_in"] * dpi
    content_w = trim_w * dpi
    content_h = trim_h * dpi
    bleed_x = details["bleed_x_in"] * dpi
    bleed_y = details["bleed_y_in"] * dpi
    front_x = panel_w + spine_w
    front_panel_w = max(panel_w, width - front_x)
    frames = {
        "back": {"panelX": 0.0, "panelY": 0.0, "panelW": panel_w, "panelH": float(height), "contentX": bleed_x, "contentY": bleed_y, "contentW": content_w, "contentH": content_h, "scale": scale},
        "spine": {"panelX": panel_w, "panelY": 0.0, "panelW": spine_w, "panelH": float(height), "contentX": panel_w, "contentY": bleed_y, "contentW": spine_w, "contentH": content_h, "scale": scale},
        "front": {"panelX": front_x, "panelY": 0.0, "panelW": front_panel_w, "panelH": float(height), "contentX": front_x, "contentY": bleed_y, "contentW": content_w, "contentH": content_h, "scale": scale},
    }
    state = _state_for(loaded, cover, frames["back"], extra_vars, lang, model, assets, fonts, "p0")
    css: list[str] = []
    shared = cover.get("css")
    if isinstance(shared, str) and shared.strip():
        css.append(shared)
    panels = []
    for index, key in enumerate(("back", "spine", "front")):
        frame = frames[key]
        state.frame = frame
        state.prefix = f"p{index}"
        state.panel_key = key
        panel = _record(cover.get(key)) or {}
        body = _render_panel(state, key, panel, cover, frame, f"p{index}", css)
        panels.append((f"p{index}", frame, body))
    scene = _assemble_scene(width, height, "wrap", state.defs, _font_face_css(fonts), css, panels,
                            platform=platform, edition=edition, paper=details["paper"], pages=pages)
    warnings, errors = spec.safe_area_issues(details, state.text_boxes)
    details["warnings"].extend(warnings)
    details["errors"].extend(errors)
    scene["text_boxes"] = state.text_boxes
    scene["details"] = details
    return scene


def render_scene_png(scene: dict, work: Path, name: str, chrome: str | None = None) -> Image.Image:
    encoded = base64.b64encode(scene["svg"].encode("utf-8")).decode("ascii")
    html_page = (f'<!doctype html><html><head><meta charset="utf-8"><style>'
                 f'html,body{{margin:0;padding:0;width:{scene["width"]}px;height:{scene["height"]}px;overflow:hidden;background:#fff;}}'
                 f'img{{display:block;width:{scene["width"]}px;height:{scene["height"]}px;}}'
                 f'</style></head><body><img src="data:image/svg+xml;base64,{encoded}"></body></html>')
    work.mkdir(parents=True, exist_ok=True)
    resolution = chrome or render.chrome_path()
    png_path = render.render_html(html_page, work, name, scene["width"], scene["height"], resolution)
    with Image.open(png_path) as image:
        return image.convert("RGB").copy()
