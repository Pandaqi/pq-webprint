"""Run front covers and wraparound stages through the selected cover theme."""

from __future__ import annotations

import shutil
import sys
import tempfile
from pathlib import Path

from .. import artifacts
from ..errors import BuildError
from ..plugins import load_theme_module
from . import design, plain, render, spec, wrap


def _load_cover(loaded):
    """Return (bundle theme module, layout provider module)."""
    theme = load_theme_module(loaded, "cover")
    if theme is not None and hasattr(theme, "cover_provider"):
        try:
            provider = theme.cover_provider()
        except Exception:
            provider = None
        if provider is not None:
            return theme, provider
    if theme is not None and hasattr(theme, "prepare_config"):
        return theme, theme
    return theme, None


def _bundle_dict(loaded, model, lang: str, theme, adapter) -> dict:
    if theme is not None and hasattr(theme, "cover_bundle"):
        return theme.cover_bundle(loaded, lang)
    return {
        "lang": lang,
        "slug": ((loaded.data.get("languages") or {}).get(lang) or {}).get("slug", model.id),
        "key": model.id,
        "title": model.title,
        "author": model.author,
        "blurb": model.blurb,
        "cycle": model.cycle,
        "number": model.number,
        "stories": [
            {"title": part.title, "uniqueID": part.extra.get("uniqueID", part.id), "icon": part.icon}
            for part in model.parts
        ],
    }


def _cover_config(loaded, theme, trim: str | None = None) -> dict:
    if theme is not None and hasattr(theme, "prepare_config"):
        return theme.prepare_config(loaded, trim)
    return plain.prepare_config(loaded)


def _make_front(theme, bundle: dict, config: dict, work: Path, chrome: str, opacity, variant):
    if theme is not None and hasattr(theme, "make_front"):
        return theme.make_front(bundle, config, work, chrome, opacity, variant)
    return plain.make_front(bundle, config, work, chrome, opacity, variant)


def _make_back(theme, bundle: dict, config: dict, work: Path, chrome: str, variant, opacity):
    if theme is not None and hasattr(theme, "make_back"):
        return theme.make_back(bundle, config, work, chrome, variant, opacity)
    return plain.make_back(bundle, config, work, chrome, variant, opacity)


def _make_spine(theme, bundle: dict, config: dict, spine_px: int, work: Path, chrome: str, front, back, opacity):
    if theme is not None and hasattr(theme, "make_spine"):
        return theme.make_spine(bundle, config, spine_px, work, chrome, front, back, opacity)
    return plain.make_spine(bundle, config, spine_px, work, chrome, front, back, opacity)


def saved_paper(loaded, lang: str, platform: str, edition: str) -> str:
    """The paper from the book config, or the platform default."""
    store = ((loaded.data.get("languages") or {}).get(lang) or {}).get("store") or {}
    print_cfg = {**((loaded.data.get("languages") or {}).get("en") or {}).get("store", {}).get("print", {}),
                 **(store.get("print") or {})}
    cover_cfg = loaded.data.get("cover") or {}
    if cover_cfg.get("paper"):
        return spec.paper_key(cover_cfg["paper"], platform, edition)
    if platform == "d2d":
        value = print_cfg.get("paper")
    elif edition == "hardcover":
        value = print_cfg.get("paperHardcover") or print_cfg.get("paper")
    else:
        value = print_cfg.get("paperKdp") or print_cfg.get("paper")
    if value:
        return spec.paper_key(value, platform, edition)
    return spec.default_paper(platform, edition)


def build_fronts(
    loaded,
    adapter,
    models: dict,
    languages: list[str],
    out_root: Path | None = None,
    lossless: bool = False,
    opacity: float | None = None,
    variant: str | None = None,
    keep_work: bool = False,
) -> list[Path]:
    bundle_theme, theme = _load_cover(loaded)
    bundle_root = (out_root or artifacts.output_root(loaded)) / loaded.data["id"]
    chrome = render.chrome_path()
    cover_cfg = loaded.data.get("cover") or {}
    if opacity is None:
        opacity = cover_cfg.get("opacity")
    if variant is None:
        variant = cover_cfg.get("variant")
    design_cfg = loaded.data.get("cover") if design.has_design(loaded) else None
    config = _cover_config(loaded, theme) if design_cfg is None else {"book": {"dpi": int(design._dpi_of(design_cfg))}}
    results: list[Path] = []
    for lang in languages:
        if lang not in models:
            model = adapter.load_book(loaded, lang)
            models[lang] = model
        model = models[lang]
        bundle = _bundle_dict(loaded, model, lang, bundle_theme, adapter)
        # The cover layout module may expect the author field.
        if "author" not in bundle:
            bundle["author"] = model.author
        target = bundle_root / lang
        target.mkdir(parents=True, exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix=f"cover-{bundle.get('slug', model.id)}-{lang}-"))
        try:
            if design_cfg is not None:
                scene = design.compile_front_scene(loaded, model, lang)
                image = design.render_scene_png(scene, work, "front", chrome)
            else:
                image = _make_front(theme, bundle, config, work, chrome, opacity, variant)
            dpi = config["book"]["dpi"]
            files = render.write_front(image, target, dpi, lossless=lossless)
            web_file = render.write_web(image, target)
            mapping = {"cover_jpg": files[0], "cover_webp": web_file}
            if lossless and len(files) >= 3:
                mapping["cover_png"] = files[1]
                mapping["cover_pdf"] = files[2]
            results.extend(files)
            results.append(web_file)
            slug = artifacts.language_slug(loaded, lang)
            model_entry = model.to_manifest_entry(slug)
            artifacts.merge_manifest_entry(
                bundle_root, lang, model_entry, mapping,
                keep_lossless=lossless, title=model.title,
            )
            print(f"Front cover: {target / 'cover.jpg'}")
        finally:
            if keep_work:
                print(f"Work kept: {work}")
            else:
                shutil.rmtree(work, ignore_errors=True)
    artifacts.prune_manifest_files(bundle_root, loaded, lossless)
    return results


def build_wraps(
    loaded,
    adapter,
    models: dict,
    languages: list[str],
    editions: list[str] | None = None,
    platforms: list[str] | None = None,
    paper: str | None = None,
    pages: int | None = None,
    out_root: Path | None = None,
    lossless: bool = False,
    opacity: float | None = None,
    variant: str | None = None,
    keep_work: bool = False,
) -> list[Path]:
    bundle_theme, theme = _load_cover(loaded)
    bundle_root = (out_root or artifacts.output_root(loaded)) / loaded.data["id"]
    cover_cfg = loaded.data.get("cover") or {}
    editions = list(editions or cover_cfg.get("editions") or ["front"])
    wrap_editions = [edition for edition in editions if edition in ("paperback", "hardcover")]
    platforms = list(platforms or cover_cfg.get("platforms") or ["kdp"])
    if not wrap_editions:
        return []
    if paper is None:
        paper = cover_cfg.get("paper")
    if pages is None:
        pages = cover_cfg.get("pages")
    if opacity is None:
        opacity = cover_cfg.get("opacity")
    if variant is None:
        variant = cover_cfg.get("variant")
    chrome = render.chrome_path()
    design_cfg = loaded.data.get("cover") if design.has_design(loaded) else None
    config = _cover_config(loaded, theme) if design_cfg is None else {"book": {"dpi": int(design._dpi_of(design_cfg))}}
    dpi = config["book"]["dpi"]
    results: list[Path] = []
    for lang in languages:
        if lang not in models:
            model = adapter.load_book(loaded, lang)
            models[lang] = model
        model = models[lang]
        target = bundle_root / lang
        page_total = pages or artifacts.read_manifest(bundle_root).get("languages", {}).get(lang, {}).get("page_count") or 0
        if not page_total:
            raise BuildError(
                f"no page count for {loaded.data['id']} ({lang}). Build the interior PDF first or set cover.pages."
            )
        bundle = _bundle_dict(loaded, model, lang, bundle_theme, adapter)
        if "author" not in bundle:
            bundle["author"] = model.author
        work = Path(tempfile.mkdtemp(prefix=f"wrap-{bundle.get('slug', model.id)}-{lang}-"))
        try:
            front_path = target / "cover.jpg"
            front_image = None
            back_image = None
            if design_cfg is None:
                if not front_path.is_file():
                    raise BuildError(f"front cover missing: {front_path}. Build the front cover first.")
                front_image = render.load_image(front_path).convert("RGB")
                back_image = _make_back(theme, bundle, config, work, chrome, variant, opacity)
            pairs: list[tuple[str, str]] = []
            for candidate in platforms:
                for edition in wrap_editions:
                    if candidate == "d2d" and edition != "paperback":
                        print("NOTE: Draft2Digital has no hardcover; skipping it.", file=sys.stderr)
                        continue
                    pairs.append((candidate, edition))
            mapping: dict[str, Path] = {}
            spines = {}
            for plat, edition in pairs:
                if design_cfg is not None:
                    trim_w, trim_h = design._trim_of(loaded, design_cfg)
                    paper_for_lang = paper or saved_paper(loaded, lang, plat, edition)
                    details = design.wrap_details(plat, edition, int(page_total), trim_w, trim_h, paper_for_lang, design_cfg)
                    for warning in details["warnings"]:
                        print(f"WARNING: {edition}: {warning}", file=sys.stderr)
                    scene = design.compile_wrap_scene(loaded, model, lang, plat, edition, int(page_total), paper_for_lang)
                    image_wrap = design.render_scene_png(scene, work, f"wrap-{plat}-{edition}", chrome)
                    target_size = None
                    if edition == "paperback":
                        if plat == "d2d":
                            name, wrap_key = "paperback-wraparound-d2d", "d2d_paperback_wraparound"
                        else:
                            name, wrap_key = "paperback-wraparound", "paperback_wraparound"
                    else:
                        name, wrap_key = "hardcover-wraparound", "hardcover_wraparound"
                else:
                    paper_for_lang = paper or saved_paper(loaded, lang, plat, edition)
                    details = spec.details(
                        plat, edition, int(page_total),
                        config["book"]["trim_width_in"], config["book"]["trim_height_in"],
                        paper_for_lang,
                    )
                    for warning in details["warnings"]:
                        print(f"WARNING: {edition}: {warning}", file=sys.stderr)
                    spine_px = round(details["spine_in"] * dpi)
                    spine_image = spines.get(spine_px)
                    if spine_image is None:
                        spine_image = _make_spine(
                            theme, bundle, config, spine_px, work, chrome,
                            front_image, back_image, opacity,
                        )
                        spines[spine_px] = spine_image
                    if edition == "paperback":
                        image_wrap = wrap.paperback(front_image, back_image, spine_image, config)
                        if plat == "d2d":
                            name = "paperback-wraparound-d2d"
                            wrap_key = "d2d_paperback_wraparound"
                        else:
                            name = "paperback-wraparound"
                            wrap_key = "paperback_wraparound"
                    else:
                        image_wrap = wrap.hardcover(front_image, back_image, spine_image, config, details)
                        name = "hardcover-wraparound"
                        wrap_key = "hardcover_wraparound"
                    target_size = None
                    if plat == "d2d":
                        target_size = (
                            round(details["width_in"] * dpi),
                            round(details["height_in"] * dpi),
                        )
                wrap_files = wrap.write(
                    image_wrap, target, name, config, target_size, lossless=lossless,
                    page_size=(details["width_in"], details["height_in"]),
                )
                mapping[f"{wrap_key}_pdf"] = wrap_files[0]
                if lossless and len(wrap_files) > 1:
                    mapping[f"{wrap_key}_png"] = wrap_files[1]
                results.extend(wrap_files)
                print(
                    f"{edition} ({plat}, {details['paper']} paper): "
                    f"{int(page_total)} pages, spine {details['spine_in']:.3f} in, "
                    f"cover {details['width_in']:.3f} x {details['height_in']:.3f} in"
                )
            if mapping:
                slug = artifacts.language_slug(loaded, lang)
                artifacts.merge_manifest_entry(
                    bundle_root, lang, model.to_manifest_entry(slug), mapping,
                    keep_lossless=lossless, title=model.title,
                )
        finally:
            if keep_work:
                print(f"Work kept: {work}")
            else:
                shutil.rmtree(work, ignore_errors=True)
    artifacts.prune_manifest_files(bundle_root, loaded, lossless)
    return results


def run_cover(
    loaded,
    adapter,
    models: dict,
    languages: list[str],
    editions: list[str],
    platforms: list[str],
    out_root: Path | None,
    paper: str | None = None,
    pages: int | None = None,
    opacity: float | None = None,
    variant: str | None = None,
    lossless: bool = False,
    keep_work: bool = False,
) -> list[Path]:
    """Legacy cover tool: always make the front, then any requested wraps."""
    results = build_fronts(
        loaded, adapter, models, languages, out_root=out_root, lossless=lossless,
        opacity=opacity, variant=variant, keep_work=keep_work,
    )
    if any(edition in ("paperback", "hardcover") for edition in editions):
        results += build_wraps(
            loaded, adapter, models, languages, editions=editions, platforms=platforms,
            paper=paper, pages=pages, out_root=out_root, lossless=lossless,
            opacity=opacity, variant=variant, keep_work=keep_work,
        )
    return results
