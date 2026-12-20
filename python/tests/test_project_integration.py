"""Project checks: all 18 Saga configs validate, match, and dry-run."""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

from bookpipe.config.loader import load_config
from bookpipe.listing.generate import build_listing, compare_listings
from bookpipe.plugins import load_adapter
from bookpipe.stores import FillOptions, fill_book
from bookpipe.stores import state as state_mod

REPO_ROOT = Path(__file__).resolve().parents[2]
CONFIG_GLOB = "website/levenssaga/content/en/bundle/*/*/*.printconfig"


@unittest.skipUnless(list(REPO_ROOT.glob(CONFIG_GLOB)), "Saga project configs are not present")
class ProjectIntegrationTests(unittest.TestCase):
    def configs(self) -> list[Path]:
        return sorted(REPO_ROOT.glob(CONFIG_GLOB))

    def test_18_configs_validate_and_match_current_listings(self):
        configs = self.configs()
        self.assertEqual(len(configs), 18)
        for path in configs:
            loaded = load_config(path)
            bundle_dir = REPO_ROOT / "deliverables" / loaded.data["id"]
            publish_path = bundle_dir / "publish.json"
            self.assertTrue(publish_path.is_file(), f"missing {publish_path}")
            existing = json.loads(publish_path.read_text(encoding="utf-8"))
            adapter = load_adapter(loaded)
            models = {}
            for lang in (loaded.data.get("languages") or {}):
                try:
                    models[lang] = adapter.load_book(loaded, lang)
                except Exception:
                    models[lang] = None
            expected, warnings, _skipped = build_listing(
                loaded, models, adapter, bundle_path=bundle_dir
            )
            self.assertEqual(warnings, [], f"{path}: {warnings}")
            self.assertEqual(
                compare_listings(expected, existing), [],
                f"listing drift for {path.name}",
            )

    def test_fill_dry_run_all_books(self):
        configs = self.configs()
        self.assertEqual(len(configs), 18)
        for path in configs:
            loaded = load_config(path)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = fill_book(loaded, FillOptions(
                    platform="all", edition="all", lang=None, dry_run=True, force=True
                ))
            text = out.getvalue()
            self.assertEqual(code, 0, f"{path.name}: {text[-500:]}")
            self.assertGreaterEqual(
                text.count("Dry run: no browser connection, no changes."), 5,
                f"{path.name} has too few planned editions: {text[-500:]}",
            )
            self.assertIn("d2d · ebook", text, path.name)
            self.assertIn("d2d · paperback", text, path.name)
            self.assertIn("kdp · ebook", text, path.name)
            self.assertIn("kdp · paperback", text, path.name)
            self.assertIn("kdp · hardcover", text, path.name)

    def test_old_state_file_keys_match_current_queue(self):
        loaded = load_config(self.configs()[0])
        done = state_mod.load_publish_state(loaded)
        self.assertTrue(all(key.count(":") == 3 for key in done), "unexpected state key shape")
        self.assertIn("dreamdinos-animalgods:en:d2d:ebook", done)

    def test_wrappers_status_and_next_target(self):
        env = dict(os.environ)
        env["PYTHONPATH"] = "bookpipe"
        status = subprocess.run(
            [sys.executable, "scripts/publish/assist.py", "--status"],
            cwd=REPO_ROOT, env=env, capture_output=True, text=True,
        )
        self.assertEqual(status.returncode, 0, status.stdout + status.stderr)
        self.assertIn("001 dreamdinos-animalgods (en)", status.stdout)
        self.assertIn("Next:", status.stdout)
        target = subprocess.run(
            [sys.executable, "scripts/publish/assist.py", "--next-target"],
            cwd=REPO_ROOT, env=env, capture_output=True, text=True,
        )
        self.assertEqual(target.returncode, 0, target.stdout + target.stderr)
        self.assertEqual(target.stdout.strip().split(), ["thunderkings-dragonwings", "en"])
        dry = subprocess.run(
            ["bash", "scripts/publish-all.sh", "--dry-run"],
            cwd=REPO_ROOT, env=env, capture_output=True, text=True,
        )
        self.assertEqual(dry.returncode, 0, dry.stdout + dry.stderr)
        self.assertIn("Next book: thunderkings-dragonwings (en)", dry.stdout)
        self.assertIn("Dry run: no browser connection, no changes.", dry.stdout)
        self.assertIn("kdp · hardcover", dry.stdout)


if __name__ == "__main__":
    unittest.main()
