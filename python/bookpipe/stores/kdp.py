"""Amazon KDP form flow: fill fields, upload files, stop before Publish.

Each book has one entry on the bookshelf per language. The eBook is created
once; the paperback and hardcover are added inside that same entry. A print
run opens the format that is already there, or clicks + Create paperback or
+ Create hardcover in the entry. It never starts a second title for a format.
A genuinely new eBook needs `allowCreateNew` in the config or `--create` on
the command line; without either, a title that is not on the bookshelf stops
the run. It never makes a second bookshelf entry.
"""

from __future__ import annotations

import random
import re
import time
from pathlib import Path

from ..errors import StoreError
from . import categories as category_tables
from . import guards, login, web
from .locales import locale_for

KDP = "https://kdp.amazon.com"
CREATE_LABEL = {"ebook": "Create eBook", "paperback": "Create paperback", "hardcover": "Create hardcover"}
PAPER_RADIO = {
    "white": "#ink-paper-BW_WHITE",
    "cream": "#ink-paper-BW_CREAM",
    "groundwood": "#ink-paper-BW_GROUNDWOOD",
}
FIELDS = {
    "ebook": {
        "language": "#data-language-native",
        "title": "#data-title",
        "subtitle": "#data-subtitle",
        "first": "#data-primary-author-first-name",
        "last": "#data-primary-author-last-name",
        "adult": "input[name='data[is_adult_content]-radio'][value='false']",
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
        "adult": "input[name='data[print_book][is_adult_content]-radio'][value='false']",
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
  el.value = value;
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


def pause(page, low: int = 350, high: int = 900) -> None:
    page.wait_for_timeout(random.randint(low, high))


def body_text(page) -> str:
    try:
        return page.locator("body").inner_text(timeout=8000)
    except Exception:  # noqa: BLE001
        return ""


def paragraphs(text: str) -> str:
    return web.paragraphs(text)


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


def tick_affirmations(page) -> int:
    """Tick the 'my answers are accurate' boxes the questionnaires add."""
    for _ in range(6):
        boxes = page.locator("[role=checkbox]")
        for index in range(boxes.count()):
            item = boxes.nth(index)
            if "confirm that my answers are accurate" not in (item.inner_text() or "").casefold():
                continue
            if item.get_attribute("aria-checked") == "true":
                return 1
            item.click()
            pause(page, 700, 1200)
            print("  content: affirmation ticked")
            return 1
        pause(page, 1200, 1600)
    return 0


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
    # The print form's language values are lower case (english, dutch).
    set_select(page, fields["language"], language if mode == "ebook" else language.lower())
    pause(page, 700, 1100)
    set_text(page, fields["title"], entry["title"])
    if entry.get("subtitle"):
        set_text(page, fields["subtitle"], entry["subtitle"])
    author = entry["author"].split()
    set_text(page, fields["first"], " ".join(author[:-1]))
    set_text(page, fields["last"], author[-1])

    page.locator("#non-public-domain").click()
    pause(page)
    page.locator(fields["adult"]).click()
    pause(page)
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
    if mode != "ebook" and age:
        # The print form refuses a minimum without a maximum. There is no
        # maximum, so print editions carry no reading age at all.
        print("  details: no reading age on print (it needs both ends)")
    elif age.get("min"):
        set_select(page, fields["age_min"], str(age["min"]))
        pause(page, 400, 800)
        print(f"  details: minimum reading age {age['min']}")
    if mode == "ebook" and age.get("max"):
        set_select(page, fields["age_max"], str(age["max"]))
        pause(page, 500, 900)
        print(f"  details: maximum reading age {age['max']}")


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
    modal = page.locator(".a-popover-modal:visible").filter(has_text="category placements")
    if modal.count() == 0:
        page.locator("#categories-modal-button").first.scroll_into_view_if_needed()
        pause(page, 300, 600)
        page.locator("#categories-modal-button").first.click()
        pause(page, 1500, 2200)
        modal = page.locator(".a-popover-modal:visible").filter(has_text="category placements")
    counter = page.evaluate(COUNT_CATEGORIES)
    if counter.startswith("3 "):
        modal.get_by_role("button", name="Cancel").first.click()
        print("  categories: already 3 of 3, left as is")
        return 3
    reset = modal.get_by_text("Reset", exact=True)
    if reset.count():
        reset.first.click()
        pause(page, 700, 1100)

    for index, path in enumerate(paths):
        menus, leaf = path[:-1], path[-1]
        if index:
            modal.get_by_role("button", name="Add another category").first.click()
            pause(page, 800, 1300)
        for menu in menus:
            if not choose_menu(page, modal, menu):
                print(f"  categories: no menu {menu!r} for {' > '.join(path)}")
                break
            pause(page, 900, 1300)
        label = modal.locator("label:visible").filter(has_text=re.compile(rf"^{re.escape(leaf)}$")).last
        if label.count() == 0:
            print(f"  categories: no leaf {leaf!r} under {' > '.join(menus)}")
            continue
        label.click(timeout=3000)
        pause(page, 500, 900)
        print(f"  categories: {' > '.join(path)}")

    print("  categories:", page.evaluate(COUNT_CATEGORIES))
    modal.get_by_role("button", name="Save categories").first.click()
    pause(page, 1500, 2200)
    return len(paths)


def choose_menu(page, modal, label: str) -> bool:
    """Choose one entry in the next open category menu of the dialog."""
    deadline = time.time() + 12
    while time.time() < deadline:
        dropdowns = modal.locator(".a-button-dropdown")
        target = None
        for index in range(dropdowns.count()):
            text = (dropdowns.nth(index).inner_text() or "").strip()
            if text.startswith("Select one"):
                target = dropdowns.nth(index)
        if target is not None:
            target.click()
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


def series_dialog(page):
    """The open series dialog, waited for. None when it does not show."""
    deadline = time.time() + 12
    while time.time() < deadline:
        for modal in page.locator(".a-popover-modal").all():
            try:
                if not modal.is_visible():
                    continue
                text = modal.inner_text() or ""
            except Exception:  # noqa: BLE001
                continue
            if "series" in text.casefold() and "unsaved changes" not in text.casefold():
                return modal
        pause(page, 600, 900)
    return None


def pick_existing_series(page, dialog, title: str, number: str) -> str:
    """Search the account's series, pick this one and set its volume number."""
    select = dialog.get_by_role("button", name="Select series")
    if not select.count():
        return "skipped"
    select.first.click()
    pause(page, 1200, 1800)
    dialog = series_dialog(page) or dialog

    search = dialog.locator("input[name='series-search-input']")
    if search.count():
        search.first.fill(title)
        pause(page, 500, 800)
        submit = dialog.get_by_role("button", name="Search")
        if submit.count():
            submit.first.click()
        pause(page, 1800, 2400)

    results = dialog.locator("button[data-testid^='series-search-result']")
    picked = False
    for index in range(results.count()):
        item = results.nth(index)
        if title.casefold() in (item.inner_text() or "").casefold():
            item.click()
            picked = True
            break
    if not picked:
        print(f"  series: '{title}' is not in the picker yet")
        for name in ("Back", "Cancel"):
            button = dialog.get_by_role("button", name=name)
            if button.count():
                button.first.click()
                break
        return "skipped"
    pause(page, 1800, 2400)

    dialog = series_dialog(page) or dialog
    number_box = None
    for css in (
        "input[name*='series'][name*='number']",
        "input[id*='series'][id*='number']",
        "input[name*='volume']",
        "input[name*='number']",
    ):
        locator = dialog.locator(css)
        if locator.count() and locator.first.is_visible():
            number_box = locator.first
            break
    if number_box is not None and number:
        number_box.fill(number)
        pause(page, 500, 900)
        print(f"  series: book number {number}")

    for name in ("Add", "Save", "Done", "Continue"):
        button = dialog.get_by_role("button", name=name, exact=True)
        if button.count() and button.first.is_visible():
            button.first.click()
            pause(page, 1500, 2200)
            break

    block = series_block(page)
    if title.casefold() in block.casefold():
        print(f"  series: attached to {title}")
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
    """Choose a radio button, even when its helper bubble blocks the click."""
    box = page.locator(css)
    if box.count() == 0:
        return False
    try:
        box.first.check(force=True, timeout=4000)
    except Exception:  # noqa: BLE001
        box.first.evaluate("el => el.click()")
    return True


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


def upload_file(page, locator, path: Path, marker: str, label: str) -> None:
    """Upload one file unless the page already shows that file."""
    if not path.is_file():
        print(f"  content: no {label} at {path}")
        return
    if marker in body_text(page):
        print(f"  content: {label} already there")
        return
    locator.set_input_files(str(path))
    print(f"  content: {label} {path.name}")
    for _ in range(40):
        pause(page, 1500, 2500)
        if marker in body_text(page):
            return
    print(f"  content: {label} is still uploading; check the page")


def answer_ai_no(page) -> None:
    """Answer the AI question with No and confirm the answers when asked."""
    ai = page.locator("input[name='has-ai-content'][value='no']")
    if ai.count():
        pick_radio(page, "input[name='has-ai-content'][value='no']")
        pause(page, 600, 900)
        print("  content: AI content answered no")
    state = page.evaluate(
        """() => {
          const label = Array.from(document.querySelectorAll("label"))
            .find(l => (l.innerText || "").includes("confirm that my answers are accurate"));
          if (!label) return "no confirmation prompt";
          const box = label.querySelector("[role=checkbox]");
          if (!box) return "no confirmation box";
          if (box.getAttribute("aria-checked") === "true") return "already confirmed";
          box.click();
          return "confirmed";
        }"""
    )
    print("  content: AI answers", state)
    pause(page, 600, 900)


def approve_previewer(page) -> None:
    """Open the print previewer, approve the file, and come back."""
    preview = page.get_by_role("button", name="Launch Previewer")
    if "Please preview and approve" not in body_text(page):
        return
    if not (preview.count() and preview.first.is_enabled()):
        return
    js_click(preview.first)
    pause(page, 3000, 4000)
    warn = page.get_by_role("button", name="Continue", exact=True)
    if page.locator("[role=dialog]").filter(has_text="too small").count() and warn.count():
        js_click(warn.first)
        pause(page, 3000, 4000)
    print("  content: previewer opened; waiting for its Approve button")
    context = page.context
    preview_page = None
    for step in range(180):
        candidates = [item for item in context.pages if "print-preview" in item.url]
        if candidates:
            preview_page = candidates[0]
            break
        if step and step % 20 == 0:
            print(f"  content: still waiting for the previewer ({step * 5 // 60 + 1} min)")
        pause(page, 4000, 5000)
    if preview_page is None:
        print("  content: the previewer page did not open; check it")
        return
    approve = preview_page.locator("span.a-button-primary input.a-button-input").first
    for step in range(180):
        if step and step % 20 == 0:
            print(f"  content: previewer is still preparing ({step * 4 // 60 + 1} min)")
        text = ""
        try:
            text = preview_page.locator("body").inner_text()
        except Exception:  # noqa: BLE001
            pass
        if "Approve" in text and approve.count() and approve.is_enabled():
            approve.evaluate("el => el.click()")
            print("  content: previewer approved")
            pause(page, 4000, 5000)
            break
        preview_page.wait_for_timeout(4000)
    else:
        print("  content: the previewer did not offer Approve; check it")
    for _ in range(20):
        if "print-setup" in page.url:
            break
        pause(page, 2000, 3000)


def type_into(page, box, value: str) -> None:
    """Type a price and leave the field, so the page recalculates."""
    box.scroll_into_view_if_needed()
    pause(page, 400, 700)
    box.click()
    box.fill("")
    box.type(value, delay=120)
    page.keyboard.press("Tab")
    pause(page, 1500, 2200)


def fill_print_content(page, entry: dict, bundle_dir: Path, edition: str) -> None:
    """Fill the print Content page: ISBN, print options, files, previewer."""
    print_block = entry.get("print") or {}
    files = entry.get("files") or {}

    assign_isbn(page, entry, edition)

    key = "paper_kdp" if edition == "paperback" else "paper_hardcover"
    fallback = "cream" if edition == "paperback" else "white"
    wanted = str(print_block.get(key) or print_block.get("paper") or fallback).casefold()
    if edition == "hardcover" and "groundwood" in wanted:
        print("  content: KDP has no groundwood hardcover; using cream")
        wanted = "cream"
    css = next((value for name, value in PAPER_RADIO.items() if name in wanted), "")
    if not (css and pick_radio(page, css)):
        print(f"  content: {wanted} paper is not offered here; using cream")
        css = PAPER_RADIO["cream"]
        pick_radio(page, css)
    pause(page, 800, 1200)
    print("  content: black and white on", print_block.get(key) or "Cream")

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
        choice = page.get_by_text("Upload a cover you already have", exact=False)
        if choice.count():
            choice.first.evaluate("el => el.click()")
            pause(page, 700, 1100)
        upload_file(page, page.locator("input[type=file]").last, cover, f'Cover "{cover.name}" uploaded', "cover")

    answer_ai_no(page)
    approve_previewer(page)


def upload_ebook(page, entry: dict, bundle_dir: Path) -> None:
    """Upload the EPUB and the cover and answer the two questions."""
    files = entry.get("files") or {}
    epub = bundle_dir / files.get("epub", "")
    cover = bundle_dir / files.get("cover_jpg", "")
    text = body_text(page)
    if "uploaded successfully" in text and "Processing your file" not in text:
        print("  content: the manuscript is already uploaded")
    elif epub.is_file():
        page.locator("#data-assets-interior-file-upload-AjaxInput").set_input_files(str(epub))
        deadline = time.time() + 180
        while time.time() < deadline:
            pause(page, 2500, 3000)
            text = body_text(page)
            if "uploaded successfully" in text and "Processing your file" not in text:
                print(f"  content: manuscript {epub.name} processed")
                break
        else:
            print("  content: the manuscript is still processing; check the page")
    else:
        print(f"  content: no EPUB at {epub}")

    if "Cover uploaded successfully" in body_text(page):
        print("  content: the cover is already uploaded")
    elif cover.is_file():
        page.locator("#data-assets-cover-file-upload-AjaxInput").set_input_files(str(cover))
        for _ in range(30):
            pause(page, 2000, 2500)
            if "Cover uploaded successfully" in body_text(page):
                print(f"  content: cover {cover.name} uploaded")
                break

    deadline = time.time() + 20
    while time.time() < deadline and page.locator(".ditto-questionnaire").count() == 0:
        pause(page, 900, 1300)
    no_row = page.locator(".ditto-questionnaire div[role=radio]").filter(has_text="No").last
    if no_row.count():
        if no_row.get_attribute("aria-checked") != "true":
            no_row.locator("a.a-accordion-row").first.click()
            pause(page, 1200, 1800)
        if no_row.get_attribute("aria-checked") == "true":
            print("  content: AI question answered No")
        else:
            print("  content: the AI question did not take the answer")

    drm = page.locator("input[name='data[is_drm]-radio'][value='false']")
    if drm.count() and not drm.first.is_checked():
        drm.first.click()
        pause(page, 1000, 1500)
        print("  content: DRM off (the book is also sold on other stores)")
    consent = page.locator("#data-non-drm-download-consent")
    if consent.count() and not consent.first.is_checked():
        page.evaluate("document.querySelector('#data-non-drm-download-consent').click()")
        pause(page, 700, 1100)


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


def fill_release_date(page, entry: dict) -> None:
    """Set a planned release date when the pricing form offers one."""
    value = str(entry.get("release_date") or "")
    if not value:
        return
    selectors = (
        "#data-release-date", "input[name*='releaseDate']", "input[id*='release-date']",
        "input[name*='release_date']", "input[name*='release-date']", "input[type='date']",
    )
    for selector in selectors:
        box = page.locator(selector).first
        if box.count() and box.is_visible():
            box.fill(value)
            box.dispatch_event("input")
            box.dispatch_event("change")
            pause(page, 400, 800)
            print("  pricing: release date", value)
            return
    print("  pricing: no release date field on this page")


def fill_pricing(page, entry: dict, locale: dict) -> None:
    """Set the 70% royalty and then the price for the home market."""
    market = locale.get("marketplace") or ""
    price = str((entry.get("prices") or {}).get("ebook") or "")
    radio = page.locator("input[name='data[digital][royalty_rate]-radio'][value='70_PERCENT']")
    if radio.count() and not radio.first.is_checked():
        radio.first.click(force=True)
        pause(page, 1500, 2200)
    print("  pricing: 70% royalty", "on" if radio.count() and radio.first.is_checked() else "not set")

    css = f"input[name='data[digital][channels][amazon][{market}][price_vat_inclusive]']"
    box = page.locator(css).first
    deadline = time.time() + 20
    while time.time() < deadline and not box.count():
        pause(page, 700, 1000)
    if price and box.count():
        type_into(page, box, price)
        print(f"  pricing: {market} {price}")

    select_box = page.locator("#data-is-select")
    if select_box.count() and select_box.first.is_checked():
        select_box.first.click()
        print("  pricing: KDP Select was on; turned it off")
    fill_release_date(page, entry)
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


def bookshelf_entry(page, title: str) -> int:
    """The index of the bookshelf row that holds this book, or -1."""
    rows = page.locator("tbody tr")
    for index in range(rows.count()):
        try:
            text = rows.nth(index).inner_text()
        except Exception:  # noqa: BLE001
            continue
        if row_title_matches(text, title):
            return index
    return -1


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
    index = bookshelf_entry(page, entry["title"])
    if index < 0:
        search_bookshelf(page, entry["title"])
        index = bookshelf_entry(page, entry["title"])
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
        return title_id

    rows = page.locator("tbody tr")
    label = {"ebook": "Kindle eBook", "paperback": "Paperback", "hardcover": "Hardcover"}[edition]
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
            title_id = id_from_url(page.url)
            if title_id:
                section = "kindle" if edition == "ebook" else edition
                page.goto(f"{KDP}/en_US/title-setup/{section}/{title_id}/details", wait_until="domcontentloaded")
                pause(page, 2000, 3000)
                print(f"  opened the {edition} of this entry")
                return title_id
            print(f"  could not read the {edition} id from {page.url}")
            return ""
        create_button = row.get_by_text(f"+ Create {edition}", exact=True)
        if not create_button.count():
            create_button = row.get_by_role("button", name=f"+ Create {edition}")
        if create_button.count():
            create_button.first.click()
            deadline = time.time() + 25
            while time.time() < deadline and "title-setup" not in page.url and "print-setup" not in page.url:
                pause(page, 900, 1300)
            title_id = id_from_url(page.url)
            if "details" not in page.url:
                print(f"  the new {edition} form did not open; check the tab")
            print(f"  started a new {edition} inside the entry")
            return title_id or "new"
        print(f"  the entry has no {edition} control")
        return ""
    print(f"  the entry has no {label} row")
    return ""


def next_step(page) -> bool:
    """Click Save and Continue and wait for the next step of the form."""
    before = page.url
    buttons = (
        page.locator("#save-and-continue-announce"),
        page.locator("[data-testid='save-and-continue-button']"),
        page.get_by_role("button", name="Save and Continue"),
    )
    deadline = time.time() + 20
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
                button.first.click(timeout=4000)
            except Exception:  # noqa: BLE001
                js_click(button.first)
            clicked = True
            break
        if not clicked:
            return False
        for _ in range(10):
            pause(page, 1200, 1600)
            if page.url != before:
                return True
        print(f"  save: the step did not move on, try {attempt + 2}")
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


def enable_expanded_distribution(page) -> None:
    """Tick the expanded distribution box when the page offers it."""
    state = page.evaluate(
        """() => {
          const boxes = Array.from(document.querySelectorAll("input[type=checkbox], [role=checkbox]"));
          for (const box of boxes) {
            const holder = box.closest("label") || box.parentElement;
            const text = ((holder && holder.innerText) || "").toLowerCase();
            if (!text.includes("expanded distribution")) continue;
            const checked = box.checked !== undefined ? box.checked : box.getAttribute("aria-checked") === "true";
            if (checked) return "already on";
            box.click();
            return "on";
          }
          return (document.body.innerText || "").includes("Expanded Distribution not available")
            ? "not offered here" : "no checkbox found";
        }"""
    )
    print("  pricing: expanded distribution", state)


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

    enable_expanded_distribution(page)
    pause(page, 1000, 1400)
    fill_release_date(page, entry)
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
    elif attach_series(page, entry, locale, create_series) not in ("attached", "skipped"):
        return "series_page"

    if not next_step(page):
        print("  no Save and Continue on the Details page")
        return "stopped"
    match = re.search(r"/title-setup/kindle/([A-Z0-9]{6,})/", page.url)
    if match:
        state.remember(bundle, lang, "ebook", match.group(1))
    if mode == "print":
        match = re.search(r"/print-setup/[a-z]+/([A-Z0-9]{6,})/", page.url)
        if match:
            state.remember(bundle, lang, edition, match.group(1))
        if "content" not in page.url:
            print(f"  expected the Content page, got {page.url}")
            return "stopped"
        fill_print_content(page, entry, bundle_dir, edition)
        if not next_step(page):
            print("  the Content page did not accept Save and Continue")
            return "stopped"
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
    if not next_step(page):
        print("  the Content page did not accept Save and Continue")
        return "stopped"
    if "pricing" not in page.url:
        print(f"  expected the Pricing page, got {page.url}")
        return "stopped"

    fill_pricing(page, entry, locale)
    pause(page, 1500, 2500)
    if page.get_by_role("button", name="Publish Your Kindle eBook").count():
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
