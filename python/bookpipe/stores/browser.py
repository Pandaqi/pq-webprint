"""Start and connect to the separate Chrome window for store filling."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from ..config.loader import find_project_file
from ..errors import BookpipeError, StoreError
from ..render import common

DEFAULT_PORT = 9222
DEFAULT_CDP = f"http://127.0.0.1:{DEFAULT_PORT}"
STORE_URLS = {
    "d2d": "https://draft2digital.com/book",
    "kdp": "https://kdp.amazon.com/en_US/bookshelf",
}


def _project_root() -> Path:
    found = find_project_file(Path.cwd())
    return found.parent if found else Path.cwd()


def profile_dir(loaded=None) -> Path:
    env = os.environ.get("PUBLISH_PROFILE")
    if env:
        return Path(env)
    base = loaded.project_root if loaded is not None else _project_root()
    return Path(base) / ".publish-profile"


def parse_cdp(cdp: str) -> tuple[str, int, str]:
    value = str(cdp or DEFAULT_CDP).strip()
    if not value.startswith(("http://", "https://")):
        value = "http://" + value
    parts = urllib.parse.urlparse(value)
    host = parts.hostname or "127.0.0.1"
    port = parts.port or DEFAULT_PORT
    return host, port, f"http://{host}:{port}"


def port_open(cdp: str) -> bool:
    host, port, url = parse_cdp(cdp)
    try:
        with urllib.request.urlopen(url + "/json/version", timeout=2) as reply:
            reply.read(256)
        return True
    except Exception:  # noqa: BLE001
        return False


def launch_browser(profile: Path, port: int, chrome: str, url: str, wait_seconds: int = 30) -> bool:
    """Start Chrome with remote debugging. Returns False when it already runs."""
    cdp = f"http://127.0.0.1:{port}"
    if port_open(cdp):
        print(f"Chrome already has remote debugging on port {port}. Use the open window.")
        return False
    if not Path(chrome).is_file():
        raise StoreError(
            f"Chrome not found at: {chrome}. Set CHROME_PATH to the Chrome executable and try again."
        )
    profile.mkdir(parents=True, exist_ok=True)
    command = [
        chrome,
        f"--remote-debugging-port={port}",
        "--remote-debugging-address=127.0.0.1",
        "--remote-allow-origins=*",
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
        url,
    ]
    kwargs: dict = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        kwargs["creationflags"] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    subprocess.Popen(command, **kwargs)
    deadline = time.time() + wait_seconds
    while time.time() < deadline:
        if port_open(cdp):
            print(f"Chrome started with remote debugging on port {port}.")
            print(f"Profile: {profile}")
            return True
        time.sleep(1)
    raise StoreError(
        f"Chrome opened but the debug port {port} did not answer. "
        "That window is the normal Chrome profile and cannot be driven. "
        f"Close the window that just opened on {url}, then run this command again."
    )


def ensure_browser(loaded, cdp: str = DEFAULT_CDP, url: str = STORE_URLS["d2d"]) -> str:
    """Start the project browser when the debug port is closed."""
    if port_open(cdp):
        return cdp
    host, port, _url = parse_cdp(cdp)
    if host not in ("127.0.0.1", "localhost"):
        raise StoreError(
            f"cannot reach Chrome at {cdp}. Start Chrome with remote debugging first."
        )
    chrome = common.chrome_path()
    launch_browser(profile_dir(loaded), port, chrome, url)
    return _url


def connect_context(playwright, cdp: str = DEFAULT_CDP):
    """Connect over CDP and return the first browser context."""
    try:
        browser = playwright.chromium.connect_over_cdp(cdp)
    except Exception as error:  # noqa: BLE001
        raise StoreError(
            f"cannot reach Chrome at {cdp}. Start it with scripts/publish/launch-chrome.sh "
            f"or let bookpipe fill start it. ({error})"
        ) from None
    context = browser.contexts[0] if browser.contexts else None
    if context is None:
        raise StoreError("Chrome has no browser context")
    return context


def browser_main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        prog="bookpipe browser",
        description="Start the separate Chrome window for store filling.",
    )
    parser.add_argument("target", nargs="?", default="kdp", help="kdp, d2d or a URL")
    parser.add_argument("--cdp", default=None, help="Chrome debugging address")
    args = parser.parse_args(argv)

    port_env = os.environ.get("PUBLISH_PORT")
    if args.cdp:
        _host, port, cdp = parse_cdp(args.cdp)
    else:
        port = int(port_env) if port_env and port_env.isdigit() else DEFAULT_PORT
        cdp = f"http://127.0.0.1:{port}"

    target = args.target
    if target in STORE_URLS:
        url = STORE_URLS[target]
    elif target.startswith("http://") or target.startswith("https://"):
        url = target
    else:
        print("Use: launch-chrome.sh [kdp|d2d|URL]", file=sys.stderr)
        return 1

    try:
        chrome = common.chrome_path()
        started = launch_browser(profile_dir(), port, chrome, url)
    except BookpipeError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    if started:
        print("Log in once. The next bookpipe fill run keeps the login.")
        print("To keep it right after logging in:")
        print("  python scripts/publish/keep-login.py --save")
        print("Then run:")
        print("  PYTHONPATH=bookpipe python -m bookpipe fill <config> --platform all")
    return 0
