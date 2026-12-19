import { describe, expect, test } from "bun:test";
import {
    CanvasPdfBuilder,
    PdfDocument,
    applyPngUpFilter,
    downloadBlob,
    encodeRgbRaw,
    encodeRgbaToImage,
    pdfTextString,
    readJpegSize,
    rgbaToRgb,
} from "@pandaqi/pq-webprint/pdf";

const latin1 = (bytes: Uint8Array): string =>
{
    let out = "";
    for(const byte of bytes) { out += String.fromCharCode(byte); }
    return out;
};

const makeJpegHeader = (width: number, height: number, sofMarker = 0xc0): Uint8Array =>
{
    const app = [0xff, 0xe1, 0x00, 0x08, 1, 2, 3, 4, 5, 6];
    const sof = [
        0xff, sofMarker, 0x00, 0x11, 0x08,
        (height >> 8) & 0xff, height & 0xff,
        (width >> 8) & 0xff, width & 0xff,
        0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    ];
    return new Uint8Array([0xff, 0xd8, ...app, ...sof, 0xff, 0xd9]);
};

describe("PDF document extra features", () =>
{
    test("writes metadata fields including UTF-16 titles and DeviceGray images", () =>
    {
        const title = "T\u00edtle";
        const doc = new PdfDocument({
            title,
            author: "Author",
            subject: "Subject",
            keywords: "a, b",
            creator: "Creator",
        });
        doc.addImagePage(
            { width: 1, height: 1, format: "raw", data: new Uint8Array([128]), colorSpace: "DeviceGray" },
            { width: 100, height: 100 },
        );
        const text = latin1(doc.toBytes());
        expect(text).toContain(`/Title ${pdfTextString(title)}`);
        expect(text).toContain("/Author (Author)");
        expect(text).toContain("/Subject (Subject)");
        expect(text).toContain("/Keywords (a, b)");
        expect(text).toContain("/Creator (Creator)");
        expect(text).toContain("/Producer (pq-webprint)");
        expect(text).toContain("/ColorSpace /DeviceGray");
    });

    test("places images with defaults and explicit overrides and exposes toBlob", async () =>
    {
        const doc = new PdfDocument();
        const image = doc.addImage(encodeRgbRaw(new Uint8Array([1, 2, 3]), 1, 1));
        const page = doc.addPage({ width: 100, height: 50 });
        page.drawImage(image);
        page.drawImage(image, { x: 5, y: 6, width: 10, height: 20 });
        expect(page.placements.length).toBe(2);
        expect(page.placements[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 50 });
        expect(page.placements[1]).toMatchObject({ x: 5, y: 6, width: 10, height: 20 });

        const text = latin1(doc.toBytes());
        expect(text).toContain("q 100 0 0 50 0 0 cm /Im0 Do Q");
        expect(text).toContain("q 10 0 0 20 5 24 cm /Im0 Do Q");

        const blob = doc.toBlob();
        expect(blob.type).toBe("application/pdf");
        expect(blob.size).toBe(doc.toBytes().length);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        expect(latin1(bytes.subarray(0, 8))).toBe("%PDF-1.4");
    });

    test("addPage defaults to points and addImagePage converts units", () =>
    {
        const doc = new PdfDocument();
        const plain = doc.addPage({ width: 10, height: 20 });
        expect(plain.width).toBe(10);
        expect(plain.height).toBe(20);
        const converted = doc.addImagePage(encodeRgbRaw(new Uint8Array([0, 0, 0]), 1, 1), {
            width: 10,
            height: 20,
            unit: "mm",
        });
        expect(converted.width).toBeCloseTo(28.3465, 3);
        expect(converted.height).toBeCloseTo(56.6929, 3);
        expect(doc.pageCount).toBe(2);
    });

    test("CanvasPdfBuilder converts page units to points", () =>
    {
        expect(new CanvasPdfBuilder({ pageWidth: 96, pageHeight: 192, unit: "px" }).getPageSizeInPoints()).toEqual({
            width: 72,
            height: 144,
        });
        const inches = new CanvasPdfBuilder({ pageWidth: 8.5, pageHeight: 11, unit: "in" }).getPageSizeInPoints();
        expect(inches.width).toBeCloseTo(612, 4);
        expect(inches.height).toBeCloseTo(792, 4);
        const mm = new CanvasPdfBuilder({ pageWidth: 210, pageHeight: 297, unit: "mm" }).getPageSizeInPoints();
        expect(mm.width).toBeCloseTo(595.2756, 3);
        expect(mm.height).toBeCloseTo(841.8898, 3);
    });

    test("downloadBlob requires a browser document", () =>
    {
        expect(() => downloadBlob(new Blob(["x"]), "x.pdf")).toThrow();
    });
});

describe("image encoder extra cases", () =>
{
    test("rgbaToRgb and encodeRgbaToImage use a custom background", async () =>
    {
        const rgba = new Uint8Array([
            10, 20, 30, 0,
            10, 20, 30, 255,
            200, 100, 50, 128,
        ]);
        const rgb = rgbaToRgb(rgba, 3, 1, 0);
        expect(Array.from(rgb.slice(0, 3))).toEqual([0, 0, 0]);
        expect(Array.from(rgb.slice(3, 6))).toEqual([10, 20, 30]);
        expect(Array.from(rgb.slice(6, 9))).toEqual([100, 50, 25]);

        const transparent = await encodeRgbaToImage(new Uint8Array([0, 0, 0, 0]), 1, 1, "raw", 128);
        expect(transparent.format).toBe("raw");
        expect(Array.from(transparent.data)).toEqual([128, 128, 128]);
    });

    test("applyPngUpFilter writes a first row without deltas", () =>
    {
        expect(Array.from(applyPngUpFilter(new Uint8Array([1, 2, 3, 4, 5, 6]), 2, 1))).toEqual([2, 1, 2, 3, 4, 5, 6]);
    });

    test("readJpegSize handles progressive and extended SOF markers and skips APP segments", () =>
    {
        expect(readJpegSize(makeJpegHeader(333, 222, 0xc2))).toEqual({ width: 333, height: 222 });
        expect(readJpegSize(makeJpegHeader(100, 200, 0xc1))).toEqual({ width: 100, height: 200 });
        expect(readJpegSize(makeJpegHeader(1920, 1080, 0xc9))).toEqual({ width: 1920, height: 1080 });
        expect(() => readJpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]))).toThrow();
    });
});
