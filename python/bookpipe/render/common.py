"""Shared Chrome, Pandoc, Markdown and text helpers for local rendering."""

from __future__ import annotations

import html
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from ..errors import BuildError

CHROME_DEFAULT = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

SCENE_BREAK_LINE = re.compile(r"^[ \t]*(?:___|\*\s*\*\s*\*|\*\*\*)[ \t]*$", re.MULTILINE)
SCENE_RULE_LINE = re.compile(r"(?<=\n\n)[ \t]*---[ \t]*(?=\n\n)")
SCENE_PARAGRAPH = re.compile(r'<p>\s*<img[^>]*class="scene-divider"[^>]*>\s*</p>')
POEM_BREAK = re.compile(r"^(?:&nbsp;|&#160;|&#xa0;|\u00a0|<br\s*/?>)$", re.I)
PIECE_COMMENT = "<!--BOOKPIPE-PIECE:{}-->"


def fail(message: str) -> "NoReturn":
    raise BuildError(message)


TEMPLATE_TOKEN = re.compile(r"\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}")


def _template_value(values: dict, key: str) -> str:
    current = values
    for part in key.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        else:
            return ""
    return "" if current is None else str(current)


def render_template(text: str, values: dict) -> str:
    return TEMPLATE_TOKEN.sub(lambda match: _template_value(values, match.group(1)), str(text))


TITLE_LINE_STYLES = {
    "plain": "plain", "bold": "bold", "italic": "italic",
    "smallcaps": "smallCaps", "small_caps": "smallCaps", "small-caps": "smallCaps",
}


def title_page_entries(loaded, model, config: dict | None) -> list[tuple[str, str]]:
    block = (config or {}).get("titlePage")
    if not isinstance(block, dict):
        return []
    raw_lines = block.get("lines")
    if not isinstance(raw_lines, list):
        return []
    metadata = loaded.data.get("metadata") if isinstance(loaded.data.get("metadata"), dict) else {}
    source = loaded.data.get("source") if isinstance(loaded.data.get("source"), dict) else {}
    strings = loaded.data.get("strings") if isinstance(loaded.data.get("strings"), dict) else {}
    series_number = model.series_number if model.series_number is not None else model.number
    values = {
        "title": model.title,
        "subtitle": model.subtitle,
        "author": model.author,
        "series": model.series_title,
        "seriesTitle": model.series_title,
        "seriesNumber": series_number,
        "series_number": series_number,
        "number": model.number,
        "cycle": model.cycle,
        "lang": model.lang,
        "language": model.lang,
        "metadata": metadata,
        "source": source,
        "strings": strings,
    }
    entries: list[tuple[str, str]] = []
    for line in raw_lines:
        template = None
        style = "plain"
        if isinstance(line, str):
            template = line
        elif isinstance(line, dict) and isinstance(line.get("text"), str):
            template = line["text"]
            raw_style = str(line.get("style") or "plain").strip()
            style = TITLE_LINE_STYLES.get(raw_style.lower(), "plain")
        if template is None:
            continue
        text = render_template(template, values).strip()
        if text:
            entries.append((text, style))
    return entries


def title_line_class(style: str) -> str:
    return f"title-line title-line-{str(style or 'plain').lower()}"


def title_page_lines(loaded, model, config: dict | None) -> list[str]:
    return [text for text, _style in title_page_entries(loaded, model, config)]


def chrome_path() -> str:
    configured = os.environ.get("CHROME_PATH") or CHROME_DEFAULT
    if not Path(configured).exists():
        found = shutil.which("chrome") or shutil.which("google-chrome")
        if not found:
            raise BuildError("Chrome not found. Set CHROME_PATH to the Chrome executable.")
        return found
    return configured


def chrome_run(chrome: str, work: Path, args: list[str]) -> None:
    command = [
        chrome,
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        f"--user-data-dir={work / 'chrome-profile'}",
        *args,
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        print(result.stderr[-2000:], flush=True)
        raise BuildError("Chrome failed")


def screenshot(
    chrome: str,
    work: Path,
    page: Path,
    png: Path,
    width: int,
    height: int,
    transparent: bool = False,
) -> None:
    args = [
        f"--window-size={width},{height}",
        f"--screenshot={png}",
        "--virtual-time-budget=4000",
    ]
    if transparent:
        args.append("--default-background-color=00000000")
    args.append(page.resolve().as_uri())
    chrome_run(chrome, work, args)
    if not png.exists():
        raise BuildError(f"Chrome did not write {png}")


def webp_to_png(chrome: str, work: Path, source: Path, target: Path, size: int = 256) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        from PIL import Image
    except ImportError:
        pass
    else:
        with Image.open(source) as image:
            image = image.convert("RGBA")
            scale = max(1, size // max(image.width, image.height))
            if scale > 1:
                image = image.resize((image.width * scale, image.height * scale), Image.LANCZOS)
            image.save(target, "PNG")
        return
    page = work / f"{source.stem}.html"
    page.write_text(
        '<!doctype html><html><head><meta charset="utf-8">'
        "<style>html,body{margin:0;background:transparent}img{width:256px;height:256px;object-fit:contain;display:block}</style>"
        f'</head><body><img src="{source.resolve().as_uri()}"></body></html>',
        encoding="utf-8",
    )
    screenshot(chrome, work, page, target, 256, 256, transparent=True)


def font_format(path) -> str:
    lower = str(path).lower().split("?")[0]
    if lower.endswith(".otf"):
        return "opentype"
    if lower.endswith(".woff2"):
        return "woff2"
    if lower.endswith(".woff"):
        return "woff"
    return "truetype"


def font_families(config: dict | None) -> tuple[str, str]:
    fonts = (config or {}).get("fonts") or {}
    family = str(fonts.get("bodyFamily") or "Bookpipe Serif")
    display = str(fonts.get("displayFamily") or family)
    return family, display


def font_face_css(path, family: str, weight: str, style: str, prefix: str) -> str:
    return (
        f'@font-face {{ font-family: "{family}"; '
        f'src: url("{prefix}{Path(path).name}") format("{font_format(path)}"); '
        f"font-weight: {weight}; font-style: {style}; font-display: swap; }}"
    )


def normalize_heading_text(text: str) -> str:
    plain = re.sub(r"<[^>]+>", " ", html.unescape(str(text or "")))
    plain = re.sub(r"[*_`~]+", "", plain)
    return re.sub(r"\s+", " ", plain).strip().casefold()


HTML_LEADING_HEADING = re.compile(r"^\s*<h([1-2])\b[^>]*>(.*?)</h\1>\s*", re.S | re.I)
MARKDOWN_HEADING_LINE = re.compile(r"^\s*#{1,2}\s+(.+?)\s*#*\s*$")
HTML_HEADING_LINE = re.compile(r"^\s*<h([1-2])\b[^>]*>(.*?)</h\1>\s*$", re.I | re.S)


def strip_duplicate_heading_html(markup: str, title: str) -> str:
    match = HTML_LEADING_HEADING.match(markup or "")
    if match and normalize_heading_text(match.group(2)) == normalize_heading_text(title):
        return markup[match.end():]
    return markup


def strip_duplicate_heading_markdown(text: str, title: str) -> str:
    lines = (text or "").splitlines()
    for index, line in enumerate(lines):
        if not line.strip():
            continue
        candidate = None
        md_match = MARKDOWN_HEADING_LINE.match(line)
        if md_match:
            candidate = md_match.group(1)
        else:
            html_match = HTML_HEADING_LINE.match(line)
            if html_match:
                candidate = html_match.group(2)
        if candidate is not None and normalize_heading_text(candidate) == normalize_heading_text(title):
            remaining = lines[index + 1:]
            while remaining and not remaining[0].strip():
                remaining = remaining[1:]
            prefix = lines[:index]
            return "\n".join(prefix + remaining)
        break
    return text


def prepare_body(body: str, scene_breaks: bool = True) -> str:
    if not scene_breaks:
        return body
    body = SCENE_BREAK_LINE.sub("![](scene-divider.png){.scene-divider}", body)
    return SCENE_RULE_LINE.sub("![](scene-divider.png){.scene-divider}", body)


def poem_stanzas(body: str) -> list[list[str]]:
    stanzas: list[list[str]] = []
    current: list[str] = []
    for raw in body.splitlines():
        line = raw.strip()
        if not line:
            continue
        if POEM_BREAK.match(line):
            if current:
                stanzas.append(current)
                current = []
            continue
        current.append(line)
    if current:
        stanzas.append(current)
    return stanzas


def plain_poem_line(line: str) -> str:
    text = re.sub(r"[*_`~]", "", line)
    text = re.sub(r"<[^>]+>", "", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def md_batch_to_html(pieces: list[tuple[str, str]], work: Path, name: str) -> dict[str, str]:
    if not pieces:
        return {}
    if not shutil.which("pandoc"):
        raise BuildError("pandoc not found on PATH")
    lines: list[str] = []
    for index, (_key, text) in enumerate(pieces):
        lines.extend([PIECE_COMMENT.format(index), "", text.strip(), ""])
    source = work / f"{name}.md"
    source.write_text("\n".join(lines), encoding="utf-8")
    result = subprocess.run(
        ["pandoc", source.name, "-f", "markdown-implicit_figures", "-t", "html5", "--wrap=none"],
        cwd=work, capture_output=True, text=True,
    )
    if result.returncode != 0:
        print(result.stderr[-2000:], flush=True)
        raise BuildError("pandoc could not convert the book text")
    parts = re.split(r"<!--BOOKPIPE-PIECE:(\d+)-->", result.stdout)
    found = {int(parts[i]): parts[i + 1].strip() for i in range(1, len(parts) - 1, 2)}
    missing = [key for index, (key, _text) in enumerate(pieces) if index not in found]
    if missing:
        raise BuildError(f"pandoc could not convert: {', '.join(missing)}")
    return {key: found[index] for index, (key, _text) in enumerate(pieces)}


def markdown_to_html(text: str, work: Path, name: str = "snippet") -> str:
    converted = md_batch_to_html([("snippet", text)], work, name)
    return converted["snippet"]


def css_string(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def run_command(command: list[str], cwd: Path) -> None:
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    if result.returncode != 0:
        print(result.stdout[-3000:], flush=True)
        print(result.stderr[-3000:], flush=True)
        raise BuildError(f"command failed: {command[0]}")


def human_size(path: Path) -> str:
    size = path.stat().st_size
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size / (1024 * 1024):.2f} MB"


def make_work(prefix: str) -> Path:
    return Path(tempfile.mkdtemp(prefix=prefix))
