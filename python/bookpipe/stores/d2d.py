"""Draft2Digital form flow: fill fields, upload files, stop before Publish."""

from __future__ import annotations

import re
import time
from pathlib import Path

from ..cover import spec as cover_spec
from ..errors import LoginRequired, StoreError
from . import categories as category_tables
from . import guards, login, web
from .fields import edition_files

D2D_BOOKS = "https://draft2digital.com/book"
D2D_METADATA_LINK = "Edit shared metadata and cover"
COVER_HINTS = ("cover", "book cover", "cover image", "upload cover", "cover design")
EPUB_HINTS = ("manuscript", "epub", "digital book", "book file", "upload your book")
INTERIOR_HINTS = (
    "print interior",
    "manuscript",
    "interior file",
    "upload your manuscript",
    "print book details",
    "print book description",
)
WRAP_HINTS = (
    "wraparound",
    "wrap around",
    "upload custom print",
    "upload a cover",
    "cover you already have",
    "cover image",
    "print cover",
)
INTERIOR_SKIP = ("print book inside", "print book price", "print book approval")


def _fail(message: str) -> None:
    raise StoreError(message)


def old_search_terms(loaded) -> tuple[str, ...]:
    """Terms an older run may have left in the shared metadata."""
    value = ((loaded.project.get("stores") or {}).get("d2d") or {}).get("oldSearchTerms")
    if isinstance(value, list):
        return tuple(str(item) for item in value)
    return ()


def d2d_limit(page) -> str:
    """Return the D2D daily new-title limit message when the page shows it."""
    try:
        text = page.locator("body").inner_text(timeout=4000)
    except Exception:  # noqa: BLE001
        return ""
    lower = text.lower()
    if "reached that limit" not in lower and "daily submission limits" not in lower:
        return ""
    match = re.search(r"submit again on ([0-9]{4}-[0-9]{2}-[0-9]{2}[^.]*)\s*", text, re.I)
    when = " ".join(match.group(1).split()) if match else "the next day"
    if "central" not in when.lower():
        when += " (Central Time)"
    return (
        "Draft2Digital reached its daily limit for new titles. "
        f"Try again on {when}."
    )


def _has_book_form(page) -> bool:
    try:
        fields = page.locator("input#title, input[name='title'], input[name*='title']")
        for index in range(min(fields.count(), 4)):
            if fields.nth(index).is_visible():
                return True
    except Exception:  # noqa: BLE001
        pass
    return False


def _start_ebook_visible(page) -> bool:
    try:
        locator = page.locator("button#start-ebook-button")
        return bool(locator.count() and locator.nth(0).is_visible())
    except Exception:  # noqa: BLE001
        return False


def _visible_any(page, selectors: list[str]) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector)
            for index in range(min(locator.count(), 6)):
                if locator.nth(index).is_visible():
                    return True
        except Exception:  # noqa: BLE001
            continue
    return False


def _option_selected(page, selectors: list[str]) -> bool:
    for selector in selectors:
        try:
            locator = page.locator(selector)
            for index in range(min(locator.count(), 6)):
                item = locator.nth(index)
                if item.is_visible() and _radio_checked(item):
                    return True
        except Exception:  # noqa: BLE001
            continue
    return False


def _combo_shows(page, selectors: list[str], label: str) -> bool:
    wanted = " ".join(str(label or "").split()).casefold()
    if not wanted:
        return False
    for selector in selectors:
        try:
            locator = page.locator(selector)
            if locator.count() == 0:
                continue
            root = locator.nth(0)
            if not root.is_visible():
                continue
            raw = root.inner_text() or root.get_attribute("value") or ""
            shown = " ".join(str(raw).split()).casefold()
            if shown and (shown == wanted or wanted in shown):
                return True
        except Exception:  # noqa: BLE001
            continue
    return False


def _cover_file_uploaded(page, selectors: dict) -> bool:
    keys = selectors.get("cover_file_name") or ["#upload-front-cover-fileName"]
    for selector in keys:
        try:
            locator = page.locator(selector)
            if locator.count() == 0:
                continue
            item = locator.nth(0)
            if not item.is_visible():
                continue
            raw = item.inner_text() or item.get_attribute("value") or ""
            if str(raw).strip():
                return True
        except Exception:  # noqa: BLE001
            continue
    return False


def _server_error_text(page) -> str:
    try:
        body = page.locator("body")
        text = body.nth(0).inner_text() if body.count() else ""
    except Exception:  # noqa: BLE001
        text = ""
    if not text:
        text = web.page_text(page)
    lower = str(text).lower()
    for hint in (
        "bad gateway", "502 bad gateway", "503 service unavailable", "504 gateway",
        "500 internal server error", "internal server error", "server error", "service unavailable",
    ):
        if hint in lower:
            return hint
    return ""


def _d2d_validation_text(page) -> str:
    messages: list[str] = []

    def add(value) -> None:
        text = " ".join(str(value or "").split())
        if text and text.casefold() not in [item.casefold() for item in messages]:
            messages.append(text)

    for selector in (
        "[role=alert]", "[aria-live=assertive]", "[aria-live=polite]", ".error", ".error-message",
        ".field-error", ".invalid", "[class*='error']",
    ):
        try:
            locator = page.locator(selector)
            for index in range(min(locator.count(), 8)):
                item = locator.nth(index)
                if item.is_visible():
                    add(item.inner_text())
        except Exception:  # noqa: BLE001
            continue
    try:
        body = page.locator("body")
        body_text = body.nth(0).inner_text() if body.count() else ""
    except Exception:  # noqa: BLE001
        body_text = ""
    if not body_text:
        body_text = web.page_text(page)
    keywords = (
        "required", "invalid", "must", "please", "cannot", "can't", "can not", "needs to",
        "select a", "choose a", "complete",
    )
    for line in str(body_text).splitlines():
        clean = " ".join(line.split())
        if not clean or len(clean) > 260:
            continue
        lower = clean.casefold()
        if any(keyword in lower for keyword in keywords) and clean not in messages:
            messages.append(clean)
    return "; ".join(messages[:3])


def _bookshelf_ready(page) -> bool:
    try:
        links = page.locator("a.viewbook-link")
        for index in range(min(links.count(), 60)):
            if links.nth(index).is_visible():
                return True
    except Exception:  # noqa: BLE001
        pass
    create_selectors = (
        "a:has-text('ADD NEW BOOK')", "button:has-text('ADD NEW BOOK')",
        "a:has-text('Add New Book')", "button:has-text('Add New Book')",
        "a:has-text('Create New Book')", "button:has-text('Create New Book')",
        "a:has-text('Create')", "button:has-text('Create')",
    )
    return _visible_any(page, create_selectors)


def _go_to_books(page) -> None:
    last_problem = ""
    for attempt in range(3):
        try:
            page.goto(D2D_BOOKS, wait_until="domcontentloaded", timeout=30000)
        except Exception as error:  # noqa: BLE001
            last_problem = f"connection failed: {error}"
            if attempt < 2:
                page.wait_for_timeout(1500 * (attempt + 1))
                continue
            _fail(f"D2D server error: could not reach the bookshelf ({last_problem}). Run again in a moment.")
        page.wait_for_timeout(1500)
        if login.is_login_page(page):
            raise LoginRequired("Draft2Digital is not logged in.")
        server = _server_error_text(page)
        if server:
            last_problem = f"server error: {server}"
            if attempt < 2:
                page.wait_for_timeout(1500 * (attempt + 1))
                continue
            _fail("D2D server error: the bookshelf is temporarily unavailable (Bad Gateway or 5xx). Wait a moment and run again.")
        ready = False
        deadline = time.time() + 8
        while time.time() < deadline:
            if login.is_login_page(page):
                raise LoginRequired("Draft2Digital is not logged in.")
            server = _server_error_text(page)
            if server:
                last_problem = f"server error: {server}"
                break
            if _bookshelf_ready(page):
                ready = True
                break
            page.wait_for_timeout(500)
        if server:
            if attempt < 2:
                page.wait_for_timeout(1500 * (attempt + 1))
                continue
            _fail("D2D server error: the bookshelf is temporarily unavailable (Bad Gateway or 5xx). Wait a moment and run again.")
        if ready:
            return
        last_problem = "the bookshelf did not show books or the create button"
        if attempt < 2:
            page.wait_for_timeout(1500 * (attempt + 1))
            continue
    _fail(f"D2D server error: could not load the bookshelf ({last_problem}). Run again in a moment.")


def ensure_login(page, platform: str = "d2d") -> None:
    """Stop the run at the first sign of a login page.

    A page that is already inside the store keeps its open form: going back
    to the bookshelf would make D2D create a second draft.
    """
    page.bring_to_front()
    if login.is_login_page(page):
        raise LoginRequired("Draft2Digital is not logged in.")
    if platform == "d2d" and "/book/" in page.url:
        return
    _go_to_books(page)


def _same_text(text: str, title: str) -> bool:
    """True when this page text holds the book title (curly quotes ignored)."""
    def clean(value: str) -> str:
        for curly, straight in (("\u2019", "'"), ("\u2018", "'"), ("\u201c", '"'), ("\u201d", '"')):
            value = value.replace(curly, straight)
        return " ".join(value.casefold().split())

    return not title or clean(title) in clean(text)


def _click_book(page, title: str) -> bool:
    """Open one book from the bookshelf by its title."""
    if not title:
        return False
    deadline = time.time() + 15
    while time.time() < deadline:
        try:
            links = page.locator("a.viewbook-link")
            count = links.count()
            for index in range(min(count, 60)):
                link = links.nth(index)
                if link.is_visible() and _same_text(link.inner_text() or "", title):
                    link.click()
                    page.wait_for_timeout(2000)
                    return True
            if count:
                break
        except Exception:  # noqa: BLE001
            pass
        page.wait_for_timeout(700)
    try:
        links = page.get_by_role("link", name=re.compile(re.escape(title), re.I))
        for index in range(min(links.count(), 6)):
            item = links.nth(index)
            if item.is_visible():
                item.click()
                page.wait_for_timeout(1800)
                return True
    except Exception:  # noqa: BLE001
        pass
    return web.click_text(page, title)


def _goto(page, url: str) -> None:
    page.goto(url, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(1500)
    if login.is_login_page(page):
        raise LoginRequired("Draft2Digital signed out during the run.")


def _print_details_url(page) -> str:
    """Find the print edition details URL from the dashboard or open page."""
    for selector in ("a[href*='/book/p/'][href*='/details']", "a[href*='/book/p/']"):
        try:
            links = page.locator(selector)
            for index in range(min(links.count(), 10)):
                href = links.nth(index).get_attribute("href") or ""
                match = re.search(r"/book/p/(\d+)", href)
                if match:
                    return f"https://draft2digital.com/book/p/{match.group(1)}/details"
        except Exception:  # noqa: BLE001
            continue
    match = re.search(r"/book/p/(\d+)", page.url or "")
    if match:
        return f"https://draft2digital.com/book/p/{match.group(1)}/details"
    return ""


def _open_book_dashboard(page, title: str) -> str:
    """Return the numeric D2D book id for this title, opening it if needed."""
    text = web.page_text(page)
    url = page.url or ""
    direct = re.match(r"^https://draft2digital\.com/book/(\d+)(?:#[\w-]+)?/?$", url)
    if direct and _same_text(text, title):
        return direct.group(1)
    edition = re.search(r"/book/(?:e|p|m)/(\d+)", url)
    if edition and _same_text(text, title):
        return edition.group(1)
    if "/book/" in url and not url.rstrip("/").endswith("/book") and _same_text(text, title):
        match = re.search(r"/book/(?:e/|p/|m/)?(\d+)", url)
        if match:
            return match.group(1)
    _go_to_books(page)
    if not _click_book(page, title):
        _fail(
            f"Could not find the D2D book '{title}'. Open it once by hand, then run again."
        )
    match = re.search(r"/book/(?:e/|p/|m/)?(\d+)", page.url or "")
    if not match:
        _fail(
            f"Could not open the D2D dashboard for '{title}'. Open it once by hand, then run again."
        )
    return match.group(1)


def choose_edition(
    page,
    context,
    edition: str,
    selectors: dict,
    platform: str = "d2d",
    title: str = "",
    fresh: bool = False,
    book_id: str = "",
):
    """Open the right Draft2Digital page for the edition.

    `fresh` goes back to the bookshelf first. `book_id` opens one known book
    directly, without searching the bookshelf. Existing drafts always resume
    at their first editable page (details), so `--force` updates every step.
    """
    if login.is_login_page(page):
        raise LoginRequired("Draft2Digital signed out during the run.")
    if book_id:
        target = (
            f"https://draft2digital.com/book/{book_id}"
            if edition == "paperback"
            else f"https://draft2digital.com/book/e/{book_id}"
        )
        page.goto(target, wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(1500)
        if login.is_login_page(page):
            raise LoginRequired("Draft2Digital signed out during the run.")
    if fresh:
        _go_to_books(page)

    if edition == "paperback":
        # An already open print step (inside, cover, price, approve) resumes
        # at print details, not at the last step.
        current = re.search(r"/book/p/(\d+)", page.url or "")
        if current and not fresh and _same_text(web.page_text(page), title):
            target = f"https://draft2digital.com/book/p/{current.group(1)}/details"
            if (page.url or "").split("#")[0].rstrip("/") != target:
                _goto(page, target)
            return page

        dashboard_id = _open_book_dashboard(page, title)
        dashboard = f"https://draft2digital.com/book/{dashboard_id}"
        if not re.match(
            rf"^https://draft2digital\.com/book/{dashboard_id}(?:#[\w-]+)?/?$",
            page.url or "",
        ):
            _goto(page, dashboard)
        if "#print" not in (page.url or ""):
            if not (
                web.click_first(page, selectors.get("print_tab") or [])
                or web.click_text(page, "Print Book")
            ):
                _fail(
                    "Could not open the D2D Print Book tab. Open the book by hand, then run again."
                )
            page.wait_for_timeout(1800)
        text = web.page_text(page)
        if "start your print book" in text:
            if not (
                web.click_first(page, selectors.get("start_print") or [])
                or web.click_text(page, "Start Your Print Book")
            ):
                _fail(
                    "Could not start the D2D print book. Open the ebook and its Print Book tab by hand, then run again."
                )
            page.wait_for_timeout(1800)
        details = _print_details_url(page)
        if details:
            if (page.url or "").split("#")[0].rstrip("/") != details:
                _goto(page, details)
            return page
        _fail(
            "Could not find the D2D print book. Open the book and its Print Book tab by hand, then run again."
        )

    # Draft2Digital ebook: use the open form, the open details page, an
    # existing book, or a new ebook. Existing drafts resume on details so a
    # forced run updates every step without making a second draft.
    if _has_book_form(page):
        return page
    existing = re.search(r"/book/e/(\d+)", page.url or "")
    if existing and _same_text(web.page_text(page), title):
        target = f"https://draft2digital.com/book/e/{existing.group(1)}"
        if (page.url or "").split("#")[0].rstrip("/") != target:
            _goto(page, target)
        return page
    dashboard = re.match(
        r"^https://draft2digital\.com/book/(\d+)(?:#[\w-]+)?/?$", page.url or ""
    )
    if dashboard and _same_text(web.page_text(page), title):
        _goto(page, f"https://draft2digital.com/book/e/{dashboard.group(1)}")
        return page
    _go_to_books(page)
    if _click_book(page, title):
        page.wait_for_timeout(1200)
        opened = re.match(
            r"^https://draft2digital\.com/book/(\d+)/?$", (page.url or "").split("#")[0]
        )
        if opened:
            _goto(page, f"https://draft2digital.com/book/e/{opened.group(1)}")
        return page
    web.click_first(page, selectors.get("create") or []) or web.click_text(
        page, "Create New Book"
    ) or web.click_text(page, "Create")
    page.wait_for_timeout(1500)
    limit = d2d_limit(page)
    if limit:
        _fail(limit)
    deadline = time.time() + 15
    while time.time() < deadline and not _has_book_form(page):
        limit = d2d_limit(page)
        if limit:
            _fail(limit)
        clicked = web.click_first(page, selectors.get("ebook") or []) or web.click_text(page, "Ebook")
        if clicked:
            page.wait_for_timeout(1800)
        else:
            page.wait_for_timeout(700)
    if not _has_book_form(page):
        limit = d2d_limit(page)
        if limit:
            _fail(limit)
        _fail(
            "Could not open a D2D ebook form. Open the new ebook form by hand, then run again."
        )
    return page


def _bisac_leaf(page, code: str):
    """The checkbox of one BISAC subject, in the create form or the editor."""
    for selector in (f"#bisac-checkbox-{code}", f'button[data-code="{code}"]'):
        try:
            leaf = page.locator(selector)
            if leaf.count():
                return leaf.first
        except Exception:  # noqa: BLE001
            continue
    return None


def select_d2d_bisac(page, selected: list[dict]) -> int:
    """Pick BISAC subjects in the D2D subject list.

    `selected` comes from the configured category paths. Draft2Digital accepts
    up to five. Read every subject back after the click and stop when one of
    the wanted subjects is still off.
    """
    picked = 0
    wanted: list[str] = []
    for item in selected[:5]:
        code = str(item.get("code") or "")
        literal = str(item.get("literal") or "")
        if not code or code in wanted:
            continue
        wanted.append(code)
        try:
            parts = literal.split(" / ")
            for depth in range(1, len(parts)):
                group = page.locator(f'button[data-literal="{" / ".join(parts[:depth])}"]')
                if group.count() and group.first.get_attribute("aria-expanded") != "true":
                    group.first.click()
                    page.wait_for_timeout(600)
            leaf = _bisac_leaf(page, code)
            if leaf is None:
                print(f"  BISAC: no checkbox found for {literal} ({code})")
                continue
            leaf.scroll_into_view_if_needed()
            if leaf.get_attribute("aria-checked") != "true":
                leaf.click()
                page.wait_for_timeout(600)
            if leaf.get_attribute("aria-checked") == "true":
                picked += 1
            else:
                print(f"  BISAC: could not tick {literal} ({code})")
        except Exception:  # noqa: BLE001
            print(f"  BISAC: failed on {literal} ({code})")
            continue
    if wanted and picked < len(wanted):
        _fail(f"D2D BISAC: only {picked} of {len(wanted)} subjects selected ({', '.join(wanted)})")
    return picked


def save_d2d_metadata(page) -> bool:
    """Press SUBMIT inside the 'Edit Book Metadata' dialog.

    That SUBMIT only stores the shared metadata. The dialog says the changes
    reach the stores only at Publish. It is not the final publish button, and
    this function clicks nothing unless the metadata form itself is open.
    """
    try:
        dialog = page.locator("[role=dialog]").filter(has_text="Edit Book Metadata")
        if dialog.count() == 0:
            return False
        scope = dialog.last
        field = scope.locator("#volumeNumber").first
        if field.count() == 0 or not field.is_visible():
            return False
        submit = scope.get_by_role("button", name=re.compile(r"^SUBMIT$", re.I))
        if submit.count() == 0 or not submit.first.is_visible() or not submit.first.is_enabled():
            return False
        # This exact SUBMIT lives only in the metadata dialog checked above.
        # It stores shared metadata and publishes nothing.
        submit.first.click()
        page.wait_for_timeout(2500)
        return True
    except Exception:  # noqa: BLE001
        return False


def add_search_terms(page, selectors: list[str], value: str) -> int:
    """Type each search term and press Enter."""
    terms = [part.strip() for part in re.split(r"[,;]", value or "") if part.strip()]
    if not terms:
        return 0
    box = None
    for selector in selectors:
        try:
            candidate = page.locator(selector).first
            if candidate.count() and candidate.is_visible():
                box = candidate
                break
        except Exception:  # noqa: BLE001
            continue
    if box is None:
        return 0
    try:
        existing = {
            (item.get_attribute("aria-label") or "Remove ")[len("Remove "):].casefold()
            for item in page.locator("button[aria-label^='Remove ']").all()
        }
    except Exception:  # noqa: BLE001
        existing = set()
    added = 0
    for term in terms:
        if term.casefold() in existing:
            continue
        try:
            box.fill(term)
            box.press("Enter")
            page.wait_for_timeout(400)
            added += 1
        except Exception:  # noqa: BLE001
            continue
    return added


def remove_search_terms(page, terms: tuple[str, ...]) -> int:
    """Remove old Prioritized Search Terms from the shared metadata dialog."""
    removed = 0
    for term in terms:
        try:
            button = page.locator(f"button[aria-label='Remove {term}']")
            if button.count() and button.first.is_visible():
                button.first.click()
                page.wait_for_timeout(300)
                removed += 1
        except Exception:  # noqa: BLE001
            continue
    return removed


def handle_d2d_create(page, values: dict, selectors: dict, loaded, lang: str, store: dict) -> None:
    """Fill the extra fields on Draft2Digital's Create New Ebook page.

    D2D uses radio tiles and custom comboboxes here, so the generic field loop
    cannot reach them. A new book will not start without a cover choice,
    audience, age range and language. A resumed page may already hold valid
    choices, so every fixed control is checked before it is clicked again.
    """
    if not _start_ebook_visible(page):
        return
    cover_selectors = selectors.get("cover_art_own") or []
    if not _option_selected(page, cover_selectors) and not _cover_file_uploaded(page, selectors):
        if not web.click_first(page, cover_selectors):
            _fail("D2D create form: could not choose 'I have front cover art'.")
    audience_selectors = selectors.get("audience_general") or []
    if not _option_selected(page, audience_selectors):
        if not web.click_first(page, audience_selectors):
            _fail("D2D create form: could not choose the general audience option.")
    selected_language = ""
    if values.get("language"):
        language_selectors = selectors.get("language_combo") or []
        if _combo_shows(page, language_selectors, values["language"]):
            selected_language = str(values["language"])
        else:
            language = web.choose_combo(page, language_selectors, values["language"])
            if not language:
                _fail(f"D2D create form: could not choose language {values['language']!r}.")
            selected_language = language
    selected_series = ""
    if values.get("series_title"):
        series_selectors = selectors.get("series_combo") or []
        if not _combo_shows(page, series_selectors, values["series_title"]):
            if not web.choose_combo(page, series_selectors, values["series_title"]):
                _fail(f"D2D create form: could not choose series {values['series_title']!r}.")
            page.wait_for_timeout(500)
        selected_series = str(values["series_title"])
    volume = re.sub(r"^0+(?=\d)", "", values.get("series_number") or "")
    if volume:
        if not web.fill_field(page, selectors.get("volume_number") or [], volume):
            _fail(f"D2D create form: could not fill volume number {volume!r}.")
    added = add_search_terms(page, selectors.get("search_terms") or [], values.get("search_terms") or "")
    selected = category_tables.d2d_bisac(loaded, lang, store, values.get("categories") or [])
    picked = select_d2d_bisac(page, selected)
    selected_age = ""
    if values.get("reading_age"):
        age_selectors = selectors.get("age_range_combo") or []
        deadline = time.time() + 5
        present = _visible_any(page, age_selectors)
        while not present and time.time() < deadline:
            page.wait_for_timeout(400)
            present = _visible_any(page, age_selectors)
        if present:
            age = web.choose_combo(page, age_selectors, values["reading_age"])
            if not age:
                _fail(f"D2D create form: could not choose age range {values['reading_age']!r}.")
            selected_age = age
    print(
        f"  D2D create form: cover, audience, age {selected_age or '-'}, "
        f"language {selected_language or '-'}, series "
        f"{selected_series or '(none)'} #{volume or '-'}, "
        f"{added} search terms, {picked} BISAC"
    )


def handle_d2d_shared_metadata(
    page, values: dict, selectors: dict, loaded, lang: str, store: dict
) -> None:
    """Fill the shared metadata of a book that already exists."""
    if not values.get("series_title"):
        return
    try:
        start = page.locator("#start-ebook-button")
        if start.count() and start.first.is_visible():
            return
        volume_field = page.locator("#volumeNumber")
        if not (volume_field.count() and volume_field.first.is_visible()):
            trigger = page.get_by_text(D2D_METADATA_LINK, exact=False)
            if trigger.count() == 0 or not trigger.first.is_visible():
                return
            trigger.first.click()
            page.wait_for_timeout(1200)
            confirm = page.get_by_role("button", name=re.compile("EDIT SHARED METADATA", re.I))
            if confirm.count() == 0 or not confirm.first.is_visible():
                return
            if guards.is_forbidden(confirm.first.inner_text() or ""):
                return
            confirm.first.click()
            page.wait_for_timeout(1500)
            if not (volume_field.count() and volume_field.first.is_visible()):
                return
        web.choose_combo(page, selectors.get("series_combo") or [], values["series_title"])
        volume = re.sub(r"^0+(?=\d)", "", values.get("series_number") or "")
        if volume:
            web.fill_field(page, selectors.get("volume_number") or [], volume)
        removed = remove_search_terms(page, old_search_terms(loaded))
        added = add_search_terms(page, selectors.get("search_terms") or [], values.get("search_terms") or "")
        selected = category_tables.d2d_bisac(loaded, lang, store, values.get("categories") or [])
        picked = select_d2d_bisac(page, selected)
        saved = save_d2d_metadata(page)
        print(
            f"  shared metadata: series {values['series_title']} #{volume or '-'}, "
            f"+{added} search terms, -{removed} old terms, {picked} BISAC"
            + (" (saved)" if saved else " (not saved; check the page)")
        )
    except StoreError:
        raise
    except Exception as error:  # noqa: BLE001
        raise StoreError(f"D2D shared metadata failed: {error}") from error


def set_d2d_price(page, selectors: list[str], price: str, timeout: int = 20) -> str | None:
    """Type the ebook price, leave the field, and return the value shown."""
    deadline = time.time() + timeout
    field = None
    while field is None and time.time() < deadline:
        for selector in selectors:
            try:
                item = page.locator(selector).first
                if item.count() and item.is_visible() and item.is_enabled():
                    field = item
                    break
            except Exception:  # noqa: BLE001
                continue
        if field is None:
            page.wait_for_timeout(500)
    if field is None:
        return None
    try:
        field.scroll_into_view_if_needed()
        page.wait_for_timeout(300)
        field.click()
        field.fill("")
        field.type(price, delay=80)
        page.keyboard.press("Tab")
        page.wait_for_timeout(1200)
        return field.input_value().strip()
    except Exception:  # noqa: BLE001
        return None


def _price_matches(shown: str | None, wanted: str) -> bool:
    """Compare price strings as numbers, so 4.99 matches 4.990."""
    try:
        return shown is not None and abs(float(shown) - float(wanted)) < 0.005
    except (TypeError, ValueError):
        return False


def select_d2d_platforms(page) -> None:
    """Tick every store that can sell this book; leave the disabled ones off."""
    selector = '[role=checkbox][id^="distributor-checkbox-"], input[type=checkbox]'
    read_state = """
    (selector) => Array.from(document.querySelectorAll(selector)).map((el, index) => {
      const row = el.closest('tr');
      const cells = row
        ? Array.from(row.querySelectorAll('td')).map(td => td.innerText.trim().split('\\n')[0]).filter(Boolean)
        : [];
      let name = cells.length ? cells[0] : '';
      if (!name) {
        const holder = el.closest('label') || el.parentElement;
        name = holder ? (holder.innerText || '').trim().split('\\n')[0] : '';
      }
      if (!name) name = el.id || ('checkbox ' + (index + 1));
      const role = el.getAttribute('role') || '';
      const checked = role === 'checkbox'
        ? el.getAttribute('aria-checked') === 'true'
        : !!el.checked;
      const disabled = el.getAttribute('aria-disabled') === 'true' || !!el.disabled;
      return { id: el.id || '', name, checked, disabled };
    })
    """

    groups = page.locator("[role=checkbox][id^='digital-stores-toggle-']")
    for index in range(min(groups.count(), 10)):
        group = groups.nth(index)
        try:
            if (
                group.get_attribute("aria-checked") == "false"
                and group.get_attribute("aria-disabled") != "true"
            ):
                group.evaluate("el => el.click()")
                page.wait_for_timeout(350)
        except Exception:  # noqa: BLE001
            continue

    boxes = page.locator(selector)
    for _ in range(2):
        try:
            state = page.evaluate(read_state, selector)
        except Exception:  # noqa: BLE001
            break
        if len(state) != boxes.count():
            break
        for index, item in enumerate(state):
            if item["disabled"] or item["checked"]:
                continue
            try:
                boxes.nth(index).evaluate("el => el.click()")
                page.wait_for_timeout(150)
            except Exception:  # noqa: BLE001
                continue
        page.wait_for_timeout(500)

    try:
        state = page.evaluate(read_state, selector)
    except Exception:  # noqa: BLE001
        state = []
    on = [item["name"] for item in state if item["checked"]]
    disabled = [item["name"] for item in state if item["disabled"] and not item["checked"]]
    still_off = [item["name"] for item in state if not item["checked"] and not item["disabled"]]
    print(f"  final page: stores on ({len(on)}): " + (", ".join(on) or "(none)"))
    if disabled:
        print("  final page: disabled: " + ", ".join(disabled))
    if still_off:
        _fail("D2D stores: enabled checkboxes still off: " + ", ".join(still_off))


def handle_d2d_final(page, edition: str, values: dict, selectors: dict) -> None:
    """Fill the last D2D page so the user only has to press the final button."""
    if edition == "ebook":
        price = values.get("price_ebook") or ""
        if price:
            shown = set_d2d_price(page, selectors.get("final_price_ebook") or [], price)
            if not _price_matches(shown, price):
                _fail(f"D2D final ebook price: wanted {price}, field shows {shown!r}")
            print(f"  final page: ebook price {price}")
        select_d2d_platforms(page)
        return
    if edition != "paperback":
        return
    missing: list[str] = []
    for key in ("proof_approval", "distribution_toggle"):
        tile = None
        for selector in selectors.get(key) or []:
            try:
                locator = page.locator(selector)
                if locator.count() == 0:
                    continue
                candidate = locator.first
                if candidate.is_visible():
                    tile = candidate
                    break
            except Exception:  # noqa: BLE001
                continue
        if tile is None:
            missing.append(key)
            continue
        if not _radio_checked(tile):
            try:
                tile.click()
                page.wait_for_timeout(500)
            except Exception:  # noqa: BLE001
                pass
        if _radio_checked(tile):
            continue
        missing.append(key)
    if missing:
        _fail("D2D print approve: could not tick " + ", ".join(missing))
    print("  final page: proof approval and distribution")


def handle_d2d_preview(page, selectors: dict) -> None:
    """Tick 'I have reviewed this manuscript' on the D2D preview step."""
    for selector in selectors.get("preview_approve") or []:
        try:
            box = page.locator(selector).first
            if box.count() == 0 or not box.is_visible():
                continue
            if box.get_attribute("aria-checked") == "true":
                return
            box.click()
            page.wait_for_timeout(500)
            return
        except Exception:  # noqa: BLE001
            continue


def _radio_checked(item) -> bool:
    try:
        role = (item.get_attribute("role") or "").lower()
        if role in ("radio", "checkbox"):
            return item.get_attribute("aria-checked") == "true"
        return bool(item.is_checked())
    except Exception:  # noqa: BLE001
        return False


def handle_rights(page, selectors: dict) -> None:
    """Pick 'I am the original creator' on the D2D print price step.

    D2D renders those radios as custom role=radio divs after the page loads.
    Retry until the choice sticks; a silent miss blocks the final submission.
    """
    def wants_rights() -> bool:
        if "/price" in (page.url or "").lower():
            return True
        text = web.page_text(page)
        return any(
            hint in text for hint in ("original creator", "content rights", "rights classification")
        )

    deadline = time.time() + 12
    while True:
        if not wants_rights():
            return
        for selector in selectors.get("rights_own") or []:
            try:
                locator = page.locator(selector)
                for index in range(min(locator.count(), 4)):
                    item = locator.nth(index)
                    if not item.is_visible() or not item.is_enabled():
                        continue
                    if _radio_checked(item):
                        return
                    item.click()
                    page.wait_for_timeout(400)
                    if _radio_checked(item):
                        return
            except Exception:  # noqa: BLE001
                continue
        for text in (
            "I am the original creator of this content.",
            "I own the copyright",
            "I own the rights",
            "I have the rights",
            "I own all rights",
        ):
            if web.click_text(page, text):
                page.wait_for_timeout(400)
                try:
                    radio = page.locator("#rights-confirm-radio-0").first
                    if radio.count() and _radio_checked(radio):
                        return
                except Exception:  # noqa: BLE001
                    pass
        if time.time() >= deadline:
            _fail(
                "D2D print price: could not select 'I am the original creator of this content'."
            )
        page.wait_for_timeout(500)


def handle_series(page, values: dict, selectors: dict) -> None:
    if not values.get("series_title"):
        return
    web.click_first(page, selectors.get("series_checkbox") or []) or web.click_text(
        page, "part of a series"
    )
    page.wait_for_timeout(500)
    for key in ("series_title", "series_number"):
        if values.get(key):
            web.fill_field(page, selectors.get(key) or [], values[key])


def handle_isbn(page, selectors: dict) -> None:
    if web.click_first(page, selectors.get("isbn_free") or []):
        return
    for text in ("free KDP ISBN", "free Draft2Digital ISBN", "Give me a free", "free ISBN"):
        if web.click_text(page, text):
            return


def handle_cover(page, selectors: dict, path: Path, used: set[str], platform: str, key: str) -> str | None:
    if platform != "d2d":
        web.click_first(page, selectors.get("cover_option") or []) or web.click_text(
            page, "Upload a cover you already have"
        )
        page.wait_for_timeout(800)
    selector_key = "paperback_wraparound_pdf" if key == "d2d_paperback_wraparound_pdf" else key
    return web.upload_file(page, selectors.get(selector_key) or [], path, used)


def handle_print_options(page, values: dict, selectors: dict, platform: str = "d2d") -> None:
    for key in ("trim_size", "bleed"):
        if values.get(key):
            web.fill_field(page, selectors.get(key) or [], values[key])
    paper = values.get("paper") or ""
    if platform == "d2d":
        print(f"  paper: {paper or 'Cream'} (D2D default; step 2 locks after the wrap upload)")
    elif paper:
        choices = [
            f"label:has-text('{paper} paper')",
            f"label:has-text('{paper}')",
            f"input[value*='{paper.lower()}']",
        ]
        if (
            web.click_first(page, choices)
            or web.click_text(page, f"{paper} paper")
            or web.click_text(page, paper)
        ):
            print(f"  paper: {paper}")
        else:
            print(f"  paper: no {paper} choice found")
    if values.get("cover_finish"):
        web.click_first(page, selectors.get("cover_finish") or []) or web.click_text(
            page, values["cover_finish"]
        )


def handle_categories(page, categories: list, selectors: dict) -> None:
    if not categories:
        return
    opened = web.click_first(page, selectors.get("categories_button") or [])
    if not opened:
        opened = web.click_text(page, "Choose categories") or web.click_text(page, "Add categories")
    if not opened:
        return
    page.wait_for_timeout(1000)
    dialogs = page.locator("[role=dialog]")
    scope = dialogs.last if dialogs.count() else page
    search = scope.locator("input[type=search], input[placeholder*='Search'], input[placeholder*='search']")
    if search.count() == 0:
        search = page.locator("input[type=search]:visible")
    for category in categories:
        if search.count() == 0:
            break
        try:
            search.first.fill(str(category))
            page.wait_for_timeout(900)
            options = scope.locator(
                "li[role=option], button[role=option], div[role=option], li"
            ).filter(has_text=str(category))
            if options.count():
                options.first.click()
                print(f"  category: {category}")
                page.wait_for_timeout(400)
        except Exception:  # noqa: BLE001
            continue
    saves = scope.locator("button:has-text('Save'), button:has-text('Done'), button:has-text('Apply')")
    for index in reversed(range(min(saves.count(), 10))):
        item = saves.nth(index)
        try:
            if item.is_visible() and item.is_enabled() and not guards.is_forbidden(item.inner_text() or ""):
                item.click()
                return
        except Exception:  # noqa: BLE001
            continue
    web.click_first(page, selectors.get("categories_save") or [])


def upload_for_page(
    page, edition: str, files: dict[str, Path], selectors: dict, used: set[str], platform: str = "d2d"
) -> dict[str, str]:
    """Upload only the files that belong on this step of the store's flow."""
    text = web.page_text(page)
    on_cover_url = "/cover" in (page.url or "").lower()
    wrap_page = on_cover_url or any(hint in text for hint in WRAP_HINTS)
    skip_interior = any(hint in text for hint in INTERIOR_SKIP)
    interior_page = any(hint in text for hint in INTERIOR_HINTS) and not wrap_page and not skip_interior
    cover_page = any(hint in text for hint in COVER_HINTS)
    epub_page = any(hint in text for hint in EPUB_HINTS)
    uploaded: dict[str, str] = {}
    for key in edition_files(platform, edition):
        path = files.get(key)
        if not path:
            continue
        if key == "interior_pdf" and not interior_page:
            continue
        if key in (
            "paperback_wraparound_pdf",
            "d2d_paperback_wraparound_pdf",
            "hardcover_wraparound_pdf",
        ):
            if not wrap_page:
                continue
            where = handle_cover(page, selectors, path, used, platform, key)
        elif key == "cover_jpg":
            if not cover_page:
                continue
            if edition == "ebook":
                web.click_first(page, selectors.get("ebook_cover_option") or []) or web.click_text(
                    page, "Upload a cover"
                )
                page.wait_for_timeout(500)
            where = web.upload_file(page, selectors.get("cover_jpg") or [], path, used)
        elif key == "epub":
            if not epub_page:
                continue
            where = web.upload_file(page, selectors.get(key) or [], path, used)
        else:
            where = web.upload_file(page, selectors.get(key) or [], path, used)
        if where:
            uploaded[key] = where
    return uploaded


def check_d2d_wrap(loaded, slug: str, lang: str, entry: dict, upload_files: dict[str, Path]) -> None:
    """Refuse to upload a D2D wraparound that does not match the configured target."""
    path = upload_files.get("d2d_paperback_wraparound_pdf")
    if not path:
        return
    pages = int(entry.get("pages") or 0)
    if not pages:
        _fail(f"publish.json has no page count for {slug} ({lang}); cannot check the D2D wrap")
    print_options = entry.get("print") or {}
    trim = str(print_options.get("trim_size") or "5.5 x 8.5")
    match = re.match(r"\s*([\d.]+)\s*[xX\u00d7]\s*([\d.]+)\s*$", trim)
    trim_width, trim_height = (float(match.group(1)), float(match.group(2))) if match else (5.5, 8.5)
    cover = loaded.data.get("cover") if isinstance(loaded.data.get("cover"), dict) else None
    paper = print_options.get("paper") or cover_spec.default_paper("d2d", "paperback", cover)
    details = cover_spec.details("d2d", "paperback", pages, trim_width, trim_height, paper, cover)
    expected = (round(details["width_in"] * 300), round(details["height_in"] * 300))
    try:
        import pymupdf
    except ImportError:
        import fitz as pymupdf  # type: ignore[no-redef]
    try:
        document = pymupdf.open(str(path))
        try:
            rect = document[0].rect
        finally:
            document.close()
    except Exception as exc:  # noqa: BLE001
        _fail(f"cannot read the D2D wraparound for {slug} ({lang}): {exc}")
    actual = (round(rect.width / 72 * 300), round(rect.height / 72 * 300))
    if abs(actual[0] - expected[0]) > 1 or abs(actual[1] - expected[1]) > 1:
        _fail(
            f"D2D wraparound for {slug} ({lang}) is {actual[0]}x{actual[1]} px, "
            f"but the configured D2D target for {pages} pages on {details['paper']} paper is "
            f"{expected[0]}x{expected[1]} px. Rebuild it with: "
            f"bookpipe build {loaded.path}"
        )
    print(f"D2D wraparound size ok: {actual[0]}x{actual[1]} px")


def verify_d2d_wrap(page, log_dir: Path, lang: str) -> None:
    """Wait until D2D confirms our wrap is in use; never accept the default."""
    deadline = time.time() + 150
    last = None
    confirmed = False
    while time.time() < deadline:
        text = web.page_text(page)
        custom = "currently using your uploaded print wrap around cover" in text
        if custom:
            confirmed = True
        loading = "loading..." in text or "preview ready" in text
        warnings = re.findall(r"[^\n]*(?:needs to be|dimensions?)[^\n]*", text, re.I)
        status = (custom, loading, tuple(warnings))
        if status != last:
            if custom:
                print("  wrap: D2D confirms our custom print wrap is in use")
            if warnings:
                print("  wrap warning: " + warnings[0].strip())
            last = status
        if custom and not loading and not warnings:
            return
        if custom and warnings:
            path = web.screenshot(page, log_dir, "d2d", lang, "wrap-warning")
            _fail(f"D2D rejected the wraparound: {warnings[0].strip()} (see {path})")
        if confirmed and "/cover" not in page.url:
            print("  wrap: D2D accepted the custom wrap and moved to the next step")
            return
        page.wait_for_timeout(3000)
    path = web.screenshot(page, log_dir, "d2d", lang, "wrap-not-confirmed")
    _fail(
        "D2D did not confirm our custom print wrap; stopped before Save and Continue "
        f"(see {path})."
    )


def run_flow(
    page,
    context,
    edition: str,
    lang: str,
    loaded,
    store: dict,
    values: dict,
    files: dict[str, Path],
    selectors: dict,
    log_dir: Path,
    max_pages: int = 12,
) -> str:
    """Fill and advance until the store shows its final Publish button."""
    for step in range(1, max_pages + 1):
        if page.is_closed() and context.pages:
            page = context.pages[-1]
        try:
            page.wait_for_load_state("domcontentloaded", timeout=15000)
        except Exception:  # noqa: BLE001
            pass
        page.wait_for_timeout(1200)
        if login.is_login_page(page):
            raise LoginRequired("Draft2Digital signed out during the flow.")
        limit = d2d_limit(page)
        if limit:
            _fail(limit)
        forbidden = guards.visible_forbidden(page)
        if forbidden:
            handle_d2d_final(page, edition, values, selectors)
            path = web.screenshot(page, log_dir, "d2d", lang, f"step-{step:02d}-final")
            print(f"STOP: this page has a final action: {forbidden!r}")
            print(f"Screenshot: {path}")
            return "final"

        print(f"Step {step}: {page.title()} — {page.url}")
        handle_d2d_create(page, values, selectors, loaded, lang, store)
        handle_d2d_shared_metadata(page, values, selectors, loaded, lang, store)
        handle_rights(page, selectors)
        handle_series(page, values, selectors)
        handle_isbn(page, selectors)
        if edition != "ebook":
            handle_print_options(page, values, selectors, "d2d")
        web.tick_boxes(page, selectors.get("print_approvals") or [])
        handle_categories(page, values.get("categories") or [], selectors)

        filled: dict[str, str] = {}
        cover_page = "/cover" in (page.url or "").lower()
        for key, value in values.items():
            if not value or key in (
                "categories", "paper", "cover_finish", "trim_size", "bleed", "reading_age"
            ):
                continue
            if key == "description" and cover_page:
                # The cover step has its own locked cover-description editors.
                continue
            where = web.fill_field(page, selectors.get(key) or [], value, rich=key == "description")
            if where:
                filled[key] = where
        if filled:
            print("  filled: " + ", ".join(filled))

        used: set[str] = set()
        url_before_upload = page.url
        uploaded = upload_for_page(page, edition, files, selectors, used, "d2d")
        if uploaded:
            print("  uploaded: " + ", ".join(uploaded))
            if "d2d_paperback_wraparound_pdf" in uploaded:
                verify_d2d_wrap(page, log_dir, lang)
            try:
                page.wait_for_load_state("networkidle", timeout=30000)
            except Exception:  # noqa: BLE001
                pass
            page.wait_for_timeout(1200)
            if page.url != url_before_upload:
                print(f"  page moved to {page.url}; continuing on the new step")
                continue

        handle_d2d_preview(page, selectors)
        path = web.screenshot(page, log_dir, "d2d", lang, f"step-{step:02d}")
        print(f"  screenshot: {path}")
        before_url = page.url
        start_visible = _start_ebook_visible(page)
        action = web.click_continue(page, selectors.get("continue") or [])
        if not action:
            print("No Save and Continue button on this page; stopping for a check.")
            return "stopped"
        print(f"  clicked: {action}")
        page.wait_for_timeout(1800)
        try:
            page.wait_for_load_state("networkidle", timeout=15000)
        except Exception:  # noqa: BLE001
            pass
        if start_visible:
            deadline = time.time() + 8
            advanced = page.url != before_url or not _start_ebook_visible(page)
            while not advanced and time.time() < deadline:
                page.wait_for_timeout(600)
                if login.is_login_page(page):
                    raise LoginRequired("Draft2Digital signed out during the flow.")
                advanced = page.url != before_url or not _start_ebook_visible(page)
            if not advanced:
                detail = _d2d_validation_text(page)
                suffix = f" D2D says: {detail}." if detail else ""
                _fail(
                    "D2D create form: START EBOOK stayed on the same page."
                    f"{suffix} Check the create form or open the ebook form by hand, then run again."
                )
        if page.url == before_url and not guards.visible_forbidden(page):
            for _ in range(4):
                page.wait_for_timeout(4000)
                if page.url != before_url or guards.visible_forbidden(page) or login.is_login_page(page):
                    break
                if not web.click_continue(page, selectors.get("continue") or []):
                    break
                try:
                    page.wait_for_load_state("networkidle", timeout=10000)
                except Exception:  # noqa: BLE001
                    pass
        if login.is_login_page(page):
            raise LoginRequired("Draft2Digital signed out during the flow.")
    print(f"Stopped after {max_pages} pages without finding the final page.")
    return "limit"
