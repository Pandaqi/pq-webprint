"""Generic interior PDF builder.

The layout switches come from `pdf` in the resolved config. Typography, copy
and decorative assets come from the selected theme module. Page positions are
read from renderer-created PDF anchors (`resolve_names`), never from heading
text.
"""

from __future__ import annotations

import html
import re
import shutil
import sys
from datetime import date
from pathlib import Path

from .. import injections
from ..config.loader import LoadedConfig
from .. import release
from ..cover import spec
from ..errors import BuildError
from ..hooks import HookContext, load_hooks
from ..plugins import load_theme_module
from ..sources.base import BookModel, Chapter, Part
from . import common, decorations

TITLE_MIN_SIZE = 18.0


def page_geometry(trim: str, config: dict) -> dict[str, float]:
    width_mm, height_mm = spec.page_size_mm(trim)
    margins = config.get("margins") or {}
    outer = margins.get("outer", round(width_mm * 0.118, 1))
    inner = margins.get("inner", round(width_mm * 0.172, 1))
    top = margins.get("top", round(height_mm * 0.092, 1))
    bottom = margins.get("bottom", round(height_mm * 0.112, 1))
    return {
        "width": width_mm,
        "height": height_mm,
        "outer": outer,
        "inner": inner,
        "top": top,
        "bottom": bottom,
        "text_height": round(height_mm - top - bottom, 1),
    }


def logo_width_mm(path: Path) -> float:
    from PIL import Image

    with Image.open(path) as image:
        return round(image.width / 300 * 25.4, 2)


def _copy_info(loaded, theme, model: BookModel, lang: str) -> dict:
    if theme is not None and hasattr(theme, "pdf_copy"):
        info = theme.pdf_copy(loaded, model, lang) or {}
    else:
        info = {}
    info.setdefault("site", model.series_title or "")
    info.setdefault("toc_label", "Contents")
    info.setdefault("copyright", [
        "© {year} {author}. All rights reserved.",
        "This is a work of fiction. All characters, places and events are invented.",
    ])
    info.setdefault("meta_labels", {"cycle": "Cycle", "period": "Time period", "part": "Part"})
    info.setdefault("poem_heading", "A poem")
    info.setdefault("meta_note", "")
    info.setdefault("producer", "bookpipe")
    strings = loaded.data.get("strings") if isinstance(loaded.data.get("strings"), dict) else {}
    if strings.get("tocTitle"):
        values = injections.values_for(model, lang)
        info["toc_label"] = injections.render_snippet(str(strings["tocTitle"]), values, "markdown", escape=False)
    return info


def _theme_fonts(loaded, theme, config: dict) -> dict[str, Path]:
    if theme is not None and hasattr(theme, "font_paths"):
        return theme.font_paths(loaded)
    fonts = config.get("fonts") or {}
    result = {}
    for key, value in fonts.items():
        if key.endswith("Family"):
            continue
        if value:
            result[key] = loaded.resolve(value)
    return result


def _theme_font_faces(loaded, theme, config: dict, prefix: str, fonts: dict[str, Path]) -> str:
    if theme is not None and hasattr(theme, "pdf_font_faces"):
        return theme.pdf_font_faces(loaded, prefix)
    if not fonts:
        return ""

    def face(path: Path, family: str, weight: str, style: str) -> str:
        return common.font_face_css(path, family, weight, style, prefix)

    family, display = common.font_families(config)
    parts = []
    for key, weight, style in (
        ("regular", "normal", "normal"), ("bold", "bold", "normal"),
        ("italic", "normal", "italic"), ("boldItalic", "bold", "italic"),
    ):
        if key in fonts:
            parts.append(face(fonts[key], family, weight, style))
    if "display" in fonts:
        parts.append(face(fonts["display"], display, "normal", "normal"))
    return "\n".join(parts)


def _plain_css(context: dict) -> str:
    geometry = context["geometry"]
    centered_side = round((geometry["inner"] + geometry["outer"]) / 2, 2)
    body_family, display_family = common.font_families(context.get("config"))
    page_numbers = (
        f'  @bottom-center {{ content: counter(page); font-family: "{body_family}", Georgia, serif; '
        "font-size: 8.5pt; color: #555; }"
        if context.get("page_numbers", True)
        else "  @bottom-center { content: none; }"
    )
    centered_image_max = max(20, round(geometry["text_height"] - 8, 1))
    return f"""
{context.get('font_faces', '')}

@page {{
  size: {geometry['width']}mm {geometry['height']}mm;
  margin: {geometry['top']}mm {geometry['outer']}mm {geometry['bottom']}mm {geometry['outer']}mm;
{page_numbers}
}}
@page:left {{ margin-left: {geometry['outer']}mm; margin-right: {geometry['inner']}mm; }}
@page:right {{ margin-left: {geometry['inner']}mm; margin-right: {geometry['outer']}mm; }}
@page front, @page toc, @page storystart, @page blank {{
  @top-center {{ content: none; }} @top-right {{ content: none; }}
  @bottom-center {{ content: none; }}
}}
@page title {{
  margin-left: {centered_side}mm; margin-right: {centered_side}mm;
  @top-center {{ content: none; }} @top-right {{ content: none; }}
  @bottom-center {{ content: none; }}
}}
@page blank {{ margin: 0; }}
.filler {{ page: blank; height: 40mm; break-before: page; break-after: page; }}
{context.get('chapter_pages_css', '')}
* {{ box-sizing: border-box; }}
html, body {{
  margin: 0; padding: 0; background: #ffffff; color: #1a1a1a;
  font-family: "{body_family}", Georgia, "Times New Roman", serif; font-size: 11pt; line-height: 1.45;
}}
h1, h2, h3, h4, h5, h6, .toc-heading, .chapter h2, .title-page h1, .story-start h2 {{
  font-family: "{display_family}", Georgia, "Times New Roman", serif;
  font-weight: normal;
}}
p {{ margin: 0; text-indent: 5mm; text-align: justify; hyphens: auto; orphans: 2; widows: 2; }}
a {{ color: inherit; text-decoration: none; }}
.first-page {{ page: blank; height: {geometry['height']}mm; display: flex; align-items: center; justify-content: center; }}
.first-page img {{ width: {context.get('logo_width', 40)}mm; height: auto; display: block; }}
.title-page {{
  page: title; break-before: page; height: {geometry['text_height']}mm;
  display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center;
}}
.title-page p {{ text-indent: 0; text-align: center; }}
.title-page h1 {{ margin: 0 0 5mm; font-size: 26pt; line-height: 1.12; font-weight: normal; overflow-wrap: anywhere; }}
.title-page .cycle {{ margin: 0 0 7mm; font-size: 12pt; font-style: italic; }}
.title-page .title-lines {{ margin: 0 0 6mm; }}
.title-page .title-line {{ margin: 0; font-size: 11.5pt; line-height: 1.5; text-indent: 0; text-align: center; }}
.title-page .title-line-plain {{ letter-spacing: 0.06em; padding-left: 0.06em; }}
.title-page .title-line-smallcaps {{ font-variant: small-caps; letter-spacing: 0.08em; padding-left: 0.08em; }}
.title-page .title-line-italic {{ font-style: italic; letter-spacing: 0.02em; padding-left: 0.02em; }}
.title-page .title-line-bold {{ font-weight: bold; letter-spacing: 0.02em; padding-left: 0.02em; }}
.title-page .site {{ margin: 0 0 2.5mm; font-size: 9.5pt; letter-spacing: 0.12em; padding-left: 0.12em; text-transform: uppercase; }}
.title-page .author {{ margin: 0; font-size: 12pt; font-weight: bold; letter-spacing: 0.02em; padding-left: 0.02em; }}
.title-page .bundle-blurb {{ max-width: 96mm; margin: 11mm 0 0; font-size: 10pt; font-style: italic; line-height: 1.5; text-align: center; }}
.title-page .bundle-blurb p {{ text-indent: 0; text-align: center; }}
.copyright-page {{ page: front; break-before: page; height: {geometry['text_height']}mm; display: flex; flex-direction: column; justify-content: flex-end; }}
.copyright-page .copyright {{ font-size: 8.5pt; line-height: 1.45; color: #333; }}
.copyright-page p {{ margin: 0 0 2.6mm; text-indent: 0; text-align: left; hyphens: none; }}
.toc-page {{ page: toc; break-before: page; }}
.toc-heading {{ margin: 2mm 0 9mm; font-size: 20pt; text-align: center; }}
.toc-story {{ margin-bottom: 6mm; }}
.toc-story-title {{ display: flex; align-items: center; gap: 3mm; margin: 0 0 2.5mm; font-size: 12.5pt; font-weight: bold; text-indent: 0; }}
.toc-icon {{ width: 6.5mm; height: 6.5mm; object-fit: contain; flex: none; }}
.toc-row {{ display: flex; align-items: baseline; margin: 0 0 0.8mm; font-size: 10.6pt; text-indent: 0; }}
.toc-label {{ white-space: nowrap; }}
.toc-dots {{ flex: 1 1 auto; margin: 0 2mm; border-bottom: 1px dotted #999; transform: translateY(-1mm); }}
.toc-number {{ min-width: 8mm; text-align: right; }}
.story-start {{
  page: storystart; break-before: page; height: {geometry['text_height']}mm;
  display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center;
}}
.story-start .start-icon {{ width: 7.5mm; height: 7.5mm; object-fit: contain; margin: 0 0 7mm; }}
.story-start h2 {{ margin: 0 0 6mm; font-size: 25pt; line-height: 1.15; hyphens: none; }}
.story-start .story-blurb {{ max-width: 94mm; font-size: 11pt; font-style: italic; line-height: 1.5; }}
.story-start .story-blurb p {{ text-indent: 0; text-align: center; }}
.story-start .story-meta {{ margin: 8mm 0 0; }}
.story-start .meta-line {{ margin: 0 0 1.4mm; font-size: 9.5pt; text-indent: 0; text-align: center; color: #333; }}
.story-start .meta-line img {{ width: 4.2mm; height: 4.2mm; object-fit: contain; vertical-align: -1mm; margin-right: 1.6mm; }}
.story-start .meta-index {{ margin: 3.5mm 0 0; font-size: 8.8pt; font-style: italic; text-indent: 0; text-align: center; color: #666; }}
.poem-page {{
  page: storystart; break-before: page; height: {geometry['text_height']}mm;
  display: flex; flex-direction: column; justify-content: center; align-items: center;
  text-align: center; font-style: italic; font-size: 11.5pt; line-height: 1.55;
}}
.poem-page .poem-heading {{ margin: 0 0 8mm; font-size: 9pt; font-style: normal; font-variant: small-caps; letter-spacing: 0.08em; color: #555; text-indent: 0; text-align: center; }}
.poem-page .poem-stanza {{ width: 100%; margin: 0 0 6mm; }}
.poem-page .poem-stanza:last-child {{ margin-bottom: 0; }}
.poem-page .poem-line {{ margin: 0; text-indent: 0; text-align: center; hyphens: none; }}
.chapter {{ break-before: page; }}
.chapter h2 {{ margin: 30mm 0 14mm; font-size: 22pt; line-height: 1.2; text-align: center; hyphens: none; }}
.chapter-divider {{ display: block; width: 44mm; height: auto; margin: 2mm auto 6mm; }}
.chapter.centered {{
  height: {geometry['text_height']}mm;
  display: flex; flex-direction: column; justify-content: center; align-items: center;
  text-align: center;
}}
.chapter.centered h2 {{ margin: 0 0 8mm; }}
.chapter.centered p {{ text-indent: 0; text-align: center; }}
.chapter.centered img {{ display: block; width: auto; height: auto; max-width: 100%; max-height: {centered_image_max}mm; object-fit: contain; margin: 0 auto; }}
.chapter.centered p.chapter-first::first-letter {{ float: none; margin: 0; font-size: inherit; line-height: inherit; color: inherit; }}
p.chapter-first {{ text-indent: 0; }}
{'' if not context.get('drop_caps', True) else '''p.chapter-first::first-letter {
  float: left; margin: 0.05em 0.04em 0 0; font-size: 3.6em; line-height: 0.8; color: #000;
}'''}
.scene-break {{ margin: 8mm 0; text-align: center; break-inside: avoid; break-after: avoid; }}
.scene-break img {{ width: 46mm; height: auto; }}
hr {{ border: 0; border-top: 1px solid #999; margin: 6mm 0; }}
.front-matter {{ page: front; break-before: page; }}
.front-matter p {{ text-indent: 0; }}
.front-matter .front-image {{ max-width: 100%; height: auto; }}
blockquote {{ margin: 5mm 8mm; font-style: italic; }}
blockquote p {{ text-indent: 0; }}
ul, ol {{ margin: 4mm 0 4mm 6mm; padding-left: 4mm; }}
li {{ margin-bottom: 1mm; }}
img {{ max-width: 100%; height: auto; }}
p img {{ max-width: calc(100% - 5mm); }}
p:has(> img:only-child) {{ text-indent: 0; text-align: center; }}
p:has(> img:only-child) > img {{ display: block; max-width: 100%; height: auto; margin: 0 auto; }}
{context.get('decoration_css', '')}
h3 {{ margin: 12mm 0 4mm; font-size: 12pt; break-after: avoid; }}
h4 {{ margin: 9mm 0 3mm; font-size: 11pt; break-after: avoid; }}
{context.get('extra_css', '')}
"""


def _front_items(config: dict) -> list:
    return list(config.get("frontMatter") or [])


def _front_type(item) -> str:
    return item if isinstance(item, str) else item.get("type", "")


def _copyright_lines(config_item, info: dict, model: BookModel, loaded=None) -> list[str]:
    year = release.release_year(loaded) if loaded is not None else date.today().year
    template = config_item.get("template") if isinstance(config_item, dict) else None
    if template:
        loaded_path = Path(template)
        return []
    lines = info.get("copyright") or []
    result = []
    for line in lines:
        try:
            text = line.format(year=year, author=model.author, title=model.title)
        except (KeyError, IndexError, ValueError):
            text = line.replace("{year}", str(year))
        result.append(html.escape(text))
    return result


def toc_html(entries: list[dict], numbers: dict[tuple[int, int], int], info: dict, show_icons: bool) -> str:
    lines = ['<nav class="toc-page">', f'<h1 class="toc-heading">{html.escape(info["toc_label"])}</h1>']
    for part_index, entry in enumerate(entries, start=1):
        lines.append('<div class="toc-story">')
        icon = ""
        if show_icons and entry.get("icon"):
            icon = f'<img class="toc-icon" src="{entry["icon"]}" alt="" />'
        lines.append(
            '<p class="toc-story-title">'
            f"{icon}"
            f'<span>{html.escape(entry["title"])}</span>'
            "</p>"
        )
        for chapter in entry["chapters"]:
            page = numbers.get((part_index, chapter.number), "")
            lines.append(
                '<p class="toc-row">'
                f'<span class="toc-label">{html.escape(chapter.label)}</span>'
                '<span class="toc-dots"></span>'
                f'<span class="toc-number">{page if page else "&nbsp;"}</span>'
                "</p>"
            )
        lines.append("</div>")
    lines.append("</nav>")
    return "\n".join(lines)


def _poem_html(part: Part, converted: dict[str, str], keyed_stanzas: list[list[str]], info: dict) -> str:
    if not keyed_stanzas:
        return ""
    parts = ['<section class="poem-page">']
    parts.append(f'<p class="poem-heading">{html.escape(info["poem_heading"])}</p>')
    for stanza in keyed_stanzas:
        parts.append('<div class="poem-stanza">')
        for key in stanza:
            value = converted.get(key, "").strip()
            value = re.sub(r"^<p>|</p>$", "", value, flags=re.S).strip()
            parts.append(f'<p class="poem-line">{value}</p>')
        parts.append("</div>")
    parts.append("</section>")
    return "\n".join(parts)


def _chapter_pages_css(entries: list[dict], config: dict, info: dict, geometry: dict) -> tuple[str, bool]:
    headers = config.get("runningHeaders") or {}
    enabled = bool(headers.get("enabled", True))
    show = list(headers.get("show") or ["part", "chapter"])
    outside = bool(headers.get("outside", True))
    body_family, _display_family = common.font_families(config)
    centered_side = round((geometry["inner"] + geometry["outer"]) / 2, 2)
    centered_vertical = round((geometry["top"] + geometry["bottom"]) / 2, 2)
    chapter_pages: list[str] = []
    class_css: list[str] = []
    for part_index, entry in enumerate(entries, start=1):
        for chapter in entry["chapters"]:
            page_name = f"ch{part_index}-{chapter.number}"
            class_css.append(f".{page_name} {{ page: {page_name}; }}")
            centered = getattr(chapter, "layout", "default") == "centered"
            margin_decl = (
                f"  margin: {centered_vertical}mm {centered_side}mm {centered_vertical}mm {centered_side}mm;\n"
                if centered else ""
            )
            header = ""
            if enabled:
                pieces = []
                if "part" in show and entry.get("title"):
                    pieces.append(entry["title"])
                if "chapter" in show:
                    pieces.append(chapter.label)
                header = " · ".join(pieces)
            if not header:
                if margin_decl:
                    chapter_pages.append(f"@page {page_name} {{\n{margin_decl}}}")
                continue
            header_face = (
                f'font-family: "{body_family}", Georgia, serif; '
                "font-size: 8pt; color: #777;"
            )
            if outside:
                chapter_pages.append(
                    f"@page {page_name} {{\n"
                    f"{margin_decl}"
                    f"  @top-center {{ content: none; }}\n"
                    f"  @top-right {{\n"
                    f"    content: {common.css_string(header)};\n"
                    f"    {header_face}\n"
                    f"  }}\n"
                    f"}}\n"
                    f"@page {page_name}:left {{\n"
                    f"{margin_decl}"
                    f"  @top-right {{ content: none; }}\n"
                    f"  @top-left {{\n"
                    f"    content: {common.css_string(header)};\n"
                    f"    {header_face}\n"
                    f"  }}\n"
                    f"}}"
                )
            else:
                chapter_pages.append(
                    f"@page {page_name} {{\n"
                    f"{margin_decl}"
                    f"  @top-right {{ content: none; }}\n"
                    f"  @top-center {{\n"
                    f"    content: {common.css_string(header)};\n"
                    f"    {header_face}\n"
                    f"  }}\n"
                    f"}}"
                )
    return "\n\n".join(chapter_pages + class_css), enabled


def _read_template_lines(loaded, template: str, values: dict) -> list[str]:
    path = loaded.resolve(template)
    if not path.is_file():
        raise BuildError(f"front matter template not found: {path}")
    text = path.read_text(encoding="utf-8").strip()
    year = release.release_year(loaded)
    values = {"year": year, **values}
    if path.suffix.lower() in (".html", ".htm"):
        try:
            return [text.format(**values)]
        except (KeyError, IndexError, ValueError):
            return [text]
    lines = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("# "):
            continue
        try:
            line = line.format(**values)
        except (KeyError, IndexError, ValueError):
            pass
        lines.append(html.escape(line))
    return lines


def plan_recto(events: list[tuple], entries: list[dict], allowed_items) -> tuple[set[str], dict[tuple[int, int], int], list]:
    """Plan blank filler pages so every allowed section starts on a right page."""
    allowed = set(allowed_items or [])
    first_chapters = {
        index: entry["chapters"][0].number
        for index, entry in enumerate(entries, start=1)
        if entry["chapters"]
    }
    shift = 0
    fillers: set[str] = set()
    numbers: dict[tuple[int, int], int] = {}
    planned: list = []
    for event in events:
        kind = event[0]
        page = event[-1]
        page = page + shift if page else None
        key = None
        if kind == "logo":
            key = None
        elif kind == "title" and "title" in allowed:
            key = "title"
        elif kind == "copyright" and "copyright" in allowed:
            key = "copyright"
        elif kind == "toc" and "toc" in allowed:
            key = "toc"
        elif kind == "story" and "part" in allowed:
            key = f"story-{event[1]}"
        elif kind == "poem" and "poem" in allowed:
            key = f"poem-{event[1]}"
        elif kind == "chapter" and (
            "chapter" in allowed
            or (event[2] == first_chapters.get(event[1]) and "chapter:first" in allowed)
        ):
            key = f"chapter-{event[1]}-{event[2]}"
        if page and key and page % 2 == 0:
            fillers.add(key)
            shift += 1
            page += 1
        if kind == "chapter" and page:
            numbers[(event[1], event[2])] = page
        planned.append(page)
    return fillers, numbers, planned


def build_pdf(
    loaded: LoadedConfig,
    model: BookModel,
    target: Path,
    work: Path,
    chrome: str | None = None,
) -> dict:
    """Build the interior PDF for one language. Returns page count and geometry."""
    config = loaded.data.get("pdf") or {}
    trim = config.get("trim") or "5.5x8.5in"
    geometry = page_geometry(trim, config)
    chrome = chrome or common.chrome_path()
    theme = load_theme_module(loaded, "pdf")
    info = _copy_info(loaded, theme, model, model.lang)
    hooks = load_hooks(loaded)
    injections_work = work
    (work / "icons").mkdir(parents=True, exist_ok=True)
    (work / "fonts").mkdir(parents=True, exist_ok=True)

    # Theme assets and fonts.
    fonts = _theme_fonts(loaded, theme, config)
    for path in fonts.values():
        if path.is_file():
            shutil.copy2(path, work / "fonts" / path.name)
    divider: Path | None = None
    if theme is not None and hasattr(theme, "scene_divider"):
        candidate = theme.scene_divider(loaded)
        if candidate and candidate.is_file():
            divider = work / "scene-divider.png"
            shutil.copy2(candidate, divider)
    logo_path: Path | None = None
    for item in _front_items(config):
        if _front_type(item) == "logo":
            image = item.get("image") if isinstance(item, dict) else None
            candidate = loaded.resolve(image) if image else None
            if candidate is None and theme is not None and hasattr(theme, "logo"):
                candidate = theme.logo(loaded)
            if candidate and candidate.is_file():
                logo_path = work / "logo.webp"
                shutil.copy2(candidate, logo_path)
            break

    # Story icons and part meta icons are converted once.
    for part in model.parts:
        if part.icon and part.icon.is_file():
            target_icon = work / "icons" / f"{part.extra.get('uniqueID', part.id)}.png"
            common.webp_to_png(chrome, work, part.icon, target_icon)
        for line in part.meta:
            source = line.get("icon")
            if isinstance(source, Path) and source.is_file():
                kind = line.get("key", "meta")
                target_icon = work / "icons" / f"{kind}-{source.stem}.png"
                if not target_icon.exists():
                    common.webp_to_png(chrome, work, source, target_icon)
                line["icon_rel"] = target_icon.relative_to(work).as_posix()
            elif line.get("icon_rel") is None:
                line["icon_rel"] = ""

    # Convert blurbs, poem lines and chapter bodies in one Pandoc call.
    pieces: list[tuple[str, str]] = []
    if model.blurb.strip():
        pieces.append(("bundle-blurb", model.blurb.strip()))
    scene_enabled = bool(config.get("sceneBreaks", True)) and divider is not None
    part_plans = []
    poem_plans: dict[str, dict] = {}
    for part in model.parts:
        part_id = part.extra.get("uniqueID", part.id)
        if part.blurb.strip():
            pieces.append((f"blurb-{part_id}", part.blurb))
        stanzas = common.poem_stanzas(part.poem)
        keyed_stanzas = []
        counter = 0
        for stanza in stanzas:
            keyed = []
            for line in stanza:
                key = f"poem-{part_id}-{counter}"
                counter += 1
                pieces.append((key, line))
                keyed.append(key)
            keyed_stanzas.append(keyed)
        poem_plans[part_id] = {"keyed": keyed_stanzas}
        for chapter in part.chapters:
            pieces.append((
                f"chapter-{part_id}-{chapter.number}",
                common.prepare_body(chapter.body, scene_breaks=scene_enabled),
            ))
        part_plans.append((part, part_id))

    converted = common.md_batch_to_html(pieces, work, "book")
    blurb_html = converted.get("bundle-blurb", "")

    entries: list[dict] = []
    for part, part_id in part_plans:
        icon_path = work / "icons" / f"{part_id}.png"
        icon_rel = icon_path.relative_to(work).as_posix() if icon_path.exists() else ""
        chapter_html = {
            chapter.number: common.strip_duplicate_heading_html(
                converted[f"chapter-{part_id}-{chapter.number}"], chapter.title
            )
            for chapter in part.chapters
        }
        entries.append({
            "part": part,
            "id": part_id,
            "title": part.title,
            "icon": icon_rel,
            "blurb": converted.get(f"blurb-{part_id}", "") if part.blurb.strip() else "",
            "chapters": part.chapters,
            "html": chapter_html,
            "meta": part.meta,
            "meta_note": part.meta_note,
            "poem": _poem_html(part, converted, poem_plans[part_id]["keyed"], info),
            "unnamed": bool(part.extra.get("unnamed_part")),
            "meta_number": part.extra.get("meta_number", 0),
        })

    font_faces = _theme_font_faces(loaded, theme, config, "fonts/", fonts)
    logo_width = logo_width_mm(logo_path) if logo_path else 40.0
    chapter_pages_css, headers_enabled = _chapter_pages_css(entries, config, info, geometry)

    extra_css_files = []
    for item in config.get("css") or []:
        path = loaded.resolve(item)
        if path.is_file():
            extra_css_files.append(path.read_text(encoding="utf-8"))
    extra_css = "\n".join(extra_css_files)
    inline_css = config.get("inlineCss")
    if isinstance(inline_css, str) and inline_css.strip():
        extra_css += "\n" + inline_css
    if not (config.get("toc") or {}).get("pageNumbers", True):
        extra_css += "\n.toc-dots, .toc-number { display: none; }\n"
    if model.extra.get("decoration_css"):
        extra_css += "\n" + str(model.extra["decoration_css"])

    css_context = {
        "geometry": geometry,
        "logo_width": logo_width,
        "chapter_pages_css": chapter_pages_css,
        "page_numbers": bool(config.get("pageNumbers", True)),
        "drop_caps": bool(config.get("dropCaps", True)),
        "decoration_css": decorations.decoration_css_pdf(),
        "extra_css": extra_css,
        "font_faces": font_faces,
        "config": config,
        "model": model,
    }
    if theme is not None and hasattr(theme, "pdf_css"):
        css = theme.pdf_css(loaded, css_context)
    else:
        css = _plain_css(css_context)

    show_title = any(_front_type(item) == "title" for item in _front_items(config))
    show_toc = any(_front_type(item) == "toc" for item in _front_items(config))
    show_copyright = any(_front_type(item) == "copyright" for item in _front_items(config))
    show_logo = any(_front_type(item) == "logo" for item in _front_items(config)) and logo_path is not None
    author_details = bool(config.get("authorDetails", True))
    toc_icons = bool((config.get("toc") or {}).get("icons", False))
    page_numbers_on = bool((config.get("toc") or {}).get("pageNumbers", True))
    drop_caps = bool(config.get("dropCaps", True))
    dividers_on = bool(config.get("chapterDividers", True)) and divider is not None
    scene_on = bool(config.get("sceneBreaks", True)) and divider is not None
    show_poems = bool(config.get("poems", True))

    def slot(slot_name: str, part=None, chapter=None) -> str:
        values = injections.values_for(model, model.lang, part, chapter)
        text = injections.slot_text(loaded, slot_name, values, "html", injections_work, model, model.lang)
        return text

    hook_head = ""
    if hooks.has("pdf_head"):
        context = HookContext(loaded=loaded, book=model, lang=model.lang, stage="pdf", work=work,
                              data={"geometry": geometry, "config": config})
        value = hooks.call("pdf_head", context)
        if value:
            hook_head = str(value)

    def build_html(numbers: dict, fillers: set[str]) -> str:
        parts: list[str] = []
        parts.append(slot("beforeFrontMatter"))
        for item in _front_items(config):
            kind = _front_type(item)
            if kind == "logo":
                if logo_path:
                    parts.append('<section class="first-page" id="bp-logo"><img src="logo.webp" alt="" /></section>')
            elif kind == "copyright":
                lines: list[str] = []
                if isinstance(item, dict) and item.get("template"):
                    lines = _read_template_lines(loaded, item["template"], {
                        "author": model.author, "title": model.title, "language": model.lang,
                    })
                else:
                    lines = _copyright_lines(item, info, model, loaded)
                parts.append('<section class="copyright-page" id="bp-copyright"><div class="copyright">')
                for line in lines:
                    parts.append(line if line.startswith("<") else f"<p>{line}</p>")
                parts.append("</div></section>")
            elif kind == "title":
                if "title" in fillers:
                    parts.append('<div class="filler"></div>')
                raw_title = model.title or "Untitled"
                longest_word = max(
                    (len(word) for word in re.split(r"\s+", raw_title) if word.strip("&")),
                    default=0,
                )
                title_size = 28 if longest_word <= 13 else max(
                    TITLE_MIN_SIZE, round(28 * 12 / longest_word, 1)
                )
                title = html.escape(raw_title)
                title = title.replace(" &amp; ", ' <span class="amp">&amp;</span> ')
                parts.append('<section class="title-page" id="bp-title">')
                parts.append(f'<h1 style="font-size: {title_size}pt">{title}</h1>')
                title_lines = common.title_page_entries(loaded, model, config)
                if title_lines:
                    parts.append('<div class="title-lines">')
                    for line, line_style in title_lines:
                        parts.append(
                            f'<p class="{common.title_line_class(line_style)}">{html.escape(line)}</p>'
                        )
                    parts.append('</div>')
                if model.cycle:
                    parts.append(f'<p class="cycle">{html.escape(model.cycle)}</p>')
                if info.get("site"):
                    parts.append(f'<p class="site">{html.escape(info["site"])}</p>')
                if author_details and model.author:
                    parts.append(f'<p class="author">{html.escape(model.author)}</p>')
                if blurb_html:
                    parts.append(f'<div class="bundle-blurb">{blurb_html}</div>')
                parts.append("</section>")
            elif kind == "toc":
                parts.append(slot("beforeToc"))
                if "toc" in fillers:
                    parts.append('<div class="filler"></div>')
                toc = toc_html(entries, numbers if page_numbers_on else {}, info, toc_icons)
                toc = toc.replace('<nav class="toc-page">', '<nav class="toc-page" id="bp-toc">', 1)
                parts.append(toc)
                parts.append(slot("afterToc"))
            else:
                # Custom front matter block from a template or text file.
                parts.append('<section class="front-matter custom-front">')
                if isinstance(item, dict):
                    if item.get("heading"):
                        parts.append(f'<h1 class="toc-heading">{html.escape(item["heading"])}</h1>')
                    if item.get("image"):
                        image_path = loaded.resolve(item["image"])
                        if image_path.is_file():
                            src = Path(image_path).resolve().as_uri()
                            parts.append(f'<img class="front-image" src="{src}" alt="" />')
                    if item.get("template"):
                        lines = _read_template_lines(loaded, item["template"], {
                            "author": model.author, "title": model.title, "language": model.lang,
                        })
                        for line in lines:
                            parts.append(line if line.startswith("<") else f"<p>{line}</p>")
                    elif item.get("text"):
                        for line in str(item["text"]).splitlines():
                            if line.strip():
                                parts.append(f"<p>{html.escape(line.strip())}</p>")
                parts.append("</section>")
        parts.append(slot("afterFrontMatter"))

        for part_index, entry in enumerate(entries, start=1):
            part = entry["part"]
            if not entry["unnamed"]:
                parts.append(slot("beforePart", part))
                if f"story-{part_index}" in fillers:
                    parts.append('<div class="filler"></div>')
                parts.append(f'<section class="story-start" id="bp-part-{part_index}">')
                if entry["icon"]:
                    parts.append(f'<img class="start-icon" src="{entry["icon"]}" alt="" />')
                parts.append(f'<h2>{html.escape(entry["title"])}</h2>')
                if entry["blurb"]:
                    parts.append(f'<div class="story-blurb">{entry["blurb"]}</div>')
                meta = entry["meta"] or []
                meta_number = entry.get("meta_number") or 0
                if meta or meta_number:
                    parts.append('<div class="story-meta">')
                    for line in meta:
                        label = line.get("value", "")
                        if not label:
                            continue
                        icon = line.get("icon_rel") or ""
                        image = f'<img src="{icon}" alt="" />' if icon else ""
                        prefix = html.escape(info["meta_labels"].get(line.get("key", ""), line.get("key", "").title()))
                        parts.append(f'<p class="meta-line">{image}{prefix}: {html.escape(label)}</p>')
                    if meta_number and info.get("meta_note"):
                        note = info["meta_note"].format(number=meta_number)
                        parts.append(f'<p class="meta-index">{html.escape(note)}</p>')
                    parts.append("</div>")
                parts.append("</section>")

            if show_poems and entry["poem"]:
                if f"poem-{part_index}" in fillers:
                    parts.append('<div class="filler"></div>')
                poem_html = entry["poem"]
                poem_html = poem_html.replace('<section class="poem-page">', f'<section class="poem-page" id="bp-poem-{part_index}">', 1)
                parts.append(poem_html)

            for chapter in entry["chapters"]:
                page_name = f"ch{part_index}-{chapter.number}"
                parts.append(slot("beforeChapter", part, chapter))
                if f"chapter-{part_index}-{chapter.number}" in fillers:
                    parts.append('<div class="filler"></div>')
                body_html = entry["html"][chapter.number]
                if scene_on:
                    scene_html = '<div class="scene-break"><img class="scene-divider" src="scene-divider.png" alt="" /></div>'
                    body_html = common.SCENE_PARAGRAPH.sub(scene_html, body_html)
                if drop_caps and chapter.layout != "centered":
                    body_html = re.sub(r"<p>", '<p class="chapter-first">', body_html, count=1)
                section_class = f"chapter {page_name}" + (" centered" if chapter.layout == "centered" else "")
                epitaph_html = decorations.render_decoration(
                    chapter.epitaph, work, f"epitaph-{part_index}-{chapter.number}"
                )
                signoff_html = decorations.render_decoration(
                    chapter.signoff, work, f"signoff-{part_index}-{chapter.number}"
                )
                epitaph_above = bool(chapter.epitaph and chapter.epitaph.get("placement") == "above")
                parts.append(f'<section class="{section_class}" id="bp-chapter-{part_index}-{chapter.number}">')
                if chapter.heading:
                    if epitaph_html and epitaph_above:
                        parts.append(epitaph_html)
                    parts.append(f"<h2>{html.escape(chapter.label)}</h2>")
                    if dividers_on and chapter.layout != "centered":
                        parts.append('<img class="chapter-divider" src="scene-divider.png" alt="" />')
                    if epitaph_html and not epitaph_above:
                        parts.append(epitaph_html)
                elif epitaph_html:
                    parts.append(epitaph_html)
                parts.append(body_html)
                if signoff_html:
                    parts.append(signoff_html)
                parts.append("</section>")
                parts.append(slot("afterChapter", part, chapter))
            parts.append(slot("afterPart", part))

        parts.append(slot("afterBody"))
        body = "\n".join(part for part in parts if part)
        # Chrome records a named destination only for an anchor that is the
        # target of a link. Hidden self-links make every section id readable
        # through PyMuPDF's resolve_names().
        anchors = ["bp-logo", "bp-copyright", "bp-title", "bp-toc"]
        for part_index, entry in enumerate(entries, start=1):
            anchors.append(f"bp-part-{part_index}")
            anchors.append(f"bp-poem-{part_index}")
            for chapter in entry["chapters"]:
                anchors.append(f"bp-chapter-{part_index}-{chapter.number}")
        links = "".join(
            f'<a href="#{anchor}"></a>' for anchor in anchors if f'id="{anchor}"' in body
        )
        if links:
            body += f'\n<div class="bp-anchors" style="display:none">{links}</div>'
        page_title = model.title or "Untitled"
        if info.get("site"):
            page_title = f"{page_title} — {info['site']}"
        head_extra = slot("head") + hook_head
        return (
            "<!doctype html>\n"
            f'<html lang="{model.lang}">\n<head>\n<meta charset="utf-8">\n'
            f"<title>{html.escape(page_title)}</title>\n"
            + (f"{head_extra}\n" if head_extra.strip() else "")
            + f"<style>\n{css}\n</style>\n</head>\n<body>\n{body}\n</body>\n</html>\n"
        )

    def read_events(pdf: Path) -> list[tuple]:
        import pymupdf

        with pymupdf.open(pdf) as document:
            names = document.resolve_names()

        def page_of(anchor: str):
            item = names.get(anchor)
            if not item:
                return None
            return int(item.get("page", -1)) + 1

        events: list[tuple] = []
        if show_logo:
            events.append(("logo", page_of("bp-logo")))
        if show_copyright:
            events.append(("copyright", page_of("bp-copyright")))
        if show_title:
            events.append(("title", page_of("bp-title")))
        if show_toc:
            events.append(("toc", page_of("bp-toc")))
        for part_index, entry in enumerate(entries, start=1):
            if not entry["unnamed"]:
                events.append(("story", part_index, page_of(f"bp-part-{part_index}")))
            if show_poems and entry["poem"]:
                events.append(("poem", part_index, page_of(f"bp-poem-{part_index}")))
            for chapter in entry["chapters"]:
                events.append((
                    "chapter", part_index, chapter.number,
                    page_of(f"bp-chapter-{part_index}-{chapter.number}"),
                ))
        return events

    def print_pdf(html_path: Path, target_pdf: Path) -> None:
        common.chrome_run(chrome, work, [
            "--no-pdf-header-footer",
            f"--print-to-pdf={target_pdf}",
            "--virtual-time-budget=15000",
            html_path.resolve().as_uri(),
        ])
        if not target_pdf.exists():
            raise BuildError(f"Chrome did not write {target_pdf}")

    first_html = build_html({}, set())
    first_page = work / "book.html"
    first_page.write_text(first_html, encoding="utf-8")
    first_pdf = work / "book-pass1.pdf"
    print_pdf(first_page, first_pdf)
    events = read_events(first_pdf)
    missing = [entries[e[1] - 1]["title"] for e in events if e[0] == "story" and not e[-1]]
    if missing:
        print(f"WARNING: could not find the opener of: {', '.join(missing)}", file=sys.stderr)
    fillers, numbers, planned = plan_recto(events, entries, config.get("rectoStarts") or [])

    target.parent.mkdir(parents=True, exist_ok=True)
    for _attempt in range(3):
        final_html = build_html(numbers, fillers)
        final_page = work / "book-final.html"
        final_page.write_text(final_html, encoding="utf-8")
        print_pdf(final_page, target)
        actual = read_events(target)
        strayed = [
            index for index, (before, after) in enumerate(zip(planned, (e[-1] for e in actual)))
            if before != after
        ]
        if not strayed:
            break
        extra, numbers, planned = plan_recto(actual, entries, config.get("rectoStarts") or [])
        fillers |= extra
    else:
        raise BuildError("the book did not keep every section on its planned page")

    # Stamp story icons in front of running headers. The page ranges come from
    # the anchors of the rendered sections.
    if headers_enabled and toc_icons:
        chapter_events = [e for e in actual if e[0] == "chapter" and e[-1]]
        if chapter_events:
            import pymupdf

            header_cfg = config.get("runningHeaders") or {}
            show = list(header_cfg.get("show") or ["part", "chapter"])
            top_limit = geometry["top"] * 72 / 25.4
            document = pymupdf.open(target)
            all_pages = sorted({e[-1] for e in actual if e[-1]})
            for chapter_event in chapter_events:
                part_index, chapter_number, start_page = chapter_event[1], chapter_event[2], chapter_event[-1]
                entry = entries[part_index - 1]
                icon_rel = entry["icon"]
                icon_path = work / icon_rel if icon_rel else None
                if not icon_path or not icon_path.is_file():
                    continue
                chapter = next(c for c in entry["chapters"] if c.number == chapter_number)
                later = [page for page in all_pages if page > start_page]
                end_page = (min(later) - 1) if later else document.page_count
                header_pieces = []
                if "part" in show:
                    header_pieces.append(entry["title"])
                if "chapter" in show:
                    header_pieces.append(chapter.label)
                header_text = " · ".join(header_pieces)
                for page_number in range(start_page, end_page + 1):
                    page = document[page_number - 1]
                    right_page = page.number % 2 == 0
                    for block in page.get_text("dict")["blocks"]:
                        if block.get("type") != 0 or block["bbox"][1] > top_limit:
                            continue
                        text = " ".join(
                            span["text"] for line in block["lines"] for span in line["spans"]
                        ).strip()
                        normalized = re.sub(r"\s+", " ", text)
                        if header_text and normalized != header_text:
                            continue
                        x0, y0, x1, y1 = block["bbox"]
                        middle = (y0 + y1) / 2
                        size = 10.5
                        if right_page:
                            rect = pymupdf.Rect(x1 + 3, middle - size / 2, x1 + 3 + size, middle + size / 2)
                        else:
                            rect = pymupdf.Rect(x0 - size - 3, middle - size / 2, x0 - 3, middle + size / 2)
                        page.insert_image(rect, filename=str(icon_path), keep_proportion=True)
                        break
            stamped = target.with_name(target.stem + "-stamped.pdf")
            document.save(str(stamped))
            document.close()
            shutil.move(str(stamped), str(target))
        else:
            pass

    set_pdf_metadata(target, model, info, loaded)
    with __import__("pymupdf").open(target) as document:
        page_count = document.page_count
        rect = document[0].rect
    return {
        "page_count": page_count,
        "page_size": spec.trim_info(trim)["page"],
        "width_pt": round(rect.width, 3),
        "height_pt": round(rect.height, 3),
        "geometry": geometry,
    }


def set_pdf_metadata(pdf: Path, model: BookModel, info: dict, loaded=None) -> None:
    try:
        import pymupdf
    except ImportError:
        raise BuildError("PyMuPDF is needed to write the PDF metadata. Run: pip install pymupdf") from None
    document = pymupdf.open(pdf)
    site = info.get("site") or ""
    subject_parts = []
    if site:
        subject_parts.append(site)
    if model.cycle:
        subject_parts.append(model.cycle)
    if model.number:
        subject_parts.append(f"Bundle {model.number:03d}")
    subject = " · ".join(subject_parts) if subject_parts else (model.series_title or "")
    keywords = []
    for item in (site, model.author, model.cycle, *model.story_titles):
        if item and item not in keywords:
            keywords.append(item)
    metadata = {
        "title": model.title or "Untitled",
        "author": model.author or "",
        "subject": subject,
        "keywords": ", ".join(keywords),
        "creator": model.author or "",
        "producer": info.get("producer") or "bookpipe",
    }
    if loaded is not None:
        stamp = release.release_date(loaded).replace("-", "")
        metadata["creationDate"] = f"D:{stamp}000000Z"
    document.set_metadata(metadata)
    temp = pdf.with_name(pdf.stem + "-meta.pdf")
    document.save(str(temp), garbage=3, deflate=True)
    document.close()
    shutil.move(str(temp), str(pdf))
