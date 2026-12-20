"""Safety guards that stop every store run before a final action.

No config value can turn these off. A click target whose text matches
Publish, Release, Submit or another final action is never clicked.
"""

from __future__ import annotations

import re

from ..errors import StoreError

FORBIDDEN = re.compile(r"\b(publish|release|submit|confirm and publish|place order)\b", re.I)
CONTINUE = re.compile(r"\b(save and continue|save & continue|continue|next)\b", re.I)
PUBLISHED_D2D = re.compile(r"\b0\s+change\s+tokens\b", re.I)


def is_forbidden(text: str | None) -> bool:
    return bool(text and FORBIDDEN.search(text))


def assert_allowed(text: str | None) -> str:
    """Return the text, or stop when it names a final action."""
    if is_forbidden(text):
        raise StoreError(f"refused to click a final action: {text!r}")
    return text or ""


def visible_forbidden(page) -> str | None:
    """Return the final-action text that is on this page, if any."""
    try:
        title = page.title()
    except Exception:  # noqa: BLE001
        title = ""
    if is_forbidden(title):
        return title
    try:
        buttons = page.locator("button, input[type=submit], [role=button]")
        for index in range(min(buttons.count(), 80)):
            item = buttons.nth(index)
            if not item.is_visible():
                continue
            text = (item.inner_text() or item.get_attribute("value") or "").strip()
            if text and is_forbidden(text):
                return text
    except Exception:  # noqa: BLE001
        pass
    return None


def check_published_d2d(text: str) -> None:
    """Stop when a Draft2Digital book shows no change tokens (published)."""
    if PUBLISHED_D2D.search(text or ""):
        raise StoreError(
            "this Draft2Digital book looks published (0 change tokens). "
            "Published books must never be edited except shared metadata by hand. Stopped."
        )
