"""Chrome and Pillow helpers for cover engines."""

from __future__ import annotations

import io
import os
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageChops

from ..errors import BuildError

CHROME_DEFAULT = r"C:\Program Files\Google\Chrome\Application\chrome.exe"


def fail(message: str) -> "NoReturn":
    raise BuildError(message)


def chrome_path() -> str:
    configured = os.environ.get("CHROME_PATH") or CHROME_DEFAULT
    if not Path(configured).exists():
        found = shutil.which("chrome") or shutil.which("google-chrome")
        if not found:
            fail("Chrome not found. Set CHROME_PATH to the Chrome executable.")
        return found
    return configured


def render_html(html_text: str, work: Path, name: str, width: int, height: int, chrome: str) -> Path:
    page = work / f"{name}.html"
    page.write_text(html_text, encoding="utf-8")
    png = work / f"{name}.png"
    command = [
        chrome,
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--run-all-compositor-stages-before-draw",
        "--default-background-color=00000000",
        f"--user-data-dir={work / 'chrome-profile'}",
        f"--window-size={width},{height}",
        f"--screenshot={png}",
        "--virtual-time-budget=1500",
        page.resolve().as_uri(),
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0 or not png.exists():
        print(result.stderr[-2000:], flush=True)
        fail("Chrome could not render the cover")
    with Image.open(png) as image:
        if image.size != (width, height):
            fail(f"Chrome rendered {image.size[0]}x{image.size[1]}, expected {width}x{height}")
    return png


def render_dom(html_text: str, work: Path, name: str, width: int, height: int, chrome: str) -> str:
    page = work / f"{name}.html"
    page.write_text(html_text, encoding="utf-8")
    command = [
        chrome,
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--force-device-scale-factor=1",
        f"--user-data-dir={work / 'chrome-profile-dom'}",
        f"--window-size={width},{height}",
        "--virtual-time-budget=1500",
        "--dump-dom",
        page.resolve().as_uri(),
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    return result.stdout


def overlay_blend(base: Image.Image, layer: Image.Image, opacity: float = 1.0) -> Image.Image:
    if opacity <= 0:
        return base
    base_rgb = base.convert("RGB")
    blended = ImageChops.overlay(base_rgb, layer.convert("RGB"))
    mask = layer.getchannel("A")
    if opacity < 1:
        mask = mask.point(lambda value: int(value * opacity))
    result = Image.composite(blended, base_rgb, mask)
    if base.mode == "RGBA":
        result = result.convert("RGBA")
        result.putalpha(base.getchannel("A"))
    return result


def ink_image(source: Path, target: Path, size: int, color: str) -> Path:
    with Image.open(source) as image:
        art = image.convert("RGBA")
        if art.size != (size, size):
            art = art.resize((size, size), Image.LANCZOS)
        ink = art.convert("L").point(lambda value: 255 - value)
        ink = ImageChops.multiply(ink, art.getchannel("A"))
        result = Image.new("RGBA", art.size, color)
        result.putalpha(ink)
        result.save(target, "PNG")
    return target


def load_image(path: Path, size: tuple[int, int] | None = None) -> Image.Image:
    with Image.open(path) as image:
        result = image.convert("RGBA")
    if size and result.size != size:
        result = result.resize(size, Image.LANCZOS)
    return result


def canvas_size(config: dict) -> tuple[int, int]:
    book = config["book"]
    dpi = book["dpi"]
    width = round((book["trim_width_in"] + 2 * book["bleed_in"]) * dpi)
    height = round((book["trim_height_in"] + 2 * book["bleed_in"]) * dpi)
    return width, height


def save_png(image: Image.Image, target: Path, dpi: int) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    image.convert("RGB").save(target, "PNG", dpi=(dpi, dpi), optimize=True)
    return target


def save_pdf(image: Image.Image, target: Path, dpi: int, lossless: bool = False,
             page_size: tuple[float, float] | None = None) -> Path:
    try:
        import pymupdf
    except ImportError:
        fail("PyMuPDF is needed to write the cover PDF. Run: pip install pymupdf")
    target.parent.mkdir(parents=True, exist_ok=True)
    if page_size is not None:
        rect = pymupdf.Rect(0, 0, page_size[0] * 72, page_size[1] * 72)
    else:
        width, height = image.size
        rect = pymupdf.Rect(0, 0, width * 72 / dpi, height * 72 / dpi)
    buffer = io.BytesIO()
    if lossless:
        image.convert("RGB").save(buffer, "PNG")
    else:
        image.convert("RGB").save(buffer, "JPEG", quality=95, subsampling=0, optimize=True)
    document = pymupdf.open()
    page = document.new_page(width=rect.width, height=rect.height)
    page.insert_image(rect, stream=buffer.getvalue(), keep_proportion=False)
    document.save(str(target), deflate=True, garbage=4)
    document.close()
    return target


def human_size(path: Path) -> str:
    size = path.stat().st_size
    return f"{size / 1024:.0f} KB" if size < 1024 * 1024 else f"{size / (1024 * 1024):.1f} MB"


WEB_COVER_WIDTH = 900
WEB_COVER_QUALITY = 82


def write_front(image: Image.Image, target_dir: Path, dpi: int, lossless: bool = False) -> list[Path]:
    target_dir.mkdir(parents=True, exist_ok=True)
    jpg = target_dir / "cover.jpg"
    image.save(jpg, "JPEG", quality=92, optimize=True, progressive=True, dpi=(dpi, dpi))
    outputs = [jpg]
    if lossless:
        png = save_png(image, target_dir / "cover.png", dpi)
        pdf = save_pdf(image, target_dir / "cover.pdf", dpi, lossless=True)
        outputs.extend([png, pdf])
    return outputs


def write_web(image: Image.Image, target_dir: Path, width: int = WEB_COVER_WIDTH, quality: int = WEB_COVER_QUALITY) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / "cover.webp"
    art = image.convert("RGB")
    if art.width > width:
        height = round(art.height * width / art.width)
        art = art.resize((width, height), Image.LANCZOS)
    art.save(target, "WEBP", quality=quality, method=6)
    return target
