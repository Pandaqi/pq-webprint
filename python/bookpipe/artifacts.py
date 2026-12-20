"""Output paths and the manifest record shared by all stages."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def read_json(path: Path) -> dict:
    if not path.is_file():
        return {}
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def read_manifest(bundle_dir: Path) -> dict:
    return read_json(bundle_dir / "manifest.json")


def write_manifest(bundle_dir: Path, manifest: dict) -> Path:
    path = bundle_dir / "manifest.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    manifest["updated"] = datetime.now().isoformat(timespec="seconds")
    path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def output_root(loaded) -> Path:
    project_value = loaded.project.get("outputDir")
    if project_value:
        return loaded.project_dir(project_value)
    return loaded.resolve("deliverables")


def allowed_file_keys(loaded, lossless: bool = False) -> set[str]:
    """Manifest file keys that the current config asks the build to make."""
    keys = {"pdf", "epub", "cover_jpg", "cover_webp"}
    if lossless:
        keys |= {"cover_png", "cover_pdf"}
    cover = loaded.data.get("cover") or {}
    editions = cover.get("editions") or []
    platforms = cover.get("platforms") or []
    if "paperback" in editions:
        if "kdp" in platforms:
            keys.add("paperback_wraparound_pdf")
            if lossless:
                keys.add("paperback_wraparound_png")
        if "d2d" in platforms:
            keys.add("d2d_paperback_wraparound_pdf")
            if lossless:
                keys.add("d2d_paperback_wraparound_png")
    if "hardcover" in editions and "kdp" in platforms:
        keys.add("hardcover_wraparound_pdf")
        if lossless:
            keys.add("hardcover_wraparound_png")
    return keys


def prune_manifest_files(bundle_path: Path, loaded, lossless: bool = False) -> None:
    """Drop manifest entries for outputs the current config no longer asks for."""
    manifest = read_manifest(bundle_path)
    if not manifest:
        return
    allowed = allowed_file_keys(loaded, lossless)
    changed = False
    for entry in (manifest.get("languages") or {}).values():
        files = entry.get("files") or {}
        kept = {
            key: value for key, value in files.items()
            if key in allowed and (bundle_path / value).is_file()
        }
        if kept != files:
            entry["files"] = kept
            changed = True
    if changed:
        write_manifest(bundle_path, manifest)


def record_stage_outputs(
    bundle_path: Path,
    stage: str,
    lang: str,
    files: list[Path],
    fingerprint: str | None = None,
    extra: dict | None = None,
) -> None:
    """Record size, geometry and input fingerprint for each output file."""
    manifest = read_manifest(bundle_path)
    outputs = manifest.setdefault("outputs", {})
    changed = False
    for path in files:
        path = Path(path)
        if not path.is_file():
            continue
        try:
            rel = path.resolve().relative_to(bundle_path.resolve()).as_posix()
        except ValueError:
            rel = str(path.resolve())
        info: dict = {
            "stage": stage,
            "language": lang,
            "size": path.stat().st_size,
            "sha256": file_sha256(path),
        }
        if fingerprint is not None:
            info["fingerprint"] = fingerprint
        suffix = path.suffix.lower()
        if suffix == ".pdf":
            try:
                import pymupdf

                with pymupdf.open(path) as document:
                    rect = document[0].rect
                    info.update({
                        "page_count": document.page_count,
                        "width_pt": round(rect.width, 3),
                        "height_pt": round(rect.height, 3),
                        "width_in": round(rect.width / 72, 4),
                        "height_in": round(rect.height / 72, 4),
                    })
            except Exception:
                pass
        elif suffix in (".jpg", ".jpeg", ".png", ".webp"):
            try:
                from PIL import Image

                with Image.open(path) as image:
                    info.update({"width_px": image.width, "height_px": image.height})
            except Exception:
                pass
        if extra:
            info.update(extra)
        outputs[rel] = info
        changed = True
    if changed:
        write_manifest(bundle_path, manifest)



def bundle_dir(loaded) -> Path:
    return output_root(loaded) / loaded.data["id"]


def language_slug(loaded, lang: str) -> str:
    return ((loaded.data.get("languages") or {}).get(lang) or {}).get("slug") or loaded.data["id"]


def file_names(loaded, lang: str) -> dict[str, str]:
    slug = language_slug(loaded, lang)
    return {
        "pdf": f"{slug}-{lang}.pdf",
        "epub": f"{slug}-{lang}.epub",
        "cover_jpg": "cover.jpg",
        "cover_png": "cover.png",
        "cover_pdf": "cover.pdf",
        "cover_webp": "cover.webp",
        "paperback_wraparound_pdf": "paperback-wraparound.pdf",
        "hardcover_wraparound_pdf": "hardcover-wraparound.pdf",
        "d2d_paperback_wraparound_pdf": "paperback-wraparound-d2d.pdf",
        "paperback_wraparound_png": "paperback-wraparound.png",
        "hardcover_wraparound_png": "hardcover-wraparound.png",
        "d2d_paperback_wraparound_png": "paperback-wraparound-d2d.png",
    }


def merge_manifest_entry(
    bundle_dir_path: Path,
    lang: str,
    model_entry: dict,
    files: dict[str, Path],
    page_count: int | None = None,
    page_size: str | None = None,
    keep_lossless: bool = False,
    title: str | None = None,
) -> Path:
    """Add or update one language in manifest.json without dropping old files."""
    manifest_path = bundle_dir_path / "manifest.json"
    manifest = read_manifest(bundle_dir_path)
    manifest["bundle"] = bundle_dir_path.name
    if not manifest.get("title"):
        manifest["title"] = title or model_entry.get("title") or ""
    languages = manifest.setdefault("languages", {})
    previous = languages.get(lang) or {}
    entry = {**previous, **model_entry}
    old_files = dict(previous.get("files") or {})
    if not keep_lossless:
        old_files = {
            key: value
            for key, value in old_files.items()
            if not key.endswith("_png") and key != "cover_pdf"
        }
    for key, path in files.items():
        old_files[key] = f"{lang}/{Path(path).name}"
    entry["files"] = {key: value for key, value in old_files.items() if (bundle_dir_path / value).is_file()}
    if page_count is not None:
        entry["page_count"] = int(page_count)
    if page_size:
        entry["page_size"] = page_size
    entry.setdefault("generated", datetime.now().isoformat(timespec="seconds"))
    languages[lang] = entry
    if not manifest.get("title"):
        manifest["title"] = entry.get("title", "")
    write_manifest(bundle_dir_path, manifest)
    return manifest_path
