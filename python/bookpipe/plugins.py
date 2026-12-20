"""Load project plugins and adapters by name."""

from __future__ import annotations

import importlib
import sys
from pathlib import Path

from .config.loader import LoadedConfig
from .errors import ConfigError


def add_plugin_paths(loaded: LoadedConfig) -> None:
    paths = [loaded.project_root]
    for plugin in loaded.project.get("plugins") or []:
        folder = Path(plugin)
        if not folder.is_absolute():
            folder = loaded.project_root / folder
        paths.append(folder)
    for folder in reversed(paths):
        text = str(folder.resolve())
        if text not in sys.path and folder.is_dir():
            sys.path.insert(0, text)


def import_module(loaded: LoadedConfig, name: str):
    add_plugin_paths(loaded)
    try:
        return importlib.import_module(name)
    except ImportError as error:
        raise ConfigError(f"could not load module '{name}': {error}") from None


def load_adapter(loaded: LoadedConfig):
    name = loaded.data.get("source", {}).get("adapter", "markdown")
    if name == "markdown":
        from .sources.markdown import MarkdownAdapter

        return MarkdownAdapter(loaded)
    if name == "content":
        from .sources.content import ContentAdapter

        return ContentAdapter(loaded)
    entry = (loaded.project.get("adapters") or {}).get(name)
    if entry is None:
        raise ConfigError(f"unknown source adapter '{name}'")
    if isinstance(entry, str):
        entry = {"module": entry}
    module = import_module(loaded, entry["module"])
    options = dict(entry.get("options") or {})
    options.update(loaded.data.get("source") or {})
    if hasattr(module, "create_adapter"):
        return module.create_adapter(loaded, options)
    if hasattr(module, "Adapter"):
        return module.Adapter(loaded, options)
    raise ConfigError(f"adapter module '{entry['module']}' has no create_adapter or Adapter")


def load_theme_module(loaded: LoadedConfig, kind: str):
    theme = loaded.data.get(kind, {}).get("theme", "plain")
    filename = theme
    if theme == "plain":
        themes_root = Path(__file__).resolve().parent / "themes"
        candidate = themes_root / "plain.py"
    else:
        entry = (loaded.project.get("themes") or {}).get(theme)
        if entry is None:
            raise ConfigError(f"unknown {kind} theme '{theme}'")
        if isinstance(entry, str):
            entry = {"defaultsFile": entry}
        module_name = entry.get("module")
        if not module_name:
            return None
        return import_module(loaded, module_name)
    if candidate.is_file():
        spec = importlib.util.spec_from_file_location(f"bookpipe_theme_{kind}_{filename}", candidate)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    return None
