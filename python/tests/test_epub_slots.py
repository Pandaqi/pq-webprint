"""Tests for snippet slots, hooks, and EPUB package insertion."""

from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from bookpipe import injections
from bookpipe.config.loader import load_config
from bookpipe.render import epub


def _make_config(root: Path, injections_list: list[dict], hooks_source: str):
    (root / "bookpipe.project.json").write_text(
        json.dumps({"formatVersion": 1, "outputDir": "out"}), encoding="utf-8"
    )
    (root / "snippets").mkdir(parents=True, exist_ok=True)
    (root / "hooks.py").write_text(hooks_source, encoding="utf-8")
    config = {
        "formatVersion": 1,
        "id": "slot-book",
        "projectFile": "bookpipe.project.json",
        "languages": {"en": {"slug": "slot-book"}},
        "pdf": {"theme": "plain"},
        "epub": {"theme": "plain"},
        "cover": {"theme": "plain"},
        "injections": injections_list,
        "hooks": {"module": "hooks.py"},
    }
    path = root / "slot-book.printconfig"
    path.write_text(json.dumps(config), encoding="utf-8")
    return load_config(path)


class SlotTextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "snippets" / "a.html").parent.mkdir(parents=True, exist_ok=True)
        (self.root / "snippets" / "a.html").write_text(
            '<p>First {{title}} in {{language}}</p>', encoding="utf-8"
        )
        (self.root / "snippets" / "b.md").write_text(
            "Second **{{title}}**", encoding="utf-8"
        )
        self.hooks_source = """
NL = chr(10)

def pdf_slot(context):
    return context.data["html"] + NL + "<p>PDF HOOK " + context.slot + "</p>"

def epub_slot(context):
    if "markdown" in context.data:
        return context.data["markdown"] + NL + NL + "*EPUB HOOK " + context.slot + "*"
    return context.data["html"] + NL + "<div>EPUB HOOK " + context.slot + "</div>"
"""
        self.loaded = _make_config(self.root, [
            {"slot": "afterToc", "file": "snippets/a.html", "format": "html"},
            {"slot": "afterToc", "file": "snippets/b.md", "format": "markdown"},
        ], self.hooks_source)
        self.values = {"title": "A <Book>", "language": "en"}

    def tearDown(self):
        self.temp.cleanup()

    def test_epub_html_slot_combines_snippets_and_calls_hook_once(self):
        text = injections.slot_text(
            self.loaded, "afterToc", self.values, "epub-html", self.root
        )
        self.assertIn("First A &lt;Book&gt; in en", text)
        self.assertIn("Second <strong>A", text)
        self.assertEqual(text.count("EPUB HOOK afterToc"), 1)
        self.assertEqual(text.count("First"), 1)
        self.assertEqual(text.count("Second"), 1)

    def test_hook_runs_on_slot_without_snippets(self):
        text = injections.slot_text(
            self.loaded, "beforeToc", self.values, "epub-html", self.root
        )
        self.assertEqual(text, "<div>EPUB HOOK beforeToc</div>")
        markdown = injections.slot_text(
            self.loaded, "afterBody", self.values, "epub", self.root
        )
        self.assertEqual(markdown, "*EPUB HOOK afterBody*")

    def test_markdown_body_target_and_pdf_slot_target(self):
        body = injections.slot_text(self.loaded, "afterToc", self.values, "epub", self.root)
        self.assertIn("First A <Book> in en", body)
        self.assertIn("Second **A <Book>**", body)
        self.assertIn("*EPUB HOOK afterToc*", body)
        pdf = injections.slot_text(self.loaded, "afterToc", self.values, "html", self.root)
        self.assertIn("First A &lt;Book&gt; in en", pdf)
        self.assertIn("<p>PDF HOOK afterToc</p>", pdf)
        self.assertEqual(pdf.count("PDF HOOK afterToc"), 1)


class EpubPackageTests(unittest.TestCase):
    def test_insert_around_toc_only_touches_toc_nav(self):
        nav = (
            '<html><body>'
            '<nav epub:type="landmarks"><ol><li><a href="x">Start</a></li></ol></nav>'
            '<nav epub:type="toc" id="toc"><ol><li><a href="c1">One</a></li></ol></nav>'
            '<nav epub:type="page-list"><ol><li><a href="c1">1</a></li></ol></nav>'
            '</body></html>'
        )
        result = epub._insert_around_toc(nav, '<div id="before">B</div>', '<div id="after">A</div>')
        self.assertEqual(result.count('<div id="before">B</div>'), 1)
        self.assertEqual(result.count('<div id="after">A</div>'), 1)
        self.assertLess(result.index('id="before"'), result.index('epub:type="toc"'))
        self.assertLess(result.index('epub:type="toc"'), result.index('id="after"'))
        self.assertLess(result.index('id="after"'), result.index('epub:type="page-list"'))

    def test_fix_epub_package_injects_head_everywhere_and_toc_neighbors(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "book.epub"
            opf = (
                '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" '
                'prefix="rendition: http://www.idpf.org/vocab/rendition/#">'
                '<metadata><dc:title>Book</dc:title></metadata><manifest/><spine/></package>'
            )
            nav = (
                '<?xml version="1.0"?><html xmlns:epub="http://www.idpf.org/2007/ops">'
                '<head><title>Contents</title></head><body>'
                '<nav epub:type="toc" id="toc"><h1>Contents</h1><ol><li>'
                '<a href="text/ch1.xhtml">Chapter 1</a></li></ol></nav>'
                '</body></html>'
            )
            ch1 = (
                '<?xml version="1.0"?><html><head><title>Chapter 1</title></head>'
                '<body><section><h2>Chapter 1</h2><p>First paragraph.</p>'
                '<p>Second paragraph.</p></section></body></html>'
            )
            with zipfile.ZipFile(target, "w") as z:
                z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
                z.writestr("EPUB/content.opf", opf)
                z.writestr("EPUB/nav.xhtml", nav)
                z.writestr("EPUB/text/ch1.xhtml", ch1)
            epub.fix_epub_package(
                target, "Test Series", 3,
                head_html='<meta name="slot-head" content="yes"/>',
                before_toc='<div id="slot-before-toc">Before</div>',
                after_toc='<div id="slot-after-toc">After</div>',
            )
            with zipfile.ZipFile(target) as z:
                files = {name: z.read(name).decode("utf-8") for name in z.namelist()}
            for name in ("EPUB/nav.xhtml", "EPUB/text/ch1.xhtml"):
                self.assertIn('<meta name="slot-head" content="yes"/>', files[name], name)
                self.assertEqual(files[name].count('slot-head'), 1, name)
            nav_text = files["EPUB/nav.xhtml"]
            self.assertLess(nav_text.index('id="slot-before-toc"'), nav_text.index('epub:type="toc"'))
            self.assertLess(nav_text.index('epub:type="toc"'), nav_text.index('id="slot-after-toc"'))
            self.assertIn("belongs-to-collection", files["EPUB/content.opf"])
            self.assertIn("Test Series", files["EPUB/content.opf"])
            self.assertIn('id="slot-after-toc"', nav_text)
            self.assertNotIn("slot-after-toc", files["EPUB/text/ch1.xhtml"])


if __name__ == "__main__":
    unittest.main()
