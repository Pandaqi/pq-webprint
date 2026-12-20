"""Plain cover provider for books without custom art."""

from __future__ import annotations

import html
from pathlib import Path

from PIL import Image

from . import render


def prepare_config(loaded, bundle: dict | None = None) -> dict:
    from . import spec

    trim = loaded.data.get("pdf", {}).get("trim", "5.5x8.5in")
    width_in, height_in = spec.page_size_inches(trim)
    book = {"trim_width_in": width_in, "trim_height_in": height_in, "bleed_in": 0.125, "dpi": 300}
    cover_cfg = loaded.data.get("cover") or {}
    config = {"book": book, "plain": {"background": "#1c2733", "text_color": "#f6efe0"}}
    for key in ("front", "back", "spine"):
        if isinstance(cover_cfg.get(key), dict):
            config[key] = dict(cover_cfg[key])
    if cover_cfg.get("variant"):
        config["variant"] = cover_cfg["variant"]
    return config


def variant_for(bundle: dict, config: dict) -> str:
    return str(config.get("variant") or "plain")


def _html_page(title: str, subtitle: str, footer: str, config: dict, width: int, height: int) -> str:
    front = config.get("front") or {}
    background = front.get("background") or config.get("plain", {}).get("background", "#1c2733")
    color = front.get("text_color") or config.get("plain", {}).get("text_color", "#f6efe0")
    title_esc = html.escape(title)
    subtitle_esc = html.escape(subtitle)
    footer_esc = html.escape(footer)
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>
html,body {{ margin:0; width:{width}px; height:{height}px; background:{background}; color:{color}; }}
body {{ display:flex; flex-direction:column; justify-content:space-between; align-items:center;
  box-sizing:border-box; padding:{round(height*0.12)}px {round(width*0.12)}px; text-align:center;
  font-family: Georgia, "Times New Roman", serif; }}
h1 {{ margin:0; font-size:{round(width*0.105)}px; line-height:1.12; font-weight:normal; letter-spacing:0.02em; }}
.subtitle {{ margin-top:{round(height*0.04)}px; font-size:{round(width*0.04)}px; font-style:italic; opacity:.9; }}
.footer {{ font-size:{round(width*0.045)}px; letter-spacing:0.08em; }}
.rule {{ width:22%; height:2px; background:{color}; opacity:.5; margin:{round(height*0.035)}px auto; }}
</style></head><body>
<div><h1>{title_esc}</h1><div class="subtitle">{subtitle_esc}</div></div>
<div class="rule"></div>
<div class="footer">{footer_esc}</div>
</body></html>"""


def make_front(bundle: dict, config: dict, work: Path, chrome: str, opacity: float | None = None, variant: str | None = None) -> Image.Image:
    width, height = render.canvas_size(config)
    title = bundle.get("title", "Untitled")
    subtitle = bundle.get("cycle") or bundle.get("blurb", "")[:140]
    footer = bundle.get("author", "") or config.get("author_name", "")
    page = _html_page(title, subtitle, footer, config, width, height)
    png = render.render_html(page, work, f"front-{bundle.get('lang', 'en')}", width, height, chrome)
    return Image.open(png).convert("RGB")


def make_back(bundle: dict, config: dict, work: Path, chrome: str, variant: str | None = None, opacity: float | None = None) -> Image.Image:
    width, height = render.canvas_size(config)
    blurb = bundle.get("blurb") or "A book made with bookpipe."
    footer = bundle.get("author", "") or config.get("author_name", "")
    page = _html_page(bundle.get("title", "Untitled"), blurb, footer, config, width, height)
    png = render.render_html(page, work, f"back-{bundle.get('lang', 'en')}", width, height, chrome)
    return Image.open(png).convert("RGB")


def make_spine(bundle: dict, config: dict, spine_px: int, work: Path, chrome: str, front_image: Image.Image, back_image: Image.Image, opacity: float | None = None) -> Image.Image:
    height = front_image.height
    background = (config.get("plain") or {}).get("background", "#1c2733")
    color = (config.get("plain") or {}).get("text_color", "#f6efe0")
    canvas = Image.new("RGB", (max(1, spine_px), height), background)
    if spine_px >= 60:
        text_width = height
        strip = _html_page(
            bundle.get("title", "Untitled"),
            "",
            bundle.get("author", "") or config.get("author_name", ""),
            config, text_width, spine_px,
        )
        # Draw the spine text with the same title block, rotated into place.
        png = render.render_html(
            f"""<!doctype html><html><head><meta charset="utf-8"><style>
body {{ margin:0; width:{spine_px}px; height:{height}px; background:{background}; color:{color};
 display:flex; align-items:center; justify-content:center; font-family:Georgia, serif;
 writing-mode:vertical-rl; transform:rotate(180deg); font-size:{max(16, round(spine_px*0.28))}px; }}
</style></head><body>{html.escape(bundle.get('title', 'Untitled'))}</body></html>""",
            work, f"spine-{bundle.get('lang', 'en')}", spine_px, height, chrome,
        )
        canvas = Image.open(png).convert("RGB")
    return canvas
