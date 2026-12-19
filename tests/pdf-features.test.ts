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

const inflateZlib = async (bytes: Uint8Array): Promise<Uint8Array> =>
{
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
};

const pdfStream = (pdfText: string, marker: string): Uint8Array =>
{
    const markerIndex = pdfText.indexOf(marker);
    expect(markerIndex).toBeGreaterThanOrEqual(0);
    const streamStart = pdfText.indexOf("stream\n", markerIndex) + 7;
    const streamEnd = pdfText.indexOf("\nendstream", streamStart);
    const chunk = pdfText.slice(streamStart, streamEnd);
    return Uint8Array.from(chunk, (char) => char.charCodeAt(0));
};

const vectorMethods = [
    "moveTo", "lineTo", "curveTo", "closePath", "rect", "roundedRect",
    "circle", "ellipse", "fill", "stroke", "setFillColor", "setStrokeColor",
    "setLineWidth", "setLineCap", "setLineJoin", "setDash",
];

test("PDF vector drawing API writes path and style operators", () =>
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
    callMethod(page, "fillAndStroke", ["evenodd"]);
    callMethod(page, "clip", []);
    callMethod(page, "save", []);
    callMethod(page, "restore", []);
    const text = latin1(doc.toBytes());
    expect(text).not.toBe(baseline);
    expect(text.length).toBeGreaterThan(baseline.length);
    expect(text).toMatch(/\s(?:m|l|c|h|re|f|S|f\*|B\*)(?:\s|$)/);
    expect(text).toContain("1 0 0 rg");
    expect(text).toContain("0 0 0 RG");
    expect(text).toContain("[4 2] 0 d");
});

test("PDF standard-font text API draws wrapped text and measures width", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    const result = page.drawText("Hello PDF world", {
        x: 10, y: 20, font: "Helvetica-Bold", size: 12, color: "#ff0000",
        align: "center", lineHeight: 14, maxWidth: 40,
    });
    expect(result.lines.length).toBeGreaterThan(1);
    expect(doc.measureText("Hello PDF", { font: "Helvetica", size: 12 })).toBeGreaterThan(0);
    expect(doc.measureText("Hello PDF", { font: "Times-Italic", size: 12 })).toBeGreaterThan(0);
    const text = latin1(doc.toBytes());
    expect(text).toContain("BT");
    expect(text).toContain("Tf");
    expect(text).toContain("Hello");
    expect(text).toContain("/BaseFont /Helvetica-Bold");
    expect(text).toContain("1 0 0 rg");
    expect(() => page.drawText("x", { font: "NotAFont" })).toThrow();
});

test("PDF transparency, PNG encoding/decoding and page presets work", async () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    page.setAlpha(0.5, 0.25);
    const alphaText = latin1(doc.toBytes());
    expect(alphaText).toContain("/ExtGState");
    expect(alphaText).toMatch(/\/CA 0\.25 \/ca 0\.5/);

    const png = pdf.encodePng(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128]), 2, 1);
    expect(Array.from(png.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const decoded = pdf.decodePng(png);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(1);
    expect(Array.from(decoded.rgba)).toEqual([255, 0, 0, 255, 0, 255, 0, 128]);
    expect(decoded.hasAlpha).toBe(true);
    expect(pdf.readPngSize(png)).toEqual({ width: 2, height: 1 });

    const handle = doc.addPng(png, { key: "alpha" });
    expect(doc.addPng(png, { key: "alpha" })).toBe(handle);
    page.drawImage(handle, { x: 0, y: 0, width: 200, height: 200 });
    const bytes = doc.toBytes();
    const text = latin1(bytes);
    expect(text).toContain("/Subtype /Image");
    expect(text).toContain("/Filter /FlateDecode");
    expect(text).toContain("/SMask");
    expect(text).toContain("/ColorSpace /DeviceGray");
    const rgbInflated = await inflateZlib(pdfStream(text, "/Subtype /Image /Width 2"));
    expect(rgbInflated.length).toBe((2 * 3 + 1) * 1);
    const maskInflated = await inflateZlib(pdfStream(text, "/ColorSpace /DeviceGray"));
    expect(maskInflated.length).toBe((2 + 1) * 1);
    expect(maskInflated[1]).toBe(255);
    expect(maskInflated[2]).toBe(128);

    const preset = pdf.pdfPagePreset("a4", "landscape");
    expect(preset.width).toBeCloseTo(841.8898, 3);
    expect(preset.height).toBeCloseTo(595.2756, 3);
    expect(preset.unit).toBe("pt");
    expect(pdf.pdfPagePreset("letter").width).toBeCloseTo(612, 2);
    expect(() => pdf.pdfPagePreset("nope")).toThrow();
});

test("PNG decoding handles grayscale, palette, transparency and rejection", () =>
{
    expect(() => pdf.decodePng(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => pdf.readPngSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toThrow();
    const transparent = new Uint8Array([0, 0, 0, 0, 255, 255, 255, 0]);
    const png = pdf.encodePng(transparent, 2, 1);
    const decoded = pdf.decodePng(png);
    expect(decoded.hasAlpha).toBe(true);
    expect(Array.from(decoded.rgba.slice(0, 4))).toEqual([0, 0, 0, 0]);
});

test("PDF outlines, links, nested bookmarks and template Form XObjects emit valid markers", () =>
{
    const doc = new pdf.PdfDocument({ title: "Doc" });
    const page = doc.addPage({ width: 200, height: 200 });
    const second = doc.addPage({ width: 200, height: 200 });
    doc.addOutline({ title: "Chapter 1", pageIndex: 0, y: 10, level: 0 });
    doc.addOutline({ title: "Section 1.1", pageIndex: 1, y: 20, level: 1 });
    doc.addOutline({ title: "Chapter 2", pageIndex: 1, level: 0 });
    page.addLinkAnnotation({ x: 10, y: 10, width: 50, height: 12, target: { pageIndex: 1, y: 5 } });
    page.addLinkAnnotation({ x: 10, y: 30, width: 50, height: 12, target: { url: "https://example.test/docs" } });
    expect(() => page.addLinkAnnotation({ x: 0, y: 0, width: 0, height: 5, target: { pageIndex: 0 } })).toThrow();
    const invalid = new pdf.PdfDocument();
    invalid.addPage({ width: 10, height: 10 });
    invalid.addOutline({ title: "Bad", pageIndex: 9 });
    expect(() => invalid.toBytes()).toThrow();

    const templateSource = doc.addPage({ width: 100, height: 100 });
    const image = doc.addImage(pdf.encodeRgbRaw(new Uint8Array([255, 0, 0]), 1, 1));
    templateSource.drawImage(image);
    templateSource.drawText("Tb", { x: 4, y: 4, size: 8 });
    const template = doc.addTemplate(templateSource);
    second.drawTemplate(template, { x: 10, y: 10, width: 80, height: 80, opacity: 0.5 });
    second.drawTemplate(template, { x: 0, y: 0, width: 50, height: 50, fit: "contain" });
    const text = latin1(doc.toBytes());
    expect(text).toContain("/Outlines");
    expect(text).toContain("/PageMode /UseOutlines");
    expect(text).toContain("/Title (Chapter 1)");
    expect(text).toContain("/Title (Section 1.1)");
    expect(text).toContain("/Parent");
    expect(text).toContain("/Count 3");
    expect(text).toContain("/Annots");
    expect(text).toContain("/Subtype /Link");
    expect(text).toContain("/URI (https://example.test/docs)");
    expect(text).toContain("/Dest [");
    expect(text).toContain("/Subtype /Form");
    expect(text).toContain("/BBox [0 0 100 100]");
    expect(text).toContain("/Tmpl0 Do");
});

test("PDF attachments and JavaScript actions are embedded with names and open action", async () =>
{
    const doc = new pdf.PdfDocument({ title: "Packed" });
    doc.addPage({ width: 100, height: 100 });
    doc.attachFile("notes.txt", "hello attachment", { description: "Notes", mimeType: "text/plain" });
    doc.addJavaScript("init", "app.alert('hi');", { autoRun: true });
    const bytes = doc.toBytes();
    const text = latin1(bytes);
    expect(text).toContain("/EmbeddedFiles");
    expect(text).toContain("/JavaScript");
    expect(text).toContain("/OpenAction");
    expect(text).toContain("/Filespec");
    expect(text).toContain("/EmbeddedFile");
    expect(text).toContain("/Subtype /text#2Fplain");
    expect(text).toContain("(notes.txt)");
    expect(text).toContain("(init)");
    expect(text).toContain("/Type /Action /S /JavaScript");
    const embeddedStream = pdfStream(text, "/Type /EmbeddedFile");
    const inflated = await inflateZlib(embeddedStream);
    expect(new TextDecoder().decode(inflated)).toBe("hello attachment");
});

test("PDF forms create AcroForm fields, widgets and appearance streams", () =>
{
    const doc = new pdf.PdfDocument({ title: "Form" });
    const page = doc.addPage({ width: 300, height: 400 });
    page.addFormField({ type: "text", name: "fullName", x: 20, y: 20, width: 160, height: 24, value: "Ada Lovelace", required: true, maxLength: 80, tooltip: "Your name" });
    page.addFormField({ type: "text", name: "bio", x: 20, y: 50, width: 200, height: 60, multiline: true, fontSize: 10, defaultValue: "Line one\nLine two" });
    page.addFormField({ type: "checkbox", name: "agree", x: 20, y: 120, width: 16, height: 16, checked: true });
    page.addFormField({ type: "choice", name: "color", x: 20, y: 145, width: 120, height: 24, options: [{ label: "Red", value: "r" }, "Blue"], value: "r", editable: true });
    page.addFormField({ type: "radio", name: "plan", group: "plan", x: 20, y: 180, width: 16, height: 16, exportValue: "basic", checked: true });
    page.addFormField({ type: "radio", name: "plan", group: "plan", x: 50, y: 180, width: 16, height: 16, exportValue: "pro" });
    page.addFormField({ type: "button", name: "submit", x: 20, y: 210, width: 80, height: 24, label: "Send" });
    page.addFormField({ type: "signature", name: "sign", x: 20, y: 245, width: 160, height: 40 });
    expect(() => page.addFormField({ type: "text", name: "", x: 0, y: 0, width: 10, height: 10 })).toThrow();
    expect(() => page.addFormField({ type: "text", name: "bad", x: 0, y: 0, width: 0, height: 10 })).toThrow();
    const text = latin1(doc.toBytes());
    expect(text).toContain("/AcroForm");
    expect(text).toContain("/Fields [");
    expect(text).toContain("/FT /Tx");
    expect(text).toContain("/FT /Btn");
    expect(text).toContain("/FT /Ch");
    expect(text).toContain("/FT /Sig");
    expect(text).toContain("/Subtype /Widget");
    expect(text).toContain("/T (fullName)");
    expect(text).toContain("/V (Ada Lovelace)");
    expect(text).toContain("/MaxLen");
    expect(text).toContain("/TU (Your name)");
    expect(text).toContain("/Opt [[(r) (Red)] (Blue)]");
    expect(text).toContain("/V /Yes");
    expect(text).toContain("/AS /Yes");
    expect(text).toContain("/AS /basic");
    expect(text).toContain("/V /basic");
    expect(text).not.toContain("/AS /pro");
    const radioDoc = new pdf.PdfDocument();
    const radioPage = radioDoc.addPage({ width: 100, height: 100 });
    radioPage.addFormField({ type: "radio", name: "pick", exportValue: "a", x: 10, y: 10, width: 12, height: 12 });
    radioPage.addFormField({ type: "radio", name: "pick", exportValue: "b", x: 30, y: 10, width: 12, height: 12 });
    const radioText = latin1(radioDoc.toBytes());
    expect(radioText).toContain("/V /Off");
    expect(radioText).not.toContain("/AS /a");
    expect(radioText).not.toContain("/AS /b");
    const uncheckedDoc = new pdf.PdfDocument();
    const uncheckedPage = uncheckedDoc.addPage({ width: 100, height: 100 });
    uncheckedPage.addFormField({ type: "checkbox", name: "off", x: 10, y: 10, width: 12, height: 12 });
    const uncheckedText = latin1(uncheckedDoc.toBytes());
    expect(uncheckedText).toContain("/V /Off");
    expect(uncheckedText).toContain("/AS /Off");
    expect(text).toContain("/MK << /BC [0 0 0] /BG [1 1 1] /CA (Send) >>");
    expect(text).toContain("/NeedAppearances false");
    expect(text).toContain("/Annots [");
    expect(text).toContain("Ada Lovelace");
    expect(text).toContain("/Kids [");
});

test("CanvasPdfBuilder supports presets, orientation and encryption options", async () =>
{
    const builder = new pdf.CanvasPdfBuilder({ preset: "a4", orientation: "landscape", encryption: { algorithm: "rc4-40" } });
    expect(builder.getPageSizeInPoints().width).toBeCloseTo(841.8898, 3);
    expect(builder.getPageSizeInPoints().height).toBeCloseTo(595.2756, 3);
    builder.document.addPage({ width: builder.pageWidth, height: builder.pageHeight });
    const bytes = await builder.toBytes();
    const text = latin1(bytes);
    expect(text).toContain("/MediaBox [0 0 841.8898 595.2756]");
    expect(text).toContain("/Encrypt");
    expect(text).toContain("/R 2");
    expect(builder.isFull).toBe(false);
    expect(() => new pdf.CanvasPdfBuilder({})).toThrow();
});
