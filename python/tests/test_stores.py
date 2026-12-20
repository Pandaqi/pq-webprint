"""Tests for the generic store layer: fields, prices, categories, guards."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from bookpipe import artifacts
from bookpipe.config.loader import load_config
from bookpipe.errors import StoreError
from bookpipe.stores import categories, d2d, fields, guards, locales, state, web


def _write_project_and_config(root: Path):
    project = {
        "formatVersion": 1,
        "outputDir": "out",
        "storeDir": "store",
        "stores": {
            "d2d": {"oldSearchTerms": ["old term", "oud woord"]},
            "locales": {
                "en": {"label": "English", "kdp": "english", "marketplace": "US", "currency": "USD"},
                "fr": {"label": "French", "kdp": "french", "marketplace": "FR", "currency": "EUR"},
            },
            "categoryPaths": {
                "kdp": {
                    "ebook": {
                        "en": {
                            "fantasy": ["Fiction", "Fantasy", "Epic"],
                            "short stories": ["Fiction", "Short Stories", "Single Authors"],
                            "mythology": ["Fiction", "Mythology", "Folklore"],
                            "travel": ["Travel", "Specialty Travel", "General"],
                        },
                        "fr": {"fantasy": ["Livres", "Fantaisie", "Épique"]},
                    },
                    "print": {
                        "en": {
                            "fantasy": ["Fiction", "Fantasy", "Print Epic"],
                            "short stories": ["Fiction", "Short Stories", "Print Stories"],
                        },
                        "fr": {},
                    },
                },
                "d2d": {
                    "en": {
                        "fantasy": {"code": "FIC009000", "path": "FICTION / Fantasy / General"},
                        "short stories": {"code": "FIC029000", "path": "FICTION / Short Stories"},
                        "mythology": {"code": "FIC010000", "path": "FICTION / Fairy Tales"},
                        "sagas": {"code": "FIC008000", "path": "FICTION / Sagas"},
                        "action & adventure": {"code": "FIC002000", "path": "FICTION / Action & Adventure"},
                        "romance": {"code": "FIC027000", "path": "FICTION / Romance / General"},
                        "travel": {"code": "TRV000000", "path": "TRAVEL / General"},
                    },
                    "fr": {},
                },
            },
        },
    }
    (root / "bookpipe.project.json").write_text(json.dumps(project), encoding="utf-8")
    config = {
        "formatVersion": 1,
        "id": "test-book",
        "author": "Test Author",
        "projectFile": "bookpipe.project.json",
        "source": {
            "adapter": "markdown",
            "root": "book",
            "title": "Test Book",
            "subtitle": "A Subtitle",
            "blurb": "A test blurb.",
        },
        "languages": {
            "en": {
                "slug": "test-book",
                "store": {
                    "title": "Test Book",
                    "subtitle": "A Subtitle",
                    "description": "<p>English description</p>",
                    "keywords": ["one", "two", "three"],
                    "categories": ["Fantasy", "Short stories", "Mythology", "Sagas"],
                    "series": {"title": "Test Series", "number": 2},
                    "isbn": {"paperback": "111-111", "hardcover": "222-222"},
                    "print": {
                        "trimSize": "5.5 x 8.5",
                        "bleed": "No bleed",
                        "paper": "Cream",
                        "paperKdp": "Groundwood",
                        "paperHardcover": "White",
                        "coverFinish": "Matte",
                    },
                    "prices": {
                        "kdp": {"ebook": 4.99, "paperback": 14.99, "hardcover": 19.99},
                        "d2d": {"ebook": 3.99, "paperback": 12.99},
                    },
                },
            },
            "fr": {
                "slug": "livre-test",
                "store": {
                    "title": "Livre Test",
                    "description": "<p>Description française</p>",
                    "categories": ["fantasy", "unknown"],
                    "prices": {"kdp": {"ebook": 5.5, "paperback": 12.25}},
                    "locale": {"label": "French (Canada)", "marketplace": "FR", "currency": "CAD"},
                    "categoryPaths": {
                        "d2d": {
                            "fr": {"fantasy": {"code": "FIC009000", "path": "FICTION / Fantasy / General"}}
                        }
                    },
                },
            },
        },
        "pdf": {"theme": "plain"},
        "epub": {"theme": "plain"},
        "cover": {"theme": "plain"},
        "publish": {
            "kdp": {"editions": ["ebook", "paperback", "hardcover"], "allowCreateNew": False},
            "d2d": {"editions": ["ebook", "paperback"]},
        },
    }
    path = root / "test-book.printconfig"
    path.write_text(json.dumps(config), encoding="utf-8")
    return load_config(path)


def _entry(lang: str = "en") -> dict:
    return {
        "title": "Test Book" if lang == "en" else "Livre Test",
        "subtitle": "A Subtitle" if lang == "en" else "",
        "author": "Test Author",
        "description": "<p>Description</p>",
        "keywords": ["one", "two"],
        "categories": ["Fantasy"],
        "language": lang,
        "series": {"title": "Test Series", "number": 2},
        "isbn": {"paperback": "111-111", "hardcover": "222-222"},
        "print": {
            "trim_size": "5.5 x 8.5",
            "bleed": "No bleed",
            "paper": "Cream",
            "cover_finish": "Matte",
        },
        "prices": {"ebook": 4.99, "paperback": 14.99, "hardcover": 19.99},
        "files": {},
    }


class StoreFieldTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.loaded = _write_project_and_config(self.root)

    def tearDown(self):
        self.temp.cleanup()

    def test_platform_prices_use_config_per_platform_with_fallback(self):
        listing = _entry("en")
        en_kdp = fields.entry_for_platform(self.loaded, "en", "kdp", {"languages": {}}, listing)
        self.assertEqual(en_kdp["prices"], {"ebook": 4.99, "paperback": 14.99, "hardcover": 19.99})
        en_d2d = fields.entry_for_platform(self.loaded, "en", "d2d", {"languages": {}}, listing)
        self.assertEqual(en_d2d["prices"], {"ebook": 3.99, "paperback": 12.99})
        self.assertEqual(listing["prices"]["ebook"], 4.99)  # the original entry stays unchanged
        fr = _entry("fr")
        fr["prices"] = {"ebook": 7.77, "paperback": 15.55, "hardcover": 22.22}
        fr_kdp = fields.entry_for_platform(self.loaded, "fr", "kdp", {"languages": {}}, fr)
        self.assertEqual(fr_kdp["prices"], {"ebook": 5.5, "paperback": 12.25, "hardcover": 22.22})
        fr_d2d = fields.entry_for_platform(self.loaded, "fr", "d2d", {"languages": {}}, fr)
        self.assertEqual(fr_d2d["prices"], {"ebook": 7.77, "paperback": 15.55})

    def test_field_mapping_per_platform_and_edition(self):
        entry = _entry("en")
        for platform in ("kdp", "d2d"):
            mapped = fields.entry_for_platform(self.loaded, "en", platform, {}, entry)
            ebook = fields.field_values(self.loaded, "en", mapped, platform, "ebook")
            self.assertEqual(ebook["title"], "Test Book")
            self.assertEqual(ebook["subtitle"], "A Subtitle")
            self.assertEqual(ebook["author"], "Test Author")
            self.assertEqual(ebook["description"], "<p>Description</p>")
            self.assertEqual(ebook["keywords"], "one, two")
            self.assertEqual(ebook["language"], "English")
            self.assertEqual(ebook["series_title"], "Test Series")
            self.assertEqual(ebook["series_number"], "2")
            self.assertEqual(ebook["trim_size"], "5.5 x 8.5")
            self.assertEqual(ebook["paper"], "Cream")
            self.assertEqual(ebook["cover_finish"], "Matte")
            self.assertIn("price_ebook", ebook)
            for key in ("price_paperback", "price_hardcover", "isbn_paperback", "isbn_hardcover"):
                self.assertNotIn(key, ebook)

        kdp_pb = fields.field_values(
            self.loaded, "en", fields.entry_for_platform(self.loaded, "en", "kdp", {}, entry),
            "kdp", "paperback",
        )
        self.assertEqual(kdp_pb["price_paperback"], "14.99")
        self.assertEqual(kdp_pb["isbn_paperback"], "111-111")
        for key in ("price_ebook", "price_hardcover", "isbn_hardcover"):
            self.assertNotIn(key, kdp_pb)

        kdp_hc = fields.field_values(
            self.loaded, "en", fields.entry_for_platform(self.loaded, "en", "kdp", {}, entry),
            "kdp", "hardcover",
        )
        self.assertEqual(kdp_hc["price_hardcover"], "19.99")
        self.assertEqual(kdp_hc["isbn_hardcover"], "222-222")
        for key in ("price_ebook", "price_paperback", "isbn_paperback"):
            self.assertNotIn(key, kdp_hc)

        fr = fields.field_values(
            self.loaded, "fr", fields.entry_for_platform(self.loaded, "fr", "kdp", {}, _entry("fr")),
            "kdp", "ebook",
        )
        self.assertEqual(fr["language"], "French (Canada)")
        self.assertEqual(fr["price_ebook"], "5.5")

    def test_edition_files_and_file_check(self):
        self.assertEqual(
            fields.edition_files("d2d", "paperback"),
            ("interior_pdf", "d2d_paperback_wraparound_pdf"),
        )
        self.assertEqual(
            fields.edition_files("kdp", "paperback"),
            ("interior_pdf", "paperback_wraparound_pdf"),
        )
        for edition in ("ebook", "paperback", "hardcover"):
            self.assertIn(edition, fields.ALLOWED_EDITIONS["kdp"])
        self.assertEqual(fields.ALLOWED_EDITIONS["d2d"], ("ebook", "paperback"))
        bundle = self.root / "bundle"
        (bundle / "en").mkdir(parents=True)
        for name in ("book.epub", "cover.jpg", "interior.pdf", "d2d.pdf", "kdp.pdf"):
            (bundle / "en" / name).write_bytes(b"x")
        entry = {
            "files": {
                "epub": "en/book.epub",
                "cover_jpg": "en/cover.jpg",
                "interior_pdf": "en/interior.pdf",
                "d2d_paperback_wraparound_pdf": "en/d2d.pdf",
                "paperback_wraparound_pdf": "en/kdp.pdf",
            }
        }
        files, keys = fields.job_files("test-book", "en", "d2d", "paperback", entry, bundle)
        self.assertEqual(keys, ("interior_pdf", "d2d_paperback_wraparound_pdf"))
        self.assertEqual(set(files), set(keys))
        with self.assertRaises(StoreError):
            fields.job_files("test-book", "en", "kdp", "hardcover", entry, bundle)
        with self.assertRaises(StoreError):
            fields.job_files("test-book", "en", "d2d", "ebook", entry, bundle, override=["nope"])
        with self.assertRaises(StoreError):
            fields.validate_values("test-book", "en", {"title": "T", "author": "A", "description": "", "language": "English"})

    def test_locales_and_overrides(self):
        self.assertEqual(locales.locale_for(self.loaded, "en")["marketplace"], "US")
        fr = locales.locale_for(self.loaded, "fr")
        self.assertEqual(fr, {
            "label": "French (Canada)", "kdp": "french",
            "marketplace": "FR", "currency": "CAD",
        })
        de = locales.locale_for(self.loaded, "de")
        self.assertEqual(de["label"], "de")
        self.assertEqual(de["currency"], "USD")
        self.assertEqual(de["marketplace"], "")

    def test_kdp_categories_follow_language_and_mode(self):
        store = fields.store_for(self.loaded, "en")
        categories_list = ["Fantasy", "Short stories", "Mythology", "Sagas"]
        has_tree, paths = categories.kdp_category_paths(
            self.loaded, "en", store, categories_list, "ebook"
        )
        self.assertTrue(has_tree)
        self.assertEqual(paths, [
            ("Fiction", "Fantasy", "Epic"),
            ("Fiction", "Short Stories", "Single Authors"),
            ("Fiction", "Mythology", "Folklore"),
        ])
        has_tree, paths = categories.kdp_category_paths(
            self.loaded, "en", store, ["Fantasy", "Short stories"], "print"
        )
        self.assertTrue(has_tree)
        self.assertEqual(paths, [
            ("Fiction", "Fantasy", "Print Epic"),
            ("Fiction", "Short Stories", "Print Stories"),
        ])
        has_tree, paths = categories.kdp_category_paths(
            self.loaded, "fr", fields.store_for(self.loaded, "fr"), ["fantasy"], "print"
        )
        self.assertFalse(has_tree)
        self.assertEqual(paths, [])
        has_tree, paths = categories.kdp_category_paths(
            self.loaded, "fr", fields.store_for(self.loaded, "fr"), ["fantasy"], "ebook"
        )
        self.assertEqual(paths, [("Livres", "Fantaisie", "Épique")])
        has_tree, paths = categories.kdp_category_paths(
            self.loaded, "de", None, ["fantasy"], "ebook"
        )
        self.assertEqual((has_tree, paths), (False, []))

    def test_d2d_bisac_limits_and_override(self):
        store = fields.store_for(self.loaded, "en")
        wanted = categories.d2d_bisac(
            self.loaded, "en", store,
            ["Fantasy", "Short stories", "Mythology", "Sagas", "Action & adventure",
             "Romance", "Travel", "Unknown"],
        )
        self.assertEqual(len(wanted), 5)
        self.assertEqual([item["code"] for item in wanted], [
            "FIC009000", "FIC029000", "FIC010000", "FIC008000", "FIC002000",
        ])
        self.assertEqual(wanted[0]["literal"], "FICTION / Fantasy / General")
        fr = fields.store_for(self.loaded, "fr")
        wanted_fr = categories.d2d_bisac(self.loaded, "fr", fr, ["fantasy", "unknown"])
        self.assertEqual(len(wanted_fr), 1)
        self.assertEqual(wanted_fr[0]["literal"], "FICTION / Fantasy / General")
        self.assertEqual(categories.d2d_bisac(self.loaded, "de", None, ["fantasy"]), [])

    def test_old_search_terms_come_from_project(self):
        self.assertEqual(d2d.old_search_terms(self.loaded), ("old term", "oud woord"))

    def test_kdp_state_migration_and_d2d_state(self):
        loaded = self.loaded
        out = artifacts.output_root(loaded)
        out.mkdir(parents=True, exist_ok=True)
        (out / ".kdp-state.json").write_text(json.dumps({
            "test-book:en:ebook": {"id": "ABC123"},
            "test-book:en:paperback": {"id": "OLDSEPARATE"},
        }), encoding="utf-8")
        self.assertEqual(state.kdp_listing(state.load_kdp_state(loaded), "test-book", "en"), {"ebook": "ABC123"})
        kdp_state = state.KdpState(loaded)
        kdp_state.remember("test-book", "en", "paperback", "P2")
        saved = state.load_kdp_state(loaded)
        self.assertEqual(saved, {"test-book:en": {"ebook": "ABC123", "paperback": "P2"}})
        kdp_state.remember("test-book", "en", "hardcover", "H3")
        saved = state.load_kdp_state(loaded)
        self.assertEqual(saved["test-book:en"], {"ebook": "ABC123", "paperback": "P2", "hardcover": "H3"})

        state.mark_d2d_done(loaded, "test-book", "en", "paperback")
        state.mark_d2d_done(loaded, "test-book", "en", "ebook")
        self.assertEqual(
            (out / ".publish-state.json").read_text(encoding="utf-8").strip(),
            json.dumps(["test-book:en:d2d:ebook", "test-book:en:d2d:paperback"], indent=2),
        )
        self.assertEqual(
            state.load_publish_state(loaded),
            {"test-book:en:d2d:ebook", "test-book:en:d2d:paperback"},
        )


class _FakeItem:
    def __init__(self, text, log, visible=True, enabled=True, checked=False):
        self.text = text
        self.value = text
        self.log = log
        self.visible = visible
        self.enabled = enabled
        self.checked = checked

    def inner_text(self):
        return self.text

    def get_attribute(self, name):
        if name == "value":
            return self.value
        if name == "aria-checked":
            return "true" if self.checked else "false"
        return None

    def is_visible(self):
        return self.visible

    def is_enabled(self):
        return self.enabled

    def is_checked(self):
        return self.checked

    def click(self):
        self.log.append(self.text)


class _FakeLocator:
    def __init__(self, items):
        self.items = list(items)

    @property
    def first(self):
        return self.items[0] if self.items else _FakeItem("", [], visible=False)

    def count(self):
        return len(self.items)

    def nth(self, index):
        return self.items[index]


class _FakePage:
    def __init__(self, items_by_selector, title="Test page"):
        self.items = items_by_selector
        self.log = []
        self.title_text = title
        for items in self.items.values():
            for item in items:
                item.log = self.log

    def title(self):
        return self.title_text

    def locator(self, selector):
        return _FakeLocator(self.items.get(selector, []))

    def get_by_text(self, text, exact=False):
        items = []
        for group in self.items.values():
            for item in group:
                if (item.text == text) if exact else (text in item.text):
                    items.append(item)
        return _FakeLocator(items)

    def wait_for_timeout(self, _ms):
        pass


class GuardTests(unittest.TestCase):
    def test_forbidden_words(self):
        for text in (
            "Publish", "Publish Your Paperback Book", "publish", "Release", "Submit",
            "Submit changes", "Place Order", "Confirm and Publish",
        ):
            self.assertTrue(guards.is_forbidden(text), text)
        for text in ("Save and Continue", "Next", "Continue", "Save as Draft", "Add another category", ""):
            self.assertFalse(guards.is_forbidden(text), text)
        with self.assertRaises(StoreError):
            guards.assert_allowed("Publish Your Kindle eBook")
        self.assertEqual(guards.assert_allowed("Save and Continue"), "Save and Continue")

    def test_published_d2d_guard(self):
        with self.assertRaises(StoreError):
            guards.check_published_d2d("You have 0 change tokens.")
        guards.check_published_d2d("You have 2 change tokens.")

    def test_click_helpers_never_click_final_actions(self):
        page = _FakePage({
            "#save": [_FakeItem("Publish Your Book", []), _FakeItem("Save and Continue", [])],
            "button, input[type=submit], a[role=button]": [
                _FakeItem("Publish Your Book", []), _FakeItem("Save as Draft", []),
            ],
        })
        self.assertEqual(web.click_continue(page, ["#save"]), "Save and Continue")
        self.assertEqual(page.log, ["Save and Continue"])

        only_final = _FakePage({
            "#save": [_FakeItem("Publish Your Book", [])],
            "button, input[type=submit], a[role=button]": [
                _FakeItem("Publish Your Book", []), _FakeItem("Release my book", []),
            ],
        })
        self.assertIsNone(web.click_continue(only_final, ["#save"], timeout=0))
        self.assertEqual(only_final.log, [])
        self.assertIsNone(web.click_first(only_final, ["#save"]))
        self.assertFalse(web.click_text(only_final, "Publish"))
        self.assertEqual(only_final.log, [])

    def test_visible_forbidden_finds_page_button_or_title(self):
        page = _FakePage({
            "button, input[type=submit], [role=button]": [
                _FakeItem("Publish Your Paperback Book", []),
            ],
        })
        self.assertEqual(guards.visible_forbidden(page), "Publish Your Paperback Book")
        titled = _FakePage({}, title="Publish your book")
        self.assertEqual(guards.visible_forbidden(titled), "Publish your book")
        clean = _FakePage({
            "button, input[type=submit], [role=button]": [_FakeItem("Save and Continue", [])],
        })
        self.assertIsNone(guards.visible_forbidden(clean))


if __name__ == "__main__":
    unittest.main()
