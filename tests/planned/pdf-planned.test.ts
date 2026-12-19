import { expect, test } from "bun:test";
import * as pdf from "@pandaqi/pq-webprint/pdf";

const latin1 = (bytes: Uint8Array): string =>
{
    let out = "";
    for(const byte of bytes) { out += String.fromCharCode(byte); }
    return out;
};

const callMethod = (target: object, name: string, args: unknown[] = []): unknown =>
{
    const method = Reflect.get(target, name);
    expect(typeof method).toBe("function");
    return Reflect.apply(method, target, args);
};

const vectorMethods = [
    "moveTo", "lineTo", "curveTo", "closePath", "rect", "roundedRect",
    "circle", "ellipse", "fill", "stroke", "setFillColor", "setStrokeColor",
    "setLineWidth", "setLineCap", "setLineJoin", "setDash",
];

test("planned PDF vector drawing API writes path operators", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    const baseline = latin1(doc.toBytes());
    for(const method of vectorMethods) { expect(method in page).toBe(true); }

    callMethod(page, "setFillColor", [255, 0, 0]);
    callMethod(page, "setStrokeColor", [0, 0, 0]);
    callMethod(page, "setLineWidth", [2]);
    callMethod(page, "setLineCap", ["round"]);
    callMethod(page, "setLineJoin", ["miter"]);
    callMethod(page, "setDash", [[4, 2], 0]);
    callMethod(page, "moveTo", [10, 20]);
    callMethod(page, "lineTo", [50, 20]);
    callMethod(page, "curveTo", [60, 20, 60, 40, 50, 40]);
    callMethod(page, "closePath", []);
    callMethod(page, "fill", []);
    callMethod(page, "rect", [5, 5, 20, 10]);
    callMethod(page, "stroke", []);
    callMethod(page, "roundedRect", [5, 5, 20, 10, 2]);
    callMethod(page, "circle", [50, 50, 5]);
    callMethod(page, "ellipse", [70, 70, 10, 5]);

    const bytes = doc.toBytes();
    const text = latin1(bytes);
    expect(text).not.toBe(baseline);
    expect(bytes.length).toBeGreaterThan(baseline.length);
    expect(text).toMatch(/\s(?:m|l|c|h|re|f|S)(?:\s|$)/);
});

test("planned PDF standard-font text API draws text and measures width", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    expect("drawText" in page).toBe(true);
    expect("measureText" in doc).toBe(true);

    callMethod(page, "drawText", ["Hello PDF", {
        x: 10,
        y: 20,
        font: "Helvetica",
        size: 12,
        color: [0, 0, 0],
        align: "left",
        lineHeight: 14,
        maxWidth: 100,
    }]);
    const text = latin1(doc.toBytes());
    expect(text).toContain("Hello PDF");
    expect(text).toContain("BT");
    expect(text).toContain("Tf");

    const width = callMethod(doc, "measureText", ["Hello PDF", { font: "Helvetica", size: 12 }]);
    expect(typeof width).toBe("number");
    expect(Number(width)).toBeGreaterThan(0);
});

test("planned PDF transparency, PNG embedding and page presets work", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    expect("setAlpha" in page).toBe(true);
    callMethod(page, "setAlpha", [0.5]);
    const alphaText = latin1(doc.toBytes());
    expect(alphaText).toContain("/ExtGState");
    expect(alphaText).toMatch(/\/(?:ca|CA) 0\.5/);

    expect("encodePng" in pdf).toBe(true);
    expect("addPng" in doc).toBe(true);
    const png = callMethod(pdf, "encodePng", [new Uint8Array([255, 0, 0, 255]), 1, 1]) as Uint8Array;
    expect(png instanceof Uint8Array).toBe(true);
    expect(Array.from(png.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const handle = callMethod(doc, "addPng", [png]);
    expect(handle).not.toBeNull();
    callMethod(page, "drawImage", [handle]);
    const imageText = latin1(doc.toBytes());
    expect(imageText).toContain("/Subtype /Image");
    expect(imageText).toContain("/Filter /FlateDecode");

    expect("pdfPagePreset" in pdf).toBe(true);
    const preset = callMethod(pdf, "pdfPagePreset", ["a4", "landscape"]) as {
        width?: number;
        height?: number;
        unit?: string;
    };
    expect(preset.width).toBeCloseTo(841.8898, 3);
    expect(preset.height).toBeCloseTo(595.2756, 3);
    expect(preset.unit).toBe("pt");
});

test("planned PDF outlines, link annotations and templates exist and emit markers", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    expect("addOutline" in doc).toBe(true);
    expect("addLinkAnnotation" in page).toBe(true);
    callMethod(doc, "addOutline", [{ title: "Chapter 1", pageIndex: 0 }]);
    callMethod(page, "addLinkAnnotation", [{
        x: 10,
        y: 10,
        width: 50,
        height: 12,
        target: { pageIndex: 0 },
    }]);
    const text = latin1(doc.toBytes());
    expect(text).toContain("/Outlines");
    expect(text).toContain("/Annots");
    expect(text).toContain("/Subtype /Link");

    const templateDoc = new pdf.PdfDocument();
    const sourcePage = templateDoc.addPage({ width: 100, height: 100 });
    const image = templateDoc.addImage(pdf.encodeRgbRaw(new Uint8Array([255, 0, 0]), 1, 1));
    sourcePage.drawImage(image);
    expect("addTemplate" in templateDoc).toBe(true);
    expect("drawTemplate" in sourcePage).toBe(true);
    const template = callMethod(templateDoc, "addTemplate", [sourcePage]);
    const targetPage = templateDoc.addPage({ width: 100, height: 100 });
    callMethod(targetPage, "drawTemplate", [template, { x: 0, y: 0 }]);
    const templateText = latin1(templateDoc.toBytes());
    expect(templateDoc.pageCount).toBe(2);
    expect(templateText).toContain("/Subtype /Form");
});
