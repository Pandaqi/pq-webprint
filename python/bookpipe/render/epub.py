"""Generic EPUB builder.

Uses Pandoc for the package, then applies the configured navigation, series
metadata, drop caps and theme/extra CSS. The selected theme supplies the
styles and labels.
"""

from __future__ import annotations

import html
import re
import shutil
import zipfile
from pathlib import Path

from .. import injections, release
from ..config.loader import LoadedConfig
from ..errors import BuildError
from ..hooks import HookContext, load_hooks
from ..plugins import load_theme_module
from ..sources.base import BookModel
from . import common, decorations

EPUB_COVER_WIDTH = 1600


def _plain_epub_css(context: dict) -> str:
    body_family, display_family = common.font_families(context.get("config"))
    return f"""
{context.get('font_faces', '')}
body {{ font-family: "{body_family}", Georgia, "Times New Roman", serif; line-height: 1.5; margin: 0 5%; }}
p {{ margin: 0; text-indent: 1.5em; }}
p.chapter-first {{ text-indent: 0; }}
h1, h2, h3, h4 {{ font-family: "{display_family}", Georgia, "Times New Roman", serif; font-weight: normal; text-align: center; line-height: 1.2; }}
h1 {{ page-break-before: always; break-before: page; font-weight: normal; margin: 1.6em 0 1em; }}
h2 {{ page-break-before: always; break-before: page; margin: 2.2em 0 0.9em; font-size: 1.8em; }}
h3 {{ margin: 2em 0 0.6em; }}
h4 {{ margin: 1.6em 0 0.5em; }}
h2.hidden-heading, h3.hidden-heading, h4.hidden-heading {{ display: none; }}
nav ol, nav ul {{ list-style: none; margin: 0; padding-left: 1.2em; }}
nav h1 {{ page-break-before: avoid; break-before: avoid; text-align: left; }}
.title-page {{ text-align: center; margin-top: 15%; }}
.title-page p, .bundle-blurb p, .story-start p, .story-meta p, .copyright-page p {{ text-indent: 0; }}
.title-page p {{ text-align: center; }}
.title-page h1 {{ page-break-before: avoid; break-before: avoid; }}
.title-page .cycle {{ font-size: 1.05em; font-style: italic; margin: 0 0 1.6em; }}
.title-page .title-lines {{ margin: 0 0 1.3em; }}
.title-page .title-line {{ margin: 0; font-size: 0.95em; line-height: 1.5; text-indent: 0; }}
.title-page .title-line-plain {{ letter-spacing: 0.06em; padding-left: 0.06em; }}
.title-page .title-line-smallcaps {{ font-variant: small-caps; letter-spacing: 0.08em; padding-left: 0.08em; }}
.title-page .title-line-italic {{ font-style: italic; letter-spacing: 0.02em; padding-left: 0.02em; }}
.title-page .title-line-bold {{ font-weight: bold; letter-spacing: 0.02em; padding-left: 0.02em; }}
.title-page .site {{ margin: 0 0 0.7em; font-size: 0.9em; letter-spacing: 0.12em; padding-left: 0.12em; text-transform: uppercase; }}
.title-page .author {{ margin: 0; font-size: 1.05em; font-weight: bold; letter-spacing: 0.02em; padding-left: 0.02em; }}
.chapter-center {{ text-align: center; margin: 2em auto; }}
.chapter-center p {{ text-indent: 0; text-align: center; }}
.chapter-center img {{ display: block; margin: 0 auto; }}
.chapter-center p.chapter-first::first-letter {{ float: none; font-size: inherit; line-height: inherit; color: inherit; margin: 0; }}
.bundle-blurb {{ font-style: italic; margin: 1.2em 0; }}
.copyright-page {{ font-size: 0.85em; color: #333; margin-top: 2em; }}
.story-start {{ text-align: center; page-break-before: always; break-before: page; padding-top: 25%; }}
.story-start h1 {{ page-break-before: avoid; break-before: avoid; margin: 0.2em 0 0.9em; font-weight: normal; }}
.story-start p {{ font-style: italic; text-align: center; }}
.story-poem {{ width: 100%; max-width: 32em; margin: 2.4em auto 0; text-align: center; }}
.story-poem p {{ margin: 0; text-indent: 0; font-style: italic; text-align: center; }}
.story-poem .poem-heading {{ display: inline-block; font-style: normal; font-variant: small-caps; letter-spacing: 0.08em; font-size: 0.9em; color: #555; }}
.story-meta {{ margin: 1.4em auto 0; font-size: 0.92em; color: #333; }}
.story-meta p {{ margin: 0 auto 0.3em; font-style: normal; text-align: center; }}
.story-poem p:first-child {{ margin-bottom: 1.6em; }}
.chapter-divider, .scene-divider {{ display: block; width: 22%; max-width: 170px; height: auto; margin: 1.1em auto; }}
blockquote {{ margin: 1em 1.5em; font-style: italic; }}
img {{ max-width: 100%; height: auto; }}
p img {{ max-width: calc(100% - 1.5em); }}
p:has(> img:only-child) {{ text-indent: 0; text-align: center; }}
p:has(> img:only-child) > img {{ display: block; max-width: 100%; height: auto; margin: 0 auto; }}
{context.get('decoration_css', '')}
{context.get('extra_css', '')}
"""


def epub_cover(source: Path, target: Path) -> Path:
    from PIL import Image

    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        art = image.convert("RGB")
        if art.width > EPUB_COVER_WIDTH:
            height = round(art.height * EPUB_COVER_WIDTH / art.width)
            art = art.resize((EPUB_COVER_WIDTH, height), Image.LANCZOS)
        art.save(target, "JPEG", quality=88, subsampling=2, optimize=True, progressive=True)
    return target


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
    strings = loaded.data.get("strings") if isinstance(loaded.data.get("strings"), dict) else {}
    if strings.get("tocTitle"):
        values = injections.values_for(model, lang)
        info["toc_label"] = injections.render_snippet(str(strings["tocTitle"]), values, "markdown", escape=False)
    return info


def make_epub_markdown(
    loaded,
    theme,
    model: BookModel,
    info: dict,
    work: Path,
    divider_available: bool,
    config: dict,
) -> str:
    lines: list[str] = []
    lang = model.lang
    front_types = [
        item if isinstance(item, str) else item.get("type", "")
        for item in (config.get("frontMatter") or [])
    ]
    author_details = bool(config.get("authorDetails", True))
    scene_enabled = bool(config.get("sceneBreaks", True)) and divider_available
    dividers_on = bool(config.get("chapterDividers", True)) and divider_available
    show_poems = bool(config.get("poems", True))

    def slot(slot_name: str, part=None, chapter=None) -> list[str]:
        values = injections.values_for(model, lang, part, chapter)
        text = injections.slot_text(loaded, slot_name, values, "epub", work, model, lang)
        return [text, ""] if text.strip() else []

    lines += slot("beforeFrontMatter")

    if "copyright" in front_types:
        lines.append("::: {.copyright-page}")
        year = release.release_year(loaded)
        for line in info.get("copyright") or []:
            try:
                text = line.format(year=year, author=model.author, title=model.title)
            except (KeyError, IndexError, ValueError):
                text = line.replace("{year}", str(year))
            lines.append(html.escape(text))
            lines.append("")
        lines.append(":::\n")

    if "title" in front_types:
        title = model.title or "Untitled"
        site = info.get("site") or ""
        lines.append("::: {.title-page}")
        lines.append(f"# {title} {{.unlisted}}")
        lines.append("")
        title_lines = common.title_page_entries(loaded, model, config)
        if title_lines:
            lines.append('<div class="title-lines">')
            for line, line_style in title_lines:
                lines.append(
                    f'<p class="{common.title_line_class(line_style)}">{html.escape(line)}</p>'
                )
            lines.append("</div>")
            lines.append("")
        if model.cycle:
            lines.append(f'<p class="cycle">{html.escape(model.cycle)}</p>')
            lines.append("")
        if site:
            lines.append(f'<p class="site">{html.escape(site)}</p>')
            lines.append("")
        if author_details and model.author:
            lines.append(f'<p class="author">{html.escape(model.author)}</p>')
        if model.blurb.strip():
            lines.append("")
            lines.append("::: {.bundle-blurb}")
            lines.append(model.blurb.strip())
            lines.append(":::")
        lines.append(":::\n")

    lines += slot("afterFrontMatter")

    for part in model.parts:
        part_id = part.extra.get("uniqueID", part.id)
        icon = work / "icons" / f"{part_id}.png"
        lines += slot("beforePart", part)
        if not part.extra.get("unnamed_part"):
            lines.append("::: {.story-start}")
            story_title = part.title or "Untitled"
            if icon.exists():
                lines.append(
                    f"# ![]({icon.relative_to(work).as_posix()})"
                    f"{{.story-icon width=40px}} {story_title}"
                )
            else:
                lines.append(f"# {story_title}")
            lines.append("")
            if part.blurb.strip():
                lines.append(f"*{part.blurb.strip()}*")
                lines.append("")
            meta_present = bool(part.meta) or bool(part.extra.get("meta_number"))
            if meta_present:
                lines.append("::: {.story-meta}")
                lines.append("")
                for line in part.meta:
                    label = line.get("value", "")
                    if not label:
                        continue
                    icon_rel = line.get("icon_rel") or ""
                    image = f"![]({icon_rel}){{.meta-icon}} " if icon_rel else ""
                    prefix = info["meta_labels"].get(line.get("key", ""), line.get("key", "").title())
                    lines.append(f"{image}{prefix}: {label}")
                    lines.append("")
                number = part.extra.get("meta_number") or 0
                if number and info.get("meta_note"):
                    lines.append(f"*{info['meta_note'].format(number=number)}*")
                    lines.append("")
                lines.append(":::")
            poem = part.poem.strip()
            if show_poems and poem:
                lines.append("::: {.story-poem}")
                lines.append("")
                lines.append(f"[{info['poem_heading']}]{{.poem-heading}}")
                lines.append("")
                lines.append(poem)
                lines.append("")
                lines.append(":::")
                lines.append("")
            lines.append(":::\n")

        for chapter in part.chapters:
            lines += slot("beforeChapter", part, chapter)
            part_key = part.extra.get("uniqueID", part.id)
            epitaph_html = decorations.render_decoration(
                chapter.epitaph, work, f"epitaph-{part_key}-{chapter.number}"
            )
            signoff_html = decorations.render_decoration(
                chapter.signoff, work, f"signoff-{part_key}-{chapter.number}"
            )
            epitaph_above = bool(chapter.epitaph and chapter.epitaph.get("placement") == "above")
            heading = f"## {chapter.label}" + ("" if chapter.heading else " {.hidden-heading}")
            lines.append(heading)
            lines.append("")
            if epitaph_html and epitaph_above:
                lines.append(epitaph_html)
                lines.append("")
            if dividers_on and chapter.heading and chapter.layout != "centered":
                lines.append("![](scene-divider.png){.chapter-divider}")
                lines.append("")
            if epitaph_html and not epitaph_above:
                lines.append(epitaph_html)
                lines.append("")
            body = common.strip_duplicate_heading_markdown(chapter.body, chapter.title)
            prepared = common.prepare_body(body, scene_breaks=scene_enabled)
            if chapter.layout == "centered":
                lines.append("::: {.chapter-center}")
                lines.append("")
                lines.append(prepared)
                lines.append("")
                lines.append(":::")
            else:
                lines.append(prepared)
            if signoff_html:
                lines.append("")
                lines.append(signoff_html)
            lines.append("")
            lines += slot("afterChapter", part, chapter)
        lines += slot("afterPart", part)

    lines += slot("afterBody")
    return "\n".join(lines)


def build_epub(
    loaded: LoadedConfig,
    model: BookModel,
    target: Path,
    work: Path,
    cover_source: Path | None = None,
) -> dict:
    config = loaded.data.get("epub") or {}
    theme = load_theme_module(loaded, "epub")
    info = _copy_info(loaded, theme, model, model.lang)
    hooks = load_hooks(loaded)
    chrome = common.chrome_path()
    (work / "icons").mkdir(parents=True, exist_ok=True)
    (work / "fonts").mkdir(parents=True, exist_ok=True)

    divider_available = False
    if theme is not None and hasattr(theme, "scene_divider"):
        source = theme.scene_divider(loaded)
        if source and source.is_file():
            shutil.copy2(source, work / "scene-divider.png")
            divider_available = True
    elif model.extra.get("scene_divider"):
        source = Path(model.extra["scene_divider"])
        if source.is_file():
            shutil.copy2(source, work / "scene-divider.png")
            divider_available = True

    for part in model.parts:
        part_id = part.extra.get("uniqueID", part.id)
        if part.icon and part.icon.is_file():
            common.webp_to_png(chrome, work, part.icon, work / "icons" / f"{part_id}.png")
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

    fonts: dict[str, Path] = {}
    if theme is not None and hasattr(theme, "font_paths"):
        fonts = theme.font_paths(loaded)
    elif (loaded.data.get("epub") or {}).get("fonts"):
        for key, value in (config.get("fonts") or {}).items():
            if key.endswith("Family"):
                continue
            if value:
                fonts[key] = loaded.resolve(value)
    embed_fonts = bool(config.get("embedFonts", False))
    for path in fonts.values():
        if path.is_file():
            shutil.copy2(path, work / "fonts" / path.name)

    document = make_epub_markdown(loaded, theme, model, info, work, divider_available, config)
    (work / "epub.md").write_text(document, encoding="utf-8")

    base_values = injections.values_for(model, model.lang)
    head_html = injections.slot_text(
        loaded, "head", base_values, "epub-html", work, model, model.lang
    ).strip()
    before_toc = injections.slot_text(
        loaded, "beforeToc", base_values, "epub-html", work, model, model.lang
    ).strip()
    after_toc = injections.slot_text(
        loaded, "afterToc", base_values, "epub-html", work, model, model.lang
    ).strip()

    extra_css_parts = []
    for item in config.get("css") or []:
        path = loaded.resolve(item)
        if path.is_file():
            extra_css_parts.append(path.read_text(encoding="utf-8"))
    inline_css = config.get("inlineCss")
    if isinstance(inline_css, str) and inline_css.strip():
        extra_css_parts.append(inline_css)
    hook_css = ""
    if hooks.has("epub_css"):
        context = HookContext(loaded=loaded, book=model, lang=model.lang, stage="epub", work=work,
                              data={"config": config})
        value = hooks.call("epub_css", context)
        if value:
            hook_css = str(value)
    extra_css_parts += [hook_css] if hook_css else []
    if model.extra.get("decoration_css"):
        extra_css_parts.append(str(model.extra["decoration_css"]))
    extra_css = "\n".join(extra_css_parts)
    css_context = {
        "extra_css": extra_css,
        "decoration_css": decorations.decoration_css_epub(),
        "toc_visible": bool((config.get("toc") or {}).get("visible", True)),
        "config": config,
        "model": model,
    }
    if theme is not None and hasattr(theme, "epub_css"):
        css_text = theme.epub_css(loaded, css_context)
    else:
        faces = ""
        if embed_fonts:
            if theme is not None and hasattr(theme, "pdf_font_faces"):
                faces = theme.pdf_font_faces(loaded, "../fonts/")
            else:
                body_family, display_family = common.font_families(config)
                named = []
                for key, weight, style in (
                    ("regular", "normal", "normal"), ("bold", "bold", "normal"),
                    ("italic", "normal", "italic"), ("boldItalic", "bold", "italic"),
                ):
                    if key in fonts:
                        named.append(common.font_face_css(fonts[key], body_family, weight, style, "../fonts/"))
                if "display" in fonts:
                    named.append(common.font_face_css(fonts["display"], display_family, "normal", "normal", "../fonts/"))
                faces = "\n".join(named)
        css_context["font_faces"] = faces
        css_text = _plain_epub_css(css_context)
    (work / "epub.css").write_text(css_text, encoding="utf-8")

    plain_blurb = " ".join(model.blurb.split())
    metadata = [
        "--metadata", f"title={model.title or 'Untitled'}",
        "--metadata", f"toc-title={info['toc_label']}",
        "--metadata", f"author={model.author}",
        "--metadata", f"lang={model.lang}",
        "--metadata", f"date={release.release_date(loaded)}",
        "--metadata", f"publisher={info.get('site') or model.author}",
        "--metadata", f"rights=Copyright {release.release_year(loaded)} {model.author}",
    ]
    if plain_blurb:
        metadata += ["--metadata", f"description={plain_blurb}"]
    subject = model.cycle or model.series_title
    if subject:
        metadata += ["--metadata", f"subject={subject}"]

    cover_arg = []
    if config.get("cover", True) and cover_source and cover_source.is_file():
        epub_cover(cover_source, work / "cover.jpg")
        cover_arg = ["--epub-cover-image=cover.jpg"]
    font_args: list[str] = []
    if embed_fonts:
        for key in ("regular", "bold", "italic", "boldItalic", "display"):
            path = fonts.get(key)
            if path and path.is_file():
                font_args += ["--epub-embed-font", str(path.resolve())]

    toc_depth = int((config.get("toc") or {}).get("depth", 2))
    split_level = int(config.get("splitLevel", 2))
    target.parent.mkdir(parents=True, exist_ok=True)
    common.run_command([
        "pandoc", "--from", "markdown-implicit_figures", "epub.md",
        "--output", str(target),
        "--standalone",
        "--toc", f"--toc-depth={toc_depth}",
        f"--split-level={split_level}",
        *metadata,
        *cover_arg,
        "--epub-title-page=false",
        *font_args,
        "--css", str(work / "epub.css"),
    ], work)
    series_index = int(model.series_number or model.number or 0)
    fix_epub_package(
        target,
        model.series_title or "",
        series_index,
        toc_depth=toc_depth,
        mark_dropcaps=bool(config.get("dropCaps", True)),
        head_html=head_html,
        before_toc=before_toc,
        after_toc=after_toc,
        nav_structure=_nav_structure(model),
    )
    return {
        "epub": target,
        "cover_embedded": bool(cover_arg),
        "nav_depth": toc_depth,
    }


def _strip_tags(value: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", value))).strip()


def _nav_structure(model: BookModel) -> list[dict]:
    items: list[dict] = []
    for part in model.parts:
        named = not part.extra.get("unnamed_part")
        if named:
            items.append({"kind": "part", "title": part.title or "Untitled"})
        for chapter in part.chapters:
            items.append({"kind": "chapter", "title": chapter.label, "grouped": named})
    return items


def _nav_entries(nav: str, structure: list[dict] | None = None) -> list[dict]:
    toc_match = re.search(r'<nav\b[^>]*epub:type="toc"[^>]*>(.*?)</nav>', nav, re.S)
    scope = toc_match.group(1) if toc_match else nav
    anchors = re.findall(r'<a\b[^>]*href="([^"]+)"[^>]*>(.*?)</a>', scope, re.S)
    entries: list[dict] = []
    if structure is not None:
        pos = 0
        started = False
        for href, inner in anchors:
            title = _strip_tags(inner)
            if not title:
                continue
            normalized = " ".join(title.split())
            match = None
            for offset in range(min(4, len(structure) - pos)):
                candidate = " ".join(str(structure[pos + offset].get("title", "")).split())
                if candidate == normalized:
                    match = offset
                    break
            if match is None:
                if started and "#" in href:
                    entries.append({"title": title, "href": href, "chapters": []})
                continue
            item = structure[pos + match]
            pos += match + 1
            started = True
            if item.get("kind") == "chapter" and item.get("grouped") and entries:
                entries[-1]["chapters"].append({"title": title, "href": href})
            else:
                entries.append({"title": title, "href": href, "chapters": []})
        return entries
    has_icons = any("<img" in inner for _href, inner in anchors)
    for href, inner in anchors:
        title = _strip_tags(inner)
        if not title:
            continue
        is_chapter = bool(re.match(r"^\d+\.\s", title))
        if (has_icons and "<img" in inner) or (not has_icons and not is_chapter):
            entries.append({"title": title, "href": href, "chapters": []})
        elif is_chapter and entries:
            entries[-1]["chapters"].append({"title": title, "href": href})
    return entries


def _rebuild_nav(nav: str, entries: list[dict]) -> str:
    heading = re.search(r"<h1[^>]*>(.*?)</h1>", nav, re.S)
    heading_text = _strip_tags(heading.group(1)) if heading else "Table of Contents"
    lines = ['<nav epub:type="toc" id="toc">', f"<h1>{html.escape(heading_text)}</h1>", "<ol>"]
    for entry in entries:
        lines.append(
            f'<li><a href="{html.escape(entry["href"], quote=True)}">'
            f'{html.escape(entry["title"])}</a>'
        )
        if entry["chapters"]:
            lines.append("<ol>")
            for chapter in entry["chapters"]:
                lines.append(
                    f'<li><a href="{html.escape(chapter["href"], quote=True)}">'
                    f'{html.escape(chapter["title"])}</a></li>'
                )
            lines.append("</ol>")
        lines.append("</li>")
    lines += ["</ol>", "</nav>"]
    new = "\n".join(lines)
    replaced, count = re.subn(
        r'<nav\b[^>]*epub:type="toc"[^>]*>.*?</nav>', new, nav, count=1, flags=re.S
    )
    if count:
        return replaced
    return re.sub(r"<nav\b[^>]*>.*?</nav>", new, nav, count=1, flags=re.S)


def _rebuild_ncx(ncx: str, entries: list[dict], depth: int = 2) -> str:
    lines = ["<navMap>"]
    order = 0
    for entry in entries:
        order += 1
        lines.append(f'<navPoint id="navPoint-{order}" playOrder="{order}">')
        lines.append(f'<navLabel><text>{html.escape(entry["title"])}</text></navLabel>')
        lines.append(f'<content src="{html.escape(entry["href"], quote=True)}"/>')
        for chapter in entry["chapters"]:
            order += 1
            lines.append(f'<navPoint id="navPoint-{order}" playOrder="{order}">')
            lines.append(f'<navLabel><text>{html.escape(chapter["title"])}</text></navLabel>')
            lines.append(f'<content src="{html.escape(chapter["href"], quote=True)}"/>')
            lines.append("</navPoint>")
        lines.append("</navPoint>")
    lines.append("</navMap>")
    result = re.sub(
        r"<navMap\b[^>]*>.*?</navMap>", "\n".join(lines), ncx, count=1, flags=re.S
    )
    return re.sub(
        r'<meta name="dtb:depth" content="\d+"\s*/>',
        f'<meta name="dtb:depth" content="{depth}" />',
        result,
        count=1,
    )


def _strip_section_hidden_class(text: str) -> str:
    def clean(match: re.Match[str]) -> str:
        tag = match.group(0)
        class_match = re.search(r'\bclass="([^"]*)"', tag)
        if not class_match:
            return tag
        names = [name for name in class_match.group(1).split() if name != "hidden-heading"]
        replacement = f'class="{" ".join(names)}"' if names else ""
        return tag[:class_match.start()] + replacement + tag[class_match.end():]
    return re.sub(r"<section\b[^>]*>", clean, text)


def _mark_first_paragraph(text: str) -> str:
    for match in re.finditer(r"<p\b([^>]*)>(.*?)</p>", text, re.S):
        if "chapter-divider" in match.group(2):
            continue
        attrs = match.group(1)
        if 'class="' in attrs:
            attrs = attrs.replace('class="', 'class="chapter-first ', 1)
        else:
            attrs = attrs + ' class="chapter-first"'
        return text[:match.start()] + f"<p{attrs}>" + match.group(2) + "</p>" + text[match.end():]
    return text


def _insert_around_toc(nav_text: str, before: str, after: str) -> str:
    pattern = re.compile(r'<nav\b[^>]*epub:type="toc"[^>]*>.*?</nav>', re.S)

    def replace(match):
        parts = []
        if before:
            parts.append(before)
        parts.append(match.group(0))
        if after:
            parts.append(after)
        return "\n".join(parts)

    return pattern.sub(replace, nav_text, count=1)


def _div_block_end(text: str, start: int) -> int | None:
    depth = 0
    for match in re.finditer(r"<div\b[^>]*>|</div>", text[start:], re.I):
        tag = match.group(0)
        if tag.lower().startswith("</"):
            depth -= 1
            if depth == 0:
                return start + match.end()
        elif not tag.rstrip().endswith("/>") :
            depth += 1
    return None


def _move_above_epitaphs(text: str) -> str:
    pattern = re.compile(
        r'<div\b[^>]*\bclass="[^"]*\bchapter-epitaph-before-heading\b[^"]*"[^>]*>', re.I
    )
    match = pattern.search(text)
    if not match:
        return text
    start = match.start()
    end = _div_block_end(text, start)
    if end is None:
        return text
    headings = list(re.finditer(r"<h2\b[^>]*>.*?</h2>", text[:start], re.S | re.I))
    if not headings:
        return text
    heading = headings[-1]
    if text[heading.end():start].strip():
        return text
    block = text[start:end]
    remaining = text[:start] + text[end:]
    return text[:heading.start()] + block + "\n" + remaining[heading.start():]


def fix_epub_package(
    target: Path,
    series_title: str,
    series_index: int,
    toc_depth: int = 2,
    mark_dropcaps: bool = True,
    head_html: str = "",
    before_toc: str = "",
    after_toc: str = "",
    nav_structure: list[dict] | None = None,
) -> None:
    with zipfile.ZipFile(target) as source:
        entries = [(info, source.read(info.filename)) for info in source.infolist()]

    nav_data = next((data for info, data in entries if info.filename.endswith("nav.xhtml")), None)
    nav_entries = _nav_entries(nav_data.decode("utf-8"), nav_structure) if nav_data else []

    missing = "dcterms: http://purl.org/dc/terms/"
    changed = False
    patched = []
    for info, data in entries:
        if info.filename.endswith(".opf"):
            text = data.decode("utf-8")
            if missing not in text:
                text = re.sub(
                    r'(<package\b[^>]*?\bprefix=")([^"]*)"',
                    lambda match: match.group(1)
                    + "dcterms: http://purl.org/dc/terms/ schema: http://schema.org/ "
                    + match.group(2) + '"',
                    text,
                    count=1,
                )
                changed = True
            if series_index > 0 and "belongs-to-collection" not in text:
                series = html.escape(series_title)
                block = (
                    f'    <meta property="belongs-to-collection" id="bookpipe-series">{series}</meta>\n'
                    '    <meta refines="#bookpipe-series" property="collection-type">series</meta>\n'
                    f'    <meta refines="#bookpipe-series" property="group-position">{series_index}</meta>\n'
                    f'    <meta name="calibre:series" content="{series}"/>\n'
                    f'    <meta name="calibre:series_index" content="{series_index}"/>\n'
                )
                text = text.replace("</metadata>", block + "</metadata>", 1)
                changed = True
            data = text.encode("utf-8")
        elif info.filename.endswith((".xhtml", ".ncx")):
            text = data.decode("utf-8")
            if info.filename.endswith(".xhtml"):
                cleaned = _strip_section_hidden_class(text)
                if cleaned != text:
                    text = cleaned
                    changed = True
                moved = _move_above_epitaphs(text)
                if moved != text:
                    text = moved
                    changed = True
            if info.filename.endswith("nav.xhtml") and nav_entries:
                text = _rebuild_nav(text, nav_entries)
                changed = True
            elif info.filename.endswith("toc.ncx") and nav_entries:
                text = _rebuild_ncx(text, nav_entries, toc_depth)
                changed = True
            elif info.filename.endswith(".xhtml") and "<h2" in text and mark_dropcaps:
                marked = _mark_first_paragraph(text)
                if marked != text:
                    text = marked
                    changed = True
            if info.filename.endswith(".xhtml") and head_html:
                if "</head>" in text:
                    text = text.replace("</head>", head_html + "\n</head>", 1)
                    changed = True
                else:
                    text = re.sub(r"(<head\b[^>]*>)", lambda m: m.group(1) + head_html, text, count=1)
                    changed = True
            if info.filename.endswith("nav.xhtml") and (before_toc or after_toc):
                updated = _insert_around_toc(text, before_toc, after_toc)
                if updated != text:
                    text = updated
                    changed = True
            data = text.encode("utf-8")
        patched.append((info, data))

    if not changed:
        return
    temp = target.with_name(target.name + ".fix")
    with zipfile.ZipFile(temp, "w", zipfile.ZIP_DEFLATED) as out:
        for info, data in patched:
            if info.filename == "mimetype":
                info.compress_type = zipfile.ZIP_STORED
            out.writestr(info, data)
    shutil.move(str(temp), str(target))
