import { expect, test } from "bun:test";
import * as pdf from "@pandaqi/pq-webprint/pdf";

const vectorMethods = [
    "moveTo", "lineTo", "curveTo", "closePath", "rect", "roundedRect",
    "circle", "ellipse", "fill", "stroke", "setFillColor", "setStrokeColor",
    "setLineWidth", "setLineCap", "setLineJoin", "setDash",
];

test("planned PDF vector drawing API is available", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    for(const method of vectorMethods) { expect(method in page).toBe(true); }
});

test("planned PDF standard-font text API is available", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    expect("drawText" in page).toBe(true);
    expect("measureText" in doc).toBe(true);
});

test("planned PDF transparency, PNG embedding and page presets are available", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    expect("setAlpha" in page).toBe(true);
    expect("addPng" in doc).toBe(true);
    expect("encodePng" in pdf).toBe(true);
    expect("pdfPagePreset" in pdf).toBe(true);
});

test("planned PDF outlines and link annotations are available", () =>
{
    const doc = new pdf.PdfDocument();
    const page = doc.addPage({ width: 200, height: 200 });
    expect("addOutline" in doc).toBe(true);
    expect("addLinkAnnotation" in page).toBe(true);
});
