"""Amazon KDP form flow: fill fields, upload files, stop before Publish.

Each book has one entry on the bookshelf per language. The eBook is created
once; the paperback and hardcover are added inside that same entry. A print
run opens the format that is already there, or clicks + Create paperback or
+ Create hardcover in the entry. It never starts a second title for a format.
A genuinely new eBook needs `allowCreateNew` in the config or `--create` on
the command line; without either, a title that is not on the bookshelf stops
the run. It never makes a second bookshelf entry. `--adopt [edition=]ID` takes
over an existing KDP draft (for example an old title with its own ISBN): its
id is stored in `.kdp-state.json`, the draft is filled as this book, and the
other formats are added inside the same entry.
"""

from __future__ import annotations

import random
import re
import time
from datetime import date, datetime
from pathlib import Path

from ..errors import StoreError, WeeklyLimit
from . import categories as category_tables
from . import guards, login, web
from .locales import locale_for

KDP = "https://kdp.amazon.com"
CREATE_LABEL = {"ebook": "Create eBook", "paperback": "Create paperback", "hardcover": "Create hardcover"}
ENTRY_LABEL = {"ebook": "Kindle eBook", "paperback": "Paperback", "hardcover": "Hardcover"}
ENTRY_CREATE = {
    "ebook": "+ Create Kindle eBook",
    "paperback": "+ Create paperback",
    "hardcover": "+ Create hardcover",
}
ENTRY_EDITION = {label: edition for edition, label in ENTRY_LABEL.items()}
ADOPT_EDITIONS = ("ebook", "paperback", "hardcover")
PAPER_RADIO = {
    "white": "#ink-paper-BW_WHITE",
    "cream": "#ink-paper-BW_CREAM",
    "groundwood": "#ink-paper-BW_GROUNDWOOD",
}
# Answers for KDP form questions. KDP's radio values differ from config names.
ACCESSIBILITY_IMAGES = {
    "unknown": "unknown",
    "none": "not_readable",
    "some": "partially_readable",
    "all": "readable",
}
AI_TEXT = {
    "none": ("NONE", "None"),
    "some-minimal": ("PARTIAL_AND_MINIMAL", "Some sections, with minimal or no editing"),
    "some-extensive": ("PARTIAL_AND_EXTENSIVE", "Some sections, with extensive editing"),
    "entire-minimal": ("ENTIRE_AND_MINIMAL", "Entire work, with minimal or no editing"),
    "entire-extensive": ("ENTIRE_AND_EXTENSIVE", "Entire work, with extensive editing"),
}
AI_IMAGES = {
    "none": ("NONE", "None"),
    "few-minimal": ("FEW_AND_MINIMAL", "One or a few AI-generated images, with minimal or no editing"),
    "few-extensive": ("FEW_AND_EXTENSIVE", "One or a few AI-generated images, with extensive editing"),
    "many-minimal": ("MANY_AND_MINIMAL", "Many AI-generated images, with minimal or no editing"),
    "many-extensive": ("MANY_AND_EXTENSIVE", "Many AI-generated images, with extensive editing"),
}
# The release switch on the Details page: the two option labels and the hidden
# fields that hold its state.
RELEASE_CONTROLS = {
    "ebook": {
        "schedule": "Make my Kindle eBook available for Pre-order",
        "ready": "I am ready to release my book now",
        "text": "#data-preorder-release-date-input",
        "hidden": "#data-preorder-release-date",
        "enabled": "#data-preorder-enabled",
    },
    "print": {
        "schedule": "Schedule my book's release",
        "ready": "Release my book for sale now",
        "text": "#release-date-picker-input",
        "hidden": "#release-date-picker",
        "enabled": "#data-print-book-future-release-enabled",
    },
}
FIELDS = {
    "ebook": {
        "language": "#data-language-native",
        "title": "#data-title",
        "subtitle": "#data-subtitle",
        "first": "#data-primary-author-first-name",
        "last": "#data-primary-author-last-name",
        "adult": "input[name='data[is_adult_content]-radio'][value='{}']",
        "public_domain": "input[name='data-is-public-domain'][value='{}']",
        "market": "select[name='data[digital][home_marketplace]']",
        "age_min": "#data-reading-interest-age-start-input-native",
        "age_max": "#data-reading-interest-age-end-input-native",
        "keyword": "#data-keywords-{}",
    },
    "print": {
        "language": "#data-print-book-language-native",
        "title": "#data-print-book-title",
        "subtitle": "#data-print-book-subtitle",
        "first": "#data-print-book-primary-author-first-name",
        "last": "#data-print-book-primary-author-last-name",
        "adult": "input[name='data[print_book][is_adult_content]-radio'][value='{}']",
        "public_domain": "input[name='data-print-book-is-public-domain'][value='{}']",
        "low_content": "input[name='data[view][is_lcb]-check']",
        "large_print": "input[name='data[print_book][large_print]-check']",
        "market": "select[name='data[print_book][home_marketplace]']",
        "age_min": "#data-print-book-reading-interest-age-start-input-native",
        "age_max": "#data-print-book-reading-interest-age-end-input-native",
        "keyword": "#data-print-book-keywords-{}",
    },
}
SET_SELECT = """
([css, value]) => {
  const el = document.querySelector(css);
  if (!el) return "missing";
  const want = String(value).trim().toLowerCase();
  const options = Array.from(el.options || []);
  const chosen =
    options.find(o => o.value === value) ||
    options.find(o => o.value.toLowerCase() === want) ||
    options.find(o => (o.textContent || "").trim().toLowerCase() === want) ||
    options.find(o => (o.textContent || "").trim().toLowerCase().includes(want)) ||
    options.find(o => want.length > 1 && o.value.toLowerCase().includes(want));
  el.value = chosen ? chosen.value : value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value;
}
"""
SET_DESCRIPTION = """
(html) => {
  const keys = window.CKEDITOR ? Object.keys(CKEDITOR.instances) : [];
  if (!keys.length) return "no editor";
  CKEDITOR.instances[keys[0]].setData(html);
  return keys[0];
}
"""
COUNT_CATEGORIES = """
() => {
  const modal = Array.from(document.querySelectorAll('.a-popover-modal'))
    .find(el => (el.offsetWidth || el.offsetHeight) && (el.innerText || '').includes('category placements'));
  if (!modal) return "";
  const match = modal.innerText.match(/\\d+ out of 3 category placements selected/);
  return match ? match[0] : "";
}
"""


def _fail(message: str) -> None:
    raise StoreError(message)


def kdp_option(entry: dict, key: str, default=None):
    """Read one answer from the `kdp_options` on this fill entry."""
    options = entry.get("kdp_options")
    return options.get(key, default) if isinstance(options, dict) else default


def ai_content_levels(value) -> dict:
    """Normalize `kdp.aiContent` to KDP's select values and visible labels.

    A non-dict means No. A dict answers Yes and gives the levels for `texts`,
    `images` and `translations`; an omitted type defaults to `none`.
    """
    if not isinstance(value, dict):
        return {}
    out: dict[str, tuple[str, str]] = {}
    for key, table in (("texts", AI_TEXT), ("images", AI_IMAGES), ("translations", AI_TEXT)):
        raw = value.get(key, "none")
        if raw not in table:
            raise StoreError(
                f"unknown kdp.aiContent.{key} level '{raw}'; use one of: {', '.join(table)}"
            )
        out[key] = table[raw]
    return out


def pause(page, low: int = 350, high: int = 900) -> None:
    page.wait_for_timeout(random.randint(low, high))


def body_text(page) -> str:
    try:
        return page.locator("body").inner_text(timeout=8000)
    except Exception:  # noqa: BLE001
        return ""


def paragraphs(text: str) -> str:
    return web.paragraphs(text)


PROCESSING_PHRASES = (
    "processing your file",
    "converting your files to kindle format",
    "we are converting your file",
    "converting your manuscript",
)
ISSUE_JS = """
() => {
  const selectors = [
    ".a-alert-error", ".a-alert-warning", "[role=alert]", ".a-form-error",
    ".a-box.a-alert-error", ".a-box.a-alert-warning",
    "[id$='-field-error']",
  ];
  const seen = new Set();
  const out = [];
  for (const selector of selectors) {
    for (const el of document.querySelectorAll(selector)) {
      if (!(el.offsetWidth || el.offsetHeight)) continue;
      const box = el.closest(".a-alert-error, .a-alert-warning, .a-box") || el;
      const text = (box.innerText || el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!text || text.length > 500 || seen.has(text)) continue;
      seen.add(text);
      out.push(text);
    }
  }
  return out.join(" | ");
}
"""


def page_issues(page) -> str:
    """Visible error and warning text on the current page."""
    try:
        return str(page.evaluate(ISSUE_JS) or "").strip()
    except Exception:  # noqa: BLE001
        return ""


def report_issues(page, label: str = "") -> str:
    issues = page_issues(page)
    if issues:
        prefix = f"  {label}: " if label else "  "
        print(f"{prefix}KDP says: {issues}", flush=True)
    return issues


def processing_busy(page) -> bool:
    text = body_text(page).lower()
    if not text:
        return True
    return any(phrase in text for phrase in PROCESSING_PHRASES)


def wait_for_processing(page, timeout: int = 1800, label: str = "content") -> bool:
    """Wait for KDP file conversion and checks. These can take many minutes."""
    started = time.time()
    deadline = started + timeout
    next_report = started + 20
    while True:
        if not processing_busy(page):
            pause(page, 1200, 1800)
            if not processing_busy(page):
                elapsed = int(time.time() - started)
                if elapsed > 10:
                    print(f"  {label}: KDP checks finished after {elapsed}s", flush=True)
                return True
        if time.time() >= deadline:
            print(
                f"  {label}: KDP checks still running after {timeout // 60} min; check the page",
                flush=True,
            )
            return False
        if time.time() >= next_report:
            elapsed = int(time.time() - started)
            print(
                f"  {label}: waiting for KDP to finish its checks ({elapsed}s, up to {timeout // 60} min)",
                flush=True,
            )
            next_report = time.time() + 30
        pause(page, 1500, 2500)


def set_select(page, css: str, value: str) -> str:
    return page.evaluate(SET_SELECT, [css, value])


def set_text(page, css: str, value: str) -> bool:
    box = page.locator(css).first
    if box.count() == 0:
        return False
    box.scroll_into_view_if_needed()
    pause(page, 250, 550)
    box.click()
    box.fill(value)
    pause(page)
    return True


def click_name(page, name: str, exact: bool = False) -> bool:
    if guards.is_forbidden(name):
        return False
    for role in ("button", "link"):
        locator = page.get_by_role(role, name=name, exact=exact)
        for index in range(min(locator.count(), 6)):
            item = locator.nth(index)
            if not item.is_visible():
                continue
            text = (item.inner_text() or "").strip()
            if guards.is_forbidden(text):
                continue
            item.scroll_into_view_if_needed()
            pause(page, 250, 500)
            item.click()
            pause(page, 900, 1600)
            return True
    return False


def dismiss_notice(page) -> bool:
    """Close KDP's informational popups that make the page inert.

    A pre-order title shows "Submission required" after a file upload. Its
    Continue button only closes the popup.
    """
    modal = page.locator(".a-popover-modal:visible")
    for index in range(modal.count()):
        item = modal.nth(index)
        try:
            text = (item.inner_text() or "").casefold()
        except Exception:  # noqa: BLE001
            continue
        if "submission required" not in text:
            continue
        for css in ("#content_upload_preorder-cancel", "button[data-action='a-popover-close']"):
            button = item.locator(css)
            if not button.count():
                continue
            try:
                button.first.click(timeout=4000)
            except Exception:  # noqa: BLE001
                js_click(button.first)
            pause(page, 700, 1000)
            print("  content: closed the pre-order upload notice")
            return True
    return False


def tick_affirmations(page) -> int:
    """Tick every 'my answers are accurate' box the questionnaires add."""
    ticked = 0
    deadline = time.time() + 8
    while True:
        pending = []
        found = False
        boxes = page.locator("[role=checkbox]")
        for index in range(boxes.count()):
            item = boxes.nth(index)
            try:
                text = (item.inner_text() or "").casefold()
            except Exception:  # noqa: BLE001
                continue
            if "confirm that my answers are accurate" not in text:
                continue
            found = True
            if item.get_attribute("aria-checked") == "true":
                continue
            pending.append(item)
        for item in pending:
            try:
                item.click()
            except Exception:  # noqa: BLE001
                pass
            pause(page, 500, 800)
            if item.get_attribute("aria-checked") != "true":
                try:
                    item.evaluate("el => el.click()")
                except Exception:  # noqa: BLE001
                    pass
                pause(page, 500, 800)
            if item.get_attribute("aria-checked") == "true":
                ticked += 1
                print("  content: affirmation ticked")
        if pending or found or time.time() >= deadline:
            return ticked
        pause(page, 900, 1300)


def fill_details(page, entry: dict, locale: dict, lang: str, mode: str = "ebook") -> None:
    """Fill every field of the Details page for this language."""
    language = locale.get("kdp") or lang.lower()
    market = locale.get("marketplace") or ""
    if not market:
        _fail(
            f"no KDP marketplace set for language '{lang}'. "
            "Set stores.locales in bookpipe.project.json or store.locale in the config."
        )
    fields = FIELDS[mode]
    print("  details: language, title, subtitle, author")
    # KDP language option values are lower case (english, dutch) on both forms.
    set_select(page, fields["language"], language.lower())
    pause(page, 700, 1100)
    set_text(page, fields["title"], entry["title"])
    if entry.get("subtitle"):
        set_text(page, fields["subtitle"], entry["subtitle"])
    author = entry["author"].split()
    set_text(page, fields["first"], " ".join(author[:-1]))
    set_text(page, fields["last"], author[-1])

    public_domain = bool(kdp_option(entry, "publicDomain", False))
    domain_css = fields["public_domain"].format("true" if public_domain else "false")
    if not pick_radio(page, domain_css) and not public_domain and mode == "ebook":
        pick_radio(page, "#non-public-domain")
    if public_domain:
        print("  details: public domain work")
    pause(page)
    adult = bool(kdp_option(entry, "adultContent", False))
    pick_radio(page, fields["adult"].format("true" if adult else "false"))
    if adult:
        print("  details: adult content yes")
    pause(page)
    if mode == "print":
        for key, label in (("lowContent", "low-content book"), ("largePrint", "large-print book")):
            wanted = bool(kdp_option(entry, key, False))
            css = fields["low_content" if key == "lowContent" else "large_print"]
            ok = set_box(page, css, wanted)
            if wanted:
                print(f"  details: {label}" if ok else f"  details: {label} box not found")
    # The eBook form uses US/NL; the print form uses us/nl.
    chosen = set_select(page, fields["market"], market)
    if not chosen:
        chosen = set_select(page, fields["market"], market.lower())
    print("  details: marketplace", chosen or "not set")
    pause(page, 600, 1000)

    print("  details: description", page.evaluate(SET_DESCRIPTION, paragraphs(entry.get("description"))))
    pause(page, 700, 1200)

    terms = [term[:50] for term in (entry.get("keywords") or [])][:7]
    for index, term in enumerate(terms):
        set_text(page, fields["keyword"].format(index), term)
    print(f"  details: {len(terms)} keywords")

    age = entry.get("reading_age") or {}
    low, high = age.get("min"), age.get("max")
    has_low = low not in (None, "")
    has_high = high not in (None, "")
    if mode != "ebook":
        # The print form refuses a reading age with only one end.
        if has_low and has_high:
            set_select(page, fields["age_min"], str(low))
            pause(page, 400, 800)
            set_select(page, fields["age_max"], str(high))
            pause(page, 500, 900)
            print(f"  details: reading age {low}-{high}")
        elif has_low or has_high:
            print("  details: no reading age on print (it needs both ends)")
    else:
        if has_low:
            set_select(page, fields["age_min"], str(low))
            pause(page, 400, 800)
            print(f"  details: minimum reading age {low}")
        if has_high:
            set_select(page, fields["age_max"], str(high))
            pause(page, 500, 900)
            print(f"  details: maximum reading age {high}")
    apply_release_date(page, entry, mode)


def click_option(page, text: str) -> bool:
    """Click a visible accordion option or control with this text."""
    groups = (page.locator("a.a-accordion-row").filter(has_text=text), page.get_by_text(text, exact=True))
    for group in groups:
        for index in range(group.count()):
            item = group.nth(index)
            try:
                if not item.is_visible():
                    continue
                item.scroll_into_view_if_needed()
                pause(page, 250, 500)
                item.click(timeout=5000)
                return True
            except Exception:  # noqa: BLE001
                continue
    return False


def ensure_release_now(page, mode: str) -> None:
    """Leave the book on 'release now' when scheduling was not selected."""
    controls = RELEASE_CONTROLS[mode]
    enabled = page.locator(controls["enabled"]).first
    if enabled.count() and enabled.input_value().strip().casefold() == "true":
        click_option(page, controls["ready"])
        pause(page, 600, 900)


def schedule_release_date(page, mode: str, target: date) -> str:
    """Pick a future release date in the Details datepicker.

    Returns the chosen ISO date, or "" when the picker does not open or the
    date does not stick. KDP print offers at most 90 days ahead: a date outside
    that window, or a day that cannot be picked, is replaced by the last day
    the picker offers in the month it can reach.
    """
    controls = RELEASE_CONTROLS[mode]
    if not click_option(page, controls["schedule"]):
        return ""
    pause(page, 900, 1300)
    box = page.locator(controls["text"]).first
    deadline = time.time() + 8
    while time.time() < deadline and not (box.count() and box.is_visible()):
        pause(page, 400, 600)
    if not (box.count() and box.is_visible()):
        return ""
    box.scroll_into_view_if_needed()
    pause(page, 250, 500)
    try:
        box.click(timeout=5000)
    except Exception:  # noqa: BLE001
        return ""
    pause(page, 600, 900)
    picker = page.locator("#ui-datepicker-div")
    if not (picker.count() and picker.first.is_visible()):
        return ""
    title_box = picker.locator(".ui-datepicker-title").first

    def shown_month() -> str:
        return re.sub(r"\s+", " ", title_box.inner_text() or "").strip()

    def month() -> tuple[int, int] | None:
        try:
            value = datetime.strptime(shown_month(), "%B %Y").date()
        except ValueError:
            return None
        return (value.year, value.month)

    def step(arrow: str) -> bool:
        """Move one month and say whether the month changed."""
        link = picker.locator(f"a.ui-datepicker-{arrow}")
        if not link.count():
            return False
        if "ui-state-disabled" in (link.first.get_attribute("class") or ""):
            return False
        before = shown_month()
        try:
            link.first.click()
        except Exception:  # noqa: BLE001
            return False
        for _ in range(12):
            pause(page, 250, 400)
            if shown_month() != before:
                return True
        return False

    wanted = (target.year, target.month)
    for _ in range(36):
        got = month()
        if got is None or got == wanted:
            break
        if not step("next" if got < wanted else "prev"):
            break  # the first or last month KDP offers
    # Pick the target day; when KDP does not offer that month or day (print
    # stops at 90 days ahead), pick the last day it does offer.
    days = picker.locator("td:not(.ui-datepicker-other-month) a")
    offered = []
    for index in range(days.count()):
        try:
            text = (days.nth(index).inner_text() or "").strip()
        except Exception:  # noqa: BLE001
            continue
        if text.isdigit():
            offered.append(int(text))
    if not offered:
        page.keyboard.press("Escape")
        return ""
    got = month()
    if got is None:
        page.keyboard.press("Escape")
        return ""
    at_target = got == wanted
    day = target.day if (at_target and target.day in offered) else max(offered)
    expected = date(got[0], got[1], day).isoformat()
    cell = picker.locator("td:not(.ui-datepicker-other-month) a").filter(
        has_text=re.compile(rf"^{day}$")
    )
    if not cell.count():
        page.keyboard.press("Escape")
        return ""
    cell.first.click()
    pause(page, 800, 1100)
    enabled = page.locator(controls["enabled"]).first
    flag = enabled.input_value().strip().casefold() if enabled.count() else ""
    shown = box.input_value().strip()
    if flag != "true" or not shown:
        return ""
    try:
        picked = datetime.strptime(shown, "%m/%d/%Y").date().isoformat()
    except ValueError:
        return ""
    if expected and picked != expected:
        return ""
    return picked


def apply_release_date(page, entry: dict, mode: str) -> None:
    """Set the planned release date on the Details page when KDP allows it."""
    value = str(entry.get("release_date") or "").strip()
    if not value:
        return
    try:
        target = date.fromisoformat(value[:10])
    except ValueError:
        print(f"  details: release date {value!r} is not an ISO date; left as release now")
        return
    if target <= date.today():
        ensure_release_now(page, mode)
        print(
            f"  details: release date {value} is not in the future; "
            "KDP releases the book when you publish"
        )
        return
    picked = schedule_release_date(page, mode, target)
    if picked == target.isoformat():
        print(f"  details: release scheduled for {picked}")
        return
    if picked:
        print(f"  details: release date is {picked}: KDP does not offer {target.isoformat()} yet")
        return
    ensure_release_now(page, mode)
    print(f"  details: KDP did not allow scheduling {value}; left as release now")


def fill_categories(
    page, categories: list, lang: str, mode: str, loaded, store: dict | None
) -> int:
    """Pick up to three category placements in the category dialog."""
    has_tree, paths = category_tables.kdp_category_paths(
        loaded, lang, store, categories, mode=mode
    )
    if not has_tree:
        print(f"  categories: no {mode} list for {lang} yet; left empty")
        return 0
    if not paths:
        return 0
    paths = [list(path) for path in paths[:3]]
    modal = category_modal(page)
    if modal.count() == 0:
        print("  categories: the category dialog did not open")
        return 0

    existing = existing_category_paths(modal)
    if len(existing) == len(paths) and all(
        any(same_placement(path, seen) for seen in existing) for path in paths
    ):
        print(f"  categories: already set ({len(existing)} of 3)")
        cancel = modal.get_by_role("button", name="Cancel")
        if cancel.count():
            cancel.first.click()
            pause(page, 700, 1000)
        return len(existing)

    if existing:
        # Removing a placement leaves its selector row in the dialog and
        # blocks 'Add another category' at three rows. Save the empty list,
        # then reopen the dialog with one clean selector row.
        removed = 0
        for _ in range(6):
            remove = modal.locator("a:visible").filter(has_text=re.compile(r"^Remove$"))
            if remove.count() == 0:
                break
            remove.first.click()
            pause(page, 700, 1000)
            removed += 1
        print(f"  categories: cleared {removed} old placement(s)")
        modal.get_by_role("button", name="Save categories").first.click()
        deadline = time.time() + 20
        while time.time() < deadline and category_modal_count(page):
            pause(page, 600, 900)
        report_issues(page, "categories")
        pause(page, 1500, 2200)
        modal = category_modal(page)
        if modal.count() == 0:
            print("  categories: the category dialog did not reopen")
            return 0

    added = 0
    for path in paths:
        menus, leaf = path[:-1], path[-1]
        blank = False
        dropdowns = modal.locator(".a-button-dropdown:visible:not(.a-button-disabled)")
        for number in range(dropdowns.count()):
            if (dropdowns.nth(number).inner_text() or "").strip().startswith("Select one"):
                blank = True
                break
        if not blank:
            add = modal.get_by_role("button", name="Add another category")
            deadline = time.time() + 10
            while time.time() < deadline and add.count() and not add.first.is_enabled():
                pause(page, 500, 800)
            if add.count() and add.first.is_enabled():
                add.first.click()
                pause(page, 800, 1300)
            else:
                print(f"  categories: no room to add {' > '.join(path)}")
                continue
        ok = True
        for menu in menus:
            if not choose_menu(page, modal, menu):
                print(f"  categories: no menu {menu!r} for {' > '.join(path)}")
                ok = False
                break
            pause(page, 900, 1300)
        if not ok:
            continue
        label = modal.locator("label:visible").filter(has_text=re.compile(rf"^{re.escape(leaf)}$")).last
        if label.count() == 0:
            print(f"  categories: no placement {leaf!r} under {' > '.join(menus)}")
            continue
        label.click(timeout=5000)
        pause(page, 900, 1300)
        added += 1
        print(f"  categories: {' > '.join(path)}")

    print("  categories:", page.evaluate(COUNT_CATEGORIES))
    modal.get_by_role("button", name="Save categories").first.click()
    pause(page, 1800, 2500)
    report_issues(page, "categories")
    return added


def category_modal_count(page) -> int:
    return page.locator(".a-popover-modal:visible").filter(has_text="category placements").count()


def category_modal(page):
    """The open category dialog, opened when it is not there yet."""
    modal = page.locator(".a-popover-modal:visible").filter(has_text="category placements")
    if modal.count():
        return modal
    button = page.locator("#categories-modal-button").first
    button.scroll_into_view_if_needed()
    pause(page, 300, 600)
    button.click()
    deadline = time.time() + 12
    while time.time() < deadline and not category_modal_count(page):
        pause(page, 600, 900)
    return page.locator(".a-popover-modal:visible").filter(has_text="category placements")


def existing_category_paths(modal) -> list[list[str]]:
    """The placement paths already listed in the category dialog."""
    items = modal.locator("ul li:visible")
    paths: list[list[str]] = []
    for index in range(items.count()):
        text = re.sub(r"(↗|Remove|\|)", " ", items.nth(index).inner_text() or "")
        parts = [part.strip() for part in text.split("›") if part.strip()]
        if parts and parts[0].casefold() in ("kindle books", "books"):
            parts = parts[1:]
        if parts:
            paths.append(parts)
    return paths


def same_placement(left: list[str], right: list[str]) -> bool:
    if len(left) != len(right):
        return False

    def clean(parts: list[str]) -> list[str]:
        values = [re.sub(r"\s+", " ", part).strip().casefold() for part in parts]
        if values:
            values[-1] = re.sub(r"s$", "", values[-1])
        return values

    return clean(left) == clean(right)


def choose_menu(page, modal, label: str) -> bool:
    """Choose one entry in the next open category menu of the dialog."""
    deadline = time.time() + 12
    while time.time() < deadline:
        dropdowns = modal.locator(".a-button-dropdown:visible:not(.a-button-disabled)")
        target = None
        for index in range(dropdowns.count()):
            text = (dropdowns.nth(index).inner_text() or "").strip()
            if text.startswith("Select one"):
                target = dropdowns.nth(index)
        if target is not None:
            try:
                target.click(timeout=5000)
            except Exception:  # noqa: BLE001
                js_click(target)
            pause(page, 800, 1200)
            choice = page.locator(".a-popover-inner a").filter(
                has_text=re.compile(rf"^{re.escape(label)}$")
            )
            if choice.count():
                choice.first.click()
                pause(page, 900, 1300)
                return True
            page.keyboard.press("Escape")
        time.sleep(random.uniform(0.4, 0.7))
    return False


def series_block(page) -> str:
    text = body_text(page)
    start = text.find("Series Title")
    return text[start : start + 140] if start >= 0 else ""


def series_dialog(page, timeout: float = 12):
    """The open series dialog, waited for. None when it does not show."""
    deadline = time.time() + timeout
    while True:
        for modal in page.locator(".a-popover-modal").all():
            try:
                if not modal.is_visible():
                    continue
                text = modal.inner_text() or ""
            except Exception:  # noqa: BLE001
                continue
            if "series" in text.casefold() and "unsaved changes" not in text.casefold():
                return modal
        if time.time() >= deadline:
            return None
        pause(page, 600, 900)


def leave_series_dialog(dialog) -> None:
    """Close a series dialog with its Back or Cancel button."""
    for name in ("Back", "Cancel"):
        button = dialog.get_by_role("button", name=name)
        if button.count():
            button.first.click()
            return


def pick_existing_series(page, dialog, title: str, number: str) -> str:
    """Pick the account's series, confirm the link, and check the book number."""
    # The dialog is visible before its Select series button reacts; a click in
    # that first moment is lost, so wait a little longer on each attempt.
    for attempt in range(3):
        dialog = series_dialog(page, timeout=8) or dialog
        select = dialog.get_by_role("button", name="Select series")
        if not select.count():
            break
        pause(page, 900 + 600 * attempt, 1200 + 600 * attempt)
        select.first.scroll_into_view_if_needed()
        try:
            select.first.click(timeout=5000)
        except Exception:  # noqa: BLE001
            js_click(select.first)
        pause(page, 1500, 1900)
        dialog = series_dialog(page, timeout=8) or dialog
        if dialog.locator("input[name='series-search-input']").count():
            break
        print("  series: the series picker did not open; trying again", flush=True)
    else:
        print(f"  series: the series picker did not open; '{title}' was not attached")
        leave_series_dialog(dialog)
        return "skipped"

    def find_result(seconds: float):
        deadline = time.time() + seconds
        while True:
            active = series_dialog(page, timeout=0) or dialog
            buttons = active.locator("button:visible")
            for index in range(buttons.count()):
                item = buttons.nth(index)
                try:
                    text = (item.inner_text() or "").strip()
                except Exception:  # noqa: BLE001
                    continue
                if text and title.casefold() in text.casefold():
                    return item
            if time.time() >= deadline:
                return None
            pause(page, 600, 900)

    picked = find_result(8)
    if picked is None:
        search = dialog.locator("input[name='series-search-input']")
        deadline = time.time() + 8
        while search.count() == 0 and time.time() < deadline:
            pause(page, 500, 800)
            dialog = series_dialog(page, timeout=0) or dialog
            search = dialog.locator("input[name='series-search-input']")
        if search.count():
            search.first.fill(title)
            pause(page, 400, 700)
            submit = dialog.locator("input[type=submit]")
            if submit.count():
                submit.first.click()
            else:
                search.first.press("Enter")
            pause(page, 1500, 2000)
            picked = find_result(10)
    if picked is None:
        print(f"  series: '{title}' is not in the picker yet")
        leave_series_dialog(dialog)
        return "skipped"
    picked.click()
    pause(page, 1800, 2400)

    dialog = series_dialog(page) or dialog
    main = dialog.get_by_role("button", name="Main content")
    if main.count():
        main.first.click()
        pause(page, 1500, 2000)
    dialog = series_dialog(page) or dialog
    confirm = dialog.get_by_role("button", name="Confirm and continue")
    if confirm.count():
        confirm.first.click()
        pause(page, 2000, 2600)
    dialog = series_dialog(page) or dialog
    if "saved" in (dialog.inner_text() or "").casefold() or "submitted" in (dialog.inner_text() or "").casefold():
        done = dialog.locator("input[type=submit]").last
        if done.count():
            try:
                done.evaluate("el => el.click()")
            except Exception:  # noqa: BLE001
                pass
        pause(page, 1500, 2200)

    text = body_text(page)
    block = series_block(page)
    if title.casefold() in block.casefold() or title.casefold() in text.casefold():
        print(f"  series: attached to {title}")
        match = re.search(r"Book number\s+(\d+)", text)
        if match:
            print(f"  series: book number {match.group(1)}")
            if number and match.group(1) != number:
                print(f"  series: expected book number {number}; edit the series details if needed")
        return "attached"
    print("  series: the picker closed without linking the book")
    return "skipped"


def attach_series(page, entry: dict, locale: dict, create: bool = False) -> str:
    """Attach the title to its series, or fill the series setup page.

    Returns 'attached', 'series_page' (needs your Submit) or 'skipped'.
    """
    series = entry.get("series") or {}
    title = series.get("title") or ""
    number = str(series.get("number") or "")
    if not title:
        return "skipped"
    block = series_block(page)
    if title.casefold() in block.casefold():
        print(f"  series: already attached · {block.splitlines()[1] if len(block.splitlines()) > 1 else ''}")
        return "attached"

    # Store the field changes first. The series button opens its dialog only
    # on a saved title.
    save = page.get_by_role("button", name="Save as Draft")
    if save.count() and save.first.is_visible() and not guards.is_forbidden(save.first.inner_text() or ""):
        save.first.click()
        pause(page, 4000, 5000)
        report_issues(page, "details")
        stop_on_limit(page, "details")

    opened = False
    for css in ("button[data-test-id='add-series-details-button']", "#add_series_button button"):
        button = page.locator(css)
        if button.count() and button.first.is_visible():
            button.first.scroll_into_view_if_needed()
            pause(page, 300, 600)
            button.first.click()
            opened = True
            break
    if not opened:
        opened = click_name(page, "Add to series", exact=True) or click_name(page, "Add to series")
    if not opened:
        print("  series: the Add to series button did not open the dialog")
        return "skipped"
    dialog = series_dialog(page)
    if dialog is None:
        print("  series: the Add to series dialog did not open")
        return "skipped"

    if not create and dialog.get_by_role("button", name="Select series").count():
        return pick_existing_series(page, dialog, title, number)

    button = dialog.get_by_role("button", name="Create series")
    if not button.count():
        print("  series: no Create series button in the dialog")
        return "skipped"
    button.first.click()
    pause(page, 1200, 1800)
    dialog = series_dialog(page) or dialog
    main = dialog.get_by_role("button", name="Main content")
    if main.count():
        main.first.click()
        pause(page, 1200, 1800)
    dialog = series_dialog(page) or dialog
    go = dialog.get_by_role("button", name="Go to series setup")
    if not go.count():
        print("  series: the Go to series setup button did not appear")
        return "skipped"
    go.first.click()
    pause(page, 2500, 3500)

    text = body_text(page)
    if "Series Setup" not in text:
        print("  series: could not open the series setup page")
        return "skipped"
    language = locale.get("kdp") or ""
    if language:
        set_select(page, "#data-language-native", language)
        pause(page, 700, 1100)
    set_text(page, "#data-series-title", title)
    ordered = page.locator("input[name='data[is_series_ordered]'][value='true']")
    if ordered.count() and not ordered.first.is_checked():
        ordered.first.check(force=True)
    pause(page, 700, 1100)
    print(f"  series: filled '{title}' on the Series Setup page")
    print("  STOP: press Submit updates on the series page, then run this command again.")
    print(f"        The book will be attached as volume {number} after that.")
    return "series_page"


def js_click(locator) -> None:
    """Click a control that a sticky header or bubble covers."""
    locator.evaluate(
        """el => {
          for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
            el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
          }
        }"""
    )


def pick_radio(page, css: str) -> bool:
    """Choose a radio button and report whether it is now checked.

    KDP wraps radios in custom labels and icons, so a forced click can hit the
    icon instead of the input. Fall back to the input's own click().
    """
    box = page.locator(css)
    if box.count() == 0:
        return False
    try:
        box.first.check(force=True, timeout=4000)
    except Exception:  # noqa: BLE001
        pass
    if not box.first.is_checked():
        try:
            box.first.evaluate("el => el.click()")
        except Exception:  # noqa: BLE001
            return False
        pause(page, 300, 500)
    return box.first.is_checked()


def set_box(page, css: str, wanted: bool) -> bool:
    """Tick or untick a checkbox; report whether it now matches."""
    box = page.locator(css)
    if box.count() == 0:
        return False
    if box.first.is_checked() == wanted:
        return True
    try:
        if wanted:
            box.first.check(force=True, timeout=4000)
        else:
            box.first.uncheck(force=True, timeout=4000)
    except Exception:  # noqa: BLE001
        pass
    if box.first.is_checked() != wanted:
        try:
            box.first.evaluate("el => el.click()")
        except Exception:  # noqa: BLE001
            return False
        pause(page, 400, 700)
    return box.first.is_checked() == wanted


def choose_trim(page, wanted: str) -> str:
    """Pick the trim size in the print form's size menu."""
    value = page.locator("div[id^='select--'][id$='--value']").filter(has_text="in")
    deadline = time.time() + 12
    while value.count() == 0 and time.time() < deadline:
        pause(page, 700, 1000)
    if value.count() == 0:
        return "no trim menu"
    for _ in range(3):
        js_click(value.first)
        pause(page, 900, 1300)
        option = page.get_by_role("option").filter(has_text=re.compile(rf"^{re.escape(wanted)} in"))
        if option.count():
            js_click(option.first)
            pause(page, 1000, 1400)
            break
        page.keyboard.press("Escape")
        pause(page, 500, 800)
    return value.first.inner_text().strip()


def assign_isbn(page, entry: dict, edition: str) -> None:
    """Use the book's own ISBN and publisher, or ask KDP for a free one."""
    publisher = str(entry.get("publisher") or "")
    own = str((entry.get("isbn") or {}).get(edition) or "")
    if own:
        pick_radio(page, "input[name='isbn-type'][value='OWNER']")
        pause(page, 600, 900)
        set_text(page, "#owner-isbn", own)
        if publisher:
            set_text(page, "#owner-imprint", publisher)
        print(f"  content: own ISBN {own}" + (f", publisher {publisher}" if publisher else ""))
        return

    free = page.locator("input[name='isbn-type'][value='FREE']")
    if free.count():
        pick_radio(page, "input[name='isbn-type'][value='FREE']")
        pause(page, 500, 800)
    assign = page.get_by_role("button", name="Assign ISBN")
    deadline = time.time() + 12
    while time.time() < deadline and not (assign.count() and assign.first.is_enabled()):
        pause(page, 500, 800)
    if assign.count() and assign.first.is_enabled():
        js_click(assign.first)
        pause(page, 1500, 2000)
        confirm = page.locator("[role=dialog]").get_by_role("button", name="Assign ISBN")
        if confirm.count():
            js_click(confirm.first)
            pause(page, 5000, 7000)
        print("  content: free KDP ISBN assigned")
    if publisher:
        print("  content: a publisher needs your own ISBN; KDP keeps its imprint")


def fill_publisher(page, entry: dict) -> None:
    """Set the publisher on the eBook Content page, and read it back."""
    publisher = str(entry.get("publisher") or "")
    if not publisher:
        return
    dismiss_notice(page)
    box = page.locator("#data-publisher")
    if not box.count():
        print("  content: no publisher field on the eBook form")
        return
    target = box.first
    target.scroll_into_view_if_needed()
    pause(page, 300, 600)
    if target.is_visible():
        set_text(page, "#data-publisher", publisher)
    else:
        target.evaluate(
            "(el, value) => { el.value = value;"
            " el.dispatchEvent(new Event('input', {bubbles: true}));"
            " el.dispatchEvent(new Event('change', {bubbles: true})); }",
            publisher,
        )
        pause(page, 500, 800)
    shown = target.input_value().strip() if target.count() else ""
    print("  content: publisher", shown or "(empty)")
    if shown != publisher:
        print("  content: the publisher field did not keep the name; check it")


def upload_file(page, locator, path: Path, marker: str, label: str, timeout: int = 900) -> bool:
    """Upload one file unless the page already shows that file."""
    if not path.is_file():
        print(f"  content: no {label} at {path}")
        return False
    if marker in body_text(page):
        print(f"  content: {label} already there")
        return True
    locator.set_input_files(str(path))
    print(f"  content: {label} {path.name}", flush=True)
    started = time.time()
    deadline = started + timeout
    next_report = started + 20
    while time.time() < deadline:
        pause(page, 1500, 2500)
        if marker in body_text(page):
            print(f"  content: {label} ready ({int(time.time() - started)}s)", flush=True)
            return True
        if time.time() >= next_report:
            print(
                f"  content: {label} is being checked by KDP ({int(time.time() - started)}s)",
                flush=True,
            )
            next_report = time.time() + 30
    print(f"  content: {label} is still uploading; check the page", flush=True)
    report_issues(page, "content")
    return False


def _click_radio_row(row) -> bool:
    """Click a role=radio row (possibly inside an accordion) and confirm it."""
    link = row.locator("a.a-accordion-row")
    target = link.first if link.count() else row
    try:
        target.click(timeout=5000)
    except Exception:  # noqa: BLE001
        pass
    if row.get_attribute("aria-checked") != "true":
        try:
            target.evaluate("el => el.click()")
        except Exception:  # noqa: BLE001
            return False
    return row.get_attribute("aria-checked") == "true"


def _ai_yes_selects(page, levels: dict) -> None:
    """The Kindle Content page opens question rows with native selects."""
    yes_row = page.locator(".ditto-questionnaire div[role=radio]").filter(has_text="Yes").first
    if yes_row.count() and yes_row.get_attribute("aria-checked") != "true":
        _click_radio_row(yes_row)
        pause(page, 1200, 1800)
    deadline = time.time() + 10
    while time.time() < deadline and not page.locator("#generative-ai-questionnaire-text").count():
        pause(page, 400, 700)
    for key in ("texts", "images", "translations"):
        value, _label = levels[key]
        chosen = set_select(page, f"#generative-ai-questionnaire-{key}", value)
        pause(page, 400, 700)
        print(f"  content: AI {key} {chosen or value}")


def _ai_yes_combos(page, levels: dict) -> None:
    """The print Content page opens three custom combo boxes."""
    deadline = time.time() + 12
    combos = page.locator(".generative-ai-questionnaire [role=combobox]")
    while time.time() < deadline and combos.count() < 3:
        pause(page, 500, 800)
        combos = page.locator(".generative-ai-questionnaire [role=combobox]")
    for index, key in enumerate(("texts", "images", "translations")):
        if index >= combos.count():
            print(f"  content: no AI {key} selector on this page")
            break
        _value, label = levels[key]
        combo = combos.nth(index)
        combo.scroll_into_view_if_needed()
        pause(page, 250, 500)
        try:
            combo.click(timeout=5000)
        except Exception:  # noqa: BLE001
            js_click(combo)
        pause(page, 700, 1000)
        option = page.get_by_role("option", name=re.compile(rf"^{re.escape(label)}$"))
        if not option.count():
            option = page.get_by_role("option").filter(has_text=label)
        if option.count():
            try:
                option.first.click(timeout=5000)
            except Exception:  # noqa: BLE001
                js_click(option.first)
            pause(page, 500, 800)
            print(f"  content: AI {key} {label}")
        else:
            page.keyboard.press("Escape")
            print(f"  content: AI {key} option '{label}' was not offered")


def answer_ai(page, entry: dict) -> None:
    """Answer the AI-generated content question.

    Default: No. `store.kdp.aiContent` can be an object with `texts`, `images`
    and `translations` levels to answer Yes and fill the follow-up selectors.
    """
    wait_for_processing(page, label="content")
    setting = kdp_option(entry, "aiContent", False)
    if isinstance(setting, dict):
        levels = ai_content_levels(setting)
        radio = page.locator("input[name='has-ai-content'][value='yes']")
        if radio.count():
            pick_radio(page, "input[name='has-ai-content'][value='yes']")
            pause(page, 1000, 1400)
            print("  content: AI content answered yes")
            _ai_yes_combos(page, levels)
        else:
            _ai_yes_selects(page, levels)
            print("  content: AI content answered yes")
        return
    ai = page.locator("input[name='has-ai-content'][value='no']")
    if ai.count():
        pick_radio(page, "input[name='has-ai-content'][value='no']")
        pause(page, 600, 900)
        print("  content: AI content answered no")
    for _ in range(3):
        no_row = page.locator(".ditto-questionnaire div[role=radio]").filter(has_text="No").last
        if no_row.count() == 0 or no_row.get_attribute("aria-checked") == "true":
            break
        _click_radio_row(no_row)
        pause(page, 1200, 1800)
    no_row = page.locator(".ditto-questionnaire div[role=radio]").filter(has_text="No").last
    if no_row.count():
        if no_row.get_attribute("aria-checked") == "true":
            print("  content: AI question answered No")
        else:
            print("  content: the AI question did not take the answer")
            report_issues(page, "content")
    if tick_affirmations(page):
        print("  content: AI answers confirmed")


def answer_drm(page, entry: dict) -> None:
    """Pick the DRM answer and tick the download-consent box for no DRM."""
    drm_on = bool(kdp_option(entry, "drm", False))
    css = f"input[name='data[is_drm]-radio'][value='{'true' if drm_on else 'false'}']"
    radio = page.locator(css)
    if radio.count():
        if not radio.first.is_checked():
            pick_radio(page, css)
            pause(page, 700, 1100)
        state = "on" if drm_on else "off"
        if radio.first.is_checked():
            print(f"  content: DRM {state}")
        else:
            print(f"  content: DRM {state} did not stick")
    else:
        print("  content: no DRM question on this page")
    if not drm_on:
        consent = page.locator("#data-non-drm-download-consent")
        if consent.count() and not consent.first.is_checked():
            page.evaluate("document.querySelector('#data-non-drm-download-consent').click()")
            pause(page, 600, 900)


def answer_accessibility(page, entry: dict) -> None:
    """Answer the eBook accessibility images question when configured."""
    accessibility = kdp_option(entry, "accessibility", {})
    image_answer = accessibility.get("images") if isinstance(accessibility, dict) else ""
    if not image_answer:
        return
    wanted = ACCESSIBILITY_IMAGES.get(str(image_answer).strip().lower())
    if not wanted:
        print(f"  content: unknown accessibility.images value {image_answer!r}; left unchanged")
        return
    css = f"input[name='data[accessibility][image_reading]'][value='{wanted}']"
    radio = page.locator(css)
    if not radio.count():
        print("  content: no accessibility image question on this page")
        return
    if not radio.first.is_checked():
        pick_radio(page, css)
        pause(page, 600, 900)
    if radio.first.is_checked():
        print(f"  content: accessibility images {wanted}")
    else:
        print(f"  content: accessibility answer {wanted} did not stick")


def content_answers_ok(page, entry: dict) -> bool:
    """True when the Content page has the answers KDP asks for before saving."""
    drm_on = bool(kdp_option(entry, "drm", False))
    drm = page.locator(f"input[name='data[is_drm]-radio'][value='{'true' if drm_on else 'false'}']")
    if drm.count() and not drm.first.is_checked():
        return False
    if page.locator("input[name='has-ai-content']").count() or page.locator(
        ".ditto-questionnaire [role=radio]"
    ).count():
        wanted = "yes" if isinstance(kdp_option(entry, "aiContent", False), dict) else "no"
        answered = page.evaluate(
            """() => {
              for (const radio of document.querySelectorAll("input[name='has-ai-content']")) {
                if (radio.checked) return radio.value.toLowerCase();
              }
              for (const row of document.querySelectorAll(".ditto-questionnaire [role=radio]")) {
                if (row.getAttribute("aria-checked") === "true") {
                  return (row.innerText || "").trim().toLowerCase();
                }
              }
              return "";
            }"""
        )
        if answered != wanted:
            return False
    return True


def previewer_issues(preview_page) -> tuple[list[str], list[str]]:
    """Read the error and warning lines from the print previewer."""
    try:
        text = preview_page.locator("body").inner_text()
    except Exception:  # noqa: BLE001
        return [], []
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    errors: list[str] = []
    warnings: list[str] = []
    mode = ""
    for line in lines:
        key = line.upper()
        if key == "ERROR":
            mode = "error"
            continue
        if key == "WARNING":
            mode = "warning"
            continue
        if key in ("REVIEW", "QUALITY CHECK", "PREVIOUS ISSUE NO ISSUE SELECTED", "NEXT ISSUE"):
            mode = ""
            continue
        if mode == "error":
            if line.startswith("If your book has errors"):
                continue
            if line in ("Cover", "Interior", "Book Cover", "Manuscript"):
                continue
            if line.startswith(("Learn ", "http", "Helpful")):
                mode = ""
                continue
            errors.append(line)
        elif mode == "warning":
            if line.startswith("Warnings indicate"):
                continue
            if line.startswith(("Learn more", "http", "Helpful")) or line in ("Yes", "No", "Cover", "Interior"):
                mode = ""
                continue
            warnings.append(line)
    return errors, warnings


def previewer_approve_button(preview_page):
    """The visible, enabled Approve control of the previewer, or None."""
    buttons = preview_page.locator("span.a-button-primary input.a-button-input")
    for index in range(buttons.count()):
        item = buttons.nth(index)
        try:
            if not item.is_visible():
                continue
            disabled = item.evaluate(
                "el => !!el.disabled || !!el.closest('.a-button-disabled')"
            )
        except Exception:  # noqa: BLE001
            continue
        if not disabled:
            return item
    return None


def approve_previewer(page) -> bool:
    """Open the print previewer, approve the file when it has no errors, and come back."""
    text = body_text(page)
    if re.search(r"you (have )?approved|preview approved|already approved", text, re.I):
        print("  content: the previewer was already approved")
        return True
    preview = page.get_by_role("button", name="Launch Previewer")
    if not (preview.count() and preview.first.is_enabled()):
        print("  content: no Launch Previewer button here")
        return True
    js_click(preview.first)
    pause(page, 2500, 3500)
    warn = page.get_by_role("button", name="Continue", exact=True)
    for _ in range(3):
        if not page.locator("[role=dialog]").filter(has_text="too small").count():
            break
        if not warn.count():
            break
        js_click(warn.first)
        pause(page, 2500, 3500)
    print("  content: previewer opened; waiting for KDP to check the files", flush=True)
    context = page.context
    preview_page = None
    started = time.time()
    deadline = started + 1200
    next_report = started + 30
    while time.time() < deadline:
        candidates = [item for item in context.pages if "print-preview" in (item.url or "")]
        if "print-preview" in (page.url or ""):
            candidates = [page]
        if candidates:
            preview_page = candidates[0]
            break
        if time.time() >= next_report:
            print(f"  content: still waiting for the previewer ({int(time.time() - started)}s)", flush=True)
            next_report = time.time() + 30
        pause(page, 2000, 3000)
    if preview_page is None:
        print("  content: the previewer page did not open; check it")
        return False

    checked_at = time.time() + 1200
    next_report = time.time() + 30
    ready = False
    while time.time() < checked_at:
        preview_text = ""
        try:
            preview_text = preview_page.locator("body").inner_text()
        except Exception:  # noqa: BLE001
            pass
        if "Exit Print Previewer" in preview_text and (
            "Quality Check" in preview_text or "QUALITY CHECK" in preview_text
            or "No Issues Found" in preview_text or "Error" in preview_text
        ):
            ready = True
            break
        if time.time() >= next_report:
            elapsed = int(time.time() - started)
            print(f"  content: KDP is checking the print files in the previewer ({elapsed}s)", flush=True)
            next_report = time.time() + 30
        preview_page.wait_for_timeout(2500)
    if not ready:
        print("  content: the previewer is still preparing; check the page")
        return False

    errors, warnings = previewer_issues(preview_page)
    for line in warnings:
        print(f"  content: previewer warning: {line}", flush=True)
    if errors:
        for line in errors:
            print(f"  content: previewer ERROR: {line}", flush=True)
        exit_link = preview_page.locator("a").filter(has_text="Exit Print Previewer")
        if exit_link.count():
            exit_link.first.click()
            pause(page, 2500, 3500)
        return False

    button = previewer_approve_button(preview_page)
    deadline = time.time() + 60
    while time.time() < deadline and button is None:
        pause(preview_page, 1500, 2500)
        button = previewer_approve_button(preview_page)
    if button is None:
        print("  content: the previewer did not offer an Approve button; check it")
        return False
    button.evaluate("el => el.click()")
    print("  content: previewer approved", flush=True)
    pause(preview_page, 2000, 3000)
    dialog = preview_page.locator("[role=dialog]:visible")
    if dialog.count():
        print("  content: previewer dialog:", (dialog.first.inner_text() or "")[:200].replace("\n", " | "), flush=True)
        accept = dialog.first.locator("input[type=submit], button")
        for index in range(accept.count()):
            label = (accept.nth(index).inner_text() or accept.nth(index).get_attribute("value") or "").strip()
            if label and not guards.is_forbidden(label) and label.lower() not in ("cancel", "no"):
                accept.nth(index).evaluate("el => el.click()")
                print(f"  content: previewer dialog accepted with '{label}'", flush=True)
                break
        pause(preview_page, 2000, 3000)
    deadline = time.time() + 90
    while time.time() < deadline:
        urls = [item.url or "" for item in context.pages]
        if any("print-setup" in url and "content" in url for url in urls):
            break
        pause(preview_page, 2000, 3000)
    pause(page, 1000, 1500)
    return True


def type_into(page, box, value: str) -> None:
    """Type a price and leave the field, so the page recalculates."""
    box.scroll_into_view_if_needed()
    pause(page, 400, 700)
    box.click()
    box.fill("")
    box.type(value, delay=120)
    page.keyboard.press("Tab")
    pause(page, 1500, 2200)


def fill_print_content(page, entry: dict, bundle_dir: Path, edition: str) -> bool:
    """Fill the print Content page: ISBN, print options, files, previewer."""
    print_block = entry.get("print") or {}
    files = entry.get("files") or {}

    assign_isbn(page, entry, edition)

    key = "paper_kdp" if edition == "paperback" else "paper_hardcover"
    fallback = "cream" if edition == "paperback" else "white"
    wanted = str(print_block.get("paper") or print_block.get(key) or fallback).casefold()
    if edition == "hardcover" and "groundwood" in wanted:
        print("  content: KDP has no groundwood hardcover; using white")
        wanted = "white"
    css = next((value for name, value in PAPER_RADIO.items() if name in wanted), "")
    if not (css and pick_radio(page, css)):
        print(f"  content: {wanted} paper is not offered here; using {fallback}")
        css = PAPER_RADIO[fallback]
        pick_radio(page, css)
    pause(page, 800, 1200)
    print("  content: black and white on", wanted)

    trim = str(print_block.get("trim_size") or "5.5 x 8.5")
    print("  content: trim size", choose_trim(page, trim))

    bleed = str(print_block.get("bleed") or "No bleed").casefold()
    pick_radio(page, "#bleed-yes" if "bleed" in bleed and "no" not in bleed else "#bleed-no")
    pause(page, 700, 1000)

    finish = str(print_block.get("cover_finish") or "Matte").casefold()
    pick_radio(page, "#cover-finish-MATTE" if "matte" in finish else "#cover-finish-GLOSSY")
    pause(page, 700, 1000)

    interior = bundle_dir / (files.get("interior_pdf") or "")
    cover_key = "hardcover_wraparound_pdf" if edition == "hardcover" else "paperback_wraparound_pdf"
    cover = bundle_dir / (files.get(cover_key) or "")
    inputs = page.locator("input[type=file]")
    if inputs.count():
        upload_file(page, inputs.first, interior, f'Manuscript "{interior.name}" uploaded', "manuscript")
    if inputs.count() > 1 and cover.is_file():
        pick_radio(page, "input[name='cover-choice'][value='UPLOAD']")
        pause(page, 700, 1100)
        upload_file(page, page.locator("input[type=file]").last, cover, f'Cover "{cover.name}" uploaded', "cover")

    answer_ai(page, entry)
    if not content_answers_ok(page, entry):
        print("  content: the AI answer did not take; applying it again")
        answer_ai(page, entry)
    return approve_previewer(page)


def upload_ebook(page, entry: dict, bundle_dir: Path) -> None:
    """Upload the EPUB and the cover and answer the two questions."""
    files = entry.get("files") or {}
    epub = bundle_dir / files.get("epub", "")
    cover = bundle_dir / files.get("cover_jpg", "")
    text = body_text(page)
    low = text.lower()
    if (
        "uploaded successfully" in low
        and "processing your file" not in low
        and "converting your files" not in low
    ):
        print("  content: the manuscript is already uploaded")
    elif epub.is_file():
        page.locator("#data-assets-interior-file-upload-AjaxInput").set_input_files(str(epub))
        started = time.time()
        deadline = started + 900
        next_report = started + 20
        while time.time() < deadline:
            pause(page, 2500, 3000)
            low = body_text(page).lower()
            if (
                "uploaded successfully" in low
                and "processing your file" not in low
                and "converting your files" not in low
            ):
                print(f"  content: manuscript {epub.name} processed ({int(time.time() - started)}s)")
                break
            if time.time() >= next_report:
                print(
                    f"  content: KDP is checking the manuscript ({int(time.time() - started)}s)",
                    flush=True,
                )
                next_report = time.time() + 30
        else:
            print("  content: the manuscript is still processing; check the page")
            report_issues(page, "content")
    else:
        print(f"  content: no EPUB at {epub}")

    if "Cover uploaded successfully" in body_text(page):
        print("  content: the cover is already uploaded")
    elif cover.is_file():
        page.locator("#data-assets-cover-file-upload-AjaxInput").set_input_files(str(cover))
        started = time.time()
        deadline = started + 300
        while time.time() < deadline:
            pause(page, 2000, 2500)
            if "Cover uploaded successfully" in body_text(page):
                print(f"  content: cover {cover.name} uploaded ({int(time.time() - started)}s)")
                break
        else:
            print("  content: the cover is still uploading; check the page")
            report_issues(page, "content")

    # The page runs a Kindle conversion after the uploads and blocks saving
    # while it runs. Wait for it before answering the questions.
    wait_for_processing(page, label="content")
    dismiss_notice(page)

    deadline = time.time() + 30
    while time.time() < deadline:
        if page.locator(".ditto-questionnaire").count() or page.locator("input[name='has-ai-content']").count():
            break
        pause(page, 900, 1300)
    answer_ai(page, entry)

    answer_drm(page, entry)
    answer_accessibility(page, entry)


def save_draft(page) -> None:
    """Save the current step in place, so the bookshelf keeps the values."""
    button = page.get_by_role("button", name="Save as Draft")
    if not button.count():
        return
    button.first.scroll_into_view_if_needed()
    pause(page, 400, 700)
    try:
        button.first.click(timeout=5000)
    except Exception:  # noqa: BLE001
        js_click(button.first)
    pause(page, 6000, 8000)
    print("  saved")


def fill_pricing(page, entry: dict, locale: dict) -> None:
    """Set the royalty rate, the home-market price and KDP Select."""
    market = locale.get("marketplace") or ""
    price = str((entry.get("prices") or {}).get("ebook") or "")
    rate = kdp_option(entry, "royaltyRate", 70)
    if rate not in (35, 70):
        rate = 70
    radio = page.locator(f"input[name='data[digital][royalty_rate]-radio'][value='{rate}_PERCENT']")
    if radio.count() and not radio.first.is_checked():
        radio.first.click(force=True)
        pause(page, 1500, 2200)
    print(f"  pricing: {rate}% royalty", "on" if radio.count() and radio.first.is_checked() else "not set")

    css = f"input[name='data[digital][channels][amazon][{market}][price_vat_inclusive]']"
    box = page.locator(css).first
    deadline = time.time() + 20
    while time.time() < deadline and not box.count():
        pause(page, 700, 1000)
    if price and box.count():
        type_into(page, box, price)
        print(f"  pricing: {market} {price}")

    select_box = page.locator("#data-is-select")
    select_on = bool(kdp_option(entry, "kdpSelect", False))
    if select_box.count():
        was = select_box.first.is_checked()
        if was != select_on:
            try:
                select_box.first.click(force=True, timeout=4000)
            except Exception:  # noqa: BLE001
                select_box.first.evaluate("el => el.click()")
            pause(page, 1200, 1600)
            if select_box.first.is_checked() != select_on:
                label = page.locator("label[for='data-is-select']")
                if label.count():
                    try:
                        label.first.click(timeout=4000)
                    except Exception:  # noqa: BLE001
                        label.first.evaluate("el => el.click()")
                    pause(page, 1200, 1600)
            if select_box.first.is_checked() == select_on:
                print(f"  pricing: KDP Select {'on' if select_on else 'off'}")
            else:
                print(f"  pricing: KDP Select could not be turned {'on' if select_on else 'off'}; check the page")
    save_draft(page)
    if price and box.count():
        print("  pricing: the page now shows", box.input_value() or "(empty)")


def id_from_url(url: str) -> str:
    match = re.search(r"/(?:title-setup|print-setup)/[a-z]+/([A-Z0-9]{6,})/", url)
    return match.group(1) if match else ""


def row_title_matches(text: str, title: str) -> bool:
    def clean(value: str) -> str:
        return re.sub(r"\s+", " ", str(value).casefold().replace("\u2019", "'")).strip()

    return clean(title) in clean(text)


def bookshelf_rows(page) -> int:
    """Wait for the bookshelf to load, then count its rows."""
    deadline = time.time() + 30
    while time.time() < deadline:
        rows = page.locator("tbody tr")
        if rows.count():
            return rows.count()
        pause(page, 800, 1200)
    return 0


def search_bookshelf(page, title: str) -> None:
    """Use the bookshelf search when there is more than one page."""
    box = page.locator("input[type='search']")
    if not box.count():
        box = page.get_by_placeholder("Search")
    if not box.count() or not box.first.is_visible():
        return
    box.first.fill(title)
    page.keyboard.press("Enter")
    pause(page, 3000, 4000)


def bookshelf_entry(page, title: str, ids=()) -> int:
    """The index of the bookshelf row that holds this book, or -1.

    A book found by title first; adopted drafts (from `--adopt`) are found by
    their stored format id while the old draft title is still on the bookshelf.
    """
    rows = page.locator("tbody tr")
    for index in range(rows.count()):
        try:
            text = rows.nth(index).inner_text()
        except Exception:  # noqa: BLE001
            continue
        if row_title_matches(text, title):
            return index
    wanted = [str(ident) for ident in ids if ident]
    if wanted:
        found = page.evaluate(
            """(ids) => Array.from(document.querySelectorAll("tbody tr"))
                .findIndex(row => ids.some(id => (row.innerHTML || "").includes("/" + id + "/"))) """,
            wanted,
        )
        if isinstance(found, (int, float)) and found >= 0:
            return int(found)
    return -1


def bookshelf_format(page, ident: str) -> dict:
    """The format row on the bookshelf that holds this KDP id.

    Returns {"edition": "ebook" | "paperback" | "hardcover", "draft": bool} for
    the Kindle eBook, Paperback or Hardcover row with the id, or {} when there
    is no such format row.
    """
    row = page.evaluate(
        """(ident) => {
          for (const row of document.querySelectorAll("tbody tr")) {
            if (!(row.innerHTML || "").includes("/" + ident + "/")) continue;
            const lines = (row.innerText || "").split("\\n").map(s => s.trim()).filter(Boolean);
            if (!["Kindle eBook", "Paperback", "Hardcover"].includes(lines[0] || "")) continue;
            return { label: lines[0], draft: lines.some(s => s.toLowerCase().endsWith("draft")) };
          }
          return null;
        }""",
        ident,
    )
    if not isinstance(row, dict):
        return {}
    edition = ENTRY_EDITION.get(row.get("label") or "", "")
    if not edition:
        return {}
    return {"edition": edition, "draft": bool(row.get("draft"))}


def _limit_text(text: str) -> str:
    """The cleaned KDP weekly-limit popup text, or "" for other text."""
    low = " ".join((text or "").split()).casefold()
    if "limit" in low and any(word in low for word in ("week", "reset", "sunday")):
        return " ".join((text or "").split())
    return ""


def limit_notice(page) -> str:
    """The visible KDP weekly-limit popup text, or empty when there is none.

    Safe to call while the page is saving or navigating: an error reads as
    "no popup".
    """
    modals = page.locator(".a-popover-modal:visible, [role=dialog]:visible")
    try:
        count = modals.count()
    except Exception:  # noqa: BLE001
        return ""
    for index in range(count):
        try:
            text = _limit_text(modals.nth(index).inner_text() or "")
        except Exception:  # noqa: BLE001
            continue
        if text:
            return text
    return ""


def close_limit(page) -> None:
    """Close the visible KDP weekly-limit popup after its text was read."""
    modals = page.locator(".a-popover-modal:visible, [role=dialog]:visible")
    try:
        count = modals.count()
    except Exception:  # noqa: BLE001
        return
    for index in range(count):
        item = modals.nth(index)
        try:
            text = _limit_text(item.inner_text() or "")
        except Exception:  # noqa: BLE001
            continue
        if not text:
            continue
        ok = item.get_by_role("button", name="OK", exact=True)
        try:
            if ok.count():
                ok.first.click(timeout=4000)
            else:
                item.locator("button[data-action='a-popover-close']").first.click(timeout=4000)
        except Exception:  # noqa: BLE001
            try:
                page.keyboard.press("Escape")
            except Exception:  # noqa: BLE001
                pass
        pause(page, 600, 900)
        return


def stop_on_limit(page, label: str = "save") -> None:
    """Stop the run at once when KDP's weekly-limit popup is on the page.

    The popup text is printed and the popup is closed, then WeeklyLimit ends
    the run. Without a popup this returns and the flow goes on.
    """
    notice = limit_notice(page)
    if not notice:
        return
    print(f"  {label}: KDP says: {notice[:300]}", flush=True)
    close_limit(page)
    raise WeeklyLimit(
        "KDP's weekly title limit blocked this step; nothing more was changed. "
        "Run the same command again after the limit resets."
    )


def parse_adopt(values) -> list[tuple[str, str]]:
    """Split `--adopt` values into (edition, id); a bare id has no edition yet."""
    pairs: list[tuple[str, str]] = []
    for raw in values or []:
        text = str(raw).strip()
        if not text:
            continue
        if "=" in text:
            edition, ident = (part.strip() for part in text.split("=", 1))
            edition = edition.lower()
            if edition not in ADOPT_EDITIONS:
                _fail(f"unknown edition '{edition}' in --adopt; use ebook, paperback or hardcover")
            if not ident:
                _fail(f"no KDP id given for {edition} in --adopt")
            pairs.append((edition, ident))
        else:
            pairs.append(("", text))
    return pairs


def adopt_drafts(page, state, bundle: str, lang: str, values) -> dict:
    """Take over existing KDP drafts by id instead of creating new titles.

    Each id is stored under this book's KDP listing, so later runs reopen the
    same formats. An id already stored there is skipped, so the same command
    can run again on a later day. A new bare id gets its format from the
    bookshelf. Only unfinished drafts are adopted: a live or submitted title
    stops the run, and every id is checked before any is stored.
    """
    pairs = parse_adopt(values)
    if not pairs:
        return {}
    known = state.listing(bundle, lang)
    todo: list[tuple[str, str]] = []
    for edition, ident in pairs:
        if not edition:
            edition = next((name for name, value in known.items() if value == ident), "")
        if edition and known.get(edition) == ident:
            print(f"  adopt: {edition} {ident} is already saved")
            continue
        if any(value == ident for _name, value in todo):
            continue
        todo.append((edition, ident))
    if not todo:
        return {}
    page.goto(f"{KDP}/en_US/bookshelf", wait_until="domcontentloaded")
    pause(page, 2500, 3500)
    if not bookshelf_rows(page):
        _fail("the bookshelf did not load; could not adopt the KDP draft")
    resolved: list[tuple[str, str]] = []
    for edition, ident in todo:
        row = bookshelf_format(page, ident)
        if not row:
            _fail(f"KDP id {ident} is not a draft format on the bookshelf; nothing was changed")
        if edition and edition != row["edition"]:
            _fail(
                f"KDP id {ident} is the {row['edition']} on the bookshelf, not the {edition}; "
                "nothing was changed"
            )
        if not row["draft"]:
            _fail(f"KDP id {ident} is not an unfinished draft; nothing was changed")
        resolved.append((edition or row["edition"], ident))
    adopted: dict[str, str] = {}
    for edition, ident in resolved:
        adopted[edition] = ident
        state.remember(bundle, lang, edition, ident)
        print(f"  adopt: {edition} {ident} (existing KDP draft)")
    return adopted


def open_title(
    page, state, bundle: str, lang: str, edition: str, entry: dict, create: bool = False
) -> str:
    """Open the book's one bookshelf entry, or the format inside it.

    KDP groups every format of a book under one entry. The eBook is created
    once. A paperback or hardcover is added from that same entry with
    + Create paperback or + Create hardcover, never from Create a new title.
    """
    current = state.listing(bundle, lang)
    title_id = current.get(edition) or ""
    if title_id:
        section = "kindle" if edition == "ebook" else edition
        page.goto(f"{KDP}/en_US/title-setup/{section}/{title_id}/details", wait_until="domcontentloaded")
        pause(page, 2000, 3000)
        if "title-setup" in page.url:
            print(f"  opened {edition} {title_id}")
            return title_id

    page.goto(f"{KDP}/en_US/bookshelf", wait_until="domcontentloaded")
    pause(page, 3000, 4000)
    if not bookshelf_rows(page):
        print("  the bookshelf did not load; nothing was created. Check the page and run again")
        return ""
    known = [value for value in current.values() if value]
    index = bookshelf_entry(page, entry["title"], known)
    if index < 0:
        search_bookshelf(page, entry["title"])
        index = bookshelf_entry(page, entry["title"], known)
    if index < 0:
        if edition != "ebook":
            print("  no bookshelf entry for this book: create the eBook first, then add this format")
            return ""
        if not create:
            print(
                "  the title is not on the bookshelf; set publish.kdp.allowCreateNew "
                "or use --create only for a genuinely new book"
            )
            return ""
        page.goto(f"{KDP}/en_US/create", wait_until="domcontentloaded")
        pause(page, 2000, 3000)
        click_name(page, CREATE_LABEL["ebook"])
        pause(page, 2500, 3500)
        title_id = id_from_url(page.url)
        if title_id:
            state.remember(bundle, lang, "ebook", title_id)
            print(f"  new eBook {title_id}")
        elif "title-setup" in page.url:
            # A new title starts at /title-setup/kindle/new/details and gets
            # its id after the first save. Do not store 'new' as an id.
            title_id = "new"
            print("  new eBook form opened")
        return title_id

    rows = page.locator("tbody tr")
    label = ENTRY_LABEL[edition]
    create_label = ENTRY_CREATE[edition]
    for offset in range(1, 7):
        if index + offset >= rows.count():
            break
        row = rows.nth(index + offset)
        try:
            text = (row.inner_text() or "").strip()
        except Exception:  # noqa: BLE001
            continue
        if not text.startswith(label):
            continue
        setup = row.get_by_text("Continue setup", exact=True)
        if setup.count() and setup.first.is_visible():
            setup.first.click()
            deadline = time.time() + 20
            while time.time() < deadline and "title-setup" not in page.url and "print-setup" not in page.url:
                pause(page, 800, 1200)
                stop_on_limit(page, "details")
            title_id = id_from_url(page.url)
            if title_id:
                section = "kindle" if edition == "ebook" else edition
                page.goto(f"{KDP}/en_US/title-setup/{section}/{title_id}/details", wait_until="domcontentloaded")
                pause(page, 2000, 3000)
                print(f"  opened the {edition} of this entry")
                return title_id
            print(f"  could not read the {edition} id from {page.url}")
            return ""
        create_button = row.get_by_text(create_label, exact=True)
        if not create_button.count():
            create_button = row.get_by_role("button", name=create_label)
        if create_button.count():
            create_button.first.scroll_into_view_if_needed()
            pause(page, 300, 600)
            try:
                create_button.first.click(timeout=5000)
            except Exception:  # noqa: BLE001
                js_click(create_button.first)
            deadline = time.time() + 25
            while time.time() < deadline and "title-setup" not in page.url and "print-setup" not in page.url:
                pause(page, 900, 1300)
                stop_on_limit(page, "details")
            if "details" not in page.url:
                print(f"  the new {edition} form did not open; check the tab and run again")
                return ""
            print(f"  started a new {edition} inside the entry")
            return id_from_url(page.url) or "new"
        print(f"  the entry has no {edition} control")
        return ""
    print(f"  the entry has no {label} row")
    return ""


def wait_for_url(page, needle: str, timeout: int = 45) -> bool:
    """Wait for the form to move to the step whose URL holds this word."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if needle in page.url:
            return True
        pause(page, 800, 1200)
    return needle in page.url


def next_step(page, timeout: int = 300) -> bool:
    """Click Save and Continue and wait for the next step of the form."""
    if not wait_for_processing(page, timeout=timeout, label="save"):
        return False
    dismiss_notice(page)
    stop_on_limit(page, "save")
    tick_affirmations(page)
    before = page.url
    buttons = (
        page.locator("#save-and-continue-announce"),
        page.locator("[data-testid='save-and-continue-button']"),
        page.get_by_role("button", name="Save and Continue"),
    )
    deadline = time.time() + 30
    while time.time() < deadline and not any(b.count() and b.first.is_visible() for b in buttons):
        pause(page, 800, 1200)
    for attempt in range(3):
        clicked = False
        for button in buttons:
            if not (button.count() and button.first.is_visible()):
                continue
            try:
                text = (button.first.inner_text() or "").strip()
            except Exception:  # noqa: BLE001
                text = ""
            if guards.is_forbidden(text):
                continue
            button.first.scroll_into_view_if_needed()
            pause(page, 300, 500)
            try:
                button.first.click(timeout=5000)
            except Exception:  # noqa: BLE001
                js_click(button.first)
            clicked = True
            break
        if not clicked:
            report_issues(page, "save")
            return False
        step_deadline = time.time() + 45
        while time.time() < step_deadline:
            pause(page, 1200, 1600)
            if page.url != before:
                return True
            stop_on_limit(page, "save")
        issues = report_issues(page, "save")
        print(
            f"  save: the step did not move on, try {attempt + 2}" + ("" if issues else " (no error text on page)"),
            flush=True,
        )
        wait_for_processing(page, timeout=timeout, label="save")
        dismiss_notice(page)
        stop_on_limit(page, "save")
        tick_affirmations(page)
        pause(page, 1500, 2500)
    return False


def make_window_big(page) -> None:
    """The print previewer refuses a window below 1200 by 600."""
    try:
        width, height = page.evaluate("() => [window.innerWidth, window.innerHeight]")
    except Exception:  # noqa: BLE001
        return
    if width >= 1200 and height >= 600:
        return
    try:
        session = page.context.new_cdp_session(page)
        window = session.send("Browser.getWindowForTarget")
        session.send(
            "Browser.setWindowBounds",
            {"windowId": window["windowId"], "bounds": {"width": 1500, "height": 950}},
        )
        print("  window: enlarged for the previewer")
    except Exception as error:  # noqa: BLE001
        print("  window: could not enlarge:", error)


def _expanded_distribution_state(page) -> dict:
    """Read the Expanded Distribution header box and the marketplace boxes."""
    return page.evaluate(
        """() => {
          const boxes = Array.from(document.querySelectorAll("input[type=checkbox], [role=checkbox]"));
          const name = (box) => {
            const label = box.closest("label");
            return ((box.getAttribute("aria-label") || "") + " " +
              ((label && label.innerText) || "")).toLowerCase();
          };
          const on = (box) => box.type === "checkbox" ? box.checked : box.getAttribute("aria-checked") === "true";
          const expanded = boxes.filter(box => name(box).includes("expanded distribution"));
          const top = expanded.find(box => name(box).includes("all marketplaces"));
          const rows = expanded.filter(box => box !== top && name(box).includes(" for "));
          return {
            found: expanded.length > 0,
            has_top: Boolean(top),
            top: top ? on(top) : false,
            disabled: top ? (top.getAttribute("aria-disabled") === "true" || top.disabled === true) : false,
            ticked: rows.filter(on).length,
            total: rows.length,
          };
        }"""
    )


def enable_expanded_distribution(page) -> str:
    """Tick the pricing header box that enrolls every marketplace.

    The box is a role=checkbox with aria-label "Enroll all marketplaces in
    Expanded Distribution program"; its visible label sits outside the label.
    One click ticks every marketplace box below it. Only the paperback
    pricing page has this box; hardcover and eBook pages do not.
    """
    state = _expanded_distribution_state(page)
    if not state["found"]:
        return "no box on this page"
    if not state["has_top"]:
        return "no top box"
    if state["top"]:
        return f"already on ({state['ticked']} of {state['total']} marketplaces)" if state["total"] else "already on"
    if state["disabled"]:
        return "box is disabled"
    page.evaluate(
        """() => {
          const boxes = Array.from(document.querySelectorAll("input[type=checkbox], [role=checkbox]"));
          const name = (box) => {
            const label = box.closest("label");
            return ((box.getAttribute("aria-label") || "") + " " +
              ((label && label.innerText) || "")).toLowerCase();
          };
          const top = boxes.find(box => name(box).includes("all marketplaces") && name(box).includes("expanded distribution"));
          if (top) top.click();
        }"""
    )
    pause(page, 900, 1300)
    state = _expanded_distribution_state(page)
    if not state["top"]:
        return "box did not stay ticked"
    if state["total"]:
        return f"on ({state['ticked']} of {state['total']} marketplaces)"
    return "on"


def fill_print_pricing(page, entry: dict, locale: dict, edition: str) -> None:
    """Fill the print Rights & Pricing page: worldwide, one list price."""
    worldwide = page.locator("#worldwide-rights")
    if worldwide.count():
        pick_radio(page, "#worldwide-rights")
        pause(page, 900, 1300)
        print("  pricing: all territories")

    currency = (locale.get("currency") or "USD").lower()
    price = str((entry.get("prices") or {}).get(edition) or "")
    if not price:
        print(f"  pricing: no {edition} price in publish.json")
        return
    box = page.locator(f"#price-input-{currency}").first
    type_into(page, box, price)
    print(f"  pricing: {currency.upper()} {price}")

    if entry.get("expanded_distribution"):
        print(f"  pricing: expanded distribution {enable_expanded_distribution(page)}")
        pause(page, 1000, 1400)
    else:
        print(f"  pricing: expanded distribution off for {edition}")
    save_draft(page)


def run_edition(
    page,
    entry: dict,
    lang: str,
    edition: str,
    bundle: str,
    bundle_dir: Path,
    state,
    loaded,
    store: dict | None,
    series: bool = True,
    create_series: bool = False,
    create: bool = False,
) -> str:
    """Fill one edition and stop on the page with the Publish button."""
    locale = locale_for(loaded, lang)
    mode = "ebook" if edition == "ebook" else "print"
    if mode == "print":
        make_window_big(page)

    title_id = open_title(page, state, bundle, lang, edition, entry, create)
    if not title_id or "details" not in page.url:
        print("  the Details page did not open")
        return "stopped"

    fill_details(page, entry, locale, lang, mode)
    fill_categories(page, entry.get("categories") or [], lang, mode, loaded, store)
    if not series:
        print("  series: skipped by request")
    else:
        series_result = attach_series(page, entry, locale, create_series)
        if series_result not in ("attached", "skipped"):
            return series_result

    if not next_step(page):
        print("  no Save and Continue on the Details page")
        return "stopped"
    match = re.search(r"/title-setup/kindle/([A-Z0-9]{6,})/", page.url)
    if match:
        state.remember(bundle, lang, "ebook", match.group(1))
    if mode == "print":
        # KDP first saves the details URL and then moves to /print-setup/.../content.
        wait_for_url(page, "/content", 60)
        match = re.search(r"/(?:print-setup|title-setup)/[a-z]+/([A-Z0-9]{6,})/", page.url)
        if match:
            state.remember(bundle, lang, edition, match.group(1))
        if "content" not in page.url:
            print(f"  expected the Content page, got {page.url}")
            return "stopped"
        if not fill_print_content(page, entry, bundle_dir, edition):
            print("  the previewer did not clear the print files; fix the error and run again")
            return "stopped"
        if not next_step(page):
            print("  the Content page did not accept Save and Continue")
            return "stopped"
        wait_for_url(page, "/pricing", 60)
        if "pricing" not in page.url:
            print(f"  expected the Pricing page, got {page.url}")
            return "stopped"
        fill_print_pricing(page, entry, locale, edition)
        pause(page, 1500, 2500)
        label = "Publish Your Hardcover Book" if edition == "hardcover" else "Publish Your Paperback Book"
        if page.get_by_role("button", name=label).count():
            print("  STOP: the Publish button is next. Review the page and publish.")
            state.remember(bundle, lang, edition, "")
            return "final"
        print("  the Publish button is not on this page; stopping for a check")
        return "stopped"

    if "content" not in page.url:
        print(f"  expected the Content page, got {page.url}")
        return "stopped"

    upload_ebook(page, entry, bundle_dir)
    fill_publisher(page, entry)
    tick_affirmations(page)
    if not content_answers_ok(page, entry):
        print("  content: the answers did not take; applying them again")
        answer_ai(page, entry)
        answer_drm(page, entry)
        answer_accessibility(page, entry)
        tick_affirmations(page)
    if not next_step(page):
        print("  the Content page did not accept Save and Continue")
        return "stopped"
    wait_for_url(page, "/pricing", 60)
    if "pricing" not in page.url:
        print(f"  expected the Pricing page, got {page.url}")
        return "stopped"

    fill_pricing(page, entry, locale)
    pause(page, 1500, 2500)
    if page.get_by_role("button", name="Publish Your Kindle eBook").count() or page.get_by_role(
        "button", name="Submit for Pre-order"
    ).count():
        print("  STOP: the Publish button is next. Review the page and publish.")
        state.remember(bundle, lang, edition, "")
        return "final"
    print("  the Publish button is not on this page; stopping for a check")
    return "stopped"


def pick_amazon_page(context):
    """Find the Amazon tab, including a tab that redirected to the sign-in page."""
    pages = []
    for item in context.pages:
        try:
            if not item.is_closed():
                pages.append(item)
        except Exception:  # noqa: BLE001
            continue
    def url_of(page) -> str:
        try:
            return (page.url or "").lower()
        except Exception:  # noqa: BLE001
            return ""

    for page in pages:
        if "kdp.amazon.com" in url_of(page) and not login.is_login_page(page):
            return page
    for page in pages:
        if "amazon.com" in url_of(page) and not login.is_login_page(page):
            return page
    for page in pages:
        url = url_of(page)
        if "kdp.amazon.com" in url or "amazon.com" in url:
            return page
    return None


def pick_page(context):
    """Return the Amazon tab, or open the bookshelf in a new tab."""
    page = pick_amazon_page(context)
    if page is not None:
        return page
    page = context.new_page()
    page.goto(f"{KDP}/en_US/bookshelf", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(2000)
    return page
