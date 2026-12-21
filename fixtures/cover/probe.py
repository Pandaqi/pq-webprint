import json
import sys
import tempfile
from pathlib import Path

from PIL import Image

from bookpipe.config.loader import load_config
from bookpipe.cover import design, spec, wrap
from bookpipe.plugins import load_adapter


def main() -> None:
    fixture = Path(sys.argv[1]).resolve()
    loaded = load_config(fixture / "parity.printconfig")
    model = load_adapter(loaded).load_book(loaded, "en")
    cover = loaded.data.get("cover") or {}
    front = design.compile_front_scene(loaded, model, "en")
    block = design._cover_block(cover)
    dpi = design._dpi_of(block)
    trim_w, trim_h = design._trim_of(loaded, block)
    pages = int(cover.get("pages") or 0)
    editions = [item for item in (cover.get("editions") or []) if isinstance(item, str) and item != "front"]
    platforms = [item for item in (cover.get("platforms") or []) if isinstance(item, str)]
    wraps = []
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        for platform in platforms:
            for edition in editions:
                table = spec.target_table(platform, edition, cover)
                if table is None:
                    continue
                scene = design.compile_wrap_scene(loaded, model, "en", platform, edition, pages, None)
                details = scene["details"]
                target = root / f"{platform}-{edition}"
                target.mkdir()
                name = spec.wrap_file_base(platform, edition, table)
                files = wrap.write(
                    Image.new("RGB", (8, 8), (255, 255, 255)),
                    target,
                    name,
                    {"book": {"dpi": dpi}},
                    None,
                    lossless=False,
                    page_size=(details["width_in"], details["height_in"]),
                )
                import pymupdf

                with pymupdf.open(str(files[0])) as document:
                    rect = document[0].rect
                wraps.append({
                    "platform": platform,
                    "edition": edition,
                    "svg": scene["svg"],
                    "width": scene["width"],
                    "height": scene["height"],
                    "paper": details["paper"],
                    "spineIn": details["spine_in"],
                    "widthIn": details["width_in"],
                    "heightIn": details["height_in"],
                    "bleedXIn": details["bleed_x_in"],
                    "bleedYIn": details["bleed_y_in"],
                    "panelWidthIn": details["panel_width_in"],
                    "panelHeightIn": details["panel_height_in"],
                    "warnings": details["warnings"],
                    "pdfName": files[0].name,
                    "pdfWidthIn": rect.width / 72,
                    "pdfHeightIn": rect.height / 72,
                })
    payload = {
        "front": {"svg": front["svg"], "width": front["width"], "height": front["height"]},
        "wraps": wraps,
    }
    sys.stdout.write(json.dumps(payload))


if __name__ == "__main__":
    main()
