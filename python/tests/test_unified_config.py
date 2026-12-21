"""Conformance tests for the shared printconfig format and fixtures."""

from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from bookpipe.config.loader import load_config
from bookpipe.config.validate import validate_config
from bookpipe.errors import ConfigError
from bookpipe.plugins import load_adapter
from bookpipe.render import common, epub
from bookpipe.runner import build_book

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"


class UnifiedConfigTests(unittest.TestCase):
    def test_canonical_config_normalizes_for_python(self) -> None:
        loaded = load_config(FIXTURES / "canonical" / "book.printconfig")
        data = loaded.data
        self.assertEqual(validate_config(loaded), [])
        self.assertEqual(data["formatVersion"], 1)
        self.assertEqual(data["id"], "shared-demo")
        self.assertEqual(data["metadata"]["title"], "Shared Demo")
        self.assertEqual(data["metadata"]["author"], "Ada Writer")
        self.assertEqual(data["metadata"]["keywords"], ["demo", "shared"])
        self.assertEqual(data["source"]["adapter"], "content")
        self.assertEqual(
            [chapter["file"] for chapter in data["content"]["chapters"]],
            ["chapters/one.md", "chapters/two.md"],
        )
        self.assertEqual(data["pdf"]["trim"], "5.5x8.5in")
        self.assertTrue(data["pdf"]["toc"]["pageNumbers"])
        self.assertTrue(data["epub"]["toc"]["visible"])
        self.assertEqual(data["epub"]["layout"], "reflowable")
        self.assertEqual(data["hooks"], {"module": "hooks.py"})
        self.assertEqual(set(data["languages"]), {"en", "nl"})
        self.assertEqual(data["languages"]["en"]["slug"], "shared-demo-en")
        self.assertEqual(data["publish"]["kdp"]["editions"], ["ebook"])
        self.assertEqual(len(data["injections"]), 2)
        self.assertIn("styles/extra.css", data["pdf"]["css"])
        self.assertIn("styles/pdf.css", data["pdf"]["css"])
        self.assertNotIn("styles/pdf.css", data["epub"]["css"])
        self.assertIn("styles/epub.css", data["epub"]["css"])
        self.assertNotIn("styles/epub.css", data["pdf"]["css"])
        self.assertIn("text-indent", data["pdf"]["inlineCss"])
        self.assertIn("letter-spacing", data["pdf"]["inlineCss"])
        self.assertIn("text-indent", data["epub"]["inlineCss"])
        self.assertNotIn("letter-spacing", data["epub"]["inlineCss"])

    def test_canonical_config_adapters_and_language_overlay(self) -> None:
        loaded = load_config(FIXTURES / "canonical" / "book.printconfig")
        adapter = load_adapter(loaded)
        english = adapter.load_book(loaded, "en")
        self.assertEqual(english.title, "Shared Demo")
        self.assertEqual(english.author, "Ada Writer")
        self.assertEqual([c.title for c in english.parts[0].chapters], ["First Light", "Second Wind"])
        dutch = adapter.load_book(loaded, "nl")
        self.assertEqual(dutch.title, "Gedeelde Demo")
        self.assertEqual(dutch.subtitle, "Een test")
        self.assertEqual(dutch.blurb, "Een gedeelde testversie.")
        self.assertEqual([c.title for c in dutch.parts[0].chapters], ["Eerste Licht", "Tweede Wind"])

    def test_legacy_pq_config_loads_with_extends_and_locale_overlay(self) -> None:
        loaded = load_config(FIXTURES / "legacy" / "legacy.printconfig")
        data = loaded.data
        self.assertEqual(validate_config(loaded), [])
        self.assertEqual(data["id"], "legacy-book")
        self.assertEqual(data["metadata"]["title"], "Legacy Book")
        self.assertEqual(data["metadata"]["author"], "Base Author")
        self.assertEqual(data["pdf"]["page"]["preset"], "a5")
        self.assertEqual(data["epub"]["layout"], "reflowable")
        adapter = load_adapter(loaded)
        english = adapter.load_book(loaded, "en")
        self.assertEqual(english.title, "Legacy Book")
        self.assertEqual(
            [c.title for p in english.parts for c in p.chapters],
            ["Intro", "One", "Two"],
        )
        dutch = adapter.load_book(loaded, "nl")
        self.assertEqual(dutch.title, "Oud Boek")
        self.assertEqual(
            [c.title for p in dutch.parts for c in p.chapters],
            ["Intro", "Eerste", "Two"],
        )

    def test_inheritance_rebases_relative_refs(self) -> None:
        loaded = load_config(FIXTURES / "inheritance" / "book.printconfig")
        data = loaded.data
        self.assertEqual(validate_config(loaded), [])
        self.assertEqual(data["id"], "inherited-book")
        self.assertEqual(data["metadata"]["title"], "Inherited Base")
        self.assertEqual(data["metadata"]["subtitle"], "Child Subtitle")
        self.assertEqual(data["content"]["chapters"][0]["file"], "base/chapters/one.md")
        self.assertEqual(data["style"]["cssFiles"], ["base/styles/base.css"])
        self.assertIn("color: #222222", data["style"]["css"])
        adapter = load_adapter(loaded)
        model = adapter.load_book(loaded, "en")
        self.assertEqual(model.parts[0].chapters[0].title, "From Parent")
        self.assertIn("Inherited text.", model.parts[0].chapters[0].body)

    def test_inherited_source_refs_resolve_once(self) -> None:
        loaded = load_config(FIXTURES / "inheritance" / "source-book.printconfig")
        data = loaded.data
        self.assertEqual(validate_config(loaded), [])
        self.assertEqual(data["id"], "source-child")
        self.assertEqual(data["metadata"]["title"], "Source Parent")
        self.assertEqual(data["metadata"]["subtitle"], "Source Child")
        self.assertEqual(
            [chapter["file"] for chapter in data["content"]["chapters"]],
            ["base/chapters/one.md", "base/chapters/two.md"],
        )
        model = load_adapter(loaded).load_book(loaded, "en")
        self.assertEqual(
            [c.title for p in model.parts for c in p.chapters],
            ["Parent Chapter", "Second Parent"],
        )

    def test_source_metadata_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "book.printconfig").write_text(
                json.dumps({
                    "formatVersion": 1,
                    "metadata": {"language": "en"},
                    "source": {
                        "title": "Source Title",
                        "subtitle": "Source Subtitle",
                        "author": "Source Author",
                        "blurb": "Source Blurb",
                        "chapters": [{"title": "One", "markdown": "# One\n\nText."}],
                    },
                }),
                encoding="utf-8",
            )
            loaded = load_config(root / "book.printconfig")
            metadata = loaded.data["metadata"]
            self.assertEqual(metadata["title"], "Source Title")
            self.assertEqual(metadata["subtitle"], "Source Subtitle")
            self.assertEqual(metadata["author"], "Source Author")
            self.assertEqual(metadata["description"], "Source Blurb")
            model = load_adapter(loaded).load_book(loaded, "en")
            self.assertEqual(model.title, "Source Title")
            self.assertEqual(model.subtitle, "Source Subtitle")
            self.assertEqual(model.author, "Source Author")
            self.assertEqual(model.blurb, "Source Blurb")

    def test_locale_title_beats_language_title(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "book.printconfig").write_text(
                json.dumps({
                    "formatVersion": 1,
                    "metadata": {"title": "Base Title", "language": "en"},
                    "languages": {"nl": {"title": "Language Title"}},
                    "locales": {"nl": {"metadata": {"title": "Locale Title"}}},
                    "content": {"chapters": [{"title": "One", "markdown": "# One\n\nText."}]},
                }),
                encoding="utf-8",
            )
            loaded = load_config(root / "book.printconfig")
            model = load_adapter(loaded).load_book(loaded, "nl")
            self.assertEqual(model.title, "Locale Title")

    def test_inheritance_cycle_raises_config_error(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "a.printconfig").write_text(
                json.dumps({
                    "formatVersion": 1,
                    "extends": "b.printconfig",
                    "metadata": {"title": "A"},
                    "content": {"chapters": [{"markdown": "# A"}]},
                }),
                encoding="utf-8",
            )
            (root / "b.printconfig").write_text(
                json.dumps({"formatVersion": 1, "include": "a.printconfig"}),
                encoding="utf-8",
            )
            with self.assertRaises(ConfigError) as caught:
                load_config(root / "a.printconfig")
            self.assertIn("inheritance cycle", str(caught.exception))

    def test_markdown_frontmatter_and_heading_titles_render_once(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "book.printconfig").write_text(
                json.dumps({
                    "formatVersion": 1,
                    "metadata": {"title": "Dedup Book", "language": "en"},
                    "content": {"chapters": [
                        {"markdown": "---\ntitle: Duplicate Title\n---\n\n# Duplicate Title\n\nBody one."},
                        {"markdown": "---\ntitle: Frontmatter Only\n---\n\nBody two."},
                        {"markdown": "# Heading Only\n\nBody three."},
                    ]},
                }),
                encoding="utf-8",
            )
            loaded = load_config(root / "book.printconfig")
            model = load_adapter(loaded).load_book(loaded, "en")
            titles = [chapter.title for part in model.parts for chapter in part.chapters]
            self.assertEqual(titles, ["Duplicate Title", "Frontmatter Only", "Heading Only"])
            markdown = epub.make_epub_markdown(
                loaded, "plain", model, {}, root, False,
                {"frontMatter": [], "chapterDividers": False, "sceneBreaks": False, "poems": False},
            )
            self.assertEqual(markdown.count("Duplicate Title"), 1)
            self.assertIn("## 1. Duplicate Title", markdown)
            self.assertIn("Body one.", markdown)
            self.assertEqual(markdown.count("Frontmatter Only"), 1)
            self.assertIn("## 2. Frontmatter Only", markdown)
            self.assertIn("## 3. Heading Only", markdown)
            self.assertEqual(markdown.count("Heading Only"), 1)
            self.assertEqual(common.strip_duplicate_heading_markdown("# One\n\nBody", "One"), "Body")
            self.assertEqual(common.strip_duplicate_heading_html("<h1>One</h1>\n<p>Body</p>", "One"), "<p>Body</p>")
            self.assertEqual(common.strip_duplicate_heading_html("<h1>Other</h1><p>Body</p>", "One"), "<h1>Other</h1><p>Body</p>")

    def test_chapter_numbering_heading_layout_and_title_page_lines(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "book.printconfig").write_text(
                json.dumps({
                    "formatVersion": 1,
                    "metadata": {"title": "Options", "language": "en"},
                    "source": {"series": "Disks", "seriesNumber": 3},
                    "pdf": {"titlePage": {"lines": ["The Handheld Disk", "Volume {{seriesNumber}}"]}},
                    "epub": {"frontMatter": ["title"], "titlePage": {"lines": ["Series {{series}}", "{{metadata.title}} #{{source.seriesNumber}}"]}},
                    "content": {"chapters": [
                        {"markdown": "# Lesson\n\nCentered.", "numbered": False, "heading": False, "layout": "centered"},
                        {"markdown": "# First\n\nStory."},
                        {"markdown": "# Second\n\nStory."},
                        {"markdown": "# Afterparty\n\nExtra.", "numbered": False},
                    ]},
                }),
                encoding="utf-8",
            )
            loaded = load_config(root / "book.printconfig")
            model = load_adapter(loaded).load_book(loaded, "en")
            chapters = model.parts[0].chapters
            self.assertEqual([chapter.label for chapter in chapters], ["Lesson", "1. First", "2. Second", "Afterparty"])
            self.assertEqual([chapter.number for chapter in chapters], [1, 2, 3, 4])
            self.assertEqual(chapters[0].layout, "centered")
            self.assertFalse(chapters[0].heading)
            self.assertEqual(common.title_page_lines(loaded, model, loaded.data["pdf"]), ["The Handheld Disk", "Volume 3"])
            self.assertEqual(common.title_page_lines(loaded, model, loaded.data["epub"]), ["Series Disks", "Options #3"])
            markdown = epub.make_epub_markdown(
                loaded, "plain", model, {}, root, False,
                {"frontMatter": ["title"], "titlePage": loaded.data["epub"]["titlePage"],
                 "chapterDividers": False, "sceneBreaks": False, "poems": False},
            )
            self.assertIn("## Lesson {.hidden-heading}", markdown)
            self.assertIn("## 1. First", markdown)
            self.assertIn("## Afterparty", markdown)
            self.assertIn("::: {.chapter-center}", markdown)
            self.assertIn('class="title-lines"', markdown)
            self.assertIn("Series Disks", markdown)
            cleaned = epub._strip_section_hidden_class(
                '<section id="lesson" class="level2 hidden-heading"><h2 class="hidden-heading">Lesson</h2></section>'
            )
            self.assertEqual(
                cleaned,
                '<section id="lesson" class="level2"><h2 class="hidden-heading">Lesson</h2></section>',
            )

    def test_chapter_meta_keeps_single_heading(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "book.printconfig").write_text(
                json.dumps({
                    "formatVersion": 1,
                    "metadata": {"title": "Meta Book", "language": "en"},
                    "content": {
                        "chapterMeta": [{"param": "clix", "template": "(Clix: %key%)"}],
                        "chapters": [
                            {"markdown": "---\ntitle: First\nclix: \"1\"\n---\n# First\n\nBody."},
                        ],
                    },
                }),
                encoding="utf-8",
            )
            loaded = load_config(root / "book.printconfig")
            model = load_adapter(loaded).load_book(loaded, "en")
            body = model.parts[0].chapters[0].body
            self.assertTrue(body.startswith('<p class="chapter-metadata">(Clix: 1)</p>'))
            self.assertNotIn("# First", body)
            markdown = epub.make_epub_markdown(
                loaded, "plain", model, {}, root, False,
                {"frontMatter": [], "chapterDividers": False, "sceneBreaks": False, "poems": False},
            )
            self.assertEqual(markdown.count("# First"), 0)
            self.assertEqual(markdown.count("## 1. First"), 1)

    def test_canonical_config_builds_pdf_and_epub(self) -> None:
        loaded = load_config(FIXTURES / "canonical" / "book.printconfig")
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "out"
            result = build_book(loaded, stages=["interior-pdf", "epub"], out=out)
            self.assertIn("interior-pdf", result["built"])
            self.assertIn("epub", result["built"])
            pdf = next(out.rglob("*.pdf"))
            epub = next(out.rglob("*.epub"))
            self.assertGreater(pdf.stat().st_size, 1000)
            with zipfile.ZipFile(epub) as archive:
                names = archive.namelist()
                content = "\n".join(
                    archive.read(name).decode("utf-8", "ignore")
                    for name in names
                    if name.endswith((".xhtml", ".html", ".htm"))
                )
                css = "\n".join(
                    archive.read(name).decode("utf-8", "ignore")
                    for name in names
                    if name.endswith(".css")
                )
            self.assertIn("chapter-note", content)
            self.assertIn("Second Wind", content)
            self.assertIn("The end of", content)
            self.assertIn("Ada Writer", content)
            self.assertIn("blue", css)
            self.assertNotIn("red", css)


if __name__ == "__main__":
    unittest.main()
