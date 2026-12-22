import { describe, expect, test } from "bun:test";
import { decodeJpeg, decodePng, parseTrueTypeFont } from "@pandaqi/pq-webprint/pdf";
import { renderDocument } from "@pandaqi/pq-webprint/pdf/layout";
import { inspectSvg, svgToPdf, svgToPng, SvgUnsupportedError } from "@pandaqi/pq-webprint/svg";

const latin1 = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes);
const svg = (body: string, size = "width=\"10\" height=\"10\""): string => `<svg xmlns="http://www.w3.org/2000/svg" ${size}>${body}</svg>`;

const pixel = (source: string, x: number, y: number): number[] =>
{
    const image = decodePng(svgToPng(source).bytes);
    const at = (y * image.width + x) * 4;
    return [...image.rgba.subarray(at, at + 4)];
};

describe("svg to png", () =>
{
    test("fills shapes and keeps the rest transparent", () =>
    {
        const source = svg(`<rect width="5" height="10" fill="#f00"/>`);
        expect(pixel(source, 2, 5)).toEqual([255, 0, 0, 255]);
        expect(pixel(source, 8, 5)[3]).toBe(0);
    });

    test("applies transforms, stylesheets and even-odd holes", () =>
    {
        const source = svg(`<style>.a{fill:blue}</style><g transform="translate(1 1)"><path class="a" fill-rule="evenodd" d="M0 0h8v8h-8z M2 2h4v4h-4z"/></g>`);
        expect(pixel(source, 2, 2)).toEqual([0, 0, 255, 255]);
        expect(pixel(source, 5, 5)[3]).toBe(0);
    });

    test("composites group opacity as one layer", () =>
    {
        const source = svg(`<g opacity="0.5"><rect width="10" height="10" fill="#000"/><rect width="10" height="10" fill="#fff"/></g>`);
        const [r, , , a] = pixel(source, 5, 5);
        expect(r).toBeGreaterThan(250);
        expect(a).toBeGreaterThan(126);
        expect(a).toBeLessThan(129);
    });

    test("clips and scales to the requested width", () =>
    {
        const source = svg(`<clipPath id="c"><rect width="5" height="5"/></clipPath><rect width="10" height="10" clip-path="url(#c)"/>`);
        const image = decodePng(svgToPng(source, { width: 40 }).bytes);
        expect([image.width, image.height]).toEqual([40, 40]);
        expect(image.rgba[(5 * 40 + 5) * 4 + 3]).toBe(255);
        expect(image.rgba[(30 * 40 + 30) * 4 + 3]).toBe(0);
    });

    test("reports what it cannot draw and refuses it in strict mode", () =>
    {
        const source = svg(`<rect width="5" height="5" filter="url(#f)"/><image href="https://example.com/a.png" width="5" height="5"/>`);
        expect(inspectSvg(source).issues).toEqual(["external image (only data: URIs are drawn)", "filter"]);
        expect(() => svgToPng(source, { strict: true })).toThrow(SvgUnsupportedError);
        expect(inspectSvg(svg(`<text y="5">a</text>`)).issues).toEqual(["text without a font"]);
    });

    test("rejects broken markup, sizeless files and huge renders", () =>
    {
        expect(() => svgToPng("<svg><rect></svg>")).toThrow();
        expect(() => svgToPng("<svg></svg>")).toThrow("no size");
        expect(() => svgToPng(svg(""), { width: 100_000 })).toThrow("pixel limit");
    });
});

describe("svg to pdf", () =>
{
    test("stays vector and takes the page size from the file", () =>
    {
        const out = svgToPdf(svg(`<circle cx="50" cy="50" r="40" fill="red"/>`, "width=\"100mm\" height=\"50mm\""));
        expect(out.width).toBeCloseTo(283.46, 1);
        expect(out.height).toBeCloseTo(141.73, 1);
        expect(out.rasterized).toBe(false);
        expect(latin1(out.bytes)).not.toContain("/Subtype /Image");
    });

    test("writes gradients as shadings and falls back to a picture for masks", () =>
    {
        const gradient = svg(`<linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><rect width="10" height="10" fill="url(#g)"/>`);
        expect(latin1(svgToPdf(gradient).bytes)).toContain("/ShadingType 2");
        const masked = svg(`<mask id="m"><rect width="5" height="5" fill="#fff"/></mask><rect width="10" height="10" mask="url(#m)"/>`);
        expect(svgToPdf(masked).rasterized).toBe(true);
    });

    test("is deterministic", () =>
    {
        const source = svg(`<rect width="5" height="5"/>`);
        expect(svgToPdf(source).bytes).toEqual(svgToPdf(source).bytes);
    });
});

describe("document layout", () =>
{
    const base = { title: "Invoice", language: "en", pageSize: "a4" as const, marginMm: 20 };

    test("flows a long table over several pages and repeats its header", () =>
    {
        const rows = Array.from({ length: 120 }, (_, i) => [`Item ${i}`, "1"]);
        const out = renderDocument({ ...base, pages: [{ blocks: [{ type: "table", columns: [{ header: "Name" }, { header: "Qty", align: "right" }], rows }] }] });
        expect(out.pageCount).toBeGreaterThan(2);
        expect(latin1(out.bytes).split("(Name) Tj").length - 1).toBe(out.pageCount);
    });

    test("names the characters its fonts cannot write", () =>
    {
        const out = renderDocument({ ...base, pages: [{ blocks: [{ type: "paragraph", text: "Łąka" }] }] });
        expect(out.missingCharacters).toEqual(["Ł", "ą"]);
    });

    test("needs at least one page", () =>
    {
        expect(() => renderDocument({ ...base, pages: [] })).toThrow();
    });
});

test("decodeJpeg rejects what is not a JPEG", () =>
{
    expect(() => decodeJpeg(new Uint8Array([1, 2, 3, 4]))).toThrow();
    expect(() => parseTrueTypeFont(new Uint8Array(4))).toThrow();
});
