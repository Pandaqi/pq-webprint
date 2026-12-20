"""Tests for listing drift detection and the publish.json write guard."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from bookpipe.config.loader import load_config
from bookpipe.errors import BuildError, StoreError
from bookpipe.listing import generate as listing_generate
from bookpipe.plugins import load_adapter
from bookpipe.runner import build_book
from bookpipe.stores import FillOptions, fill_book
from bookpipe.stores.fill import built_listing

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLE = REPO_ROOT / "examples" / "standalone-book"


class ListingDriftTests(unittest.TestCase):
    def test_compare_listings_ignores_generated_and_names_paths(self):
        expected = {
            "generated": "2026-01-01T00:00:00",
            "title": "Book",
            "languages": {"en": {"title": "Book", "keywords": ["a", "b"], "pages": 10}},
            "missing": [],
        }
        actual = json.loads(json.dumps(expected))
        actual["generated"] = "2026-02-02T00:00:00"
        self.assertEqual(listing_generate.compare_listings(expected, actual), [])

        actual["languages"]["en"]["title"] = "Hand Edited"
        actual["languages"]["en"]["keywords"] = ["a", "changed"]
        actual["extra"] = 1
        del actual["languages"]["en"]["pages"]
        diffs = listing_generate.compare_listings(expected, actual)
        joined = "\n".join(diffs)
        self.assertIn("extra: extra value in publish.json", joined)
        self.assertIn("languages.en.pages: missing from publish.json", joined)
        self.assertIn("languages.en.title:", joined)
        self.assertIn("Hand Edited", joined)
        self.assertIn("languages.en.keywords: list differs", joined)

    def test_hand_edit_stops_fill_and_write(self):
        if not EXAMPLE.is_dir():
            self.skipTest("standalone example is not beside the package")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "book"
            shutil.copytree(EXAMPLE, source)
            bundle = root / "out" / "standalone-example"
            (bundle / "en").mkdir(parents=True)
            for name in ("standalone-example-en.pdf", "standalone-example-en.epub", "cover.jpg"):
                (bundle / "en" / name).write_bytes(b"example " + name.encode("ascii"))
            manifest = {
                "formatVersion": 1,
                "bundle": "standalone-example",
                "title": "The Small Lantern",
                "languages": {
                    "en": {
                        "slug": "standalone-example",
                        "title": "The Small Lantern",
                        "page_count": 2,
                        "files": {
                            "pdf": "en/standalone-example-en.pdf",
                            "epub": "en/standalone-example-en.epub",
                            "cover_jpg": "en/cover.jpg",
                        },
                    }
                },
                "outputs": {},
            }
            (bundle / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            loaded = load_config(source / "standalone-book.printconfig")
            adapter = load_adapter(loaded)
            models = {"en": adapter.load_book(loaded, "en")}
            path, listing = listing_generate.write_listing(
                loaded, models, adapter, bundle_path=bundle
            )
            self.assertEqual(path, bundle / "publish.json")
            self.assertEqual(listing["title"], "The Small Lantern")

            # A recorded hash that does not match the file means a hand edit.
            tampered = json.loads(path.read_text(encoding="utf-8"))
            tampered["languages"]["en"]["title"] = "Hand Edited"
            path.write_text(json.dumps(tampered, indent=2), encoding="utf-8")
            old_hash = hashlib.sha256(
                json.dumps(listing, indent=2, ensure_ascii=False).encode("utf-8")
            ).hexdigest()
            with self.assertRaises(BuildError) as caught:
                listing_generate.write_listing(
                    loaded, models, adapter, bundle_path=bundle, previous_hash=old_hash
                )
            message = str(caught.exception)
            self.assertIn("languages.en.title", message)
            self.assertIn("Hand Edited", message)
            self.assertIn("bookpipe build", message)

            with self.assertRaises(StoreError) as caught:
                built_listing(loaded, bundle)
            self.assertIn("languages.en.title", str(caught.exception))
            self.assertIn("bookpipe build", str(caught.exception))

            # With the current file hash, regeneration proceeds.
            current_hash = hashlib.sha256(path.read_bytes()).hexdigest()
            path2, _listing2 = listing_generate.write_listing(
                loaded, models, adapter, bundle_path=bundle, previous_hash=current_hash
            )
            self.assertEqual(json.loads(path2.read_text(encoding="utf-8"))["languages"]["en"]["title"], "The Small Lantern")

    def _two_language_project(self, root: Path):
        source = root / "book"
        shutil.copytree(EXAMPLE, source)
        (source / "bookpipe.project.json").write_text(json.dumps({
            "formatVersion": 1, "outputDir": "out", "storeDir": "store",
        }), encoding="utf-8")
        config_path = source / "standalone-book.printconfig"
        config = json.loads(config_path.read_text(encoding="utf-8"))
        config["projectFile"] = "bookpipe.project.json"
        config["languages"]["nl"] = {"slug": "livre-test"}
        config_path.write_text(json.dumps(config, indent=2), encoding="utf-8")
        bundle = root / "out" / "standalone-example"
        lang_dir = bundle / "en"
        lang_dir.mkdir(parents=True)
        files = {}
        for key, name in (
            ("pdf", "standalone-example-en.pdf"),
            ("epub", "standalone-example-en.epub"),
            ("cover_jpg", "cover.jpg"),
            ("paperback_wraparound_pdf", "paperback-wraparound.pdf"),
            ("d2d_paperback_wraparound_pdf", "paperback-wraparound-d2d.pdf"),
            ("hardcover_wraparound_pdf", "hardcover-wraparound.pdf"),
        ):
            (lang_dir / name).write_bytes(b"example " + name.encode("ascii"))
            files[key] = f"en/{name}"
        manifest = {
            "formatVersion": 1,
            "bundle": "standalone-example",
            "title": "The Small Lantern",
            "languages": {
                "en": {
                    "slug": "standalone-example",
                    "title": "The Small Lantern",
                    "page_count": 2,
                    "files": files,
                }
            },
        }
        (bundle / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        return load_config(config_path), root / "out"

    def test_partial_language_build_keeps_full_listing_for_fill(self):
        if not EXAMPLE.is_dir():
            self.skipTest("standalone example is not beside the package")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            loaded, out = self._two_language_project(root)
            result = build_book(
                loaded, languages=["en"], stages=["listing"], out=out
            )
            self.assertIn("listing", result["built"])
            publish = json.loads((out / "standalone-example" / "publish.json").read_text(encoding="utf-8"))
            self.assertEqual(list(publish["languages"]), ["en"])
            self.assertIn({"language": "nl", "reason": "no interior"}, publish["skipped"])
            capture = io.StringIO()
            with contextlib.redirect_stdout(capture):
                code = fill_book(loaded, FillOptions(
                    dry_run=True, force=True, out=str(out)
                ))
            text = capture.getvalue()
            self.assertEqual(code, 0, text)
            self.assertIn("skipping 'nl'", text)
            self.assertEqual(text.count("Dry run: no browser connection, no changes."), 5)

    def test_fresh_listing_stage_stops_on_hand_edit(self):
        if not EXAMPLE.is_dir():
            self.skipTest("standalone example is not beside the package")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            loaded, out = self._two_language_project(root)
            build_book(loaded, languages=["en"], stages=["listing"], out=out)
            publish_path = out / "standalone-example" / "publish.json"
            publish = json.loads(publish_path.read_text(encoding="utf-8"))
            publish["languages"]["en"]["title"] = "Hand Edited"
            publish_path.write_text(json.dumps(publish, indent=2), encoding="utf-8")
            with self.assertRaises(BuildError) as caught:
                build_book(loaded, languages=["en"], stages=["listing"], out=out)
            message = str(caught.exception)
            self.assertIn("languages.en.title", message)
            self.assertIn("Hand Edited", message)
            self.assertIn("bookpipe build", message)

    def test_built_listing_passes_when_listing_matches(self):
        if not EXAMPLE.is_dir():
            self.skipTest("standalone example is not beside the package")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / "book"
            shutil.copytree(EXAMPLE, source)
            bundle = root / "out" / "standalone-example"
            (bundle / "en").mkdir(parents=True)
            for name in ("standalone-example-en.pdf", "standalone-example-en.epub", "cover.jpg"):
                (bundle / "en" / name).write_bytes(b"example")
            manifest = {
                "formatVersion": 1,
                "bundle": "standalone-example",
                "languages": {
                    "en": {
                        "slug": "standalone-example",
                        "title": "The Small Lantern",
                        "page_count": 2,
                        "files": {
                            "pdf": "en/standalone-example-en.pdf",
                            "epub": "en/standalone-example-en.epub",
                            "cover_jpg": "en/cover.jpg",
                        },
                    }
                },
            }
            (bundle / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            loaded = load_config(source / "standalone-book.printconfig")
            adapter = load_adapter(loaded)
            models = {"en": adapter.load_book(loaded, "en")}
            listing_generate.write_listing(loaded, models, adapter, bundle_path=bundle)
            path, existing = built_listing(loaded, bundle)
            self.assertEqual(path, bundle / "publish.json")
            self.assertEqual(existing["languages"]["en"]["title"], "The Small Lantern")


if __name__ == "__main__":
    unittest.main()
