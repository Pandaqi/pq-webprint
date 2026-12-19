/* Runs the freshly built package the way a consumer does: imports the ESM entry points, exercises the
 * DOM-free PDF writer for real, then evaluates the standalone IIFE bundle.
 *
 * `bun build` only proves the module graph *resolves*; a module that resolves but throws at evaluation
 * time still bundles fine. `bun run build` calls this, so `npm publish` cannot ship a broken build.
 */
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

// PDF writer: pure JS, so it can be checked outside a browser.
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

const standaloneOnly = await import(entry("global.js"));
assert.equal(typeof standaloneOnly.paginate, "function", "dist/global.js does not export paginate()");

const standalone = readFileSync(join(dist, "pq-webprint.global.js"), "utf8");
new Function(standalone)();
assert.equal(typeof globalThis.PQ_WEBPRINT.paginate, "function", "the IIFE bundle does not define PQ_WEBPRINT.paginate");
assert.equal(typeof globalThis.PQ_WEBPRINT.CanvasPdfBuilder, "function", "the IIFE bundle does not define PQ_WEBPRINT.CanvasPdfBuilder");

console.log("smoke: ESM entries, subpaths, PDF writer and the IIFE bundle (PQ_WEBPRINT) all work");
