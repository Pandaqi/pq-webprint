import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const entry = (file) => pathToFileURL(join(dist, file)).href;

const library = await import(entry("index.js"));
for(const name of ["paginate", "printPaged", "collectStyles", "PdfDocument", "CanvasPdfBuilder", "encodeRgbLossless"])
{
    assert.equal(typeof library[name], "function", `dist/index.js does not export ${name}()`);
}

const pdf = new library.PdfDocument({ title: "Smoke \u2713" });
pdf.addImagePage(
    { ...library.encodeRgbRaw(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]), 2, 2) },
    { width: 100, height: 100, unit: "pt" },
);
const bytes = pdf.toBytes();
assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), "%PDF-1.4");
assert.ok(new TextDecoder().decode(bytes.subarray(-6)).startsWith("%%EOF"), "PDF must end with %%EOF");

const builder = new library.CanvasPdfBuilder({ pageWidth: 100, pageHeight: 100 });
assert.equal(builder.pageCount, 0);
assert.equal(builder.isFull, false);
const builtBytes = await builder.toBytes();
assert.equal(new TextDecoder().decode(builtBytes.subarray(0, 8)), "%PDF-1.4");

const subpathPdf = await import(entry("pdf/index.js"));
assert.equal(typeof subpathPdf.PdfDocument, "function", "dist/pdf/index.js does not export PdfDocument()");
const subpathPaginate = await import(entry("paginate/index.js"));
assert.equal(typeof subpathPaginate.paginate, "function", "dist/paginate/index.js does not export paginate()");
const subpathCss = await import(entry("paginate/css/index.js"));
assert.equal(typeof subpathCss.parsePageRules, "function", "dist/paginate/css/index.js does not export parsePageRules()");
const subpathConfig = await import(entry("config/index.js"));
assert.equal(typeof subpathConfig.buildBook, "function", "dist/config/index.js does not export buildBook()");
const subpathNode = await import(entry("config/node.js"));
assert.equal(typeof subpathNode.loadPrintConfigFromFiles, "function", "dist/config/node.js does not export loadPrintConfigFromFiles()");
const subpathEditor = await import(entry("editor/index.js"));
assert.equal(typeof subpathEditor.mountEditor, "function", "dist/editor/index.js does not export mountEditor()");

const standaloneOnly = await import(entry("global.js"));
assert.equal(typeof standaloneOnly.paginate, "function", "dist/global.js does not export paginate()");
assert.equal(typeof standaloneOnly.buildBook, "function", "dist/global.js does not export buildBook()");
assert.equal(standaloneOnly.mountEditor, undefined, "dist/global.js must not include the editor");

const standalone = readFileSync(join(dist, "pq-webprint.global.js"), "utf8");
new Function(standalone)();
assert.equal(typeof globalThis.PQ_WEBPRINT.paginate, "function", "the IIFE bundle does not define PQ_WEBPRINT.paginate");
assert.equal(typeof globalThis.PQ_WEBPRINT.CanvasPdfBuilder, "function", "the IIFE bundle does not define PQ_WEBPRINT.CanvasPdfBuilder");
assert.equal(typeof globalThis.PQ_WEBPRINT.buildBook, "function", "the IIFE bundle does not define PQ_WEBPRINT.buildBook");
assert.equal(globalThis.PQ_WEBPRINT.mountEditor, undefined, "the main IIFE bundle must not include the editor");
assert.ok(!standalone.includes("Webprint Editor"), "the main IIFE bundle must tree-shake out editor code");

const editorStandalone = readFileSync(join(dist, "pq-webprint.editor.global.js"), "utf8");
new Function(editorStandalone)();
assert.equal(typeof globalThis.PQ_WEBPRINT.mountEditor, "function", "the editor IIFE bundle does not define PQ_WEBPRINT.mountEditor");
assert.equal(typeof globalThis.PQ_WEBPRINT_EDITOR.mountEditor, "function", "the editor IIFE bundle does not define PQ_WEBPRINT_EDITOR.mountEditor");
assert.ok(editorStandalone.length > standalone.length, "the editor bundle should carry extra editor code");

const config = subpathConfig.parsePrintConfig(JSON.stringify({
    version: 1,
    metadata: { title: "Smoke Book", author: "Tester" },
    content: { chapters: [{ title: "One", markdown: "# One\n\nHello **world**." }] },
}));
const built = await subpathConfig.buildBook({ config, outputs: ["pdf", "epub", "reader"] });
assert.equal(new TextDecoder().decode(built.pdf.subarray(0, 8)), "%PDF-1.4", "config PDF output must be a PDF");
assert.equal(built.epub[0], 0x50, "config EPUB output must be a ZIP archive");
assert.ok(built.reader.source.html.includes("Hello"), "config reader output must contain chapter HTML");

console.log("smoke: ESM entries, subpaths, config pipeline, editor bundles and the IIFE bundles all work");
