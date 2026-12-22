import { describe, expect, test } from "bun:test";
import { encodePng } from "../../src/pdf";
import { resolveBook } from "../../src/config/content";
import { buildEpubBook } from "../../src/config/epub-book";
import { buildReaderOutput } from "../../src/config/index";
import { embedBookImages, resolvePdfSettings } from "../../src/config/pdf-flow";
import { renderDecoration } from "../../src/config/pdf-decoration-render";

const pngBytes = (): Uint8Array => encodePng(new Uint8Array([255, 0, 0, 255]), 1, 1);

const inflateRaw = async (data: Uint8Array): Promise<Uint8Array> =>
{
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
};

const unzipMap = async (bytes: Uint8Array): Promise<Map<string, Uint8Array>> =>
{
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const map = new Map<string, Uint8Array>();
    let offset = 0;
    while(offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50)
    {
        const method = view.getUint16(offset + 8, true);
        const compressedSize = view.getUint32(offset + 18, true);
        const nameLength = view.getUint16(offset + 26, true);
        const extraLength = view.getUint16(offset + 28, true);
        const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
        const start = offset + 30 + nameLength + extraLength;
        const stored = bytes.subarray(start, start + compressedSize);
        const content = method === 0 ? stored : await inflateRaw(stored);
        map.set(name, content);
        offset = start + compressedSize;
    }
    return map;
};

const baseConfig = (content: Record<string, object>, chapters: object[]) => ({
    formatVersion: 1,
    id: "decorated",
    metadata: { title: "Decorated", author: "Pandaqi", language: "en" },
    content: { chapters, ...content },
});

const textOf = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes ?? new Uint8Array());

describe("chapter decoration rendering", () => {
    test("places below epitaphs after the existing heading and signoffs at chapter end in EPUB and reader", async () => {
        const config = baseConfig({
            epitaph: { mode: "all", text: "EPITAPH", placement: "below" },
            signoff: { mode: "all", text: "SIGNOFF" },
        }, [
            { markdown: "# First\n\nBody." },
        ]);
        const book = await resolveBook({ config });
        const reader = buildReaderOutput(book);
        const readerHtml = reader.source.html;
        const readerHeadingEnd = readerHtml.indexOf("</h1>");
        const readerEpitaph = readerHtml.indexOf("EPITAPH");
        const readerBody = readerHtml.indexOf("<p>Body.</p>");
        expect(readerHeadingEnd).toBeGreaterThan(-1);
        expect(readerEpitaph).toBeGreaterThan(readerHeadingEnd);
        expect(readerBody).toBeGreaterThan(readerEpitaph);
        expect(readerHtml.indexOf("SIGNOFF")).toBeGreaterThan(readerBody);

        const epub = await buildEpubBook(book);
        const files = await unzipMap(epub);
        const xhtml = textOf(files.get("EPUB/chapter-1.xhtml"));
        const headingEnd = xhtml.indexOf("</h1>");
        const epitaph = xhtml.indexOf("EPITAPH");
        const body = xhtml.indexOf("<p>Body.</p>");
        expect(headingEnd).toBeGreaterThan(-1);
        expect(epitaph).toBeGreaterThan(headingEnd);
        expect(body).toBeGreaterThan(epitaph);
        expect(xhtml.indexOf("SIGNOFF")).toBeGreaterThan(body);
    });

    test("places above epitaphs before the heading in EPUB and reader", async () => {
        const config = baseConfig({
            epitaph: { mode: "all", text: "ABOVE", placement: "above" },
        }, [
            { markdown: "# First\n\nBody." },
        ]);
        const book = await resolveBook({ config });
        const readerHtml = buildReaderOutput(book).source.html;
        expect(readerHtml.indexOf("ABOVE")).toBeLessThan(readerHtml.indexOf("<h1"));
        const files = await unzipMap(await buildEpubBook(book));
        const xhtml = textOf(files.get("EPUB/chapter-1.xhtml"));
        expect(xhtml.indexOf("ABOVE")).toBeLessThan(xhtml.indexOf("<h1"));
        expect(xhtml.indexOf("ABOVE")).toBeGreaterThan(xhtml.indexOf("chapter-epitaph-before-heading"));
    });

    test("applies inline decoration margins, image width and text size in PDF layout", async () => {
        const config = baseConfig({
            epitaph: {
                mode: "all", placement: "above", layout: "inline", text: "7",
                image: "icon.png", imageAlt: "Icon",
                style: { marginTop: 10, marginBottom: 4, imageWidth: 40, textFontSize: 20, gap: 3 },
            },
        }, [
            { markdown: "# First\n\nBody." },
        ]);
        const book = await resolveBook({ config, files: { "icon.png": pngBytes() } });
        const settings = resolvePdfSettings(book);
        settings.images = await embedBookImages(settings.doc, book.chapters);
        const decoration = book.chapters[0]?.epitaph;
        expect(decoration).toBeDefined();
        const start = settings.margin.top;
        settings.doc.addPage({ width: settings.page.width, height: settings.page.height, unit: "pt" });
        const state = { doc: settings.doc, settings, y: start, headings: [] };
        renderDecoration(state, decoration!, { x: settings.margin.left, width: 200 }, () => { throw new Error("unexpected HTML"); });
        const image = settings.images.get(decoration?.image ?? "");
        expect(image ?? null).not.toBeNull();
        const rowHeight = Math.max(40, 20 * 1.25);
        expect(state.y).toBeCloseTo(start + 10 + rowHeight + 4, 3);
    });

    test("accepts editor string counters and comma separated values", async () => {
        const config = baseConfig({
            signoff: { mode: "all", counter: "true", text: "End {{count}}" },
            epitaph: { mode: "all", values: "Alpha, Beta", text: "{{value}}" },
        }, [
            { markdown: "# One\n\nBody." },
            { markdown: "# Two\n\nBody." },
        ]);
        const book = await resolveBook({ config });
        expect(book.chapters[0]?.signoff?.text).toBe("End 1");
        expect(book.chapters[1]?.signoff?.text).toBe("End 2");
        expect(book.chapters[0]?.epitaph?.text).toBe("Alpha");
        expect(book.chapters[1]?.epitaph?.text).toBe("Beta");
    });
});
