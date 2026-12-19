import { describe, expect, test } from "bun:test";
import {
    CanvasPdfBuilder,
    PdfDocument,
    applyPngUpFilter,
    concatBytes,
    deflateZlib,
    encodeRgbLossless,
    encodeRgbRaw,
    encodeRgbaToImage,
    formatNumber,
    pdfTextString,
    readJpegSize,
    resolveEncoding,
    rgbaToRgb,
    storedZlibBytes,
    toPoints,
} from "@pandaqi/pq-webprint/pdf";

const latin1 = (bytes: Uint8Array): string =>
{
    let out = "";
    for(const byte of bytes) { out += String.fromCharCode(byte); }
    return out;
};

const indexOfBytes = (haystack: Uint8Array, needle: Uint8Array): number =>
{
    outer: for(let i = 0; i + needle.length <= haystack.length; i++)
    {
        for(let j = 0; j < needle.length; j++)
        {
            if(haystack[i + j] !== needle[j]) { continue outer; }
        }
        return i;
    }
    return -1;
};

/** Checks the cross-reference table offsets against the real object positions. */
const expectValidXref = (bytes: Uint8Array): void =>
{
    const text = latin1(bytes);
    const match = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
    expect(match).not.toBeNull();
    const xrefOffset = parseInt(match![1], 10);
    expect(text.slice(xrefOffset, xrefOffset + 5)).toBe("xref\n");

    const lines = text.slice(xrefOffset).split("\n");
    const [firstId, count] = lines[1].split(" ").map(Number);
    expect(firstId).toBe(0);
    for(let id = 1; id < count; id++)
    {
        const entry = lines[1 + id + 1];
        const matchEntry = /^(\d{10}) 00000 n $/.exec(entry);
        expect(matchEntry).not.toBeNull();
        const offset = parseInt(matchEntry![1], 10);
        expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    }
    expect(text.slice(-1)).toBe("\n");
};

const makeJpegHeader = (width: number, height: number): Uint8Array =>
{
    // SOI, APP0 (minimal JFIF), SOF0 with the dimensions, EOI
    const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
    const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
    return new Uint8Array([0xff, 0xd8, ...app0, ...sof0, 0xff, 0xd9]);
};

describe("PDF byte helpers", () =>
{
    test("formatNumber avoids exponents, trailing zeros and -0", () =>
    {
        expect(formatNumber(595.2756)).toBe("595.2756");
        expect(formatNumber(100)).toBe("100");
        expect(formatNumber(-0.00001)).toBe("0");
        expect(formatNumber(1e-7)).toBe("0");
        expect(formatNumber(72.123456)).toBe("72.1235");
    });

    test("pdfTextString escapes ASCII and encodes non-ASCII as UTF-16BE hex", () =>
    {
        expect(pdfTextString("Hello (World) \\")).toBe("(Hello \\(World\\) \\\\)");
        expect(pdfTextString("Caf\u00e9")).toBe("<FEFF00430061006600E9>");
    });

    test("unit conversion to points", () =>
    {
        expect(toPoints(1, "in")).toBe(72);
        expect(toPoints(25.4, "mm")).toBeCloseTo(72, 6);
        expect(toPoints(96, "px")).toBe(72);
        expect(toPoints(12)).toBe(12);
    });

    test("concatBytes concatenates", () =>
    {
        expect(Array.from(concatBytes([new Uint8Array([1, 2]), new Uint8Array([]), new Uint8Array([3])]))).toEqual([1, 2, 3]);
    });
});

describe("PDF document writer", () =>
{
    test("writes a valid header, objects, xref and trailer for an image page", () =>
    {
        const doc = new PdfDocument({ title: "Test", author: "Pandaqi" });
        const raw = encodeRgbRaw(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]), 2, 2);
        doc.addImagePage(raw, { width: 200, height: 100, unit: "pt" });

        const bytes = doc.toBytes();
        const text = latin1(bytes);
        expect(text.startsWith("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")).toBe(true);
        expect(text).toContain("<< /Type /Catalog /Pages 2 0 R >>");
        expect(text).toContain("<< /Type /Pages /Kids [5 0 R] /Count 1 >>");
        expect(text).toContain("/MediaBox [0 0 200 100]");
        expect(text).toContain("/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12");
        expect(text).toContain("/XObject << /Im0 4 0 R >>");
        expect(text).toContain("q 200 0 0 100 0 0 cm /Im0 Do Q");
        expect(text).toContain("/Title (Test)");
        expect(text).toContain("/Author (Pandaqi)");
        expect(text).toContain("/Producer (pq-webprint)");
        expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
        expectValidXref(bytes);
    });

    test("deduplicates images by key and leaves unused images out", () =>
    {
        const doc = new PdfDocument();
        const shared = encodeRgbRaw(new Uint8Array([1, 2, 3]), 1, 1);
        const unused = encodeRgbRaw(new Uint8Array([9, 9, 9]), 1, 1);
        doc.addImage({ ...unused, key: "unused" });
        doc.addImagePage({ ...shared, key: "shared" }, { width: 10, height: 10 });
        doc.addImagePage({ ...shared, key: "shared" }, { width: 10, height: 10 });
        doc.addImagePage({ ...shared, key: "shared" }, { width: 10, height: 10 });

        const text = latin1(doc.toBytes());
        expect(text).toContain("/Count 3");
        expect(text.match(/\/Subtype \/Image/g)?.length).toBe(1);
        expect(text).toContain("/XObject << /Im0 4 0 R >>");
        const kids = /\/Kids \[([^\]]+)\]/.exec(text)![1];
        expect(kids).toBe("5 0 R 7 0 R 9 0 R");
        // all three pages reference the single image object 4
        expect(text.match(/\/Im0 4 0 R/g)?.length).toBe(3);
        expectValidXref(doc.toBytes());
    });

    test("supports JPEG passthrough and Flate streams with decode parameters", async () =>
    {
        const jpeg = makeJpegHeader(64, 32);
        const flate = await encodeRgbLossless(new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]), 2, 2);
        const doc = new PdfDocument();
        doc.addImagePage({ width: 64, height: 32, format: "jpeg", data: jpeg }, { width: 64, height: 32 });
        doc.addImagePage(flate, { width: 2, height: 2 });

        const bytes = doc.toBytes();
        const text = latin1(bytes);
        expect(text).toContain("/Filter /DCTDecode");
        expect(text).toContain("/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 2 >>");
        expect(indexOfBytes(bytes, jpeg)).toBeGreaterThan(0);
        expect(flate.data.length).toBeLessThan(new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]).length + 40);
        expectValidXref(bytes);
    });

    test("rejects invalid page and image sizes", () =>
    {
        const doc = new PdfDocument();
        expect(() => doc.addPage({ width: 0, height: 10 })).toThrow();
        expect(() => doc.addImage({ ...encodeRgbRaw(new Uint8Array(3), 1, 1), width: 0 })).toThrow();
    });

    test("places an image with an offset and converts mm page sizes", () =>
    {
        const doc = new PdfDocument();
        const handle = doc.addImage(encodeRgbRaw(new Uint8Array([0, 0, 0]), 1, 1));
        doc.addPage({ width: 210, height: 297, unit: "mm" }).drawImage(handle, { x: 10, y: 20, width: 50, height: 60 });
        const text = latin1(doc.toBytes());
        expect(text).toContain("/MediaBox [0 0 595.2756 841.8898]");
        // PDF y axis points up: pageHeight - y - height
        expect(text).toContain("q 50 0 0 60 10 761.8898 cm /Im0 Do Q");
    });
});

describe("image encoders", () =>
{
    test("rgbaToRgb composites alpha on white and keeps opaque pixels", () =>
    {
        const rgba = new Uint8Array([
            255, 0, 0, 255,
            0, 255, 0, 0,
            255, 0, 0, 128,
            0, 0, 255, 64,
        ]);
        const rgb = rgbaToRgb(rgba, 2, 2);
        expect(Array.from(rgb.slice(0, 3))).toEqual([255, 0, 0]);
        expect(Array.from(rgb.slice(3, 6))).toEqual([255, 255, 255]);
        expect(Array.from(rgb.slice(6, 9))).toEqual([255, 127, 127]);
        expect(Array.from(rgb.slice(9, 12))).toEqual([191, 191, 255]);
    });

    test("applyPngUpFilter writes filter bytes and row deltas", () =>
    {
        const rgb = new Uint8Array([10, 20, 30, 40, 50, 60, 15, 25, 35, 40, 50, 60]);
        const filtered = applyPngUpFilter(rgb, 2, 2);
        expect(Array.from(filtered)).toEqual([2, 10, 20, 30, 40, 50, 60, 2, 5, 5, 5, 0, 0, 0]);
    });

    test("encodeRgbLossless produces a zlib stream that inflates to the filtered rows", async () =>
    {
        const rgb = new Uint8Array(3 * 3 * 4).fill(7);
        const encoded = await encodeRgbLossless(rgb, 3, 3);
        expect(encoded.format).toBe("flate");
        expect(encoded.decodeParms).toBe("/Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 3");
        const inflated = await new Response(
            new Blob([encoded.data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")),
        ).arrayBuffer();
        expect(Array.from(new Uint8Array(inflated))).toEqual(Array.from(applyPngUpFilter(rgb, 3, 3)));
    });

    test("stored zlib fallback writes valid blocks for empty, small and multi-block input", async () =>
    {
        for(const size of [0, 1, 100, 65535, 70000, 140000])
        {
            const data = new Uint8Array(size);
            for(let i = 0; i < size; i++) { data[i] = (i * 31) & 0xff; }
            const compressed = storedZlibBytes(data);
            const inflated = await new Response(
                new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")),
            ).arrayBuffer();
            expect(Array.from(new Uint8Array(inflated))).toEqual(Array.from(data));
        }
    });

    test("deflateZlib round-trips and encodeRgbaToImage handles both modes", async () =>
    {
        const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        const compressed = await deflateZlib(data);
        const inflated = await new Response(
            new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")),
        ).arrayBuffer();
        expect(Array.from(new Uint8Array(inflated))).toEqual(Array.from(data));

        const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]);
        const raw = await encodeRgbaToImage(rgba, 2, 1, "raw");
        expect(raw.format).toBe("raw");
        expect(Array.from(raw.data)).toEqual([255, 0, 0, 0, 0, 255]);
        const lossless = await encodeRgbaToImage(rgba, 2, 1, "lossless");
        expect(lossless.format).toBe("flate");
        expect(lossless.decodeParms).toContain("/Columns 2");
    });

    test("readJpegSize reads SOF dimensions and rejects non-JPEG input", () =>
    {
        expect(readJpegSize(makeJpegHeader(64, 32))).toEqual({ width: 64, height: 32 });
        expect(readJpegSize(makeJpegHeader(1920, 1080))).toEqual({ width: 1920, height: 1080 });
        expect(() => readJpegSize(new Uint8Array([1, 2, 3, 4]))).toThrow();
        expect(() => readJpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toThrow();
    });

    test("resolveEncoding maps the public compression vocabulary", () =>
    {
        expect(resolveEncoding(false, "NONE")).toEqual({ mode: "raw" });
        expect(resolveEncoding(true, "NONE")).toEqual({ mode: "raw" });
        expect(resolveEncoding(true, "SLOW")).toEqual({ mode: "lossless" });
        expect(resolveEncoding(false, "FAST")).toEqual({ mode: "jpeg", quality: 0.78 });
        expect(resolveEncoding(false, "SLOW")).toEqual({ mode: "jpeg", quality: 0.95 });
        expect(resolveEncoding(false, "MEDIUM")).toEqual({ mode: "jpeg", quality: 0.88 });
        expect(resolveEncoding(false, undefined)).toEqual({ mode: "jpeg", quality: 0.88 });
    });

    test("CanvasPdfBuilder tracks alias keys and starts empty", async () =>
    {
        const builder = new CanvasPdfBuilder({ pageWidth: 100, pageHeight: 50, lossless: true, maxPages: 2 });
        expect(builder.pageCount).toBe(0);
        expect(builder.isFull).toBe(false);
        expect(builder.aliasKey(undefined)).toBeUndefined();
        expect(builder.aliasKey("card-1")).toBe("card-1");
        const token = {};
        expect(builder.aliasKey(token)).toBe("alias0");
        expect(builder.aliasKey(token)).toBe("alias0");
        expect(builder.aliasKey({})).toBe("alias1");
        expect(builder.getPageSizeInPoints()).toEqual({ width: 100, height: 50 });
        const empty = await builder.toBytes();
        expect(latin1(empty).startsWith("%PDF-1.4")).toBe(true);
        expectValidXref(empty);
    });
});
