"""Plan and fill store editions for one config, stopping before Publish."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, fields as dataclass_fields
from datetime import datetime
from pathlib import Path

from .. import artifacts
from ..errors import LoginRequired, StoreError, WeeklyLimit
from ..listing.generate import build_listing, compare_listings, listing_drift_message
from ..plugins import load_adapter
from . import browser, d2d, fields, guards, kdp, login, state as state_mod, web

DEFAULT_SELECTORS = Path(__file__).with_name("selectors.json")


@dataclass
class FillOptions:
    platform: str = "all"
    edition: str = "all"
    lang: str | None = None
    dry_run: bool = False
    create: bool = False
    no_series: bool = False
    login_timeout: int = 600
    book_id: str = ""
    all: bool = False
    force: bool = False
    out: str | None = None
    cdp: str = browser.DEFAULT_CDP
    tab: int | None = None
    selectors: str | None = None
    label: str = ""
    file: list[str] | None = None
    max_pages: int = 12
    list_tabs: bool = False
    create_series: bool = False
    adopt: list[str] | None = None

    @classmethod
    def from_args(cls, args) -> "FillOptions":
        if isinstance(args, cls):
            return args
        values = {}
        for item in dataclass_fields(cls):
            values[item.name] = getattr(args, item.name, item.default)
        return cls(**values)


@dataclass
class Job:
    book_id: str
    lang: str
    platform: str
    edition: str
    listing: dict
    entry: dict
    store: dict
    bundle_dir: Path
    values: dict
    files: dict[str, Path]
    upload_keys: tuple[str, ...]

    def key(self) -> str:
        return f"{self.book_id}:{self.lang}:{self.platform}:{self.edition}"


def load_selectors(loaded, value: str | None = None) -> dict:
    path = Path(value) if value else DEFAULT_SELECTORS
    if not path.is_absolute():
        path = (Path.cwd() / path).resolve()
    if not path.is_file():
        raise StoreError(f"selector file not found: {path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise StoreError(f"selector file is not valid JSON: {path}: {error}") from None
    if not isinstance(data, dict):
        raise StoreError(f"selector file must hold a JSON object: {path}")
    return data


def platform_selectors(selectors: dict, platform: str) -> dict:
    """Return the selector map for one store.

    The shared selectors.json groups selectors under "kdp" and "d2d". A custom
    file may still be a flat map for one platform, so accept that as a fallback.
    """
    block = selectors.get(platform)
    if isinstance(block, dict):
        return block
    return selectors


def hand_edit_message(diffs: list[str], loaded) -> str:
    return listing_drift_message(diffs, loaded)


def built_listing(loaded, bundle_dir: Path | None = None) -> tuple[Path, dict]:
    """Read publish.json and stop when it differs from the current config."""
    bundle_dir = bundle_dir or artifacts.bundle_dir(loaded)
    publish_path = bundle_dir / "publish.json"
    if not publish_path.is_file():
        raise StoreError(
            f"no publish.json for '{loaded.data['id']}'. "
            f"Run: bookpipe build {loaded.path}"
        )
    adapter = load_adapter(loaded)
    models = {}
    for lang in (loaded.data.get("languages") or {}):
        try:
            models[lang] = adapter.load_book(loaded, lang)
        except Exception:
            models[lang] = None
    expected, warnings, _skipped = build_listing(loaded, models, adapter, bundle_path=bundle_dir)
    for warning in warnings:
        print(f"WARNING: {warning}")
    try:
        existing = json.loads(publish_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise StoreError(f"publish.json is not valid JSON: {publish_path}: {error}") from None
    diffs = compare_listings(expected, existing)
    if diffs:
        raise StoreError(hand_edit_message(diffs, loaded))
    return publish_path, existing


def parse_languages(loaded, value) -> list[str]:
    configured = list((loaded.data.get("languages") or {}).keys())
    if value in (None, "", "all"):
        requested = list(configured)
    elif isinstance(value, (list, tuple)):
        requested = [str(item) for item in value]
    else:
        requested = [part.strip() for part in str(value).split(",") if part.strip()]
    if not requested:
        raise StoreError("no language requested")
    missing = [lang for lang in requested if lang not in configured]
    if missing:
        raise StoreError(f"language(s) not in config: {', '.join(missing)}")
    result: list[str] = []
    for lang in requested:
        if lang not in result:
            result.append(lang)
    return result


def parse_platforms(loaded, value) -> list[str]:
    publish = loaded.data.get("publish") or {}
    if value in (None, "", "all"):
        result = [
            platform
            for platform in ("d2d", "kdp")
            if platform in publish and ((publish.get(platform) or {}).get("editions") or [])
        ]
        if not result:
            raise StoreError("no store platforms are configured under publish")
        return result
    if value not in ("d2d", "kdp"):
        raise StoreError(f"unknown platform '{value}'. Use: all, d2d, kdp")
    if value not in publish or not ((publish.get(value) or {}).get("editions") or []):
        raise StoreError(
            f"platform '{value}' has no configured editions under publish.{value}.editions"
        )
    return [value]


def parse_editions(loaded, platform: str, value) -> list[str]:
    publish = loaded.data.get("publish") or {}
    configured = list(((publish.get(platform) or {}).get("editions")) or [])
    allowed = fields.ALLOWED_EDITIONS[platform]
    if value in (None, "", "all"):
        requested = list(configured)
    elif isinstance(value, (list, tuple)):
        requested = [str(item) for item in value]
    else:
        requested = [part.strip() for part in str(value).split(",") if part.strip()]
    if not requested:
        raise StoreError(f"no edition requested for {platform}")
    result: list[str] = []
    for edition in requested:
        if edition not in allowed:
            if platform == "d2d" and edition == "hardcover":
                raise StoreError(
                    "Draft2Digital has no hardcover. Use --edition ebook, paperback or all."
                )
            raise StoreError(
                f"unknown edition '{edition}' for {platform}. Use: {', '.join(allowed)}"
            )
        if edition not in configured:
            raise StoreError(
                f"edition '{edition}' is not configured under publish.{platform}.editions"
            )
        if edition not in result:
            result.append(edition)
    return result


def build_jobs(loaded, options: FillOptions, listing: dict, bundle_dir: Path) -> list[Job]:
    languages = parse_languages(loaded, options.lang)
    available = listing.get("languages") or {}
    if options.lang in (None, "", "all"):
        kept = []
        for lang in languages:
            if lang in available:
                kept.append(lang)
            else:
                print(
                    f"WARNING: skipping '{lang}' for '{loaded.data['id']}': publish.json has no "
                    "entry for it (not built yet). Run bookpipe build to add it."
                )
        if not kept:
            raise StoreError(
                f"publish.json has no entry for the configured languages of "
                f"'{loaded.data['id']}'. Run: bookpipe build {loaded.path}"
            )
        languages = kept
    platforms = parse_platforms(loaded, options.platform)
    edition_sets = {platform: parse_editions(loaded, platform, options.edition) for platform in platforms}
    if options.file:
        all_editions = {edition for values in edition_sets.values() for edition in values}
        if len(platforms) != 1 or len(all_editions) != 1:
            raise StoreError("--file needs one edition and one platform")
        if platforms[0] != "d2d":
            raise StoreError("--file works with Draft2Digital only")
    if options.book_id and any(platform != "d2d" for platform in platforms):
        raise StoreError("--book-id works with Draft2Digital only; use --platform d2d")

    book_id = loaded.data["id"]
    jobs: list[Job] = []
    for lang in languages:
        listing_entry = (listing.get("languages") or {}).get(lang)
        if not listing_entry:
            raise StoreError(f"publish.json has no '{lang}' entry for '{book_id}'")
        store = fields.store_for(loaded, lang)
        for platform in platforms:
            for edition in edition_sets[platform]:
                entry = fields.entry_for_platform(
                    loaded, lang, platform, listing, listing_entry, edition=edition
                )
                values = fields.field_values(loaded, lang, entry, platform, edition)
                if options.no_series:
                    values.pop("series_title", None)
                    values.pop("series_number", None)
                values["categories"] = list(entry.get("categories") or [])
                values["search_terms"] = ", ".join(entry.get("keywords") or [])
                fields.validate_values(book_id, lang, values)
                files, upload_keys = fields.job_files(
                    book_id, lang, platform, edition, entry, bundle_dir,
                    override=options.file,
                )
                if platform == "d2d" and edition == "paperback":
                    try:
                        d2d.check_d2d_wrap(loaded, book_id, lang, entry, files)
                    except StoreError as error:
                        if not options.dry_run:
                            raise
                        print(f"WARNING: {error}")
                jobs.append(Job(
                    book_id=book_id,
                    lang=lang,
                    platform=platform,
                    edition=edition,
                    listing=listing,
                    entry=entry,
                    store=store,
                    bundle_dir=bundle_dir,
                    values=values,
                    files=files,
                    upload_keys=upload_keys,
                ))
    return jobs


def plan_jobs(loaded, options: FillOptions, out: str | Path | None = None):
    """Return (listing, bundle_dir, jobs) for one config after checking drift."""
    root = Path(options.out).resolve() if options.out else (
        Path(out).resolve() if out else artifacts.output_root(loaded)
    )
    bundle_dir = root / loaded.data["id"]
    _publish_path, listing = built_listing(loaded, bundle_dir)
    jobs = build_jobs(loaded, options, listing, bundle_dir)
    return listing, bundle_dir, jobs


def print_job_summary(job: Job) -> None:
    print(f"Bundle: {job.listing.get('title')} ({job.lang}) · {(job.listing.get('number') or 0):03d}")
    print(f"Platform: {job.platform} · edition: {job.edition}")
    print("Fields: " + ", ".join(key for key, value in job.values.items() if value and key != "categories"))
    print("Categories: " + (", ".join(str(item) for item in job.values.get("categories") or []) or "(none)"))
    print("Files: " + (", ".join(job.upload_keys) or "(none)"))


def _pending_jobs(loaded, jobs: list[Job], options: FillOptions) -> list[Job]:
    if options.force:
        return list(jobs)
    done = state_mod.load_publish_state(loaded)
    return [
        job for job in jobs
        if job.platform != "d2d" or state_mod.job_key(job) not in done
    ]


def _usable_page(page) -> bool:
    try:
        return page is not None and not page.is_closed()
    except Exception:  # noqa: BLE001
        return False


def _d2d_final_page(page) -> bool:
    """True for a D2D final review tab that stays open for the user."""
    try:
        path = (page.url or "").split("#", 1)[0].split("?", 1)[0].rstrip("/").lower()
    except Exception:  # noqa: BLE001
        return False
    return path.endswith("/publish") or path.endswith("/approve")


def _page_for_platform(context, platform: str, options: FillOptions):
    """Pick a tab for a new job; D2D final review tabs are left untouched."""
    if platform == "d2d":
        pages = []
        for item in context.pages:
            try:
                if not item.is_closed() and not _d2d_final_page(item):
                    pages.append(item)
            except Exception:  # noqa: BLE001
                continue
        for item in pages:
            try:
                if (
                    "draft2digital.com" in (item.url or "").lower()
                    and not login.is_login_page(item)
                ):
                    return item
            except Exception:  # noqa: BLE001
                continue
        for item in pages:
            try:
                if "draft2digital.com" in (item.url or "").lower():
                    return item
            except Exception:  # noqa: BLE001
                continue
        if options.tab is not None and 0 <= options.tab < len(pages):
            return pages[options.tab]
        if pages:
            return pages[0]
        page = context.new_page()
        page.goto(browser.STORE_URLS["d2d"], wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(1500)
        return page
    return kdp.pick_page(context)


def _run_d2d_job(
    context, job: Job, options: FillOptions, selectors: dict, loaded, page=None
) -> str:
    selectors = platform_selectors(selectors, "d2d")
    if not _usable_page(page):
        page = _page_for_platform(context, "d2d", options)
    d2d.ensure_login(page, "d2d")
    login.save(context)
    page = d2d.choose_edition(
        page, context, job.edition, selectors, "d2d", job.values["title"],
        fresh=False, book_id=options.book_id or "",
    )
    page.bring_to_front()
    print(f"Form: {page.title()} — {page.url}")
    guards.check_published_d2d(web.page_text(page))

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    label = re.sub(
        r"[^a-z0-9]+", "-", (options.label or f"{job.book_id}-{job.lang}-{job.edition}").lower()
    ).strip("-") or "run"
    log_dir = job.bundle_dir / "upload-log" / f"{stamp}-{label}"
    result = d2d.run_flow(
        page, context, job.edition, job.lang, loaded, job.store, job.values,
        job.files, selectors, log_dir, options.max_pages,
    )
    print(f"\nResult: {result}")
    print(f"Log: {log_dir}")
    if result == "final":
        print("The assistant stopped before the final Publish button. Review the page and publish yourself.")
    else:
        print("The assistant stopped early. Check the screenshots and the store page.")
    return result


def _run_kdp_job(
    context, job: Job, options: FillOptions, loaded, kdp_state, page=None
) -> str:
    if _usable_page(page):
        try:
            url = (page.url or "").lower()
        except Exception:  # noqa: BLE001
            url = ""
        if "kdp.amazon.com" not in url and "amazon.com" in url and not login.is_login_page(page):
            try:
                page.goto(kdp.KDP + "/en_US/bookshelf", wait_until="domcontentloaded", timeout=30000)
                page.wait_for_timeout(1500)
            except Exception:  # noqa: BLE001
                pass
    else:
        page = kdp.pick_page(context)
    if login.is_login_page(page) or "kdp.amazon.com" not in (page.url or "").lower():
        raise LoginRequired("Amazon KDP is not logged in.")
    login.save(context)
    page.set_default_timeout(8000)
    page.bring_to_front()
    if options.adopt and not kdp_state.adopted:
        kdp.adopt_drafts(page, kdp_state, job.book_id, job.lang, options.adopt)
        kdp_state.adopted = True
    allow_new = bool((((loaded.data.get("publish") or {}).get("kdp") or {}).get("allowCreateNew")))
    result = kdp.run_edition(
        page, job.entry, job.lang, job.edition, job.book_id, job.bundle_dir,
        kdp_state, loaded, job.store,
        series=not options.no_series,
        create_series=options.create_series,
        create=bool(options.create or allow_new),
    )
    print(f"\nResult: {result}")
    return result


def fill_book(loaded, args) -> int:
    """Fill the configured store editions for one book up to the final page."""
    options = FillOptions.from_args(args)
    adopt = kdp.parse_adopt(options.adopt)
    _listing, bundle_dir, jobs = plan_jobs(loaded, options)
    pending = _pending_jobs(loaded, jobs, options)
    kdp_pending = [job for job in pending if job.platform == "kdp"]
    if adopt and pending and not kdp_pending:
        raise StoreError("--adopt takes over a KDP draft; add --platform kdp")
    if adopt and len({job.lang for job in kdp_pending}) > 1:
        raise StoreError("--adopt works for one language at a time; add --lang <code>")

    if options.dry_run:
        if not pending:
            print("All requested editions are already at the review page.")
            return 0
        for job in pending:
            print(f"\n=== {job.book_id} ({job.lang}) · {job.platform} · {job.edition} ===")
            print_job_summary(job)
            print("Dry run: no browser connection, no changes.")
        return 0

    if not pending:
        print("All requested editions are already at the review page.")
        return 0

    selectors = load_selectors(loaded, options.selectors)
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise StoreError("Playwright is not installed. Run: python -m pip install playwright") from None

    cdp = browser.ensure_browser(loaded, options.cdp, browser.STORE_URLS[pending[0].platform])
    with sync_playwright() as playwright:
        context = browser.connect_context(playwright, cdp)
        pages = list(context.pages)
        if options.list_tabs:
            for number, page in enumerate(pages):
                print(f"[{number}] {page.title()} — {page.url}")
            return 0
        login.save(context)
        kdp_state = state_mod.KdpState(loaded)
        done = state_mod.load_publish_state(loaded)
        finished = 0
        failed = False
        for index, job in enumerate(pending, start=1):
            print(f"\n=== {index}/{len(pending)}: {job.book_id} ({job.lang}) · {job.platform} · {job.edition} ===")
            print_job_summary(job)
            login_waits = 0
            result = None
            preferred_page = None
            while True:
                try:
                    if job.platform == "d2d":
                        result = _run_d2d_job(
                            context, job, options, selectors, loaded, preferred_page
                        )
                    else:
                        result = _run_kdp_job(
                            context, job, options, loaded, kdp_state, preferred_page
                        )
                    break
                except LoginRequired as error:
                    print(f"\nSTOP: {error}")
                    if login_waits >= 1 or options.login_timeout <= 0:
                        print("Log in, then run the same command again. Finished editions are skipped.")
                        result = None
                        break
                    login_waits += 1
                    logged_in = login.wait_for_login(context, None, job.platform, options.login_timeout)
                    if logged_in is None:
                        print("STOP: still not logged in. Log in, then run the same command again.")
                        result = None
                        break
                    preferred_page = logged_in
                    login.save(context)
                    print("Login saved. Continuing the run.")
                    continue
                except WeeklyLimit as error:
                    print(f"\nSTOP: {error}")
                    result = None
                    break
                except StoreError as error:
                    print(f"\nSTOP: this edition failed: {error}")
                    print("Fix the page, then run the same command again. Finished editions are skipped.")
                    result = None
                    break
            if result != "final":
                if result is not None:
                    print("\nSTOP: the flow did not reach the review page.")
                    print("Fix the page, then run the same command again. Finished editions are skipped.")
                failed = True
                break
            finished += 1
            if job.platform == "d2d":
                done.add(state_mod.job_key(job))
                state_mod.save_publish_state(loaded, done)
        print(f"\nDone. {finished}/{len(pending)} edition(s) reached the review page.")
        return 0 if finished == len(pending) and not failed else 1
