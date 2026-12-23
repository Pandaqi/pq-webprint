"""Saved store progress files.

The file names and keys stay the same as the old scripts:

- `.publish-state.json`: sorted list of `book:lang:d2d:edition` keys that
  reached the final Draft2Digital review page.
- `.kdp-state.json`: one entry per book and language with the format ids
  inside it. Old per-format top-level keys keep their eBook id on first use.
"""

from __future__ import annotations

import json
from pathlib import Path

from .. import artifacts


def _read(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _write(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


# -- Draft2Digital ---------------------------------------------------------

def publish_state_path(loaded) -> Path:
    return artifacts.output_root(loaded) / ".publish-state.json"


def load_publish_state(loaded) -> set[str]:
    data = _read(publish_state_path(loaded))
    return {str(item) for item in data} if isinstance(data, list) else set()


def save_publish_state(loaded, done: set[str]) -> None:
    path = publish_state_path(loaded)
    _write(path, sorted(done))


def job_key(job) -> str:
    """`book:lang:platform:edition`, the old assist.py key."""
    if hasattr(job, "book_id"):
        return f"{job.book_id}:{job.lang}:{job.platform}:{job.edition}"
    return ":".join(str(part) for part in job)


def mark_d2d_done(loaded, book_id: str, lang: str, edition: str, done: set[str] | None = None) -> None:
    if done is None:
        done = load_publish_state(loaded)
    done.add(f"{book_id}:{lang}:d2d:{edition}")
    save_publish_state(loaded, done)


# -- Amazon KDP -------------------------------------------------------------

def kdp_state_path(loaded) -> Path:
    return artifacts.output_root(loaded) / ".kdp-state.json"


def load_kdp_state(loaded) -> dict:
    data = _read(kdp_state_path(loaded))
    return data if isinstance(data, dict) else {}


def save_kdp_state(loaded, state: dict) -> None:
    _write(kdp_state_path(loaded), state)


def kdp_job_key(bundle: str, lang: str, edition: str) -> str:
    """The old key: one row per format."""
    return f"{bundle}:{lang}:{edition}"


def kdp_listing_key(bundle: str, lang: str) -> str:
    return f"{bundle}:{lang}"


def kdp_listing(state: dict, bundle: str, lang: str) -> dict:
    """The one bookshelf entry for this book in this language.

    Every format lives under it: ebook, paperback, hardcover. An old state file
    kept one id per format at the top level. Only the eBook id is carried over:
    the print ids of that time belonged to titles of their own.
    """
    key = kdp_listing_key(bundle, lang)
    if key in state and isinstance(state[key], dict):
        return state[key]
    entry: dict = {}
    old = state.get(kdp_job_key(bundle, lang, "ebook")) or {}
    if isinstance(old, dict) and old.get("id"):
        entry["ebook"] = old["id"]
    return entry


def kdp_remember_state(state: dict, bundle: str, lang: str, edition: str, title_id: str) -> None:
    """Store a format of this book under its one bookshelf entry."""
    key = kdp_listing_key(bundle, lang)
    entry = dict(kdp_listing(state, bundle, lang))
    if title_id:
        entry[edition] = title_id
    state[key] = entry
    for name in ("ebook", "paperback", "hardcover"):
        state.pop(kdp_job_key(bundle, lang, name), None)


class KdpState:
    """The loaded KDP state file with save-on-change helpers."""

    def __init__(self, loaded):
        self.loaded = loaded
        self.state = load_kdp_state(loaded)
        self.adopted = False  # `--adopt` ids were applied in this run

    def listing(self, bundle: str, lang: str) -> dict:
        return kdp_listing(self.state, bundle, lang)

    def remember(self, bundle: str, lang: str, edition: str, title_id: str) -> None:
        kdp_remember_state(self.state, bundle, lang, edition, title_id)
        save_kdp_state(self.loaded, self.state)
