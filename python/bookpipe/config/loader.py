"""Config loading, project lookup and path resolution."""

from __future__ import annotations

import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..errors import ConfigError
from .defaults import DEFAULTS, DEFAULT_PROJECT, deep_merge
from .normalize import normalize_layer, normalize_resolved, resolve_inheritance, resolve_sidecars, slugify

PACKAGE_ROOT = Path(__file__).resolve().parents[2]


def read_json(path: Path, what: str) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigError(f"{what} not found: {path}") from None
    except (OSError, ValueError) as error:
        raise ConfigError(f"{what} is not valid JSON: {path}: {error}") from None
    if not isinstance(value, dict):
        raise ConfigError(f"{what} must hold a JSON object: {path}")
    return value


def find_project_file(start: Path) -> Path | None:
    """Walk up from a config file to the nearest bookpipe.project.json."""
    current = start.resolve()
    if current.is_file():
        current = current.parent
    for folder in (current, *current.parents):
        candidate = folder / "bookpipe.project.json"
        if candidate.is_file():
            return candidate
    return None


def project_path(path: Path | str | None = None) -> Path:
    """Find the bookpipe project file for tools called without one."""
    if path is not None:
        candidate = Path(path)
        if not candidate.is_absolute():
            candidate = (Path.cwd() / candidate).resolve()
        if not candidate.is_file():
            raise ConfigError(f"project file not found: {candidate}")
        return candidate
    found = find_project_file(Path.cwd() / "bookpipe.project.json")
    if found:
        return found
    # A tool installed outside the project can still run in this repository.
    for folder in (PACKAGE_ROOT, *PACKAGE_ROOT.parents):
        candidate = folder / "bookpipe.project.json"
        if candidate.is_file():
            return candidate
    raise ConfigError("bookpipe.project.json not found")


@dataclass
class LoadedConfig:
    path: Path
    project_file: Path | None
    project_root: Path
    data: dict
    public_data: dict
    store_file: Path | None = None
    project: dict = field(default_factory=dict)
    fragment_files: list[Path] = field(default_factory=list)

    def resolve(self, value: str | Path, base: str = "config") -> Path:
        """Resolve a path from the config, the project or the store file."""
        raw = Path(value).expanduser()
        if raw.is_absolute():
            return raw
        if base == "project":
            return (self.project_root / raw).resolve()
        if base == "store" and self.store_file is not None:
            return (self.store_file.parent / raw).resolve()
        return (self.path.parent / raw).resolve()

    def project_dir(self, value: str | Path) -> Path:
        return self.resolve(value, "project")


def _plugin_search_dirs(project: dict, project_root: Path) -> list[Path]:
    dirs = []
    for item in project.get("plugins") or []:
        folder = Path(item)
        if not folder.is_absolute():
            folder = project_root / folder
        dirs.append(folder.resolve())
    if not dirs:
        dirs.append(project_root.resolve())
    return dirs


def load_theme_defaults(project: dict, project_root: Path, theme_name: str, kind: str) -> dict:
    """Read defaults for one theme from the project theme table or built-ins."""
    themes = project.get("themes") or {}
    entry = themes.get(theme_name)
    if entry is None:
        if theme_name == "plain":
            return {}
        raise ConfigError(f"unknown {kind} theme '{theme_name}'")
    if isinstance(entry, str):
        entry = {"defaultsFile": entry}
    base = project_root
    defaults_file = entry.get("defaultsFile")
    if not defaults_file:
        module = entry.get("module")
        if module:
            # A theme module can use <module dir>/theme.json without an
            # explicit table entry.
            module_rel = Path(*module.split("."))
            candidate = project_root / module_rel.parent / "theme.json"
            if candidate.is_file():
                defaults_file = str(candidate)
    if not defaults_file:
        return {}
    path = Path(defaults_file)
    if not path.is_absolute():
        path = base / path
    data = read_json(path, f"theme defaults ({theme_name})")
    block = data.get(kind) or {}
    if not isinstance(block, dict):
        raise ConfigError(f"theme defaults '{kind}' must be an object: {path}")
    return block


def _explicit(block: dict | None, kind: str, key: str) -> bool:
    if not isinstance(block, dict):
        return False
    section = block.get(kind)
    return isinstance(section, dict) and key in section and section[key] not in (None, "")


def load_config(path: Path | str, overrides: dict | None = None) -> LoadedConfig:
    """Load, merge and validate one .printconfig."""
    config_path = Path(path)
    if not config_path.is_absolute():
        config_path = (Path.cwd() / config_path).resolve()
    if not config_path.is_file():
        raise ConfigError(f"config file not found: {config_path}")
    raw_public = read_json(config_path, "config file")
    public, fragment_files = resolve_inheritance(raw_public, config_path)
    public = normalize_layer(public)
    public = resolve_sidecars(public, config_path.resolve().parent)
    if public.get("formatVersion") != 1:
        raise ConfigError(f"{config_path}: formatVersion must be 1")
    metadata_raw = public.get("metadata") if isinstance(public.get("metadata"), dict) else {}
    source_raw = public.get("source") if isinstance(public.get("source"), dict) else {}
    hint = public.get("id") or metadata_raw.get("title") or source_raw.get("title") or "book"
    public["id"] = slugify(str(hint))

    explicit_project = public.get("projectFile")
    if explicit_project:
        project_file = (config_path.parent / explicit_project).resolve()
        if not project_file.is_file():
            raise ConfigError(f"{config_path}: projectFile not found: {explicit_project}")
    else:
        project_file = find_project_file(config_path)
    if project_file is None:
        project_file = PACKAGE_ROOT / "bookpipe.project.json"
        if not project_file.is_file():
            project_file = None
    project_root = project_file.parent if project_file else config_path.parent
    project = deep_merge(
        DEFAULT_PROJECT,
        read_json(project_file, "project file") if project_file else {},
    )
    if project_file is not None:
        project_root = project_file.parent
    project_defaults = project.get("defaults") or {}

    # Theme defaults are selected per section. A section's theme can come
    # from the book config, the project defaults or the built-in default.
    selected_theme = {}
    for kind in ("pdf", "epub", "cover"):
        selected_theme[kind] = (
            ((public.get(kind) or {}).get("theme"))
            or ((project_defaults.get(kind) or {}).get("theme"))
            or DEFAULTS[kind]["theme"]
        )
    merged = deep_merge(DEFAULTS, {})
    for kind in ("pdf", "epub", "cover"):
        theme_defaults = load_theme_defaults(project, project_root, selected_theme[kind], kind)
        merged = deep_merge(merged, {kind: theme_defaults})
    merged = deep_merge(merged, project_defaults)
    merged = deep_merge(merged, public)

    store_file: Path | None = None
    store_override: dict = {}
    explicit_store = public.get("storeProfile")
    if explicit_store:
        store_file = (config_path.parent / explicit_store).resolve()
        if not store_file.is_file():
            raise ConfigError(f"{config_path}: storeProfile not found: {explicit_store}")
    else:
        store_dir = project.get("storeDir") or ""
        if store_dir:
            candidate = (project_root / store_dir / f"{public['id']}.printconfig").resolve()
            if candidate.is_file():
                store_file = candidate
    if store_file is not None:
        raw_store = read_json(store_file, "store profile")
        # A store profile may extend a shared private fragment as well.
        store_override, store_fragments = resolve_inheritance(raw_store, store_file)
        store_override = normalize_layer(store_override)
        fragment_files.extend(store_fragments)
        if store_override.get("formatVersion") != 1:
            raise ConfigError(f"{store_file}: formatVersion must be 1")
        if store_override.get("id") and store_override["id"] != public["id"]:
            raise ConfigError(
                f"{store_file}: id '{store_override['id']}' does not match '{public['id']}'"
            )
        store_override = {key: value for key, value in store_override.items() if key != "id"}
        merged = deep_merge(merged, store_override)
    if overrides:
        merged = deep_merge(merged, overrides)

    explicit_adapter = bool(source_raw.get("adapter")) or any(
        _explicit(block, "source", "adapter")
        for block in (project_defaults, store_override, overrides)
    )
    explicit_trim = any(
        _explicit(block, "pdf", "trim")
        for block in (public, project_defaults, store_override, overrides)
    )
    try:
        merged = normalize_resolved(
            merged, explicit_adapter=explicit_adapter, explicit_trim=explicit_trim
        )
    except ConfigError as error:
        raise ConfigError(f"{config_path}: {error}") from None

    loaded = LoadedConfig(
        path=config_path,
        project_file=project_file,
        project_root=project_root,
        data=merged,
        public_data=public,
        store_file=store_file,
        project=project,
        fragment_files=sorted(set(fragment_files)),
    )
    from .validate import validate_config

    errors = validate_config(loaded)
    if errors:
        details = "\n".join(f"  - {item}" for item in errors)
        raise ConfigError(f"{config_path}: config is invalid:\n{details}")
    return loaded


def validate_project_plugins(loaded: LoadedConfig) -> None:
    """Put project plugin folders on sys.path so modules can load."""
    for folder in _plugin_search_dirs(loaded.project, loaded.project_root):
        text = str(folder)
        if text not in sys.path and folder.is_dir():
            sys.path.insert(0, text)
