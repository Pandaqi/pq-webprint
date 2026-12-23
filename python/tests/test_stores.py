"""Tests for the generic store layer: fields, prices, categories, guards."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from bookpipe import artifacts
from bookpipe.cover import spec as cover_spec
from bookpipe.config.loader import load_config
from bookpipe.errors import StoreError
from bookpipe.listing import generate as listing_generate
from bookpipe.stores import categories, d2d, fields, fill as fill_mod, guards, kdp, locales, state, web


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

    def test_expanded_distribution_defaults_and_overrides(self):
        def flag(edition, platform="kdp"):
            entry = fields.entry_for_platform(
                self.loaded, "en", platform, {}, _entry("en"), edition=edition
            )
            return entry["expanded_distribution"]

        self.assertTrue(flag("paperback"))
        self.assertFalse(flag("hardcover"))
        self.assertFalse(flag("ebook"))
        self.assertFalse(flag("paperback", "d2d"))
        store = self.loaded.data["languages"]["en"]["store"]
        store["expandedDistribution"] = False
        self.assertFalse(flag("paperback"))
        store["expandedDistribution"] = True
        self.assertTrue(flag("hardcover"))
        store.pop("expandedDistribution")
        store["editions"] = {
            "paperback": {"kdp": {"expandedDistribution": False}},
            "hardcover": {"expandedDistribution": False},
        }
        self.assertFalse(flag("paperback"))
        self.assertFalse(flag("hardcover"))
        entry = fields.entry_for_platform(
            self.loaded, "en", "kdp", {}, _entry("en"), edition="ebook"
        )
        values = fields.field_values(self.loaded, "en", entry, "kdp", "ebook")
        self.assertEqual(values["expanded_distribution"], "")

    def test_reading_age_maps_to_d2d_age_range(self):
        self.assertEqual(fields.reading_age_label({"min": 9, "max": 12}), "9-12")
        self.assertEqual(fields.reading_age_label({"min": 9}), "9-12")
        self.assertEqual(fields.reading_age_label({"min": 13}), "13 and Up")
        self.assertEqual(fields.reading_age_label({}), "")
        self.assertEqual(fields.reading_age_label({"min": 8, "max": 17}), "9-12")
        self.assertEqual(fields.reading_age_label({"min": 7, "max": 17}), "9-12")
        self.assertEqual(fields.reading_age_label({"min": 3, "max": 5}), "3-5")
        self.assertEqual(fields.reading_age_label({"min": 13, "max": 17}), "13 and Up")
        self.assertEqual(fields.reading_age_label({"min": 12, "max": 15}), "13 and Up")
        entry = _entry("en")
        entry["reading_age"] = {"min": 9, "max": 12}
        values = fields.field_values(self.loaded, "en", entry, "d2d", "ebook")
        self.assertEqual(values["reading_age"], "9-12")

    def test_kdp_options_from_store(self):
        store = self.loaded.data["languages"]["en"]["store"]
        store["kdp"] = {
            "accessibility": {"images": "all"},
            "drm": False,
            "royaltyRate": 70,
        }
        store["editions"] = {"ebook": {"kdp": {"drm": True}}}
        ebook = fields.entry_for_platform(
            self.loaded, "en", "kdp", {}, _entry("en"), edition="ebook"
        )
        self.assertEqual(ebook["kdp_options"], store["kdp"])
        paperback = fields.entry_for_platform(
            self.loaded, "en", "kdp", {}, _entry("en"), edition="paperback"
        )
        self.assertEqual(paperback["kdp_options"], store["kdp"])
        self.assertIsNot(paperback["kdp_options"], ebook["kdp_options"])
        d2d = fields.entry_for_platform(
            self.loaded, "en", "d2d", {}, _entry("en"), edition="ebook"
        )
        self.assertNotIn("kdp_options", d2d)

    def test_kdp_ai_levels_and_accessibility_mapping(self):
        self.assertEqual(kdp.ai_content_levels(False), {})
        levels = kdp.ai_content_levels({"texts": "entire-extensive", "translations": "some-minimal"})
        self.assertEqual(levels["texts"][0], "ENTIRE_AND_EXTENSIVE")
        self.assertEqual(levels["images"][0], "NONE")
        self.assertEqual(
            levels["translations"],
            ("PARTIAL_AND_MINIMAL", "Some sections, with minimal or no editing"),
        )
        self.assertEqual(kdp.ai_content_levels({"images": "few-minimal"})["images"][0], "FEW_AND_MINIMAL")
        with self.assertRaises(StoreError):
            kdp.ai_content_levels({"texts": "all"})
        self.assertEqual(kdp.ACCESSIBILITY_IMAGES["all"], "readable")
        self.assertEqual(kdp.ACCESSIBILITY_IMAGES["some"], "partially_readable")
        entry = {"kdp_options": {"drm": True, "accessibility": {"images": "all"}}}
        self.assertTrue(kdp.kdp_option(entry, "drm", False))
        self.assertEqual(kdp.kdp_option(entry, "royaltyRate", 70), 70)
        self.assertFalse(kdp.kdp_option({}, "drm", False))

    def test_adopt_values(self):
        self.assertEqual(
            kdp.parse_adopt(["W7MY85SCN5G", "ebook=AQQW6TK1H9TYP", " paperback = P2 "]),
            [("", "W7MY85SCN5G"), ("ebook", "AQQW6TK1H9TYP"), ("paperback", "P2")],
        )
        self.assertEqual(kdp.parse_adopt(None), [])
        with self.assertRaises(StoreError):
            kdp.parse_adopt(["d2d=ABC123"])
        with self.assertRaises(StoreError):
            kdp.parse_adopt(["ebook="])

    def test_adopt_skips_ids_already_in_the_state_file(self):
        class _State:
            def __init__(self):
                self.saved = {"paperback": "W7MY85SCN5G"}

            def listing(self, bundle, lang):
                return dict(self.saved)

            def remember(self, bundle, lang, edition, title_id):
                self.saved[edition] = title_id

        state = _State()
        # Ids already saved for this book and language need no bookshelf check,
        # so no browser page is touched and the same command can run again.
        self.assertEqual(kdp.adopt_drafts(None, state, "book", "en", ["W7MY85SCN5G"]), {})
        self.assertEqual(
            kdp.adopt_drafts(None, state, "book", "en", ["paperback=W7MY85SCN5G"]), {}
        )
        self.assertEqual(state.saved, {"paperback": "W7MY85SCN5G"})
        out = io.StringIO()
        with redirect_stdout(out):
            kdp.adopt_drafts(None, state, "book", "en", ["W7MY85SCN5G"])
        self.assertIn("paperback W7MY85SCN5G is already saved", out.getvalue())

    def test_selectors_are_scoped_to_the_platform(self):
        from bookpipe.stores import fill

        data = json.loads(fill.DEFAULT_SELECTORS.read_text(encoding="utf-8"))
        d2d_selectors = fill.platform_selectors(data, "d2d")
        self.assertIn("age_range_combo", d2d_selectors)
        self.assertIn("input[placeholder='YYYY-MM-DD']", d2d_selectors["release_date"])
        self.assertNotIn("kdp", d2d_selectors)
        self.assertEqual(fill.platform_selectors({"continue": ["#go"]}, "d2d"), {"continue": ["#go"]})

    def test_d2d_rights_radio_waits_and_checks_selected_state(self):
        class _Radio(_FakeItem):
            def __init__(self):
                super().__init__("", [], checked=False)

            def click(self):
                self.checked = True
                self.log.append("radio")

        class _PricePage(_FakePage):
            url = "https://draft2digital.com/book/p/1/price"

        radio = _Radio()
        page = _PricePage({"#rights-confirm-radio-0": [radio]})
        d2d.handle_rights(page, {"rights_own": ["#rights-confirm-radio-0"]})
        self.assertTrue(radio.checked)
        self.assertEqual(page.log, ["radio"])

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

    def test_category_pool_must_and_option(self):
        value = {
            "must": ["Core", "Second", "core"],
            "option": ["Opt A", "Opt B", "Opt C", "Opt D"],
        }
        first = listing_generate.resolve_categories(value, "book-one", "en")
        self.assertEqual(first, listing_generate.resolve_categories(value, "book-one", "en"))
        self.assertEqual(first[:2], ["Core", "Second"])
        self.assertEqual(sorted(first[2:]), ["Opt A", "Opt B", "Opt C", "Opt D"])
        orders = {
            tuple(listing_generate.resolve_categories(value, f"book-{n}", "en")[2:])
            for n in range(8)
        }
        self.assertGreater(len(orders), 1)
        self.assertEqual(
            listing_generate.resolve_categories(["A", "B"], "book-one", "en"), ["A", "B"]
        )

    def test_category_pool_fills_kdp_and_d2d_slots(self):
        store = dict(fields.store_for(self.loaded, "en"))
        store["categories"] = {
            "must": ["Fantasy"],
            "option": ["Unknown", "Travel", "Mythology", "Short stories"],
        }
        pool = listing_generate.resolve_categories(store["categories"], "test-book", "en")
        has_tree, paths = categories.kdp_category_paths(self.loaded, "en", store, pool, "ebook")
        self.assertTrue(has_tree)
        self.assertEqual(len(paths), 3)
        self.assertEqual(paths[0], ("Fiction", "Fantasy", "Epic"))
        wanted = categories.d2d_bisac(
            self.loaded, "en", store,
            ["Unknown", "Fantasy", "Short stories", "Mythology", "Travel", "Sagas",
             "Action & adventure", "Romance"],
        )
        self.assertEqual(len(wanted), 5)
        self.assertEqual(wanted[0]["code"], "FIC009000")
        self.loaded.data["languages"]["en"]["store"]["editions"] = {
            "ebook": {"categories": {"must": ["Travel"], "option": ["Fantasy", "Short stories"]}}
        }
        entry = fields.entry_for_platform(self.loaded, "en", "kdp", {}, _entry("en"), edition="ebook")
        self.assertEqual(entry["categories"][0], "Travel")
        self.assertEqual(sorted(entry["categories"][1:]), ["Fantasy", "Short stories"])

    def test_keyword_pool_must_and_option(self):
        value = {
            "must": ["Core", "Second", "core"],
            "option": ["Opt A", "Opt B", "Opt C", "Opt D"],
        }
        first = listing_generate.resolve_keywords(value, "book-one", "en")
        self.assertEqual(first, listing_generate.resolve_keywords(value, "book-one", "en"))
        self.assertEqual(first[:2], ["Core", "Second"])
        self.assertEqual(sorted(first[2:]), ["Opt A", "Opt B", "Opt C", "Opt D"])
        orders = {
            tuple(listing_generate.resolve_keywords(value, f"book-{n}", "en")[2:])
            for n in range(8)
        }
        self.assertGreater(len(orders), 1)
        self.assertEqual(
            listing_generate.resolve_keywords(["A", "B"], "book-one", "en"), ["A", "B"]
        )
        kdp_order = listing_generate.resolve_keywords(value, "book-one", "en", "kdp")
        d2d_order = listing_generate.resolve_keywords(value, "book-one", "en", "d2d")
        self.assertEqual(kdp_order[:2], ["Core", "Second"])
        self.assertEqual(sorted(kdp_order), sorted(d2d_order))

    def test_keyword_pool_edition_override(self):
        self.loaded.data["languages"]["en"]["store"]["editions"] = {
            "ebook": {"keywords": {"must": ["Must"], "option": ["A", "B"]}}
        }
        entry = fields.entry_for_platform(
            self.loaded, "en", "kdp", {}, _entry("en"), edition="ebook"
        )
        self.assertEqual(entry["keywords"][0], "Must")
        self.assertEqual(sorted(entry["keywords"][1:]), ["A", "B"])
        paperback = fields.entry_for_platform(
            self.loaded, "en", "kdp", {}, _entry("en"), edition="paperback"
        )
        self.assertEqual(paperback["keywords"], ["one", "two"])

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


class StoreHelperTests(unittest.TestCase):
    def test_kdp_paragraphs_wraps_plain_text_and_keeps_block_html(self):
        self.assertEqual(kdp.paragraphs("one\n\ntwo"), "<p>one</p><p>two</p>")
        self.assertEqual(kdp.paragraphs(""), "")
        html = "<p>One</p>\n<p><b>Two</b></p>"
        self.assertEqual(kdp.paragraphs(html), html)

    def test_d2d_price_matches_numeric_values(self):
        self.assertTrue(d2d._price_matches("4.99", "4.99"))
        self.assertTrue(d2d._price_matches("4.990", "4.99"))
        self.assertFalse(d2d._price_matches(None, "4.99"))
        self.assertFalse(d2d._price_matches("", "4.99"))
        self.assertFalse(d2d._price_matches("4.90", "4.99"))

    def test_d2d_final_approvals_are_verified(self):
        class _Toggle(_FakeItem):
            def click(self):
                self.checked = True
                self.log.append(self.text)

        items = {
            "#approve-proof": [_Toggle("proof", [], checked=False)],
            "#distribution-toggle": [_Toggle("dist", [], checked=False)],
        }
        page = _FakePage(items)
        selectors = {
            "proof_approval": ["#approve-proof"],
            "distribution_toggle": ["#distribution-toggle"],
        }
        d2d.handle_d2d_final(page, "paperback", {}, selectors)
        self.assertTrue(items["#approve-proof"][0].checked)
        self.assertTrue(items["#distribution-toggle"][0].checked)

        stuck = _FakePage({
            "#approve-proof": [_FakeItem("proof", [], checked=False)],
            "#distribution-toggle": [_Toggle("dist", [], checked=False)],
        })
        with self.assertRaises(StoreError):
            d2d.handle_d2d_final(stuck, "paperback", {}, selectors)


class D2DFlowTests(unittest.TestCase):
    def test_d2d_wrap_uses_cover_target_and_one_pixel_tolerance(self) -> None:
        import pymupdf

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            loaded = _write_project_and_config(root)
            loaded.data["cover"] = {"targets": {"d2d": {"paperback": {"spineExtra": 0.25}}}}
            cover = loaded.data["cover"]
            pages = 100
            expected = cover_spec.details("d2d", "paperback", pages, 5.5, 8.5, "Cream", cover)
            default = cover_spec.details("d2d", "paperback", pages, 5.5, 8.5, "Cream", None)
            self.assertNotEqual(expected["width_in"], default["width_in"])
            width_px = round(expected["width_in"] * 300)
            height_px = round(expected["height_in"] * 300)
            entry = {"pages": pages, "print": {"trim_size": "5.5 x 8.5", "paper": "Cream"}}

            def make_pdf(name: str, width: int, height: int) -> Path:
                document = pymupdf.open()
                document.new_page(width=width / 300 * 72, height=height / 300 * 72)
                path = root / name
                document.save(str(path))
                document.close()
                return path

            d2d.check_d2d_wrap(
                loaded, "test-book", "en", entry,
                {"d2d_paperback_wraparound_pdf": make_pdf("good.pdf", width_px, height_px)},
            )
            d2d.check_d2d_wrap(
                loaded, "test-book", "en", entry,
                {"d2d_paperback_wraparound_pdf": make_pdf("near.pdf", width_px + 1, height_px)},
            )
            with self.assertRaises(StoreError) as caught:
                d2d.check_d2d_wrap(
                    loaded, "test-book", "en", entry,
                    {"d2d_paperback_wraparound_pdf": make_pdf("wrong.pdf", width_px + 2, height_px)},
                )
            message = str(caught.exception)
            self.assertIn("configured D2D target", message)
            self.assertNotIn("live D2D template", message)

    def test_d2d_create_skips_controls_that_already_hold_values(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            loaded = _write_project_and_config(Path(temp))
            start = _FakeItem("START EBOOK", [])
            cover = _FakeItem("cover", [], checked=True)
            audience = _FakeItem("audience", [], checked=True)
            language = _FakeItem("English", [])
            series = _FakeItem("Test Series", [])
            page = _FakePage({
                "button#start-ebook-button": [start],
                "#front-cover-upload-1": [cover],
                "#target-audience-age-0": [audience],
                "#language[role=combobox]": [language],
                "#series[role=combobox]": [series],
            })
            selectors = {
                "cover_art_own": ["#front-cover-upload-1"],
                "audience_general": ["#target-audience-age-0"],
                "language_combo": ["#language[role=combobox]"],
                "series_combo": ["#series[role=combobox]"],
                "volume_number": ["#volumeNumber"],
                "search_terms": ["#searchTerms"],
                "age_range_combo": ["#age-range[role=combobox]"],
            }
            values = {"language": "English", "series_title": "Test Series"}
            with redirect_stdout(io.StringIO()):
                d2d.handle_d2d_create(page, values, selectors, loaded, "en", {})
            self.assertEqual(page.log, [])

            cover2 = _FakeItem("cover", [], checked=False)
            filename = _FakeItem("cover.jpg", [])
            audience2 = _FakeItem("audience", [], checked=True)
            page2 = _FakePage({
                "button#start-ebook-button": [_FakeItem("START EBOOK", [])],
                "#front-cover-upload-1": [cover2],
                "#upload-front-cover-fileName": [filename],
                "#target-audience-age-0": [audience2],
                "#language[role=combobox]": [_FakeItem("English", [])],
                "#series[role=combobox]": [_FakeItem("Test Series", [])],
            })
            with redirect_stdout(io.StringIO()):
                d2d.handle_d2d_create(page2, values, selectors, loaded, "en", {})
            self.assertEqual(page2.log, [])

    def test_d2d_create_fills_age_after_bisac_and_prints_selected(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            loaded = _write_project_and_config(Path(temp))
            age = _FakeItem("9-12", [])
            page = _FakePage({
                "button#start-ebook-button": [_FakeItem("START EBOOK", [])],
                "#front-cover-upload-1": [_FakeItem("cover", [], checked=True)],
                "#target-audience-age-0": [_FakeItem("audience", [], checked=True)],
                "#age-range[role=combobox]": [age],
            })
            selectors = {
                "cover_art_own": ["#front-cover-upload-1"],
                "audience_general": ["#target-audience-age-0"],
                "age_range_combo": ["#age-range[role=combobox]"],
                "volume_number": ["#volumeNumber"],
                "search_terms": ["#searchTerms"],
            }
            order = []
            output = io.StringIO()

            def fake_bisac(_page, _selected):
                order.append("bisac")
                return 0

            def fake_combo(_page, _selectors, label):
                order.append(f"age:{label}")
                return "9-12"

            with mock.patch.object(d2d, "select_d2d_bisac", fake_bisac), \
                    mock.patch.object(d2d.web, "choose_combo", fake_combo), \
                    redirect_stdout(output):
                d2d.handle_d2d_create(page, {"reading_age": "9-12"}, selectors, loaded, "en", {})
            self.assertEqual(order, ["bisac", "age:9-12"])
            self.assertIn("age 9-12", output.getvalue())

    def test_d2d_validation_text_reads_alerts_and_body_lines(self) -> None:
        page = _FakePage({
            "body": [_FakeItem("Save and Continue\nTitle is required\nPlease choose a language\nAll good", [])],
            "[role=alert]": [_FakeItem("Invalid cover file", [])],
        })
        text = d2d._d2d_validation_text(page)
        self.assertIn("Invalid cover file", text)
        self.assertIn("Title is required", text)
        self.assertIn("Please choose a language", text)
        self.assertNotIn("All good", text)
        self.assertNotIn("Save and Continue", text)

    def test_d2d_go_to_books_retries_and_reports_server_errors(self) -> None:
        class _BooksPage(_FakePage):
            def __init__(self, responses):
                super().__init__({})
                self.responses = responses
                self.calls = 0
                self.url = "https://draft2digital.com/book"

            def title(self):
                return "Bookshelf"

            def goto(self, *_args, **_kwargs):
                self.calls += 1
                state = self.responses[min(self.calls - 1, len(self.responses) - 1)]
                self.items = {"body": [_FakeItem(state, [])]}
                if state == "ready":
                    self.items["a.viewbook-link"] = [_FakeItem("Test Book", [], visible=True)]

        retry = _BooksPage(["502 Bad Gateway", "502 Bad Gateway", "ready"])
        d2d._go_to_books(retry)
        self.assertEqual(retry.calls, 3)

        broken = _BooksPage(["503 Service Unavailable"])
        with self.assertRaises(StoreError) as caught:
            d2d._go_to_books(broken)
        self.assertEqual(broken.calls, 3)
        self.assertIn("D2D server error", str(caught.exception))
        self.assertNotIn("Could not find the D2D book", str(caught.exception))


class FillTabTests(unittest.TestCase):
    def test_d2d_final_review_tabs_are_not_reused(self):
        class _Tab:
            def __init__(self, url):
                self.url = url

            def is_closed(self):
                return False

            def title(self):
                return "Draft2Digital"

            def goto(self, *_args, **_kwargs):
                pass

            def wait_for_timeout(self, _ms):
                pass

        class _Context:
            def __init__(self, pages):
                self.pages = pages
                self.created = None

            def new_page(self):
                self.created = _Tab("https://draft2digital.com/book")
                self.pages.append(self.created)
                return self.created

        final = _Tab("https://draft2digital.com/book/e/1/publish")
        approve = _Tab("https://draft2digital.com/book/p/2/approve")
        details = _Tab("https://draft2digital.com/book/e/1")
        context = _Context([final, approve, details])
        chosen = fill_mod._page_for_platform(context, "d2d", fill_mod.FillOptions())
        self.assertIs(chosen, details)

        only_final = _Context([final, approve])
        created = fill_mod._page_for_platform(only_final, "d2d", fill_mod.FillOptions())
        self.assertIs(created, only_final.created)
        self.assertIsNot(created, final)
        self.assertIsNot(created, approve)


if __name__ == "__main__":
    unittest.main()
