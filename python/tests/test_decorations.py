"""Tests for chapter epitaphs and signoffs."""

from __future__ import annotations

import base64
import json
import tempfile
import unittest
from pathlib import Path

from bookpipe.config.loader import load_config
from bookpipe.config.validate import validate_config
from bookpipe.plugins import load_adapter
from bookpipe.render import decorations as render_decorations
from bookpipe.render import epub, pdf
from bookpipe.sources import decorations as source_decorations
from bookpipe.sources.content import split_frontmatter

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


def _write_config(root: Path, content: dict, chapters: dict[str, str]) -> Path:
    chapter_dir = root / "chapters"
    chapter_dir.mkdir(parents=True, exist_ok=True)
    for name, text in chapters.items():
        (chapter_dir / name).write_text(text, encoding="utf-8")
    (root / "icon.png").write_bytes(PNG)
    (chapter_dir / "badge.png").write_bytes(PNG)
    config = {
        "formatVersion": 1,
        "id": "deco-test",
        "metadata": {"title": "Deco Test", "language": "en"},
        "languages": {"en": {"slug": "deco-test"}},
        "content": content,
        "pdf": {"theme": "plain"},
        "epub": {"theme": "plain"},
    }
    path = root / "deco.printconfig"
    path.write_text(json.dumps(config), encoding="utf-8")
    return path


class FrontmatterTests(unittest.TestCase):
    def test_nested_maps_and_block_scalars(self) -> None:
        text = (
            "---\n"
            "title: Nested\n"
            "epitaph:\n"
            "  image: picture.png\n"
            "  style:\n"
            "    marginTop: 3mm\n"
            "signoff: |\n"
            "  <div class=\"note\">\n"
            "    Signed\n"
            "  </div>\n"
            "template: >\n"
            "  one\n"
            "  two\n"
            "---\n"
            "# Body\n"
        )
        params, body = split_frontmatter(text)
        self.assertEqual(params["title"], "Nested")
        self.assertEqual(params["epitaph.image"], "picture.png")
        self.assertEqual(params["epitaph.style.marginTop"], "3mm")
        self.assertIn('class="note"', params["signoff"])
        self.assertIn("Signed", params["signoff"])
        self.assertEqual(params["template"], "one two")
        self.assertEqual(body, "# Body")


class DecorationResolutionTests(unittest.TestCase):
    def test_config_epitaph_applies_to_chapters_with_matching_param(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            content = {
                "chapters": [
                    {"file": "chapters/chapter-1.md"},
                    {"file": "chapters/chapter-2.md"},
                    {"file": "chapters/chapter-3.md"},
                ],
                "epitaph": {
                    "mode": "all",
                    "placement": "above",
                    "layout": "inline",
                    "param": "badge",
                    "image": "icon.png",
                    "imageAlt": "Badge icon",
                    "text": "{{value}}",
                    "class": "badge-count",
                    "style": {"imageWidth": "1.2em", "marginTop": "4mm"},
                },
            }
            chapters = {
                "chapter-1.md": "---\ntitle: One\nbadge: \"1\"\n---\n# One\nText.\n",
                "chapter-2.md": (
                    "---\ntitle: Two\nbadge: 1,024\n"
                    "epitaph-image: badge.png\nepitaph-alt: Badge image\n"
                    "epitaph-style-marginBottom: 2mm\n---\n# Two\nText.\n"
                ),
                "chapter-3.md": "---\ntitle: Three\n---\n# Three\nText.\n",
            }
            loaded = load_config(_write_config(root, content, chapters))
            self.assertEqual(validate_config(loaded), [])
            model = load_adapter(loaded).load_book(loaded, "en")
            items = [chapter for part in model.parts for chapter in part.chapters]
            self.assertEqual(len(items), 3)
            first, second, third = items
            self.assertEqual(first.epitaph["kind"], "epitaph")
            self.assertEqual(first.epitaph["placement"], "above")
            self.assertEqual(first.epitaph["layout"], "inline")
            self.assertEqual(first.epitaph["text"], "1")
            self.assertEqual(Path(first.epitaph["image"]).name, "icon.png")
            self.assertEqual(first.epitaph["imageAlt"], "Badge icon")
            self.assertEqual(second.epitaph["text"], "1,024")
            self.assertEqual(Path(second.epitaph["image"]).name, "badge.png")
            self.assertEqual(second.epitaph["imageAlt"], "Badge image")
            self.assertEqual(second.epitaph["style"]["marginBottom"], "2mm")
            self.assertIsNone(third.epitaph)
            self.assertTrue(Path(first.epitaph["image"]).is_file())
            self.assertIn(Path(first.epitaph["image"]), model.source_paths)
            self.assertIn(Path(second.epitaph["image"]), model.source_paths)

    def test_frontmatter_signoff_html_and_disable(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            content = {"chapters": [{"file": "chapters/chapter-1.md"}, {"file": "chapters/chapter-2.md"}]}
            chapters = {
                "chapter-1.md": (
                    "---\ntitle: One\n"
                    "signoff: |\n  <img src=\"badge.png\" alt=\"Badge\"><b>Done</b>\n---\n# One\nText.\n"
                ),
                "chapter-2.md": "---\ntitle: Two\nepitaph: false\n---\n# Two\nText.\n",
            }
            loaded = load_config(_write_config(root, content, chapters))
            model = load_adapter(loaded).load_book(loaded, "en")
            items = [chapter for part in model.parts for chapter in part.chapters]
            signoff = items[0].signoff
            self.assertIsNotNone(signoff)
            self.assertEqual(signoff["kind"], "signoff")
            self.assertEqual(signoff["placement"], "below")
            self.assertIn("file:///", signoff["html"])
            self.assertIn("badge.png", signoff["html"])
            self.assertIsNone(items[1].epitaph)
            work = root / "work"
            work.mkdir()
            html = render_decorations.render_decoration(signoff, work, "signoff-1")
            self.assertIn('class="chapter-signoff"', html)
            self.assertIn('src="decorations/signoff-1-badge.png"', html)
            self.assertTrue((work / "decorations/signoff-1-badge.png").is_file())
            self.assertNotIn("file:///", html)

    def test_values_list_dict_and_counter(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            content = {
                "chapters": [
                    {"file": "chapters/chapter-1.md", "id": "first"},
                    {"file": "chapters/chapter-2.md", "id": "second"},
                    {"file": "chapters/chapter-3.md", "id": "third"},
                ],
                "epitaph": {"mode": "all", "values": ["Alpha", "Beta"], "text": "{{value}}"},
                "signoff": {"mode": "all", "counter": {"start": 10, "step": 5}, "text": "#{{count}}"},
            }
            chapters = {
                "chapter-1.md": "---\ntitle: One\n---\n# One\nText.\n",
                "chapter-2.md": "---\ntitle: Two\n---\n# Two\nText.\n",
                "chapter-3.md": "---\ntitle: Three\n---\n# Three\nText.\n",
            }
            loaded = load_config(_write_config(root, content, chapters))
            model = load_adapter(loaded).load_book(loaded, "en")
            items = [chapter for part in model.parts for chapter in part.chapters]
            self.assertEqual([item.epitaph["text"] if item.epitaph else None for item in items], ["Alpha", "Beta", None])
            self.assertEqual([item.signoff["text"] for item in items], ["#10", "#15", "#20"])
            content["epitaph"] = {
                "mode": "all",
                "values": {"first": "Mapped", "2": "By number"},
                "text": "{{value}}",
            }
            root2 = root / "mapped"
            root2.mkdir()
            loaded2 = load_config(_write_config(root2, content, chapters))
            model2 = load_adapter(loaded2).load_book(loaded2, "en")
            items2 = [chapter for part in model2.parts for chapter in part.chapters]
            self.assertEqual(
                [item.epitaph["text"] if item.epitaph else None for item in items2],
                ["Mapped", "By number", None],
            )

    def test_editor_string_values_and_counter(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            content = {
                "chapters": [{"file": "chapters/chapter-1.md"}, {"file": "chapters/chapter-2.md"}],
                "epitaph": {"mode": "all", "values": "Alpha, Beta", "text": "{{value}}"},
                "signoff": {"mode": "all", "counter": "true", "text": "End {{count}}"},
            }
            chapters = {
                "chapter-1.md": "---\ntitle: One\n---\n# One\nText.\n",
                "chapter-2.md": "---\ntitle: Two\n---\n# Two\nText.\n",
            }
            loaded = load_config(_write_config(root, content, chapters))
            model = load_adapter(loaded).load_book(loaded, "en")
            items = [chapter for part in model.parts for chapter in part.chapters]
            self.assertEqual([item.epitaph["text"] for item in items], ["Alpha", "Beta"])
            self.assertEqual([item.signoff["text"] for item in items], ["End 1", "End 2"])

    def test_token_expansion_and_custom_html(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            content = {
                "chapters": [{"file": "chapters/chapter-1.md", "id": "alpha"}],
                "epitaph": {
                    "html": "<p>{{title}} ({{id}} #{{chapter}}) {{param.badge}}</p>",
                    "mode": "explicit",
                },
            }
            chapters = {
                "chapter-1.md": "---\ntitle: One\nbadge: 7\nepitaph: yes\n---\n# One\nText.\n",
            }
            loaded = load_config(_write_config(root, content, chapters))
            model = load_adapter(loaded).load_book(loaded, "en")
            chapter = model.parts[0].chapters[0]
            self.assertEqual(chapter.epitaph["html"], "<p>One (alpha #1) 7</p>")


class DecorationRenderTests(unittest.TestCase):
    def test_render_inline_styles_and_pdf_css(self) -> None:
        work = Path(tempfile.mkdtemp())
        image = work / "cursor.png"
        image.write_bytes(PNG)
        decoration = {
            "kind": "epitaph",
            "placement": "above",
            "layout": "inline",
            "class": "badge-count",
            "style": {
                "imageWidth": "1.2em",
                "gap": "0.3em",
                "textFontFamily": "Georgia, serif",
                "textFontSize": "1.5em",
                "marginTop": "18mm",
            },
            "html": "",
            "text": "42",
            "image": image,
            "imageAlt": "Badge icon",
        }
        html = render_decorations.render_decoration(decoration, work, "epitaph-1")
        self.assertIn("chapter-epitaph-before-heading", html)
        self.assertIn("chapter-epitaph-inline", html)
        self.assertIn("badge-count", html)
        self.assertIn("margin-top: 18mm", html)
        self.assertIn("width: 1.2em", html)
        self.assertIn("font-family: Georgia, serif", html)
        self.assertIn(">42<", html)
        self.assertIn('src="decorations/epitaph-1-cursor.png"', html)
        self.assertTrue((work / "decorations/epitaph-1-cursor.png").is_file())
        context = {
            "geometry": {"width": 140, "height": 216, "outer": 16, "inner": 24, "top": 20, "bottom": 24, "text_height": 172},
            "config": {},
            "page_numbers": True,
            "drop_caps": True,
            "extra_css": ".custom-rule { color: red; }",
            "decoration_css": render_decorations.decoration_css_pdf(),
        }
        css = pdf._plain_css(context)
        self.assertIn(".custom-rule { color: red; }", css)
        self.assertIn("p:has(> img:only-child)", css)
        self.assertIn("chapter-epitaph-before-heading", css)
        self.assertIn("h2:has(+ .chapter-epitaph", css)
        self.assertIn("max-width: calc(100% - 5mm)", css)

    def test_epub_above_epitaph_moves_before_heading(self) -> None:
        markup = (
            '<section><h2>1. One</h2>\n'
            '<div class="chapter-epitaph chapter-epitaph-before-heading">'
            '<div class="inner">Nested</div></div>\n'
            '<p>Text.</p></section>'
        )
        moved = epub._move_above_epitaphs(markup)
        self.assertLess(moved.find("chapter-epitaph"), moved.find("<h2"))
        self.assertLess(moved.find("<h2"), moved.find("<p>Text.</p>"))
        self.assertIn('<div class="inner">Nested</div>', moved)
        below = '<section><h2>1. One</h2><div class="chapter-epitaph">Image</div></section>'
        self.assertEqual(epub._move_above_epitaphs(below), below)
        self.assertIn(".chapter-epitaph-before-heading", render_decorations.decoration_css_epub())


if __name__ == "__main__":
    unittest.main()
