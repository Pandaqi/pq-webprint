import json
import tempfile
import unittest
from pathlib import Path

from bookpipe.config.loader import load_config
from bookpipe.cover import design
from bookpipe.listing import generate as listing_generate
from bookpipe.plugins import load_adapter
from bookpipe.stores import fields


class CoverSidecarTests(unittest.TestCase):
    def _project(self, root: Path) -> Path:
        (root / "shared").mkdir(parents=True, exist_ok=True)
        (root / "bookpipe.project.json").write_text(json.dumps({"formatVersion": 1, "outputDir": "out"}), encoding="utf-8")
        (root / "shared" / "series.coverconfig").write_text(json.dumps({
            "formatVersion": 1, "dpi": 300, "trim": "6x9in",
            "assets": {"painting": "art/painting.webp"},
            "vars": {"scene": False},
            "front": {"background": "#101010", "layers": [{"type": "text", "text": "{{title}}"}]},
        }), encoding="utf-8")
        (root / "shared" / "series.wrapconfig").write_text(json.dumps({
            "formatVersion": 1, "editions": ["front", "paperback"],
            "platforms": ["kdp", "d2d"], "lossless": True,
            "targets": {"kdp": {"paperback": {"spineExtra": 0.5}}},
        }), encoding="utf-8")
        (root / "shared" / "series.storeconfig").write_text(json.dumps({
            "formatVersion": 1,
            "publish": {"kdp": {"editions": ["ebook"]}},
            "languages": {"en": {"store": {
                "keywords": ["one"], "keywordsByPlatform": {"kdp": ["alpha"], "d2d": ["beta"]},
                "categoryPaths": {"kdp": {"ebook": {"en": {"fantasy": ["Fiction", "Fantasy"]}}}},
            }}},
        }), encoding="utf-8")
        config_path = root / "book.printconfig"
        config_path.write_text(json.dumps({
            "formatVersion": 1, "id": "moon", "extends": "shared/series.baseconfig",
            "cover": {"file": "shared/series.coverconfig", "vars": {"scene": True}, "blurb": "Back."},
            "wrap": "shared/series.wrapconfig",
            "store": "shared/series.storeconfig",
            "metadata": {"title": "Moon Garden", "author": "Pandaqi", "language": "en"},
            "source": {"adapter": "content"},
            "content": {
                "chapters": [{"markdown": "---\ntitle: First\nclicky_number: \"7\"\n---\n# First\n\nBody."}],
                "chapterMeta": [{"param": "clicky_number", "template": "(Clix: %key%)"}],
            },
        }), encoding="utf-8")
        (root / "shared" / "series.baseconfig").write_text(json.dumps({
            "formatVersion": 1, "pdf": {"theme": "plain", "trim": "6x9in"},
        }), encoding="utf-8")
        return config_path

    def test_sidecars_merge_and_resolve(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            loaded = load_config(self._project(root))
            cover = loaded.data["cover"]
            self.assertEqual(cover["dpi"], 300)
            self.assertTrue(cover["vars"]["scene"])
            self.assertEqual(cover["blurb"], "Back.")
            self.assertIn("kdp", cover["targets"])
            self.assertEqual(cover["targets"]["kdp"]["paperback"]["spineExtra"], 0.5)
            self.assertIn("painting", cover["assets"])
            self.assertTrue(cover["assets"]["painting"].replace("\\", "/").endswith("shared/art/painting.webp"))
            self.assertIn("publish", loaded.data)
            self.assertEqual(loaded.data["languages"]["en"]["store"]["keywordsByPlatform"]["d2d"], ["beta"])

    def test_design_detection_geometry_and_content_meta(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            loaded = load_config(self._project(root))
            adapter = load_adapter(loaded)
            model = adapter.load_book(loaded, "en")
            self.assertTrue(design.has_design(loaded))
            chapter = model.parts[0].chapters[0]
            self.assertEqual(chapter.title, "First")
            self.assertEqual(chapter.params.get("clicky_number"), "7")
            self.assertIn('<p class="chapter-metadata">(Clix: 7)</p>', chapter.body)
            self.assertNotIn("clicky_number:", chapter.body)
            details = design.wrap_details(
                "kdp", "paperback", 100, 6.0, 9.0, "white", loaded.data["cover"],
            )
            spine = 100 * 0.002252 + 0.5
            self.assertAlmostEqual(details["spine_in"], round(spine, 4), places=4)
            self.assertAlmostEqual(details["width_in"], round(2 * 6.125 + spine, 4), places=4)
            self.assertAlmostEqual(details["height_in"], 9.25, places=4)

    def test_parity_helpers(self):
        self.assertEqual(design._small_caps_segments("Unfinished", 1.2), [("U", 1.2), ("NFINISHED", 1.0)])
        details = design.wrap_details(
            "kdp", "paperback", 100, 6.0, 9.0, None,
            {"paper": "cream", "wrap": {"bleedX": 0.5, "bleedY": 0.25}},
        )
        self.assertEqual(details["paper"], "cream")
        self.assertAlmostEqual(details["spine_in"], round(100 * 0.0025, 4), places=4)
        self.assertAlmostEqual(details["width_in"], round(2 * 6.5 + 0.25, 4), places=4)
        self.assertAlmostEqual(details["height_in"], 9.5, places=4)
        self.assertAlmostEqual(details["bleed_x_in"], 0.5, places=4)
        self.assertAlmostEqual(details["bleed_y_in"], 0.25, places=4)

    def test_wrapped_text_escaping_and_wrap_pdf_page_size(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            loaded = load_config(self._project(root))
            model = load_adapter(loaded).load_book(loaded, "en")
            loaded.data["cover"]["front"]["layers"] = [
                {"type": "text", "text": "Tom & Jerry <3", "wrap": True, "w": 0.8, "h": 0.2, "size": 30},
                {"type": "text", "text": "Unfinished", "smallCaps": {"scale": 1.2}, "size": 100},
            ]
            scene = design.compile_front_scene(loaded, model, "en")
            self.assertIn("Tom &amp; Jerry &lt;3", scene["svg"])
            self.assertNotIn("Tom & Jerry <3", scene["svg"])
            self.assertIn('<tspan font-size="1.2em">U</tspan><tspan>NFINISHED</tspan>', scene["svg"])
            try:
                import pymupdf
            except ImportError:
                self.skipTest("PyMuPDF not installed")
            from PIL import Image
            from bookpipe.cover import render
            target = root / "wrap.pdf"
            render.save_pdf(Image.new("RGB", (100, 100), (255, 255, 255)), target, 300, page_size=(11.6633, 8.75))
            with pymupdf.open(str(target)) as document:
                rect = document[0].rect
            self.assertAlmostEqual(rect.width, 11.6633 * 72, places=2)
            self.assertAlmostEqual(rect.height, 8.75 * 72, places=2)

    def test_keywords_by_platform_listing_and_fields(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            loaded = load_config(self._project(root))
            entry = {
                "keywords": ["one"],
                "keywords_by_platform": {"kdp": ["alpha"], "d2d": ["beta"]},
                "prices": {},
            }
            listing = {"languages": {"en": entry}}
            kdp_entry = fields.entry_for_platform(loaded, "en", "kdp", listing, entry)
            d2d_entry = fields.entry_for_platform(loaded, "en", "d2d", listing, entry)
            self.assertEqual(kdp_entry["keywords"], ["alpha"])
            self.assertEqual(d2d_entry["keywords"], ["beta"])
            self.assertEqual(listing_generate.DEFAULT_PRINT["trim_size"], "5.5 x 8.5")


if __name__ == "__main__":
    unittest.main()
