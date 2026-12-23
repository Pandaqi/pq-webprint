"""Keep the D2D and KDP login in the publish profile.

Chrome drops session cookies when it closes. A store can use such a cookie for
the login, so the next debug window asks for a login again. This module copies
store session cookies, and store cookies that expire within 30 days, back into
the profile with a 30-day expiry. Each save slides the expiry forward.

The cookie values are login tokens: never copy the profile or print cookies.
"""

from __future__ import annotations

import argparse
import time

CDP = "http://127.0.0.1:9222"
DOMAINS = ("draft2digital.com", "amazon.com")
DAYS = 30

STORE = {
    "d2d": ("Draft2Digital", "draft2digital.com"),
    "kdp": ("Amazon KDP", "kdp.amazon.com"),
}
LOGIN_WORDS = (
    "login", "signin", "sign-in", "/ap/signin", "/ap/mfa", "/ap/cvf",
    "/ap/challenge", "/ap/register", "/ap/reset", "/ap/forgot",
)


def is_login_page(page) -> bool:
    """True when this page asks for a login, not just when it mentions one."""
    try:
        url = page.url.lower()
        title = page.title().lower()
    except Exception:  # noqa: BLE001
        try:
            url, title = page.url.lower(), ""
        except Exception:  # noqa: BLE001
            return False
    if any(word in url for word in LOGIN_WORDS):
        return True
    if any(word in title for word in ("sign in", "log in", "login")):
        return True
    try:
        if page.locator("input[type=password]").first.is_visible():
            return True
    except Exception:  # noqa: BLE001
        pass
    return False


def logged_in_page(context, domain: str):
    """Find any open tab that is back inside the store and past the login."""
    try:
        pages = list(context.pages)
    except Exception:  # noqa: BLE001
        return None
    for item in pages:
        try:
            if item.is_closed():
                continue
            url = (item.url or "").lower()
            if domain in url and not is_login_page(item):
                return item
        except Exception:  # noqa: BLE001
            continue
    return None


def wait_for_login(context, page, platform: str, timeout: int = 600):
    """Wait until the user is signed in to the store in the open Chrome window.

    Watches every open tab, so a sign-in tab that opened in a new tab is found
    too. Returns that page when it is back inside the store, else None after
    `timeout` seconds.
    """
    label, domain = STORE.get(platform, (platform, platform))
    found = logged_in_page(context, domain)
    if found is not None:
        return found
    minutes = max(1, timeout // 60)
    print(f"{label} is not logged in. Log in in the open Chrome window; "
          f"this run continues by itself for up to {minutes} min.", flush=True)
    deadline = time.time() + timeout
    next_report = time.time() + 30
    while time.time() < deadline:
        try:
            found = logged_in_page(context, domain)
        except Exception as error:  # noqa: BLE001
            print(f"{label} login check failed: {error}", flush=True)
            found = None
        if found is not None:
            print(f"{label} login seen.", flush=True)
            return found
        if time.time() >= next_report:
            left = int(max(0, deadline - time.time()))
            print(f"{label} login wait: {left // 60} min left", flush=True)
            next_report = time.time() + 30
        time.sleep(2)
    return None


def save(context) -> int:
    """Make the store cookies persist for 30 days."""
    try:
        cookies = context.cookies()
    except Exception as error:  # noqa: BLE001
        print(f"Could not read the cookies: {error}")
        return 0
    cookies = [
        cookie
        for cookie in cookies
        if any(domain in cookie.get("domain", "") for domain in DOMAINS)
        and not cookie.get("partitionKey")
    ]
    deadline = time.time() + DAYS * 86400
    keep = [
        {**cookie, "expires": deadline}
        for cookie in cookies
        if cookie.get("expires", -1) in (-1, None) or cookie.get("expires", 0) < deadline
    ]
    if not keep:
        print("No store cookie to keep.")
        return 0
    try:
        context.add_cookies(keep)
    except Exception as error:  # noqa: BLE001
        print(f"Could not keep the cookies: {error}")
        return 0
    print(f"Kept {len(keep)} store cookie{'s' if len(keep) != 1 else ''} for {DAYS} days.")
    return len(keep)


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(
        prog="keep-login.py",
        description="Keep the D2D and KDP login in the publish profile.",
    )
    parser.add_argument("--save", action="store_true", help="save the login from the open window")
    parser.add_argument("--cdp", default=CDP)
    args = parser.parse_args(argv)
    if not args.save:
        parser.error("use --save")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise SystemExit("ERROR: Playwright is not installed. Run: python -m pip install playwright")

    with sync_playwright() as playwright:
        browser = playwright.chromium.connect_over_cdp(args.cdp)
        context = browser.contexts[0] if browser.contexts else None
        if context is None:
            raise SystemExit("Chrome has no browser context.")
        save(context)
