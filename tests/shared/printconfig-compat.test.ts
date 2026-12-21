import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as bookConfig from "@pandaqi/pq-webprint/config";
import * as nodeConfig from "@pandaqi/pq-webprint/config/node";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");
const fixture = (...parts: string[]): string => join(FIXTURES, ...parts);

test("canonical printconfig normalizes for the TypeScript pipeline", async () =>
{
    const config = await nodeConfig.loadPrintConfigFromFiles(fixture("canonical", "book.printconfig"));
    expect(config.id).toBe("shared-demo");
    expect(config.formatVersion).toBe(1);
    expect(config.metadata?.title).toBe("Shared Demo");
    expect(config.metadata?.author).toBe("Ada Writer");
    expect(config.metadata?.language).toBe("en");
    expect(config.metadata?.keywords).toEqual(["demo", "shared"]);
    expect(config.source?.adapter).toBe("content");
    const chapterFiles = config.content?.chapters?.map((chapter) => chapter.file ?? "") ?? [];
    expect(chapterFiles.length).toBe(2);
    expect(chapterFiles[0].endsWith("chapters/one.md")).toBe(true);
    expect(chapterFiles[1].endsWith("chapters/two.md")).toBe(true);
    expect(config.outputs?.pdf?.page?.width).toBe(5.5);
    expect(config.outputs?.pdf?.page?.height).toBe(8.5);
    expect(config.outputs?.pdf?.page?.unit).toBe("in");
    expect(config.outputs?.pdf?.page?.margins).toEqual({ top: 54, bottom: 54, left: 72, right: 72 });
    expect(config.outputs?.pdf?.toc).toBe(true);
    expect(config.outputs?.epub?.toc).toBe(true);
    expect(config.outputs?.epub?.layout).toBe("reflowable");
    expect(config.outputs?.reader?.mode).toBe("paged");
    expect(config.publish).toEqual({ kdp: { editions: ["ebook"] } });
    expect(config.languages && Object.keys(config.languages)).toEqual(["en", "nl"]);
    const hooks = config.hooks as string[];
    expect(Array.isArray(hooks)).toBe(true);
    expect(hooks.length).toBe(1);
    expect(hooks[0].endsWith("hooks.js")).toBe(true);
    const cssFiles = config.style?.cssFiles ?? [];
    expect(cssFiles.length).toBe(1);
    expect(cssFiles[0].endsWith("styles/extra.css")).toBe(true);
    expect(config.style?.css).toContain("text-indent");
    expect(config.style?.css).not.toContain("letter-spacing");
    const pdfCssFiles = config.outputs?.pdf?.cssFiles ?? [];
    expect(pdfCssFiles.length).toBe(1);
    expect(pdfCssFiles[0].endsWith("styles/pdf.css")).toBe(true);
    const epubCssFiles = config.outputs?.epub?.cssFiles ?? [];
    expect(epubCssFiles.length).toBe(1);
    expect(epubCssFiles[0].endsWith("styles/epub.css")).toBe(true);
    expect(config.outputs?.epub?.css).toBeUndefined();
    expect(bookConfig.validatePrintConfig(config)).toEqual([]);
});

test("canonical printconfig builds PDF, EPUB and reader with injections", async () =>
{
    const built = await nodeConfig.buildBookFromFiles(fixture("canonical", "book.printconfig"), {
        locale: "nl", outputs: ["pdf", "epub", "reader"],
    });
    expect(built.locale).toBe("nl");
    expect(built.metadata.title).toBe("Gedeelde Demo");
    expect(built.metadata.subtitle).toBe("Een test");
    expect(built.metadata.description).toBe("Een gedeelde testversie.");
    expect(new TextDecoder().decode(built.pdf?.subarray(0, 5))).toBe("%PDF-");
    expect((built.epub?.length ?? 0)).toBeGreaterThan(1000);
    const html = built.reader?.source.html ?? "";
    expect(html).toContain("chapter-note");
    expect(html).toContain("Eerste Licht - Gedeelde Demo (nl)");
    expect(html).toContain("Tweede Wind - Gedeelde Demo (nl)");
    expect(html).toContain("The end of Gedeelde Demo by Ada Writer");
});

test("output CSS stays separate between PDF and EPUB", async () =>
{
    const config = await nodeConfig.loadPrintConfigFromFiles(fixture("canonical", "book.printconfig"));
    const loadText = async (ref: string): Promise<string> => await readFile(fileURLToPath(ref), "utf8");
    const loadHooksModule = async (ref: string): Promise<object> => await import(ref) as object;
    const resolved = await bookConfig.resolveBook({ config, loadText, loadHooksModule });
    expect(resolved.pdfCss).toContain("red");
    expect(resolved.pdfCss).not.toContain("blue");
    expect(resolved.epubCss).toContain("blue");
    expect(resolved.epubCss).not.toContain("red");
    expect(resolved.styleCss).toContain("text-indent");
    expect(resolved.styleCss).not.toContain("red");
    expect(resolved.styleCss).not.toContain("blue");
});

test("legacy pq-webprint config loads with extends and locale overlay", async () =>
{
    const config = await nodeConfig.loadPrintConfigFromFiles(fixture("legacy", "legacy.printconfig"));
    expect(config.id).toBe("legacy-book");
    expect(config.metadata?.title).toBe("Legacy Book");
    expect(config.metadata?.author).toBe("Base Author");
    expect(config.outputs?.pdf?.page?.preset).toBe("a5");
    expect(config.outputs?.epub?.css).toBe("p { orphans: 2; }");
    expect(config.outputs?.reader?.mode).toBe("paged");
    expect(config.content?.frontMatter?.[0].id).toBe("intro");
    expect(config.content?.chapters?.map((chapter) => chapter.id)).toEqual(["one", "two"]);
    const built = await nodeConfig.buildBookFromFiles(fixture("legacy", "legacy.printconfig"), {
        locale: "nl", outputs: ["reader"],
    });
    expect(built.metadata.title).toBe("Oud Boek");
    expect(built.metadata.language).toBe("nl");
    expect(built.chapters.map((chapter) => chapter.title)).toEqual(["Intro", "Eerste", "Two"]);
    expect(built.chapters[1].html).toContain("First legacy chapter.");
});

test("extends rebases relative chapter and CSS references", async () =>
{
    const config = await nodeConfig.loadPrintConfigFromFiles(fixture("inheritance", "book.printconfig"));
    expect(config.id).toBe("inherited-book");
    expect(config.metadata?.title).toBe("Inherited Base");
    expect(config.metadata?.subtitle).toBe("Child Subtitle");
    expect(config.content?.chapters?.[0].file?.endsWith("inheritance/base/chapters/one.md")).toBe(true);
    expect(config.style?.cssFiles?.[0].endsWith("inheritance/base/styles/base.css")).toBe(true);
    expect(config.style?.css).toContain("color: #222222");
    expect(bookConfig.validatePrintConfig(config)).toEqual([]);
    const built = await nodeConfig.buildBookFromFiles(fixture("inheritance", "book.printconfig"), { outputs: ["reader"] });
    expect(built.chapters[0].title).toBe("From Parent");
    expect(built.chapters[0].html).toContain("Inherited text.");
});

test("inherited source parts rebase and derive chapters", async () =>
{
    const config = await nodeConfig.loadPrintConfigFromFiles(fixture("inheritance", "source-book.printconfig"));
    expect(config.id).toBe("source-child");
    expect(config.metadata?.title).toBe("Source Parent");
    expect(config.metadata?.subtitle).toBe("Source Child");
    expect(config.source?.adapter).toBe("content");
    const files = config.content?.chapters?.map((chapter) => chapter.file ?? "") ?? [];
    expect(files.length).toBe(2);
    expect(files[0].endsWith("inheritance/base/chapters/one.md")).toBe(true);
    expect(files[1].endsWith("inheritance/base/chapters/two.md")).toBe(true);
    expect(bookConfig.validatePrintConfig(config)).toEqual([]);
    const built = await nodeConfig.buildBookFromFiles(fixture("inheritance", "source-book.printconfig"), { outputs: ["reader"] });
    expect(built.chapters.map((chapter) => chapter.title)).toEqual(["Parent Chapter", "Second Parent"]);
});

test("string chapter entries and locale title precedence work", async () =>
{
    const resolved = await bookConfig.resolveBook({
        config: {
            metadata: { title: "Base Title", language: "en" },
            languages: { nl: { title: "Language Title", content: { chapters: [{ id: "one", title: "Language Chapter" }] } } },
            locales: { nl: { metadata: { title: "Locale Title" } } },
            content: { chapters: [{ id: "one", html: "<p>One</p>" }] },
        },
        locale: "nl",
    });
    expect(resolved.metadata.title).toBe("Locale Title");
    expect(resolved.chapters[0].title).toBe("Language Chapter");
});

test("markdown chapter titles in frontmatter and H1 are picked up once", async () =>
{
    const resolved = await bookConfig.resolveBook({
        config: {
            formatVersion: 1,
            metadata: { title: "Dedup Book", language: "en" },
            content: {
                chapters: [
                    { markdown: "---\ntitle: Duplicate Title\n---\n\n# Duplicate Title\n\nBody one." },
                    { markdown: "---\ntitle: Frontmatter Only\n---\n\nBody two." },
                    { markdown: "# Heading Only\n\nBody three." },
                ],
            },
        },
        locale: "en",
    });
    expect(resolved.chapters.map((chapter) => chapter.title)).toEqual(["Duplicate Title", "Frontmatter Only", "Heading Only"]);
    expect((resolved.chapters[0].html.match(/<h1\b/gi) ?? []).length).toBe(1);
    expect(resolved.chapters[0].html).toContain("Duplicate Title");
    expect(resolved.chapters[1].html).toContain("Body two.");
    expect(resolved.chapters[2].html).toContain("Heading Only");
});

test("string chapter entries validate and build from disk", async () =>
{
    expect(bookConfig.validatePrintConfig(JSON.parse('{"metadata":{"title":"Strings"},"content":{"chapters":["one.md"]}}'))).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), "pq-strings-"));
    try
    {
        writeFileSync(join(dir, "one.md"), "# One\n\nString body.");
        writeFileSync(join(dir, "book.printconfig"), JSON.stringify({
            formatVersion: 1, metadata: { title: "String Book" }, content: { chapters: ["one.md"] },
        }));
        const built = await nodeConfig.buildBookFromFiles("book.printconfig", { baseDir: dir, outputs: ["reader"] });
        expect(built.chapters[0].title).toBe("One");
        expect(built.chapters[0].html).toContain("String body.");
    }
    finally
    {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("normalizePrintConfig is idempotent on canonical output", async () =>
{
    const config = await nodeConfig.loadPrintConfigFromFiles(fixture("canonical", "book.printconfig"));
    const once = bookConfig.normalizePrintConfig(config, "en");
    const twice = bookConfig.normalizePrintConfig(once, "en");
    expect(twice.outputs).toEqual(once.outputs);
    expect(twice.metadata).toEqual(once.metadata);
    expect(twice.content?.chapters?.length).toBe(2);
});
