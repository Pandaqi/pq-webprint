"""Resolve `must`/`option` name pools into stable ordered lists."""

from __future__ import annotations

import hashlib


def option_order(seed: str, options: list[str]) -> list[str]:
    """Sort option names by a stable hash, so each book gets its own order."""
    def rank(name: str) -> str:
        return hashlib.sha256(f"{seed}:{name.casefold()}".encode("utf-8")).hexdigest()

    return sorted(options, key=rank)


def resolve_pool(value, seed: str) -> list[str]:
    """Turn a store `must`/`option` pool (or a plain list) into an ordered list.

    A plain list keeps its order. An object with `must` and `option` puts the
    must names first (in their given order), then the option names in a
    stable per-book order made from the seed. Each store fills its own slot
    limit from the list: KDP takes up to three mapped categories per form and
    seven keywords, D2D up to five mapped codes.
    """
    if isinstance(value, list):
        return [str(item) for item in value]
    if not isinstance(value, dict):
        return []
    must = value.get("must") if isinstance(value.get("must"), list) else []
    option = value.get("option") if isinstance(value.get("option"), list) else []
    ordered: list[str] = []
    seen: set[str] = set()
    names = [str(entry) for entry in must] + option_order(seed, [str(entry) for entry in option])
    for item in names:
        name = item.strip()
        key = name.casefold()
        if not name or key in seen:
            continue
        seen.add(key)
        ordered.append(name)
    return ordered
