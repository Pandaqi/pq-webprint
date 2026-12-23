"""Command line entry point for bookpipe."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .config import load_config
from .errors import BookpipeError
from .plan import describe, print_plan


def cmd_validate(args) -> int:
    loaded = load_config(args.config)
    print(f"OK: {loaded.path}")
    print(f"  id: {loaded.data['id']}")
    print(f"  languages: {', '.join(loaded.data.get('languages') or {})}")
    print(f"  project: {loaded.project_file or '(none)'}")
    print(f"  store profile: {loaded.store_file or '(none)'}")
    return 0


def cmd_plan(args) -> int:
    loaded = load_config(args.config)
    plan = describe(loaded)
    if args.json:
        print(json.dumps(plan, indent=2, ensure_ascii=False))
    else:
        print_plan(plan)
    return 0


def cmd_build(args) -> int:
    from .runner import build_book

    loaded = load_config(args.config)
    result = build_book(
        loaded,
        languages=args.lang.split(",") if args.lang else None,
        stages=args.stage.split(",") if args.stage else None,
        force=args.force,
        lossless=args.lossless or None,
        out=args.out,
    )
    print(f"Built {result['id']} in {result['output_dir']}")
    return 0


def cmd_fill(args) -> int:
    from .stores import fill_book

    loaded = load_config(args.config)
    return fill_book(loaded, args)


def cmd_browser(args) -> int:
    from .stores.browser import browser_main

    argv = [args.target]
    if args.cdp:
        argv += ["--cdp", args.cdp]
    return browser_main(argv)


def cmd_run(args) -> int:
    rc = cmd_build(args)
    if rc:
        return rc
    if args.fill:
        return cmd_fill(args)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="bookpipe", description="Build and fill book editions from one config.")
    parser.add_argument("--version", action="store_true", help="show the version and exit")
    sub = parser.add_subparsers(dest="command")

    validate = sub.add_parser("validate", help="check a .printconfig file")
    validate.add_argument("config")
    validate.set_defaults(func=cmd_validate)

    plan = sub.add_parser("plan", help="show stages, outputs and current status")
    plan.add_argument("config")
    plan.add_argument("--json", action="store_true")
    plan.set_defaults(func=cmd_plan)

    def add_build_flags(command: argparse.ArgumentParser) -> None:
        command.add_argument("--lang", help="comma-separated language codes (default: all)")
        command.add_argument("--stage", help="comma-separated stages to run (default: all)")
        command.add_argument("--force", action="store_true", help="rebuild even when inputs did not change")
        command.add_argument("--lossless", action="store_true", help="also write lossless PNG/PDF cover files")
        command.add_argument("--out", help="output root folder")

    build = sub.add_parser("build", help="build covers, PDF, EPUB, wraparound files and listing")
    build.add_argument("config")
    add_build_flags(build)
    build.set_defaults(func=cmd_build)

    for name, help_text in (("fill", "fill store forms up to the final review page"),
                            ("run", "build, then optionally fill the stores")):
        command = sub.add_parser(name, help=help_text)
        command.add_argument("config")
        add_build_flags(command)
        command.add_argument("--platform", default="all", choices=("all", "kdp", "d2d"))
        command.add_argument("--edition", default="all", help="edition or comma-separated list")
        command.add_argument("--dry-run", action="store_true")
        command.add_argument("--create", action="store_true", help="allow a new KDP title when configured")
        command.add_argument("--adopt", action="append", default=None, metavar="[EDITION=]ID",
                             help="take over an existing KDP draft by id (repeatable)")
        command.add_argument("--no-series", action="store_true")
        command.add_argument("--login-timeout", type=int, default=600)
        command.add_argument("--book-id", help="open a known store book id")
        command.add_argument("--all", action="store_true", help="fill every built edition")
        command.add_argument("--fill", action="store_true", help="fill stores after build (run only)")
        command.add_argument("--cdp", default="http://127.0.0.1:9222", help="Chrome debugging address")
        command.add_argument("--tab", type=int, default=None, help="tab number for Draft2Digital")
        command.add_argument("--selectors", default=None, help="selector JSON file")
        command.add_argument("--label", default="", help="name of this run in the screenshots")
        command.add_argument("--max-pages", type=int, default=12, help="safety limit for the page loop")
        command.add_argument("--list-tabs", action="store_true", help="list the open tabs and exit")
        command.add_argument("--create-series", action="store_true",
                             help="make the series page even when the account has other series")
        command.add_argument("--file", action="append", default=None,
                             help="upload only this file (repeatable; one edition and platform)")
        command.set_defaults(func=cmd_fill if name == "fill" else cmd_run)

    browser = sub.add_parser("browser", help="start the store browser window")
    browser.add_argument("target", nargs="?", default="kdp", help="kdp, d2d or a URL")
    browser.add_argument("--cdp", default=None, help="Chrome debugging address")
    browser.set_defaults(func=cmd_browser)

    return parser


def main(argv=None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    if getattr(args, "version", False):
        from . import __version__

        print(__version__)
        return
    if not getattr(args, "func", None):
        parser.print_help()
        return
    try:
        code = args.func(args)
    except BookpipeError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        code = 1
    raise SystemExit(code or 0)


if __name__ == "__main__":
    main()
