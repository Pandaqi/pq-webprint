"""Strict validation of a resolved config.

The JSON Schema describes the shape. This module applies the same strict
checks without an extra dependency, then adds semantic checks that need the
project files.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .. import release
from ..errors import ConfigError
from .loader import LoadedConfig

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.json"


def _load_schema() -> dict:
    return json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


def _resolve_ref(root: dict, ref: str) -> dict:
    if not ref.startswith("#/"):
        return {}
    node: Any = root
    for part in ref[2:].split("/"):
        node = node[part]
    return node


def _type_ok(value: Any, expected: str) -> bool:
    if expected == "object":
        return isinstance(value, dict)
    if expected == "array":
        return isinstance(value, list)
    if expected == "string":
        return isinstance(value, str)
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "null":
        return value is None
    return True


def _validate_node(value: Any, schema: dict, root: dict, path: str, errors: list[str]) -> None:
    if not schema:
        return
    if "$ref" in schema:
        _validate_node(value, _resolve_ref(root, schema["$ref"]), root, path, errors)
        return
    if "oneOf" in schema:
        matches = 0
        for option in schema["oneOf"]:
            local: list[str] = []
            _validate_node(value, option, root, path, local)
            if not local:
                matches += 1
        if matches != 1:
            errors.append(f"{path}: must match exactly one allowed form")
        return
    if "const" in schema and value != schema["const"]:
        errors.append(f"{path}: must be {schema['const']!r}")
        return
    if "enum" in schema and value not in schema["enum"]:
        allowed = ", ".join(repr(item) for item in schema["enum"])
        errors.append(f"{path}: must be one of {allowed}")
        return
    expected = schema.get("type")
    if expected and not _type_ok(value, expected):
        errors.append(f"{path}: must be a {expected}, got {type(value).__name__}")
        return
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"{path}: is too short")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"{path}: does not match {schema['pattern']}")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append(f"{path}: must be >= {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            errors.append(f"{path}: must be <= {schema['maximum']}")
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            errors.append(f"{path}: must be > {schema['exclusiveMinimum']}")
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{path}: needs at least {schema['minItems']} items")
        item_schema = schema.get("items")
        if item_schema:
            for index, item in enumerate(value):
                _validate_node(item, item_schema, root, f"{path}[{index}]", errors)
    if isinstance(value, dict):
        if "minProperties" in schema and len(value) < schema["minProperties"]:
            errors.append(f"{path}: needs at least {schema['minProperties']} entries")
        properties = schema.get("properties") or {}
        additional = schema.get("additionalProperties", True)
        for key in sorted(value):
            child = f"{path}.{key}" if path else key
            if key in properties:
                _validate_node(value[key], properties[key], root, child, errors)
            elif additional is False:
                errors.append(f"{child}: unknown key")
            elif isinstance(additional, dict):
                _validate_node(value[key], additional, root, child, errors)
        for key in schema.get("required") or []:
            if key not in value:
                errors.append(f"{path or 'config'}.{key}: required key is missing")


def _semantic_errors(loaded: LoadedConfig) -> list[str]:
    data = loaded.data
    errors: list[str] = []
    project = loaded.project

    adapter = data.get("source", {}).get("adapter", "markdown")
    adapters = project.get("adapters") or {}
    if adapter not in adapters and adapter not in ("markdown", "content"):
        errors.append(f"source.adapter: unknown adapter '{adapter}'")

    for kind in ("pdf", "epub", "cover"):
        theme = data.get(kind, {}).get("theme", "plain")
        themes = project.get("themes") or {}
        if theme not in themes and theme != "plain":
            errors.append(f"{kind}.theme: unknown theme '{theme}'")
        elif theme in themes:
            entry = themes[theme]
            if isinstance(entry, str):
                entry = {"defaultsFile": entry}
            if entry.get("module"):
                module = entry["module"]
                rel = Path(*module.split("."))
                candidates = [
                    loaded.project_root / rel.with_suffix(".py"),
                    *[
                        (loaded.project_root / plugin / rel.with_suffix(".py"))
                        for plugin in (project.get("plugins") or [])
                    ],
                ]
                if not any(candidate.is_file() for candidate in candidates):
                    errors.append(f"{kind}.theme: module '{module}' not found")

    if data.get("pdf", {}).get("trim"):
        from ..cover.spec import page_size_inches

        try:
            page_size_inches(data["pdf"]["trim"])
        except ConfigError as error:
            errors.append(f"pdf.trim: {error}")

    # Check cover trims before a wrap stage would guess a size.
    cover = data.get("cover") or {}
    editions = cover.get("editions") or []
    if any(edition != "front" for edition in editions):
        from ..cover.spec import print_supported

        design_cover = bool(cover.get("targets")) or any(
            isinstance(panel, dict) and any(panel.get(key) for key in ("layers", "elements", "html", "htmlFile", "html_file"))
            for panel in (cover, cover.get("front"), cover.get("back"), cover.get("spine"))
        )
        trim = data.get("pdf", {}).get("trim", "5.5x8.5in")
        if not design_cover and not print_supported(trim):
            errors.append(
                f"pdf.trim: '{trim}' has no verified print cover measurements; "
                "use 5.5x8.5in, add cover design layers or targets, or disable the wraparound editions"
            )

    for language, entry in (data.get("languages") or {}).items():
        if not isinstance(entry, dict):
            continue
        if not entry.get("slug"):
            errors.append(f"languages.{language}.slug: required")
        source = entry.get("source")
        if source is not None and not isinstance(source, dict):
            errors.append(f"languages.{language}.source: must be an object")

    for index, injection in enumerate(data.get("injections") or []):
        file = injection.get("file")
        if file and not loaded.resolve(file).is_file():
            errors.append(f"injections[{index}].file: file not found: {file}")
        if "format" not in injection:
            injection["format"] = "html"

    hook = (data.get("hooks") or {}).get("module")
    if hook and not loaded.resolve(hook).is_file():
        errors.append(f"hooks.module: file not found: {hook}")

    for kind, key in (("pdf", "css"), ("epub", "css")):
        for index, item in enumerate(data.get(kind, {}).get(key) or []):
            if not loaded.resolve(item).is_file():
                errors.append(f"{kind}.css[{index}]: file not found: {item}")

    content = data.get("content") or {}
    for key in ("frontMatter", "chapters", "backMatter"):
        for index, item in enumerate(content.get(key) or []):
            if isinstance(item, dict) and item.get("file") and not loaded.resolve(item["file"]).is_file():
                errors.append(f"content.{key}[{index}].file: file not found: {item['file']}")

    metadata_block = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    if "releaseDate" in metadata_block and not release.is_iso_date(metadata_block.get("releaseDate")):
        errors.append("metadata.releaseDate: must be a valid YYYY-MM-DD date")
    languages = data.get("languages") or {}
    for platform, settings in (data.get("publish") or {}).items():
        if isinstance(settings, dict) and "releaseDate" in settings and not release.is_iso_date(settings.get("releaseDate")):
            errors.append(f"publish.{platform}.releaseDate: must be a valid YYYY-MM-DD date")
        for edition in (settings or {}).get("editions") or []:
            if edition == "hardcover" and platform == "d2d":
                errors.append("publish.d2d.editions: Draft2Digital has no hardcover")

    for language, entry in languages.items():
        store = entry.get("store") or {}
        desc = store.get("description")
        if isinstance(desc, dict) and desc.get("file"):
            if not loaded.resolve(desc["file"], "store").is_file() and not loaded.resolve(desc["file"]).is_file():
                errors.append(
                    f"languages.{language}.store.description.file: file not found: {desc['file']}"
                )
        prices = store.get("prices") or {}
        for platform, table in prices.items():
            if platform not in ("kdp", "d2d"):
                errors.append(f"languages.{language}.store.prices: unknown platform '{platform}'")

    if data.get("cover", {}).get("pages") is not None and data["cover"]["pages"] <= 0:
        errors.append("cover.pages: must be positive")
    if "opacity" in cover and not 0 <= cover["opacity"] <= 1:
        errors.append("cover.opacity: must be between 0 and 1")
    if cover.get("editions"):
        if len(set(cover["editions"])) != len(cover["editions"]):
            errors.append("cover.editions: duplicate edition")
    if cover.get("platforms"):
        if len(set(cover["platforms"])) != len(cover["platforms"]):
            errors.append("cover.platforms: duplicate platform")
    return errors


def validate_config(loaded: LoadedConfig) -> list[str]:
    schema = _load_schema()
    errors: list[str] = []
    _validate_node(loaded.data, schema, schema, "", errors)
    # Normalise omitted injection formats after shape checks.
    for injection in loaded.data.get("injections") or []:
        if isinstance(injection, dict) and "format" not in injection:
            injection["format"] = "html"
    errors.extend(_semantic_errors(loaded))
    return errors


def validate_file(path: Path | str) -> LoadedConfig:
    from .loader import load_config

    return load_config(path)
