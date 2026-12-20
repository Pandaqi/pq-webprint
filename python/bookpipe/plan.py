"""Describe the stage plan for one config, including file status."""

from __future__ import annotations

from pathlib import Path

from .artifacts import bundle_dir, file_names, read_manifest
from .plugins import load_adapter

STAGES = ("front-cover", "interior-pdf", "epub", "wraparound", "listing", "fill")


def _stage_outputs(loaded, adapter) -> dict[str, dict[str, list[Path]]]:
    root = bundle_dir(loaded)
    result: dict[str, dict[str, list[Path]]] = {stage: {} for stage in STAGES}
    for lang in (loaded.data.get("languages") or {}):
        names = file_names(loaded, lang)
        lang_dir = root / lang
        result["front-cover"][lang] = [
            lang_dir / names["cover_jpg"],
            lang_dir / names["cover_webp"],
        ]
        result["interior-pdf"][lang] = [lang_dir / names["pdf"]]
        result["epub"][lang] = [lang_dir / names["epub"]]
        cover_cfg = loaded.data.get("cover") or {}
        editions = cover_cfg.get("editions") or []
        platforms = cover_cfg.get("platforms") or []
        wraps: list[Path] = []
        if "paperback" in editions:
            if "kdp" in platforms:
                wraps.append(lang_dir / names["paperback_wraparound_pdf"])
            if "d2d" in platforms:
                wraps.append(lang_dir / names["d2d_paperback_wraparound_pdf"])
        if "hardcover" in editions and "kdp" in platforms:
            wraps.append(lang_dir / names["hardcover_wraparound_pdf"])
        result["wraparound"][lang] = wraps
        result["listing"][lang] = [root / "publish.json"]
        result["fill"][lang] = []
    return result


def describe(loaded) -> dict:
    adapter = load_adapter(loaded)
    outputs = _stage_outputs(loaded, adapter)
    manifest = read_manifest(bundle_dir(loaded))
    saved_fingerprints = manifest.get("stage_fingerprints") or {}
    stages = []
    for stage in STAGES:
        stage_info = {"name": stage, "languages": {}}
        for lang, files in outputs[stage].items():
            if stage == "fill":
                status = "store step"
            elif all(path.is_file() for path in files) and files:
                fingerprint = (saved_fingerprints.get(stage) or {}).get(lang)
                status = "built" if fingerprint else "present"
            else:
                status = "missing"
            stage_info["languages"][lang] = {
                "status": status,
                "outputs": [str(path) for path in files],
            }
        stages.append(stage_info)
    return {
        "id": loaded.data["id"],
        "title": (
            (loaded.data.get("metadata") or {}).get("title")
            or loaded.data.get("title")
            or loaded.data["id"]
        ),
        "author": loaded.data.get("author", ""),
        "config": str(loaded.path),
        "project": str(loaded.project_file) if loaded.project_file else None,
        "store_profile": str(loaded.store_file) if loaded.store_file else None,
        "output_dir": str(bundle_dir(loaded)),
        "languages": list((loaded.data.get("languages") or {}).keys()),
        "source": loaded.data.get("source"),
        "trim": loaded.data.get("pdf", {}).get("trim"),
        "themes": {
            "pdf": loaded.data.get("pdf", {}).get("theme"),
            "epub": loaded.data.get("epub", {}).get("theme"),
            "cover": loaded.data.get("cover", {}).get("theme"),
        },
        "stages": stages,
    }


def print_plan(plan: dict) -> None:
    print(f"Book: {plan['id']} ({plan['author']})")
    print(f"Config: {plan['config']}")
    if plan.get("project"):
        print(f"Project: {plan['project']}")
    if plan.get("store_profile"):
        print(f"Store profile: {plan['store_profile']}")
    print(f"Output: {plan['output_dir']}")
    print(f"Languages: {', '.join(plan['languages'])}")
    print(f"Trim: {plan['trim']}")
    print("Stages:")
    for stage in plan["stages"]:
        print(f"  {stage['name']}:")
        for lang, info in stage["languages"].items():
            outputs = ", ".join(Path(path).name for path in info["outputs"])
            print(f"    {lang}: {info['status']}" + (f" -> {outputs}" if outputs else ""))
