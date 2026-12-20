"""Stage runner: builds local files in chain order and skips fresh stages."""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from . import artifacts
from .cover import engine as cover_engine
from .config.loader import LoadedConfig
from .errors import BuildError
from .hooks import HookContext, load_hooks
from .listing import generate as listing_generate
from .plugins import load_adapter, load_theme_module
from .render import common, epub as epub_render, pdf as pdf_render

STAGE_ALIASES = {
    "front": "front-cover",
    "front-cover": "front-cover",
    "cover": "front-cover",
    "pdf": "interior-pdf",
    "interior-pdf": "interior-pdf",
    "epub": "epub",
    "wrap": "wraparound",
    "wraparound": "wraparound",
    "listing": "listing",
    "publish": "listing",
}
STAGE_ORDER = ("front-cover", "interior-pdf", "epub", "wraparound", "listing")


def _hash_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _hash_json(value) -> str:
    text = json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _config_files(loaded) -> list[Path]:
    paths: list[Path] = []

    def add(value):
        if value:
            paths.append(loaded.resolve(value))

    for kind in ("pdf", "epub"):
        section = loaded.data.get(kind) or {}
        for value in section.get("css") or []:
            add(value)
        for item in section.get("frontMatter") or []:
            if isinstance(item, dict):
                add(item.get("template"))
                add(item.get("image"))
    source = loaded.data.get("source") or {}
    add(source.get("blurbFile"))
    add(source.get("poemFile"))
    for injection in loaded.data.get("injections") or []:
        add(injection.get("file"))
    hook = (loaded.data.get("hooks") or {}).get("module")
    add(hook)
    return paths


def _input_files(loaded, adapter, models: dict) -> list[Path]:
    files = [loaded.path]
    if loaded.store_file:
        files.append(loaded.store_file)
    if loaded.project_file:
        files.append(loaded.project_file)
    files.extend(_config_files(loaded))
    files.extend(getattr(loaded, "fragment_files", None) or [])
    theme = load_theme_module(loaded, "cover")
    if theme is not None and hasattr(theme, "fingerprint_files"):
        files.extend(theme.fingerprint_files(loaded))
    adapter_module = None
    source = loaded.data.get("source") or {}
    if source.get("adapter") and source.get("adapter") != "markdown":
        from .plugins import add_plugin_paths
        import importlib

        add_plugin_paths(loaded)
        entry = (loaded.project.get("adapters") or {}).get(source["adapter"])
        if isinstance(entry, str):
            entry = {"module": entry}
        if isinstance(entry, dict) and entry.get("module"):
            module = importlib.import_module(entry["module"])
            adapter_module = getattr(module, "__file__", None)
    if adapter_module:
        files.append(Path(adapter_module))
    if adapter is not None and hasattr(adapter, "source_fingerprint_files"):
        try:
            files.extend(adapter.source_fingerprint_files(loaded))
        except Exception:
            pass
    for model in models.values():
        files.extend(model.source_paths)
        for part in model.parts:
            if part.icon:
                files.append(Path(part.icon))
            for line in part.meta:
                if isinstance(line.get("icon"), Path):
                    files.append(line["icon"])
            for path in part.extra.get("source_paths") or []:
                files.append(Path(path))
    return sorted({Path(path) for path in files if path and Path(path).is_file()})


def _base_hash(loaded, adapter, models: dict) -> str:
    digest = hashlib.sha256()
    digest.update(_hash_json(loaded.data).encode("ascii"))
    for path in _input_files(loaded, adapter, models):
        digest.update(str(path).encode("utf-8"))
        digest.update((_hash_file(path) or "").encode("ascii"))
    return digest.hexdigest()


def _stage_hash(base: str, payload, dependency_files: list[Path] | None = None) -> str:
    digest = hashlib.sha256()
    digest.update(base.encode("ascii"))
    digest.update(_hash_json(payload).encode("ascii"))
    for path in dependency_files or []:
        digest.update((_hash_file(path) or "missing").encode("ascii"))
    return digest.hexdigest()


def _stage_outputs(loaded, lang: str, stage: str, bundle_path: Path, lossless: bool) -> list[Path]:
    names = artifacts.file_names(loaded, lang)
    lang_dir = bundle_path / lang
    if stage == "front-cover":
        outputs = [lang_dir / names["cover_jpg"], lang_dir / names["cover_webp"]]
        if lossless:
            outputs += [lang_dir / names["cover_png"], lang_dir / names["cover_pdf"]]
        return outputs
    if stage == "interior-pdf":
        return [lang_dir / names["pdf"]]
    if stage == "epub":
        return [lang_dir / names["epub"]]
    if stage == "wraparound":
        cover_cfg = loaded.data.get("cover") or {}
        editions = cover_cfg.get("editions") or []
        platforms = cover_cfg.get("platforms") or []
        outputs: list[Path] = []
        if "paperback" in editions:
            if "kdp" in platforms:
                outputs.append(lang_dir / names["paperback_wraparound_pdf"])
            if "d2d" in platforms:
                outputs.append(lang_dir / names["d2d_paperback_wraparound_pdf"])
        if "hardcover" in editions and "kdp" in platforms:
            outputs.append(lang_dir / names["hardcover_wraparound_pdf"])
        if lossless:
            outputs = outputs + [path.with_suffix(".png") for path in outputs]
        return outputs
    if stage == "listing":
        return [bundle_path / "publish.json"]
    return []


def _saved_fingerprints(bundle_path: Path) -> dict:
    manifest = artifacts.read_manifest(bundle_path)
    return manifest.get("stage_fingerprints") or {}


def _save_fingerprint(bundle_path: Path, stage: str, keys: list[str], value: str) -> None:
    manifest = artifacts.read_manifest(bundle_path)
    table = manifest.setdefault("stage_fingerprints", {})
    stage_table = table.setdefault(stage, {})
    for key in keys:
        stage_table[key] = value
    artifacts.write_manifest(bundle_path, manifest)


def _fresh(bundle_path: Path, stage: str, lang: str, value: str, outputs: list[Path], force: bool) -> bool:
    if force:
        return False
    saved = ((_saved_fingerprints(bundle_path).get(stage)) or {}).get(lang)
    if saved != value:
        return False
    return all(path.is_file() for path in outputs)


def _apply_book_hook(loaded, model, hooks):
    if hooks.has("transform_book"):
        context = HookContext(loaded=loaded, book=model, lang=model.lang, stage="build")
        changed = hooks.call("transform_book", context)
        if changed is not None:
            model = changed
    return model


def _after_artifact(loaded, hooks, model, lang: str, stage: str, files: list[Path], bundle_path: Path | None = None) -> None:
    if not hooks.has("after_artifact"):
        return
    context = HookContext(
        loaded=loaded, book=model, lang=lang, stage=stage,
        data={
            "artifact": str(files[0]) if files else "",
            "files": [str(path) for path in files],
        },
    )
    changed = hooks.call("after_artifact", context)
    if isinstance(changed, (str, Path)) and str(changed).strip():
        extra = Path(changed)
        if extra.is_file() and bundle_path is not None:
            artifacts.record_stage_outputs(bundle_path, f"hook-{stage}", lang, [extra], None)
        print(f"Hook {stage} ({lang}): {changed}")


def build_book(
    loaded: LoadedConfig,
    languages: list[str] | None = None,
    stages: list[str] | None = None,
    force: bool = False,
    lossless: bool | None = None,
    out: str | Path | None = None,
    keep_work: bool = False,
) -> dict:
    adapter = load_adapter(loaded)
    configured = list((loaded.data.get("languages") or {}).keys())
    if languages:
        selected = [lang for lang in languages if lang in configured]
        missing = [lang for lang in languages if lang not in configured]
        if missing:
            raise BuildError(f"language(s) not in config: {', '.join(missing)}")
        if not selected:
            raise BuildError("no requested language is in the config")
    else:
        selected = configured

    requested = list(STAGE_ORDER) if not stages else []
    if stages:
        for name in stages:
            canonical = STAGE_ALIASES.get(name)
            if canonical is None:
                raise BuildError(f"unknown stage '{name}'. Use: {', '.join(STAGE_ORDER)}")
            if canonical not in requested:
                requested.append(canonical)
        requested = [stage for stage in STAGE_ORDER if stage in requested]

    bundle_root = Path(out).resolve() if out else artifacts.output_root(loaded)
    bundle_path = bundle_root / loaded.data["id"]
    bundle_path.mkdir(parents=True, exist_ok=True)

    lossless_flag = bool(loaded.data.get("cover", {}).get("lossless")) if lossless is None else bool(lossless)
    hooks = load_hooks(loaded)

    # Load every configured language model for a stable input fingerprint, then
    # restrict building to the selected languages.
    all_models: dict = {}
    for lang in configured:
        if lang in selected:
            continue
        try:
            all_models[lang] = adapter.load_book(loaded, lang)
        except Exception:
            pass
    models: dict = {}
    for lang in selected:
        model = adapter.load_book(loaded, lang)
        model = _apply_book_hook(loaded, model, hooks)
        models[lang] = model
        all_models[lang] = model
    base_hash = _base_hash(loaded, adapter, all_models)

    cover_cfg = loaded.data.get("cover") or {}
    cover_root = bundle_root
    built: list[str] = []
    skipped: list[str] = []

    # --- front cover -----------------------------------------------------
    front_stage_requested = "front-cover" in requested
    front_needed = front_stage_requested or any(
        stage in requested for stage in ("interior-pdf", "epub", "wraparound")
    )
    front_hashes = {}
    for lang in selected:
        payload = {
            "stage": "front-cover",
            "cover": cover_cfg,
            "trim": loaded.data.get("pdf", {}).get("trim"),
            "lossless": lossless_flag,
            "language": lang,
        }
        front_hashes[lang] = _stage_hash(base_hash, payload)
    if front_needed:
        to_build = []
        for lang in selected:
            outputs = _stage_outputs(loaded, lang, "front-cover", bundle_path, lossless_flag)
            if _fresh(bundle_path, "front-cover", lang, front_hashes[lang], outputs, force and front_stage_requested):
                continue
            to_build.append(lang)
        if to_build:
            cover_engine.build_fronts(
                loaded, adapter, models, to_build, out_root=cover_root,
                lossless=lossless_flag, keep_work=keep_work,
            )
            for lang in to_build:
                _save_fingerprint(bundle_path, "front-cover", [lang], front_hashes[lang])
                outputs = _stage_outputs(loaded, lang, "front-cover", bundle_path, lossless_flag)
                artifacts.record_stage_outputs(bundle_path, "front-cover", lang, outputs, front_hashes[lang])
                _after_artifact(loaded, hooks, models[lang], lang, "front-cover", outputs, bundle_path)
            built.append("front-cover")
        else:
            skipped.append("front-cover")

    # --- interior PDF ----------------------------------------------------
    pdf_stage_requested = "interior-pdf" in requested
    if pdf_stage_requested:
        did = False
        pdf_cfg = loaded.data.get("pdf") or {}
        chrome = common.chrome_path()
        for lang in selected:
            model = models[lang]
            payload = {"stage": "interior-pdf", "pdf": pdf_cfg, "language": lang}
            stage_hash = _stage_hash(base_hash, payload)
            outputs = _stage_outputs(loaded, lang, "interior-pdf", bundle_path, lossless_flag)
            if _fresh(bundle_path, "interior-pdf", lang, stage_hash, outputs, force):
                continue
            work = common.make_work(f"pdf-{loaded.data['id']}-{lang}-")
            try:
                info = pdf_render.build_pdf(loaded, model, outputs[0], work, chrome)
            finally:
                if keep_work:
                    print(f"Work kept: {work}")
                else:
                    shutil.rmtree(work, ignore_errors=True)
            slug = artifacts.language_slug(loaded, lang)
            model_entry = model.to_manifest_entry(slug)
            artifacts.merge_manifest_entry(
                bundle_path, lang, model_entry,
                {"pdf": outputs[0]},
                page_count=info["page_count"], page_size=info["page_size"],
                keep_lossless=lossless_flag, title=model.title,
            )
            _save_fingerprint(bundle_path, "interior-pdf", [lang], stage_hash)
            artifacts.record_stage_outputs(
                bundle_path, "interior-pdf", lang, outputs, stage_hash,
                {
                    "page_count": info["page_count"], "page_size": info["page_size"],
                    "width_pt": info["width_pt"], "height_pt": info["height_pt"],
                    "geometry": info["geometry"],
                },
            )
            _after_artifact(loaded, hooks, model, lang, "interior-pdf", outputs, bundle_path)
            print(f"PDF:  {outputs[0]} ({common.human_size(outputs[0])}) [{info['page_size']}]")
            did = True
        (built if did else skipped).append("interior-pdf")

    # --- EPUB ------------------------------------------------------------
    epub_stage_requested = "epub" in requested
    if epub_stage_requested:
        did = False
        epub_cfg = loaded.data.get("epub") or {}
        chrome = common.chrome_path()
        for lang in selected:
            model = models[lang]
            names = artifacts.file_names(loaded, lang)
            lang_dir = bundle_path / lang
            cover_source = lang_dir / names["cover_jpg"] if epub_cfg.get("cover", True) else None
            payload = {"stage": "epub", "epub": epub_cfg, "language": lang}
            stage_hash = _stage_hash(
                base_hash, payload, [cover_source] if cover_source and cover_source.is_file() else []
            )
            outputs = _stage_outputs(loaded, lang, "epub", bundle_path, lossless_flag)
            if _fresh(bundle_path, "epub", lang, stage_hash, outputs, force):
                continue
            work = common.make_work(f"epub-{loaded.data['id']}-{lang}-")
            try:
                epub_render.build_epub(loaded, model, outputs[0], work, cover_source)
            finally:
                if keep_work:
                    print(f"Work kept: {work}")
                else:
                    shutil.rmtree(work, ignore_errors=True)
            slug = artifacts.language_slug(loaded, lang)
            artifacts.merge_manifest_entry(
                bundle_path, lang, model.to_manifest_entry(slug),
                {"epub": outputs[0]}, keep_lossless=lossless_flag, title=model.title,
            )
            _save_fingerprint(bundle_path, "epub", [lang], stage_hash)
            artifacts.record_stage_outputs(bundle_path, "epub", lang, outputs, stage_hash)
            _after_artifact(loaded, hooks, model, lang, "epub", outputs, bundle_path)
            print(f"EPUB: {outputs[0]} ({common.human_size(outputs[0])})")
            did = True
        (built if did else skipped).append("epub")

    # --- wraparound ------------------------------------------------------
    wrap_stage_requested = "wraparound" in requested
    if wrap_stage_requested:
        cover_cfg = loaded.data.get("cover") or {}
        editions = cover_cfg.get("editions") or []
        needs_wrap = any(edition in ("paperback", "hardcover") for edition in editions)
        if needs_wrap:
            manifest = artifacts.read_manifest(bundle_path)
            to_build = []
            wrap_hashes = {}
            for lang in selected:
                names = artifacts.file_names(loaded, lang)
                cover_jpg = bundle_path / lang / names["cover_jpg"]
                pages = (manifest.get("languages") or {}).get(lang, {}).get("page_count") or 0
                payload = {
                    "stage": "wraparound", "cover": cover_cfg, "language": lang,
                    "pages": pages,
                }
                wrap_hashes[lang] = _stage_hash(base_hash, payload, [cover_jpg])
                outputs = _stage_outputs(loaded, lang, "wraparound", bundle_path, lossless_flag)
                if _fresh(bundle_path, "wraparound", lang, wrap_hashes[lang], outputs, force):
                    continue
                to_build.append(lang)
            if to_build:
                cover_engine.build_wraps(
                    loaded, adapter, models, to_build,
                    editions=editions, platforms=cover_cfg.get("platforms") or ["kdp"],
                    paper=cover_cfg.get("paper"), pages=cover_cfg.get("pages"),
                    out_root=cover_root, lossless=lossless_flag, keep_work=keep_work,
                )
                for lang in to_build:
                    _save_fingerprint(bundle_path, "wraparound", [lang], wrap_hashes[lang])
                    outputs = _stage_outputs(loaded, lang, "wraparound", bundle_path, lossless_flag)
                    artifacts.record_stage_outputs(
                        bundle_path, "wraparound", lang, outputs, wrap_hashes[lang]
                    )
                    _after_artifact(loaded, hooks, models[lang], lang, "wraparound", outputs, bundle_path)
                built.append("wraparound")
            else:
                skipped.append("wraparound")
        else:
            skipped.append("wraparound")

    # --- listing ---------------------------------------------------------
    if "listing" in requested:
        artifacts.prune_manifest_files(bundle_path, loaded, lossless_flag)
        manifest = artifacts.read_manifest(bundle_path)
        file_hashes = {}
        for lang, entry in (manifest.get("languages") or {}).items():
            for key, rel in (entry.get("files") or {}).items():
                path = bundle_path / rel
                file_hashes[f"{lang}:{key}"] = _hash_file(path)
        payload = {
            "stage": "listing",
            "publish": loaded.data.get("publish"),
            "store": {
                lang: (entry or {}).get("store")
                for lang, entry in (loaded.data.get("languages") or {}).items()
            },
            "files": file_hashes,
        }
        stage_hash = _stage_hash(base_hash, payload)
        outputs = _stage_outputs(loaded, selected[0], "listing", bundle_path, lossless_flag)
        previous_hash = ((manifest.get("outputs") or {}).get("publish.json") or {}).get("sha256")
        try:
            listing_generate.check_listing_not_edited(
                loaded, bundle_path, previous_hash, adapter=adapter, models=models
            )
        except BuildError as error:
            raise BuildError(f"{error}\nIf the change was intended, move it into the config and build again.") from None
        if _fresh(bundle_path, "listing", selected[0], stage_hash, outputs, force):
            skipped.append("listing")
        else:
            try:
                listing_generate.write_listing(
                    loaded, models, adapter, bundle_path=bundle_path,
                    previous_hash=previous_hash,
                )
            except BuildError as error:
                raise BuildError(f"{error}\nIf the change was intended, move it into the config and build again.") from None
            path = bundle_path / "publish.json"
            _save_fingerprint(bundle_path, "listing", selected, stage_hash)
            artifacts.record_stage_outputs(bundle_path, "listing", selected[0], [path], stage_hash)
            _after_artifact(
                loaded, hooks, models.get(selected[0]), selected[0], "listing", [path], bundle_path
            )
            print(f"Listing: {path}")
            built.append("listing")

    artifacts.prune_manifest_files(bundle_path, loaded, lossless_flag)

    return {
        "id": loaded.data["id"],
        "output_dir": str(bundle_path),
        "built": built,
        "skipped": skipped,
    }
