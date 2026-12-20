import { describe, expect, test } from "bun:test";
import { resolveBook } from "../../src/config/content";
import { loadPrintConfig } from "../../src/config/load";
import { compileFrontScene, compileWrapScene, parseTrim, renderTemplate, wrapDetails } from "../../src/config/core/cover/book";

const baseConfig = (overrides: Record<string, object | string> = {}) => ({
    formatVersion: 1,
    id: "moon",
    metadata: { title: "Moon Garden", author: "Pandaqi", language: "en" },
    source: { adapter: "content", series: "Tales", seriesNumber: 3 },
    content: { chapters: [{ markdown: "# One\n\nText." }] },
    ...overrides,
});

const noBytes = async (): Promise<Uint8Array> => new Uint8Array();

describe("cover sidecar config", () => {
    test("resolves cover and wrap sidecars with inline overrides", async () => {
        const files: Record<string, string> = {
            "https://example.test/books/cover.coverconfig": JSON.stringify({
                dpi: 300, trim: "6x9in",
                assets: { painting: "art/painting.webp" },
                vars: { scene: false },
                front: { background: "#101010", layers: [{ type: "text", text: "{{title}}" }] },
            }),
            "https://example.test/books/wrap.wrapconfig": JSON.stringify({
                editions: ["front", "paperback"], platforms: ["kdp"], lossless: true,
                targets: { kdp: { paperback: { spineExtra: 0.5 } } },
            }),
        };
        const config = await loadPrintConfig(baseConfig({
            cover: { file: "cover.coverconfig", vars: { scene: true }, blurb: "Back." },
            wrap: "wrap.wrapconfig",
        }), {
            baseUrl: "https://example.test/books/",
            loadText: async (ref) => {
                if(ref in files) { return files[ref]; }
                throw new Error(`missing ${ref}`);
            },
        });
        const cover = config.cover as Record<string, unknown>;
        expect(cover.dpi).toBe(300);
        expect((cover.assets as Record<string, string>).painting).toBe("https://example.test/books/art/painting.webp");
        expect((cover.vars as Record<string, boolean>).scene).toBe(true);
        expect(cover.blurb).toBe("Back.");
        expect((cover.targets as Record<string, object>).kdp).toBeDefined();
    });

    test("compiles a front scene and wrap scene from the design config", async () => {
        const config = baseConfig({
            cover: {
                dpi: 100, trim: "6x9in", blurb: "Back.",
                front: { background: "#224466", layers: [{ type: "text", text: "{{title}}", size: 120, fill: "#ffffff" }] },
                back: { background: "#224466", layers: [{ type: "text", text: "{{blurb}}", size: 40 }] },
                spine: { background: "#224466", layers: [{ type: "text", text: "{{title}}", rotate: 90 }] },
                editions: ["front", "paperback"], platforms: ["kdp"],
            },
        });
        const front = await compileFrontScene({ config, loadBytes: noBytes });
        expect(front.width).toBe(600);
        expect(front.height).toBe(900);
        expect(front.svg).toContain("Moon Garden");
        const wrap = await compileWrapScene({ config, platform: "kdp", edition: "paperback", pages: 100, loadBytes: noBytes });
        const details = wrapDetails({ platform: "kdp", edition: "paperback", pages: 100, trim: parseTrim("6x9in"), cover: {} });
        expect(wrap.width).toBe(Math.ceil(details.widthIn * 100));
        expect(wrap.svg).toContain("Back.");
    });

    test("applies target overrides to wraparound geometry", () => {
        const trim = parseTrim("5.5x8.5in");
        const base = wrapDetails({ platform: "kdp", edition: "hardcover", pages: 257, trim, cover: {} });
        const override = wrapDetails({
            platform: "kdp", edition: "hardcover", pages: 257, trim,
            cover: { targets: { kdp: { hardcover: { spinePerPage: 0.00225, spineExtra: 0.189, bleedX: 0.7875, bleedY: 0.7085 } } } },
        });
        expect(Math.ceil(override.widthIn * 300)).toBe(4003);
        expect(Math.ceil(override.heightIn * 300)).toBe(2976);
        expect(base.spineIn).toBeCloseTo(override.spineIn, 2);
        expect(base.bleedXIn).toBeCloseTo(0.788, 3);
        expect(override.bleedXIn).toBeCloseTo(0.7875, 4);
    });

    test("uses cover paper, store print paper, and inline wrap overrides", () => {
        const trim = parseTrim("5.5x8.5in");
        const coverPaper = wrapDetails({ platform: "kdp", edition: "paperback", pages: 100, trim, cover: { paper: "cream" } });
        expect(coverPaper.paper).toBe("cream");
        expect(coverPaper.spineIn).toBeCloseTo(100 * 0.0025, 4);
        const config = { languages: { en: { store: { print: { paperKdp: "white", paperHardcover: "cream", paper: "cream" } } } } };
        const storePaper = wrapDetails({ platform: "kdp", edition: "paperback", pages: 100, trim, config });
        expect(storePaper.paper).toBe("white");
        expect(storePaper.spineIn).toBeCloseTo(100 * 0.002252, 4);
        const inline = wrapDetails({ platform: "kdp", edition: "paperback", pages: 100, trim, cover: { wrap: { bleedX: 0.5, bleedY: 0.25 } } });
        expect(inline.bleedXIn).toBeCloseTo(0.5, 4);
        expect(inline.bleedYIn).toBeCloseTo(0.25, 4);
        expect(inline.widthIn).toBeCloseTo(2 * 6 + 100 * 0.00235, 4);
        expect(inline.heightIn).toBeCloseTo(9, 4);
    });

    test("escapes wrapped text, renders small caps, and matches template filters", async () => {
        const config = baseConfig({
            cover: {
                dpi: 100, trim: "6x9in",
                front: { layers: [
                    { type: "text", text: "Tom & Jerry <3", wrap: true, w: 0.8, h: 0.2, size: 30 },
                    { type: "text", text: "Unfinished", smallCaps: { scale: 1.2 }, size: 100 },
                ] },
            },
        });
        const front = await compileFrontScene({ config, loadBytes: noBytes });
        expect(front.svg).toContain("Tom &amp; Jerry &lt;3");
        expect(front.svg).not.toContain("Tom & Jerry <3");
        expect(front.svg).toContain('<tspan font-size="1.2em">U</tspan><tspan>NFINISHED</tspan>');
        expect(renderTemplate("{{n|binary:6}}", { n: -1 })).toBe("1".repeat(32));
        expect(renderTemplate("{{n|binary:8}}", { n: 5 })).toBe("00000101");
    });
});

describe("content frontmatter and chapter meta", () => {
    test("strips YAML frontmatter and renders chapter metadata rules", async () => {
        const config = baseConfig({
            content: {
                chapters: [{ markdown: "---\ntitle: First\nclicky_number: \"7\"\n---\n# First\n\nBody." }],
                chapterMeta: [{ param: "clicky_number", template: "(Clix: %key%)" }],
            },
        });
        const book = await resolveBook({ config });
        expect(book.chapters[0]?.title).toBe("First");
        expect(book.chapters[0]?.params?.clicky_number).toBe("7");
        expect(book.chapters[0]?.html).toContain("<p class=\"chapter-metadata\">(Clix: 7)</p>");
        expect(book.chapters[0]?.html).not.toContain("clicky_number:");
    });
});
