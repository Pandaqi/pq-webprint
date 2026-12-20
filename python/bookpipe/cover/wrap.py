"""Assemble paperback and hardcover wraparound images."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageFilter

from . import render, spec


def _bleed_px(config: dict) -> int:
    book = config["book"]
    return round(book["bleed_in"] * book["dpi"])


def paperback(front_image: Image.Image, back_image: Image.Image, spine_image: Image.Image, config: dict) -> Image.Image:
    bleed = _bleed_px(config)
    width, height = front_image.size
    back = back_image.crop((0, 0, width - bleed, height))
    front = front_image.crop((bleed, 0, width, height))
    canvas = Image.new("RGB", (back.width + spine_image.width + front.width, height), (21, 21, 21))
    canvas.paste(back, (0, 0))
    canvas.paste(spine_image, (back.width, 0))
    canvas.paste(front, (back.width + spine_image.width, 0))
    return canvas


def _fit_cover(image: Image.Image, target_width: int, target_height: int) -> Image.Image:
    scale = max(target_width / image.width, target_height / image.height)
    resized = image.resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
    left = (resized.width - target_width) // 2
    top = (resized.height - target_height) // 2
    return resized.crop((left, top, left + target_width, top + target_height))


def hardcover(
    front_image: Image.Image,
    back_image: Image.Image,
    spine_image: Image.Image,
    config: dict,
    details: dict,
) -> Image.Image:
    dpi = config["book"]["dpi"]
    full_width = round(details["width_in"] * dpi)
    full_height = round(details["height_in"] * dpi)
    wrap = round(spec.KDP["hardcover"]["wrap"] * dpi)
    board_width = round(spec.KDP["hardcover"]["board_width"] * dpi)
    board_height = round(spec.KDP["hardcover"]["board_height"] * dpi)

    bleed = _bleed_px(config)
    source_width, source_height = front_image.size
    back = back_image.crop((0, 0, source_width - bleed, source_height))
    front = front_image.crop((bleed, 0, source_width, source_height))
    back = _fit_cover(back, board_width, board_height)
    front = _fit_cover(front, board_width, board_height)
    top = max(0, (spine_image.height - board_height) // 2)
    spine = spine_image.crop((0, top, spine_image.width, top + board_height))

    board = Image.new("RGB", (board_width * 2 + spine.width, board_height), (21, 21, 21))
    board.paste(back, (0, 0))
    board.paste(spine, (board_width, 0))
    board.paste(front, (board_width + spine.width, 0))

    canvas = Image.new("RGB", (full_width, full_height), board.getpixel((0, 0)))
    top_row = board.crop((0, 0, board.width, 1)).resize((full_width, 1), Image.NEAREST)
    top_row = top_row.filter(ImageFilter.GaussianBlur(120))
    top_strip = top_row.resize((full_width, wrap), Image.NEAREST)
    bottom_row = board.crop((0, board.height - 1, board.width, board.height)).resize(
        (full_width, 1), Image.NEAREST
    )
    bottom_row = bottom_row.filter(ImageFilter.GaussianBlur(120))
    bottom_strip = bottom_row.resize((full_width, wrap), Image.NEAREST)
    left_column = board.crop((0, 0, 1, board.height)).resize((1, full_height), Image.NEAREST)
    left_column = left_column.filter(ImageFilter.GaussianBlur(120))
    left_strip = left_column.resize((wrap, full_height), Image.NEAREST)
    right_column = board.crop((board.width - 1, 0, board.width, board.height)).resize(
        (1, full_height), Image.NEAREST
    )
    right_column = right_column.filter(ImageFilter.GaussianBlur(120))
    right_strip = right_column.resize((wrap, full_height), Image.NEAREST)
    canvas.paste(top_strip, (0, 0))
    canvas.paste(bottom_strip, (0, full_height - wrap))
    canvas.paste(left_strip, (0, 0))
    canvas.paste(right_strip, (full_width - wrap, 0))
    canvas.paste(board, (wrap, wrap))
    return canvas


def write(
    image: Image.Image,
    target_dir: Path,
    name: str,
    config: dict,
    size: tuple[int, int] | None = None,
    lossless: bool = False,
    page_size: tuple[float, float] | None = None,
) -> list[Path]:
    dpi = config["book"]["dpi"]
    if size and image.size != size:
        image = image.resize(size, Image.LANCZOS)
    pdf = render.save_pdf(image, target_dir / f"{name}.pdf", dpi, lossless=lossless, page_size=page_size)
    outputs = [pdf]
    if lossless:
        png = render.save_png(image, target_dir / f"{name}.png", dpi)
        outputs.append(png)
    return outputs
