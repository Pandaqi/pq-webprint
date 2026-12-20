import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as bookConfig from "@pandaqi/pq-webprint/config";
import * as nodeConfig from "@pandaqi/pq-webprint/config/node";
import * as epub from "@pandaqi/pq-webprint/epub";
import * as markup from "@pandaqi/pq-webprint/markup";
import { parseEpub } from "@pandaqi/pq-webprint/reader";

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const pngBytes = (): Uint8Array => Uint8Array.from(atob(PNG_1X1), (char) => char.charCodeAt(0));

const CRC_TABLE = (() =>
{
    const table = new Uint32Array(256);
    for(let i = 0; i < 256; i++)
    {
        let value = i;
        for(let k = 0; k < 8; k++) { value = (value & 1) !== 0 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1); }
        table[i] = value >>> 0;
    }
    return table;
})();

const crc32 = (data: Uint8Array): number =>
{
    let crc = 0xffffffff;
    for(const byte of data) { crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8); }
    return (crc ^ 0xffffffff) >>> 0;
};

const inflateRaw = async (data: Uint8Array): Promise<Uint8Array> =>
{
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
};

interface ZipEntryInfo
{
    name: string;
    method: number;
    bytes: Uint8Array;
}

const unzip = async (bytes: Uint8Array): Promise<ZipEntryInfo[]> =>
{
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries: ZipEntryInfo[] = [];
    let offset = 0;
    while(offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50)
    {
        const method = view.getUint16(offset + 8, true);
        const checksum = view.getUint32(offset + 14, true);
        const compressedSize = view.getUint32(offset + 18, true);
        const nameLength = view.getUint16(offset + 26, true);
        const extraLength = view.getUint16(offset + 28, true);
        const nameBytes = bytes.subarray(offset + 30, offset + 30 + nameLength);
        const name = new TextDecoder().decode(nameBytes);
        const start = offset + 30 + nameLength + extraLength;
        const stored = bytes.subarray(start, start + compressedSize);
        if(method !== 0 && method !== 8) { throw new Error(`Unsupported ZIP method ${method}`); }
        const content = method === 0 ? stored : await inflateRaw(stored);
        expect(crc32(content)).toBe(checksum);
        entries.push({ name, method, bytes: content });
        offset = start + compressedSize;
    }
    expect(view.getUint32(offset) === 0x04034b50 || entries.length > 0).toBe(true);
    return entries;
};

const entryMap = async (bytes: Uint8Array): Promise<Map<string, Uint8Array>> =>
{
    const entries = await unzip(bytes);
    return new Map(entries.map((entry) => [entry.name, entry.bytes]));
};

test("markup sanitizer removes scripts, event handlers and unsafe URLs", () =>
{
    const dirty = `<h2 id="intro" onclick="steal()">Intro</h2><script>alert(1)</script>
        <p style="color:red">Safe <strong>text</strong></p>
        <a href="javascript:alert(1)">bad</a>
        <a href="https://example.test/a?b=1&amp;c=2" target="_blank" rel="noopener">good</a>
        <img src="data:image/png;base64,AAAA" onerror="boom()">
        <img src="data:image/svg+xml;base64,AAAA">
        <div style="background:url(javascript:alert(1))">x</div>
        <iframe src="https://evil.test"></iframe><!-- comment -->`;
    const clean = markup.sanitizeHtml(dirty);
    expect(clean).toContain(`<h2 id="intro">Intro</h2>`);
    expect(clean).toContain(`<strong>text</strong>`);
    expect(clean).not.toContain("script");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("iframe");
    expect(clean).not.toContain("<!--");
    expect(clean).toContain(`href="https://example.test/a?b=1&amp;c=2"`);
    expect(clean).toContain(`src="data:image/png;base64,AAAA"`);
    expect(clean).not.toContain("data:image/svg+xml");
    expect(clean).toContain(`<div>x</div>`);
    expect(markup.sanitizeUrl("../ok.html")).toBe("../ok.html");
    expect(markup.sanitizeUrl("mailto:a@b.test")).toBe("mailto:a@b.test");
    expect(markup.sanitizeUrl("javascript:alert(1)")).toBeNull();
    expect(markup.sanitizeUrl("jav&#x61;script:alert(1)")).toBeNull();
    expect(markup.sanitizeUrl("java&Tab;script:alert(1)")).toBeNull();
    expect(markup.sanitizeUrl("javascript&colon;alert(1)")).toBeNull();
    expect(markup.sanitizeUrl("data:text/html,<script>")).toBeNull();
    const encodedAnchor = markup.sanitizeHtml(`<a href="jav&#x61;script:alert(1)">x</a>`);
    expect(encodedAnchor).not.toContain("href");
    expect(encodedAnchor).not.toContain("javascript");
    const markdownLink = markup.markdownToHtml("[x](jav&#x61;script:alert(1))");
    expect(markdownLink).not.toContain("href");
    expect(markup.escapeHtmlText("<a>&")).toBe("&lt;a&gt;&amp;");
    expect(markup.escapeHtmlAttribute(`"x"&amp;`)).toBe("&quot;x&quot;&amp;");
});

test("markdown conversion escapes HTML and supports common blocks", () =>
{
    const html = markup.markdownToHtml(`# Title

Paragraph with **bold**, *em*, \`code\`, ~~gone~~ and [link](https://example.test "T").
Bad [x](javascript:alert(1)) and <img src=x onerror=alert(1)>.

> Quote with **bold**

- One
  continuation
  - Nested
- Two

1. First
2. Second

---

\`\`\`js
const x = 1 < 2;
\`\`\`

Footnote[^1].

[^1]: Note text`);
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>em</em>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<del>gone</del>");
    expect(html).toContain(`<a href="https://example.test" title="T">link</a>`);
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>One");
    expect(html).toContain("continuation");
    expect(html).toContain("Nested");
    expect(html).toContain("<ol>");
    expect(html).toContain("<hr>");
    expect(html).toContain(`<pre><code class="language-js">const x = 1 &lt; 2;</code></pre>`);
    expect(html).toContain(`id="fnref-1"`);
    expect(html).toContain(`id="fn-1"`);
    expect(html).toContain(`class="footnote-backref"`);
});

test("plain text conversion and auto detection produce safe HTML", () =>
{
    expect(markup.textToHtml("Para one\nline two\n\n    code <x>\n\nPara two")).toBe(
        "<p>Para one<br>line two</p>\n<pre><code>code &lt;x&gt;</code></pre>\n<p>Para two</p>",
    );
    expect(markup.detectContentFormat("# Heading\n\nText")).toBe("markdown");
    expect(markup.detectContentFormat("<p>Html</p>")).toBe("html");
    expect(markup.detectContentFormat("Just text")).toBe("text");
    expect(markup.toSafeHtml({ markdown: "**Bold**" }).html).toBe("<p><strong>Bold</strong></p>");
    expect(markup.toSafeHtml({ html: "<p>ok</p><script>x</script>" }).html).toBe("<p>ok</p>");
    expect(markup.toSafeHtml("plain & text", "text").html).toBe("<p>plain &amp; text</p>");
});

test("EPUB reflowable builder creates a valid deterministic archive with sanitized chapters", async () =>
{
    const options: epub.ReflowableEpubOptions = {
        title: "Test Book",
        author: "Pandaqi",
        language: "en",
        identifier: "urn:uuid:test-book",
        coverImage: { data: pngBytes(), mediaType: "image/png" },
        metadata: { "schema:accessibilityFeature": "tableOfContents" },
        chapters: [
            { title: "One", html: "<p>Hello reader</p><script>alert('x')</script><h2 id=\"intro\">Intro</h2>" },
            { title: "Two", markdown: "# Chapter Two\n\nSome **bold** text." },
            { text: "Plain chapter\n\nSecond paragraph" },
        ],
    };
    const result = await epub.buildReflowableEpub(options);
    const entries = await unzip(result);
    expect(entries[0].name).toBe("mimetype");
    expect(entries[0].method).toBe(0);
    expect(new TextDecoder().decode(entries[0].bytes)).toBe("application/epub+zip");
    const names = entries.map((entry) => entry.name);
    expect(names).toContain("META-INF/container.xml");
    expect(names).toContain("EPUB/package.opf");
    expect(names).toContain("EPUB/nav.xhtml");
    expect(names).toContain("EPUB/toc.ncx");
    expect(names).toContain("EPUB/style.css");
    expect(names).toContain("EPUB/cover.xhtml");
    expect(names).toContain("EPUB/images/cover.png");
    expect(names).toContain("EPUB/chapter-1.xhtml");
    expect(names).toContain("EPUB/chapter-2.xhtml");
    expect(names).toContain("EPUB/chapter-3.xhtml");

    const map = await entryMap(result);
    const container = new TextDecoder().decode(map.get("META-INF/container.xml"));
    expect(container).toContain(`full-path="EPUB/package.opf"`);
    const opf = new TextDecoder().decode(map.get("EPUB/package.opf"));
    expect(opf).toContain("<dc:title>Test Book</dc:title>");
    expect(opf).toContain("<dc:creator>Pandaqi</dc:creator>");
    expect(opf).toContain(`property="dcterms:modified"`);
    expect(opf).toContain(`properties="cover-image"`);
    expect(opf).toContain(`media-type="image/png"`);
    expect(opf).toContain(`<itemref idref="chapter-2"/>`);
    expect(opf).toContain("schema:accessibilityFeature");
    const nav = new TextDecoder().decode(map.get("EPUB/nav.xhtml"));
    expect(nav).toContain(`epub:type="toc"`);
    expect(nav).toContain(`href="chapter-1.xhtml"`);
    expect(nav).toContain(`href="chapter-1.xhtml#intro"`);
    expect(nav).toContain(`href="chapter-2.xhtml"`);
    const ncx = new TextDecoder().decode(map.get("EPUB/toc.ncx"));
    expect(ncx).toContain(`<text>One</text>`);
    expect(ncx).toContain(`content src="chapter-1.xhtml"`);

    const chapter1 = new TextDecoder().decode(map.get("EPUB/chapter-1.xhtml"));
    expect(chapter1).toContain(`xmlns="http://www.w3.org/1999/xhtml"`);
    expect(chapter1).toContain("<p>Hello reader</p>");
    expect(chapter1).not.toContain("<script");
    expect(chapter1).not.toContain("alert");
    expect(chapter1).toContain(`<h2 id="intro">Intro</h2>`);
    const chapter2 = new TextDecoder().decode(map.get("EPUB/chapter-2.xhtml"));
    expect(chapter2).toContain("<h1>Chapter Two</h1>");
    expect(chapter2).toContain("<strong>bold</strong>");
    const chapter3 = new TextDecoder().decode(map.get("EPUB/chapter-3.xhtml"));
    expect(chapter3).toContain("<p>Plain chapter</p>");
    expect(chapter3).toContain("<p>Second paragraph</p>");
    const coverEntry = new TextDecoder().decode(map.get("EPUB/cover.xhtml"));
    expect(coverEntry).toContain(`src="images/cover.png"`);
    expect(coverEntry).toContain(`alt="Test Book"`);
    const second = await epub.buildReflowableEpub(options);
    expect(Array.from(second)).toEqual(Array.from(result));
});

test("EPUB fixed-layout builder creates pre-paginated pages with spread and viewport metadata", async () =>
{
    const result = await epub.buildFixedLayoutEpub({
        title: "Fixed Book",
        author: "Author",
        language: "en",
        identifier: "urn:uuid:fixed-book",
        pageWidth: 100,
        pageHeight: 150,
        spread: "auto",
        css: ".extra { color: red; }",
        pages: [
            { image: pngBytes(), alt: "Page one" },
            { html: "<p>Text page</p>", alt: "Page two", spread: "left" },
            { image: { data: pngBytes(), mediaType: "image/png" } },
        ],
    });
    const entries = await unzip(result);
    expect(entries[0].name).toBe("mimetype");
    const map = await entryMap(result);
    const names = [...map.keys()];
    expect(names).toContain("EPUB/page-1.xhtml");
    expect(names).toContain("EPUB/page-2.xhtml");
    expect(names).toContain("EPUB/page-3.xhtml");
    expect(names).toContain("EPUB/images/page-1.png");
    expect(names).toContain("EPUB/images/page-3.png");
    const opf = new TextDecoder().decode(map.get("EPUB/package.opf"));
    expect(opf).toContain(`property="rendition:layout">pre-paginated`);
    expect(opf).toContain(`property="rendition:spread">auto`);
    expect(opf).toContain(`<meta name="viewport" content="width=100, height=150"/>`);
    expect(opf).toContain(`properties="page-spread-right"`);
    expect(opf).toContain(`properties="page-spread-left"`);
    const page1 = new TextDecoder().decode(map.get("EPUB/page-1.xhtml"));
    expect(page1).toContain(`name="viewport" content="width=100, height=150"`);
    expect(page1).toContain(`src="images/page-1.png"`);
    expect(page1).toContain(`alt="Page one"`);
    const page2 = new TextDecoder().decode(map.get("EPUB/page-2.xhtml"));
    expect(page2).toContain("<p>Text page</p>");
    const css = new TextDecoder().decode(map.get("EPUB/style.css"));
    expect(css).toContain("width: 100px; height: 150px");
    expect(css).toContain(".extra { color: red; }");
    const nav = new TextDecoder().decode(map.get("EPUB/nav.xhtml"));
    expect(nav).toContain(`href="page-1.xhtml"`);
    expect(nav).toContain(`>Page one<`);
    expect(nav).toContain(`href="page-3.xhtml"`);
});

test("EPUB packaging helpers escape metadata and reject invalid options", async () =>
{
    expect(epub.defaultIdentifier("A Book & More")).toContain("urn:uuid:");
    expect(epub.containerXml()).toContain(`full-path="EPUB/package.opf"`);
    const cover = epub.detectImageMedia(pngBytes());
    expect(cover.ext).toBe("png");
    expect(cover.mediaType).toBe("image/png");
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    expect(epub.detectImageMedia(jpeg)).toEqual({ ext: "jpg", mediaType: "image/jpeg" });
    expect(() => epub.detectImageMedia(new Uint8Array([1, 2, 3]))).toThrow();
    const page = epub.xhtmlPage({ title: "A < B", body: "<p>x&nbsp;y</p>", language: "nl" });
    expect(page).toContain("<title>A &lt; B</title>");
    expect(page).toContain(`xml:lang="nl"`);
    expect(epub.toXhtmlFragment("<p>x&nbsp;y<br>z &bogus;</p>")).toBe("<p>x&#160;y<br/>z &amp;bogus;</p>");
    expect(epub.toXhtmlFragment("<p>a < b & c</p>")).toBe("<p>a &lt; b &amp; c</p>");
    expect(epub.toXhtmlFragment("<p>1 < 2 &amp; 3 < 4</p>")).toBe("<p>1 &lt; 2 &amp; 3 &lt; 4</p>");
    await expect(epub.buildReflowableEpub({ title: " ", chapters: [{ html: "x" }] })).rejects.toThrow();
    await expect(epub.buildReflowableEpub({ title: "Book", chapters: [] })).rejects.toThrow();
    await expect(epub.buildFixedLayoutEpub({ title: "Book", pageWidth: 0, pageHeight: 10, pages: [{}] })).rejects.toThrow();
    await expect(epub.buildFixedLayoutEpub({ title: "Book", pageWidth: 10, pageHeight: 10, pages: [] })).rejects.toThrow();
});

test("printconfig loads includes, extends, locales and validates its shape", async () =>
{
    const files: Record<string, string> = {
        "series.webprintconfig": JSON.stringify({
            version: 1,
            metadata: { author: "Series Author", language: "en" },
            style: { fontFamily: "Georgia, serif", fontSize: 11 },
            features: { toc: false },
            strings: { series: "Series" },
            outputs: { pdf: { page: { preset: "a5" } } },
        }),
        "shared.webprintconfig": JSON.stringify({ id: "shared", style: { colors: { text: "#222222" } }, strings: { tocTitle: "Contents of {{series}}" } }),
        "book.nl.printconfig": JSON.stringify({
            extends: ["series.webprintconfig"],
            include: "shared.webprintconfig",
            metadata: { title: "Default" },
            content: { chapters: [{ id: "one", file: "one.md" }, { id: "two", file: "two.md" }] },
            locales: {
                nl: { metadata: { title: "Boek" }, strings: { series: "Reeks" }, content: { chapters: [{ id: "one", title: "Eerste" }] } },
                en: { metadata: { title: "Book" } },
            },
            hooks: ["hooks-a.js"],
        }),
    };
    const loadText = async (ref: string): Promise<string> => files[ref.split("/").pop() ?? ""] ?? "";
    const config = await bookConfig.loadPrintConfig("book.nl.printconfig", { baseUrl: "https://example.test/books/", loadText });
    expect(config.id).toBe("shared");
    expect(config.locale).toBe("nl");
    expect(config.metadata?.title).toBe("Boek");
    expect(config.metadata?.author).toBe("Series Author");
    expect(config.metadata?.language).toBe("nl");
    expect(config.style?.fontSize).toBe(11);
    expect(config.style?.colors?.text).toBe("#222222");
    expect(config.features?.toc).toBe(false);
    expect(config.outputs?.pdf?.page?.preset).toBe("a5");
    expect(config.content?.chapters?.map((chapter) => [chapter.id, chapter.title, chapter.file])).toEqual([
        ["one", "Eerste", "https://example.test/books/one.md"], ["two", undefined, "https://example.test/books/two.md"],
    ]);
    expect(config.strings?.tocTitle).toBe("Contents of Reeks");
    expect(Array.isArray(config.hooks)).toBe(true);
    expect((config.hooks as string[])[0].endsWith("hooks-a.js")).toBe(true);
    const english = await bookConfig.loadPrintConfig("book.nl.printconfig", { locale: "en", baseUrl: "https://example.test/books/", loadText });
    expect(english.metadata?.title).toBe("Book");
    expect(english.locale).toBe("en");
    expect(bookConfig.inferLocaleFromName("my-book.en-GB.webprintconfig")).toBe("en-gb");
    expect(() => bookConfig.parsePrintConfig("{broken")).toThrow();
    expect(() => bookConfig.parsePrintConfig(JSON.stringify({ version: 2 }))).toThrow();
    expect(bookConfig.validatePrintConfig({ metadata: { title: "" }, content: { chapters: [] } }).length).toBeGreaterThanOrEqual(2);
    const cyclic: Record<string, string> = {
        "a.webprintconfig": JSON.stringify({ extends: "b.webprintconfig" }),
        "b.webprintconfig": JSON.stringify({ extends: "a.webprintconfig" }),
    };
    const cycleLoader = async (ref: string): Promise<string> => cyclic[ref.split("/").pop() ?? ""] ?? "";
    await expect(bookConfig.loadPrintConfig("a.webprintconfig", { baseUrl: "https://example.test/", loadText: cycleLoader })).rejects.toThrow(/cycle/i);
    const overlay = bookConfig.applyLocale({
        metadata: { title: "Base" }, content: { chapters: [{ file: "a.md" }, { file: "b.md" }] },
        locales: { nl: { content: { chapters: [{ id: "first", file: "a.nl.md", title: "Een" }] } } },
    }, "nl");
    expect(overlay.content?.chapters?.map((chapter) => [chapter.title, chapter.file])).toEqual([["Een", "a.nl.md"], [undefined, "b.md"]]);
});

test("buildBook renders PDF flow pages, EPUB output and reader output from one config", async () =>
{
    const seen: string[] = [];
    const config: bookConfig.PrintConfig = {
        version: 1,
        metadata: { title: "Flow Book", author: "Tester", description: "Desc", language: "en", cover: "cover.png", keywords: ["one", "two"] },
        strings: { tocTitle: "Inhoud" },
        style: { fontSize: 14, colors: { text: "#123456" }, css: "body { color: {{colors.text}}; }" },
        features: { toc: false },
        content: {
            frontMatter: [{ title: "Preface", markdown: "Welcome" }],
            chapters: [
                { id: "c1", file: "chapters/c1.md" },
                { id: "c2", title: "Second", markdown: "## Sub\n\nText with *italic* and **bold**.\n\n1. One\n2. Two\n\n> Quote\n\n```\ncode line\n```\n\n---\n\n![img](img.png)" },
            ],
            backMatter: [{ title: "After", text: "Back" }],
        },
        outputs: {
            pdf: { page: { preset: "a4", margin: "18mm" }, typography: { fontSize: 13, headingScale: 1.1 }, header: { left: "{{title}}" }, footer: { right: "Page {{page}} / {{pages}}" } },
            epub: { css: "p { orphans: 2; }", identifier: "urn:test:flow" },
            reader: { theme: "sepia", fontSize: 20, mode: "paged" },
        },
        hooks: "hooks.js",
    };
    const result = await bookConfig.buildBook({
        config,
        files: { "chapters/c1.md": "# One\n\nFirst chapter.", "img.png": pngBytes(), "cover.png": pngBytes() },
        loadHooksModule: async () => ({
            transformChapter: (chapter: { id: string; html: string }) =>
            {
                seen.push(chapter.id);
                return `${chapter.html}<p class="hooked">Hooked</p>`;
            },
        }),
        outputs: "all",
    });
    const pdfText = new TextDecoder("latin1").decode(result.pdf);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("/MediaBox [0 0 595.2756 841.8898]");
    expect(pdfText).toContain("/Outlines");
    expect(pdfText.includes("Flow Book")).toBe(true);
    expect((pdfText.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(seen).toEqual(["preface", "c1", "c2", "after"]);
    const epubMap = await entryMap(result.epub as Uint8Array);
    const opf = new TextDecoder().decode(epubMap.get("EPUB/package.opf"));
    expect(opf).toContain("<dc:title>Flow Book</dc:title>");
    expect(opf).toContain("<dc:creator>Tester</dc:creator>");
    expect(opf).toContain("urn:test:flow");
    const chapterOne = new TextDecoder().decode(epubMap.get("EPUB/chapter-2.xhtml"));
    expect(chapterOne).toContain("First chapter.");
    expect(chapterOne).toContain("class=\"hooked\"");
    const css = new TextDecoder().decode(epubMap.get("EPUB/style.css"));
    expect(css).toContain("font-size: 14pt;");
    expect(css).toContain("body { color: #123456; }");
    expect(css).toContain("p { orphans: 2; }");
    const nav = new TextDecoder().decode(epubMap.get("EPUB/nav.xhtml"));
    expect(nav).not.toContain("chapter-1.xhtml");
    expect(result.reader?.options.mode).toBe("paged");
    expect(result.reader?.options.theme).toBe("sepia");
    expect(result.reader?.options.tocTitle).toBe("Inhoud");
    const stringBook = await bookConfig.buildBook({
        config: JSON.stringify({ version: 1, metadata: { title: "String Book" }, style: { fontSize: 23 }, strings: { tocTitle: "Inhoud String" },
            content: { chapters: [{ markdown: "# One\n\nText" }] }, outputs: { reader: {}, epub: {} } }),
        outputs: ["reader", "epub"],
    });
    expect(stringBook.reader?.options.fontSize).toBe(23);
    expect(stringBook.reader?.options.tocTitle).toBe("Inhoud String");
    expect(new TextDecoder().decode((await entryMap(stringBook.epub as Uint8Array)).get("EPUB/style.css"))).toContain("font-size: 23pt;");
    expect(result.reader?.options.cover?.startsWith("data:image/png;base64,")).toBe(true);
    expect(result.reader?.source.html).toContain("data-chapter-id=\"c1\"");
    expect(result.reader?.source.html).toContain("hooked");
    const parsed = await parseEpub(result.epub as Uint8Array);
    expect(parsed.title).toBe("Flow Book");
    expect(parsed.author).toBe("Tester");
    expect(parsed.chapterCount).toBe(4);
    expect(parsed.html).toContain("First chapter.");
    expect(parsed.cover?.startsWith("data:image/png;base64,")).toBe(true);
});

test("node config loader reads extends, locale file names, CSS and hook modules from disk", async () =>
{
    const dir = mkdtempSync(join(tmpdir(), "pq-webprint-config-"));
    try
    {
        writeFileSync(join(dir, "series.webprintconfig"), JSON.stringify({
            version: 1, metadata: { author: "Node Author" }, style: { fontSize: 12 }, outputs: { pdf: { page: { preset: "a5" } } },
        }));
        writeFileSync(join(dir, "chapter.md"), "# Chapter\n\nNode body.");
        writeFileSync(join(dir, "style.css"), ".x { margin: 0; }");
        writeFileSync(join(dir, "hooks.mjs"), "export function transformChapter(chapter) { return chapter.html + '<p class=\"node-hook\">Hooked</p>'; }\n");
        writeFileSync(join(dir, "book.en.webprintconfig"), JSON.stringify({
            extends: "series.webprintconfig", metadata: { title: "Node Book" },
            content: { chapters: [{ file: "chapter.md" }] }, style: { cssFiles: ["style.css"] }, hooks: "hooks.mjs",
            outputs: { epub: { layout: "fixed", pageWidth: 640, pageHeight: 960 } },
        }));
        const loaded = await nodeConfig.loadPrintConfigFromFiles("book.en.webprintconfig", { baseDir: dir });
        expect(loaded.metadata?.title).toBe("Node Book");
        expect(loaded.metadata?.language).toBe("en");
        expect(loaded.metadata?.author).toBe("Node Author");
        expect(loaded.style?.cssFiles?.[0].startsWith("file://")).toBe(true);
        const built = await nodeConfig.buildBookFromFiles("book.en.webprintconfig", { baseDir: dir, outputs: ["pdf", "epub", "reader"] });
        expect(new TextDecoder().decode(built.pdf?.subarray(0, 8))).toBe("%PDF-1.4");
        const map = await entryMap(built.epub as Uint8Array);
        const opf = new TextDecoder().decode(map.get("EPUB/package.opf"));
        expect(opf).toContain("pre-paginated");
        expect(opf).toContain("Node Author");
        expect(new TextDecoder().decode(map.get("EPUB/style.css"))).toContain(".x { margin: 0; }");
        expect(new TextDecoder().decode(map.get("EPUB/page-1.xhtml"))).toContain("node-hook");
        expect(built.reader?.source.html).toContain("Node body.");
        expect(built.reader?.source.html).toContain("node-hook");
    }
    finally
    {
        rmSync(dir, { recursive: true, force: true });
    }
});
