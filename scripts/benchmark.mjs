import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const references = join(root, "..", "references");
const bundlePath = join(root, "dist", "pq-webprint.global.js");
const pagedPath = join(references, "pagedjs", "dist", "paged.polyfill.js");
const jspdfPath = join(references, "jspdf", "dist", "jspdf.umd.min.js");
const jspdfEsmPath = join(references, "jspdf", "dist", "jspdf.es.min.js");
const reportPath = join(root, "docs", "benchmarks.md");

const requireFile = (path, message) =>
{
    assert.ok(existsSync(path), message);
};

requireFile(bundlePath, "dist/pq-webprint.global.js is missing; run `bun run build` first");
requireFile(pagedPath, "Paged.js polyfill is missing; expected references/pagedjs/dist/paged.polyfill.js (see README for the fetch command)");
requireFile(jspdfPath, "jsPDF UMD build is missing; expected references/jspdf/dist/jspdf.umd.min.js (install jspdf 4.2.1 in references/jspdf)");

const chromeCandidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files/Chromium/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const executablePath = chromeCandidates.find((candidate) => existsSync(candidate));
assert.ok(executablePath, "No Chrome/Chromium found; set CHROME_PATH");

const median = (values) =>
{
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
};

const kb = (bytes) => (bytes / 1024).toFixed(1);
const ms = (value) => (Math.round(value * 10) / 10).toFixed(1);

const minifiedBundleBytes = async (entry) =>
{
    const result = await Bun.build({
        entrypoints: [join(root, entry)],
        minify: true,
        target: "browser",
        format: "esm",
    });
    assert.ok(result.success, `Bun.build failed for ${entry}`);
    return result.outputs[0].size;
};

const makePaginationFixture = () =>
{
    const paragraph = "Paged media turns a continuous flow of words into fixed sheets. Every paragraph tests line breaking, page breaks, running headers and folio counters while the layout engine measures text, clones fragments and checks the remaining height on each page. ".repeat(2);
    const sections = [];
    for(let i = 0; i < 16; i++)
    {
        const paragraphs = [];
        for(let j = 0; j < 3; j++) { paragraphs.push(`<p>Section ${i + 1}.${j + 1}. ${paragraph}</p>`); }
        sections.push(`<section><h2>Chapter ${i + 1}</h2>${paragraphs.join("")}</section>`);
    }
    const css = `
        @page {
            size: A4;
            margin: 18mm 16mm 20mm 16mm;
            @top-left { content: string(chapter, first); font-size: 8pt; }
            @bottom-right { content: counter(page) " / " counter(pages); font-size: 8pt; }
        }
        body { margin: 0; font-family: Georgia, serif; font-size: 11pt; line-height: 1.45; color: #111; }
        h1 { font-size: 20pt; margin: 0 0 8pt; }
        h2 { font-size: 14pt; margin: 12pt 0 6pt; break-after: avoid; string-set: chapter content(); }
        p { margin: 0 0 6pt; text-align: justify; }
    `;
    return { css, html: `<h1>Benchmark Manuscript</h1>${sections.join("")}` };
};

const runPqPaginate = async (browser, fixture) =>
{
    const context = await browser.newContext({ viewport: { width: 1200, height: 1600 } });
    try
    {
        const page = await context.newPage();
        await page.setContent("<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>");
        await page.addScriptTag({ path: bundlePath });
        return await page.evaluate(async (input) =>
        {
            const start = performance.now();
            const job = await window.PQ_WEBPRINT.paginate({
                content: input.html,
                css: input.css,
                waitForAssets: false,
                isolate: "none",
            });
            const elapsed = performance.now() - start;
            const pages = job.pageCount;
            job.destroy();
            return { elapsed, pages };
        }, fixture);
    }
    finally
    {
        await context.close();
    }
};

const runPagedJs = async (browser, fixture) =>
{
    const context = await browser.newContext({ viewport: { width: 1200, height: 1600 } });
    try
    {
        const page = await context.newPage();
        await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${fixture.css}</style></head><body>${fixture.html}</body></html>`);
        await page.evaluate(() => { window.PagedConfig = { auto: false }; });
        await page.addScriptTag({ path: pagedPath });
        return await page.evaluate(async () =>
        {
            const start = performance.now();
            await window.PagedPolyfill.preview();
            const elapsed = performance.now() - start;
            const pages = document.querySelectorAll(".pagedjs_page").length;
            return { elapsed, pages };
        });
    }
    finally
    {
        await context.close();
    }
};

const canvasHelper = `window.__benchCanvases = (count, width, height) => {
    const palette = ["#1d3557", "#457b9d", "#6d597a", "#b56576", "#355070", "#6d9dc5"];
    const canvases = [];
    for(let i = 0; i < count; i++)
    {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = palette[i % palette.length];
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(36, 36, width - 72, height - 72);
        ctx.fillStyle = palette[(i + 2) % palette.length];
        ctx.fillRect(36, 36, width - 72, 110);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 38px sans-serif";
        ctx.fillText("Benchmark Page " + (i + 1), 64, 106);
        ctx.fillStyle = "#222222";
        ctx.font = "22px sans-serif";
        for(let line = 0; line < 12; line++)
        {
            ctx.fillText("Deterministic canvas content line " + (line + 1) + " for page " + (i + 1), 64, 200 + line * 42);
        }
        ctx.strokeStyle = palette[(i + 4) % palette.length];
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.arc(width * 0.72, height * 0.74, 150, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#f2c14e";
        ctx.beginPath();
        ctx.arc(width * 0.3, height * 0.74, 90, 0, Math.PI * 2);
        ctx.fill();
        canvases.push(canvas);
    }
    return canvases;
};`;

const runPqPdf = async (browser, config) =>
{
    const context = await browser.newContext();
    try
    {
        const page = await context.newPage();
        await page.setContent("<!doctype html><html><body></body></html>");
        await page.addScriptTag({ content: canvasHelper });
        await page.addScriptTag({ path: bundlePath });
        return await page.evaluate(async (input) =>
        {
            const canvases = window.__benchCanvases(input.count, input.width, input.height);
            const start = performance.now();
            const builder = new window.PQ_WEBPRINT.CanvasPdfBuilder({
                pageWidth: input.width,
                pageHeight: input.height,
                unit: "px",
                compression: "MEDIUM",
            });
            for(const canvas of canvases) { await builder.addCanvas(canvas); }
            const bytes = await builder.toBytes();
            const elapsed = performance.now() - start;
            const header = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
            return { elapsed, bytes: bytes.length, pages: builder.pageCount, header };
        }, config);
    }
    finally
    {
        await context.close();
    }
};

const runJsPdf = async (browser, config) =>
{
    const context = await browser.newContext();
    try
    {
        const page = await context.newPage();
        await page.setContent("<!doctype html><html><body></body></html>");
        await page.addScriptTag({ content: canvasHelper });
        await page.addScriptTag({ path: jspdfPath });
        return await page.evaluate(async (input) =>
        {
            const canvases = window.__benchCanvases(input.count, input.width, input.height);
            const start = performance.now();
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({
                unit: "px",
                format: [input.width, input.height],
                orientation: "portrait",
                compress: true,
                hotfixes: ["px_scaling"],
            });
            for(let i = 0; i < canvases.length; i++)
            {
                if(i > 0) { doc.addPage([input.width, input.height], "portrait"); }
                doc.addImage(canvases[i], "JPEG", 0, 0, input.width, input.height, undefined, "MEDIUM");
            }
            const buffer = doc.output("arraybuffer");
            const elapsed = performance.now() - start;
            const bytes = new Uint8Array(buffer);
            const header = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
            return { elapsed, bytes: buffer.byteLength, pages: doc.getNumberOfPages(), header };
        }, config);
    }
    finally
    {
        await context.close();
    }
};

const runSeries = async (browser, task, count) =>
{
    const results = [];
    for(let i = 0; i < count; i++) { results.push(await task(browser, i)); }
    return results;
};

const summarizePagination = (runs) =>
{
    const elapsed = runs.map((entry) => entry.elapsed);
    return {
        pages: runs[0].pages,
        median: median(elapsed),
        runs: elapsed.map(ms).join(", "),
    };
};

const summarizePdf = (runs) =>
{
    const elapsed = runs.map((entry) => entry.elapsed);
    const bytes = runs.map((entry) => entry.bytes);
    const headers = runs.map((entry) => entry.header);
    assert.ok(headers.every((header) => header.startsWith("%PDF-")), "invalid PDF header in benchmark output");
    return {
        pages: runs[0].pages,
        median: median(elapsed),
        bytes: median(bytes),
        runs: elapsed.map(ms).join(", "),
    };
};

const sizes = {
    pqGlobal: readFileSync(bundlePath).length,
    pqPaginate: await minifiedBundleBytes("src/paginate/index.ts"),
    pqPdf: await minifiedBundleBytes("src/pdf/index.ts"),
    pqReader: await minifiedBundleBytes("src/reader/index.ts"),
    pqEpub: await minifiedBundleBytes("src/epub/index.ts"),
    pqMarkup: await minifiedBundleBytes("src/markup/index.ts"),
    pagedjs: readFileSync(pagedPath).length,
    jspdfUmd: readFileSync(jspdfPath).length,
};
sizes.jspdfEsm = existsSync(jspdfEsmPath) ? readFileSync(jspdfEsmPath).length : 0;

const speedLine = (ratio, fasterName, slowerName) =>
{
    if(ratio >= 1) { return `${fasterName} was ${ratio.toFixed(2)}x faster than ${slowerName} on this fixture.`; }
    return `${slowerName} was ${(1 / ratio).toFixed(2)}x faster than ${fasterName} on this fixture.`;
};

const fixture = makePaginationFixture();
const pdfConfig = { count: 8, width: 794, height: 1123 };
const runCount = 5;
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
let pgPq;
let pgPaged;
let pdfPq;
let pdfJs;
try
{
    await runPqPaginate(browser, fixture);
    await runPagedJs(browser, fixture);
    await runPqPdf(browser, pdfConfig);
    await runJsPdf(browser, pdfConfig);
    pgPq = summarizePagination(await runSeries(browser, (_browser, _index) => runPqPaginate(browser, fixture), runCount));
    pgPaged = summarizePagination(await runSeries(browser, (_browser, _index) => runPagedJs(browser, fixture), runCount));
    pdfPq = summarizePdf(await runSeries(browser, (_browser, _index) => runPqPdf(browser, pdfConfig), runCount));
    pdfJs = summarizePdf(await runSeries(browser, (_browser, _index) => runJsPdf(browser, pdfConfig), runCount));
}
finally
{
    await browser.close();
}

const chromeVersion = browser.version();
const date = new Date().toISOString().slice(0, 10);
const paginationRatio = pgPaged.median / pgPq.median;
const pdfRatio = pdfJs.median / pdfPq.median;
const report = `# Benchmarks

- ${date}, headless Chrome ${chromeVersion} (${process.platform}), Bun ${Bun.version}.
- Real browser runs on one machine. Numbers are indicative, not guarantees.
- Each timing is the median of ${runCount} measured runs in fresh browser contexts after one warm-up run per task.

## Shipped size

| Build | Bytes | KB |
| --- | ---: | ---: |
| pq-webprint paginate lane (minified ESM) | ${sizes.pqPaginate} | ${kb(sizes.pqPaginate)} |
| Paged.js 0.4.3 polyfill | ${sizes.pagedjs} | ${kb(sizes.pagedjs)} |
| pq-webprint PDF lane (minified ESM) | ${sizes.pqPdf} | ${kb(sizes.pqPdf)} |
| pq-webprint reader (minified ESM) | ${sizes.pqReader} | ${kb(sizes.pqReader)} |
| pq-webprint EPUB (minified ESM) | ${sizes.pqEpub} | ${kb(sizes.pqEpub)} |
| pq-webprint markup (minified ESM) | ${sizes.pqMarkup} | ${kb(sizes.pqMarkup)} |
| jsPDF 4.2.1 UMD min | ${sizes.jspdfUmd} | ${kb(sizes.jspdfUmd)} |
| jsPDF 4.2.1 ESM min | ${sizes.jspdfEsm} | ${kb(sizes.jspdfEsm)} |
| pq-webprint global bundle (all modules) | ${sizes.pqGlobal} | ${kb(sizes.pqGlobal)} |

## Pagination

- Fixture: A4, 16 sections with 3 paragraphs each, running header and page counter, no external assets.
- pq-webprint: \`paginate({ waitForAssets: false })\`.
- Paged.js: \`PagedPolyfill.preview()\` from the 0.4.3 polyfill.

| Engine | Pages | Median time (ms) | Runs (ms) |
| --- | ---: | ---: | --- |
| Paged.js 0.4.3 | ${pgPaged.pages} | ${ms(pgPaged.median)} | ${pgPaged.runs} |
| pq-webprint paginate | ${pgPq.pages} | ${ms(pgPq.median)} | ${pgPq.runs} |

- ${speedLine(paginationRatio, "pq-webprint", "Paged.js")}

## Canvas to PDF

- Fixture: 8 canvases, 794 x 1123 px each, drawn with text and shapes, JPEG quality MEDIUM.
- pq-webprint: \`CanvasPdfBuilder({ unit: "px", compression: "MEDIUM" })\`.
- jsPDF: \`addImage(canvas, "JPEG", ..., "MEDIUM")\` with \`compress: true\`.

| Builder | Pages | Output KB | Median time (ms) | Runs (ms) |
| --- | ---: | ---: | ---: | --- |
| jsPDF 4.2.1 | ${pdfJs.pages} | ${kb(pdfJs.bytes)} | ${ms(pdfJs.median)} | ${pdfJs.runs} |
| pq-webprint CanvasPdfBuilder | ${pdfPq.pages} | ${kb(pdfPq.bytes)} | ${ms(pdfPq.median)} | ${pdfPq.runs} |

- ${speedLine(pdfRatio, "pq-webprint", "jsPDF")}
- Both outputs start with a valid PDF header; output size depends on image content and encoder quality mapping.
`;
writeFileSync(reportPath, report);
console.log(report);
console.log(`Wrote ${reportPath}`);
