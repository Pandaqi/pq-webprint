from __future__ import annotations

import html
import re
import shutil
from pathlib import Path
from urllib.parse import unquote, urlparse

IMAGE_TAG = re.compile(r'(<img\b[^>]*?\bsrc=["\'])([^"\']+)(["\'])', re.I)

COMMON_CSS = """
.chapter-epitaph, .chapter-signoff {
  margin: 0.35em 0 1.5em; text-align: center; text-indent: 0; line-height: 1.25;
  break-inside: avoid; page-break-inside: avoid;
}
.chapter-signoff { margin-top: 1.4em; margin-bottom: 0.5em; }
.chapter-epitaph p, .chapter-signoff p { margin: 0; text-indent: 0; text-align: inherit; }
.chapter-epitaph img, .chapter-signoff img { display: block; max-width: 100%; height: auto; margin: 0 auto; }
.chapter-epitaph-inline, .chapter-signoff-inline {
  display: flex; align-items: center; justify-content: center; gap: 0.5em;
}
.chapter-epitaph-inline > img, .chapter-signoff-inline > img { flex: none; margin: 0; }
.chapter-epitaph-text, .chapter-signoff-text { display: inline-block; }
"""

PDF_EXTRA_CSS = """
.chapter:not(.centered) h2:has(+ .chapter-epitaph:not(.chapter-epitaph-before-heading)) { margin-bottom: 4mm; }
.chapter-epitaph-before-heading { margin: 22mm 0 2mm; }
.chapter-epitaph-before-heading + h2 { margin-top: 0; }
"""

EPUB_EXTRA_CSS = """
.chapter-epitaph-before-heading { break-before: page; page-break-before: always; margin: 1.2em 0 0.3em; }
.chapter-epitaph-before-heading + h2 {
  break-before: avoid; page-break-before: avoid; margin-top: 0.25em; padding-top: 0;
}
"""

WRAPPER_STYLES = {
    "marginTop": "margin-top", "marginBottom": "margin-bottom", "marginLeft": "margin-left",
    "marginRight": "margin-right", "padding": "padding", "paddingTop": "padding-top",
    "paddingBottom": "padding-bottom", "paddingLeft": "padding-left", "paddingRight": "padding-right",
    "maxWidth": "max-width", "width": "width", "minHeight": "min-height", "textAlign": "text-align",
    "fontFamily": "font-family", "fontSize": "font-size", "lineHeight": "line-height",
    "color": "color", "background": "background", "backgroundColor": "background-color",
    "letterSpacing": "letter-spacing", "borderRadius": "border-radius", "border": "border",
    "borderTop": "border-top", "borderBottom": "border-bottom", "opacity": "opacity",
    "whiteSpace": "white-space", "gap": "gap",
}
IMAGE_STYLES = {
    "imageWidth": "width", "imageMaxWidth": "max-width", "imageHeight": "height",
    "imageBorderRadius": "border-radius", "imageMargin": "margin", "imageOpacity": "opacity",
}
TEXT_STYLES = {
    "textFontFamily": "font-family", "textFontSize": "font-size", "textColor": "color",
    "textLetterSpacing": "letter-spacing", "textFontWeight": "font-weight", "textFontStyle": "font-style",
    "textTransform": "text-transform", "textLineHeight": "line-height",
}


def decoration_css_pdf() -> str:
    return COMMON_CSS + PDF_EXTRA_CSS


def decoration_css_epub() -> str:
    return COMMON_CSS + EPUB_EXTRA_CSS


def _css_value(value) -> str:
    if isinstance(value, bool):
        return ""
    if isinstance(value, (int, float)):
        return f"{value}pt"
    return str(value).strip()


def _kebab(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "-", name).lower()


def _style_declarations(style: dict, mapping: dict[str, str], fallback: bool) -> str:
    declarations: list[str] = []
    for key, raw in style.items():
        if not isinstance(key, str):
            continue
        value = raw
        if isinstance(value, dict) or isinstance(value, list) or isinstance(value, bool):
            continue
        property_name = mapping.get(key)
        if property_name is None:
            if not fallback or key in IMAGE_STYLES or key in TEXT_STYLES:
                continue
            property_name = _kebab(key)
        text = _css_value(value)
        if text:
            declarations.append(f"{property_name}: {text}")
    return "; ".join(declarations)


def _copy_image(image: Path, work: Path, prefix: str) -> str:
    target_dir = work / "decorations"
    target_dir.mkdir(parents=True, exist_ok=True)
    safe_prefix = re.sub(r"[^A-Za-z0-9_.-]+", "-", prefix).strip("-") or "decoration"
    target = target_dir / f"{safe_prefix}-{image.name}"
    if not target.exists():
        shutil.copy2(image, target)
    return target.relative_to(work).as_posix()


def _file_uri_path(src: str) -> Path | None:
    if not src.lower().startswith("file:"):
        return None
    parsed = urlparse(src)
    path = unquote(parsed.path)
    if re.match(r"^/[A-Za-z]:", path):
        path = path[1:]
    candidate = Path(path)
    return candidate if candidate.is_file() else None


def _rewrite_custom_images(markup: str, work: Path, prefix: str) -> str:
    def replace(match):
        src = match.group(2).strip()
        candidate = _file_uri_path(src)
        if candidate is None:
            raw = Path(src)
            if raw.is_absolute() and raw.is_file():
                candidate = raw
        if candidate is None:
            return match.group(0)
        relative = _copy_image(candidate, work, prefix)
        return f"{match.group(1)}{html.escape(relative, quote=True)}{match.group(3)}"

    return IMAGE_TAG.sub(replace, markup)


def render_decoration(decoration: dict | None, work: Path, prefix: str) -> str:
    if not decoration:
        return ""
    kind = decoration.get("kind", "epitaph")
    placement = decoration.get("placement", "below")
    layout = decoration.get("layout", "stack")
    classes = [f"chapter-{kind}"]
    if kind == "epitaph" and placement == "above":
        classes.append("chapter-epitaph-before-heading")
    if layout == "inline":
        classes.append(f"chapter-{kind}-inline")
    custom_class = str(decoration.get("class") or "").strip()
    if custom_class:
        classes.extend(custom_class.split())
    style = decoration.get("style") if isinstance(decoration.get("style"), dict) else {}
    wrapper_style = _style_declarations(style, WRAPPER_STYLES, True)
    image_style = _style_declarations(style, IMAGE_STYLES, False)
    text_style = _style_declarations(style, TEXT_STYLES, False)
    custom_html = str(decoration.get("html") or "")
    if custom_html:
        inner = _rewrite_custom_images(custom_html, work, prefix)
    else:
        pieces: list[str] = []
        image = decoration.get("image")
        if image:
            if isinstance(image, Path) or hasattr(image, "is_file"):
                source = Path(image)
                if source.is_file():
                    src = _copy_image(source, work, prefix)
                else:
                    src = str(image)
            else:
                src = str(image)
            alt = str(decoration.get("imageAlt") or "")
            image_attr = f' style="{html.escape(image_style, quote=True)}"' if image_style else ""
            pieces.append(
                f'<img src="{html.escape(src, quote=True)}" alt="{html.escape(alt, quote=True)}"{image_attr} />'
            )
        text = str(decoration.get("text") or "")
        if text:
            text_attr = f' style="{html.escape(text_style, quote=True)}"' if text_style else ""
            text_markup = html.escape(text).replace("\n", "<br />")
            pieces.append(f'<span class="chapter-{kind}-text"{text_attr}>{text_markup}</span>')
        inner = "".join(pieces)
    style_attr = f' style="{html.escape(wrapper_style, quote=True)}"' if wrapper_style else ""
    class_attr = " ".join(classes)
    return f'<div class="{html.escape(class_attr, quote=True)}"{style_attr}>{inner}</div>'
