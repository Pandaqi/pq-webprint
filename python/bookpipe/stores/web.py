"""Browser page helpers for the store forms."""

from __future__ import annotations

import html as html_lib
import re
import time
from pathlib import Path

from . import guards
from .login import is_login_page

SET_EDITABLE = """
(el, markup) => {
  el.focus();
  el.innerHTML = markup;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
  return el.innerHTML.length;
}
"""
PASTE_EDITOR = """
(el, markup) => {
  el.focus();
  const data = new DataTransfer();
  data.setData("text/html", markup);
  const plain = document.createElement("div");
  plain.innerHTML = markup;
  data.setData("text/plain", plain.innerText || plain.textContent || "");
  const event = new ClipboardEvent("paste", {
    clipboardData: data,
    bubbles: true,
    cancelable: true,
  });
  return el.dispatchEvent(event);
}
"""

BLOCK_HTML = re.compile(r"<(?:p|div|ul|ol|h[1-6]|blockquote)\b", re.I)


def is_block_html(text: str) -> bool:
    """True when text already holds block-level HTML tags."""
    return bool(BLOCK_HTML.search(text or ""))


def paragraphs(text: str) -> str:
    """Keep block HTML as it is; wrap plain lines in paragraphs."""
    text = text or ""
    if is_block_html(text):
        return text
    parts = [part.strip() for part in text.split("\n") if part.strip()]
    return "".join(f"<p>{part}</p>" for part in parts)


def page_text(page) -> str:
    try:
        return page.locator("body").inner_text(timeout=8000).lower()
    except Exception:  # noqa: BLE001
        return ""


def fill_field(page, selectors: list[str], value: str, rich: bool = False) -> str | None:
    for selector in selectors:
        try:
            locator = page.locator(selector)
            count = locator.count()
        except Exception:  # noqa: BLE001  (bad selector in the config)
            continue
        for index in range(min(count, 4)):
            item = locator.nth(index)
            try:
                if not item.is_visible() or not item.is_enabled():
                    continue
                tag = item.evaluate("el => el.tagName.toLowerCase()")
                if tag == "select":
                    try:
                        item.select_option(value=value)
                    except Exception:  # noqa: BLE001
                        item.select_option(label=re.compile(re.escape(value), re.I))
                elif item.evaluate("el => el.isContentEditable"):
                    # A rich text editor must receive HTML, not literal tags.
                    if rich:
                        if is_block_html(value):
                            markup = value
                        else:
                            markup = "".join(
                                f"<p>{part.strip()}</p>" for part in value.split("\n") if part.strip()
                            )
                    else:
                        markup = html_lib.escape(value).replace("\n", "<br>")
                    if item.evaluate("el => !!el.closest('.ck-editor')"):
                        item.click()
                        page.keyboard.press("Control+A")
                        item.evaluate(PASTE_EDITOR, markup)
                    else:
                        item.evaluate(SET_EDITABLE, markup)
                else:
                    item.fill(value)
                return selector
            except Exception:  # noqa: BLE001
                continue
    return None


def _item_text(item) -> str:
    try:
        return (item.inner_text() or item.get_attribute("value") or "").strip()
    except Exception:  # noqa: BLE001
        return ""


def click_first(page, selectors: list[str]) -> str | None:
    for selector in selectors:
        try:
            locator = page.locator(selector)
            count = locator.count()
        except Exception:  # noqa: BLE001
            continue
        for index in range(min(count, 6)):
            item = locator.nth(index)
            try:
                if not item.is_visible() or not item.is_enabled():
                    continue
                if guards.is_forbidden(_item_text(item)):
                    continue
                item.click()
                return selector
            except Exception:  # noqa: BLE001
                continue
    return None


def choose_combo(page, selectors: list[str], label: str) -> str | None:
    """Pick an item from a custom combobox (a div with role=combobox)."""
    if not label:
        return None
    wanted = label.casefold()
    for selector in selectors:
        try:
            root = page.locator(selector).first
            if root.count() == 0 or not root.is_visible():
                continue
            root.scroll_into_view_if_needed()
            root.click()
            page.wait_for_timeout(600)
            listbox_id = root.get_attribute("aria-controls") or ""
            scope = page.locator(f"#{listbox_id}") if listbox_id else page
            options = scope.locator("[role=option]")
            fallback = None
            for index in range(options.count()):
                option = options.nth(index)
                text = " ".join((option.inner_text() or "").split())
                if not text:
                    continue
                if text.casefold() == wanted:
                    option.click()
                    return text
                if fallback is None and wanted in text.casefold():
                    fallback = option
            if fallback is not None:
                fallback.click()
                return " ".join((fallback.inner_text() or "").split())
            page.keyboard.press("Escape")
        except Exception:  # noqa: BLE001
            continue
    return None


def click_text(page, text: str) -> bool:
    """Click the first visible button, link or label with this text."""
    if guards.is_forbidden(text):
        return False
    try:
        locator = page.get_by_text(text, exact=False)
        for index in range(min(locator.count(), 8)):
            item = locator.nth(index)
            if not (item.is_visible() and item.is_enabled()):
                continue
            if guards.is_forbidden(_item_text(item)):
                continue
            item.click()
            return True
    except Exception:  # noqa: BLE001
        pass
    return False


def upload_file(page, selectors: list[str], path: Path, used: set[str]) -> str | None:
    for selector in selectors:
        if selector in used:
            continue
        try:
            locator = page.locator(selector)
            if locator.count() == 0:
                continue
            locator.first.set_input_files(str(path))
            used.add(selector)
            return selector
        except Exception:  # noqa: BLE001
            continue
    return None


def visible_forbidden(page) -> str | None:
    return guards.visible_forbidden(page)


def click_continue(page, selectors: list[str], timeout: int = 60) -> str | None:
    """Click Save and Continue, but never a final Publish/Release button.

    A store may keep the button disabled while it processes an upload. Wait for
    it to become enabled instead of leaving the page half finished.
    """
    deadline = time.time() + timeout
    while True:
        for selector in selectors:
            try:
                locator = page.locator(selector)
                for index in range(min(locator.count(), 6)):
                    item = locator.nth(index)
                    if not item.is_visible() or not item.is_enabled():
                        continue
                    text = _item_text(item)
                    if text and not guards.is_forbidden(text):
                        item.click()
                        return text
            except Exception:  # noqa: BLE001
                continue
        try:
            buttons = page.locator("button, input[type=submit], a[role=button]")
            for index in range(min(buttons.count(), 80)):
                item = buttons.nth(index)
                if not item.is_visible() or not item.is_enabled():
                    continue
                text = _item_text(item)
                if text and guards.CONTINUE.search(text) and not guards.is_forbidden(text):
                    item.click()
                    return text
        except Exception:  # noqa: BLE001
            pass
        if time.time() >= deadline:
            return None
        page.wait_for_timeout(1000)


def tick_boxes(page, selectors: list[str]) -> int:
    """Tick each checkbox or role=checkbox tile that is on this page."""
    ticked = 0
    for selector in selectors:
        try:
            box = page.locator(selector).first
            if box.count() == 0 or not box.is_visible():
                continue
            if box.get_attribute("aria-checked") == "true":
                continue
            if (box.get_attribute("type") or "").lower() == "checkbox" and box.is_checked():
                continue
            box.click()
            page.wait_for_timeout(300)
            ticked += 1
        except Exception:  # noqa: BLE001
            continue
    return ticked


def screenshot(page, target: Path, platform: str, lang: str, label: str) -> Path:
    target.mkdir(parents=True, exist_ok=True)
    path = target / f"{platform}-{lang}-{label}.png"
    page.screenshot(path=str(path), full_page=True)
    return path


def login_page(page) -> bool:
    return is_login_page(page)
