import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const runPdf = async ({ check, newPage, tempDir }) =>
{
    const { context, page } = await newPage();
    await check("PDF: CanvasPdfBuilder encodes canvases, dedupes aliases and respects maxPages", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const makeCanvas = (width, height, color, text) =>
            {
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.fillStyle = color;
                ctx.fillRect(0, 0, width, height);
                ctx.fillStyle = "#FFFFFF";
                ctx.fillRect(10, 10, width - 20, height - 20);
                ctx.fillStyle = "#000000";
                ctx.font = "20px sans-serif";
                ctx.fillText(text, 20, 40);
                return canvas;
            };

            const c1 = makeCanvas(240, 160, "#FF0000", "CARD ONE");
            const c2 = makeCanvas(200, 120, "#00FF00", "CARD TWO");
            const c3 = makeCanvas(160, 200, "#0000FF", "CARD THREE");

            const builder = new PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 612, pageHeight: 792, compression: "FAST" });
            await builder.addCanvas(c1);
            await builder.addCanvas(c2);
            await builder.addCanvas(c3, "shared-alias");
            await builder.addImage(c2, "shared-alias");
            const bytes = await builder.toBytes();
            const text = new TextDecoder("latin1").decode(bytes);

            const lossless = new PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 200, pageHeight: 100, lossless: true });
            await lossless.addImage(c1);
            const losslessBytes = await lossless.toBytes();
            const losslessText = new TextDecoder("latin1").decode(losslessBytes);

            const raw = new PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 200, pageHeight: 100, compression: "NONE" });
            await raw.addCanvas(c2);
            const rawBytes = await raw.toBytes();
            const rawText = new TextDecoder("latin1").decode(rawBytes);

            const limited = new PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 100, pageHeight: 100, maxPages: 2, compression: "FAST" });
            await limited.addCanvas(c1);
            await limited.addCanvas(c2);
            const fullAfterTwo = limited.isFull;
            await limited.addCanvas(c3);
            const limitedBytes = await limited.toBytes();
            const limitedText = new TextDecoder("latin1").decode(limitedBytes);

            return {
                header: new TextDecoder().decode(bytes.subarray(0, 8)),
                pageCount: builder.pageCount,
                imageObjects: (text.match(/\/Subtype \/Image/g) ?? []).length,
                dctFilters: (text.match(/\/Filter \/DCTDecode/g) ?? []).length,
                pdfPages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length,
                mediaBox: /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)?.slice(1),
                byteLength: bytes.length,
                lossless: {
                    pageCount: lossless.pageCount,
                    flate: (losslessText.match(/\/Filter \/FlateDecode/g) ?? []).length,
                    predictor: losslessText.includes("/DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 240 >>"),
                    bytes: losslessBytes.length,
                },
                raw: {
                    pageCount: raw.pageCount,
                    filters: (rawText.match(/\/Filter /g) ?? []).length,
                    lengthMatch: rawText.includes(`/Length ${200 * 120 * 3}`),
                },
                limited: {
                    pageCount: limited.pageCount,
                    pages: (limitedText.match(/\/Type \/Page\b(?!s)/g) ?? []).length,
                    fullAfterTwo,
                    isFull: limited.isFull,
                },
            };
        });

        assert.equal(data.header, "%PDF-1.4");
        assert.equal(data.pageCount, 4);
        assert.equal(data.pdfPages, 4, "one PDF page per addCanvas/addImage call (including alias reuse)");
        assert.equal(data.imageObjects, 3, "three distinct images for four pages");
        assert.equal(data.dctFilters, 3, "all images use JPEG DCTDecode passthrough");
        assert.deepEqual(data.mediaBox, ["612", "792"]);
        assert.ok(data.byteLength > 5000, `PDF unexpectedly small (${data.byteLength} bytes)`);

        assert.equal(data.lossless.pageCount, 1);
        assert.equal(data.lossless.flate, 1);
        assert.equal(data.lossless.predictor, true);
        assert.ok(data.lossless.bytes > 1000);

        assert.equal(data.raw.pageCount, 1);
        assert.equal(data.raw.filters, 0, "compression NONE must store raw RGB without a filter");
        assert.equal(data.raw.lengthMatch, true, "raw stream length must be width*height*3");

        assert.equal(data.limited.pageCount, 2);
        assert.equal(data.limited.pages, 2);
        assert.equal(data.limited.fullAfterTwo, true);
        assert.equal(data.limited.isFull, true);
    });

    await check("PDF: download() triggers a .pdf browser download with valid bytes", async () =>
    {
        const downloadPromise = page.waitForEvent("download", { timeout: 15000 });
        await page.evaluate(async () =>
        {
            const canvas = document.createElement("canvas");
            canvas.width = 300;
            canvas.height = 200;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#123456";
            ctx.fillRect(0, 0, 300, 200);
            ctx.fillStyle = "#FFFFFF";
            ctx.fillRect(20, 20, 260, 160);
            ctx.fillStyle = "#FF8800";
            ctx.beginPath();
            ctx.arc(150, 100, 50, 0, Math.PI * 2);
            ctx.fill();
            const builder = new PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 300, pageHeight: 200 });
            await builder.addCanvas(canvas);
            window.__downloadPromise = builder.download("pq-webprint-check");
        });
        const download = await downloadPromise;
        assert.equal(download.suggestedFilename(), "pq-webprint-check.pdf");
        const target = join(tempDir, "download.pdf");
        await download.saveAs(target);
        const bytes = readFileSync(target);
        assert.ok(bytes.length > 1000, `downloaded PDF is too small (${bytes.length})`);
        assert.equal(bytes.subarray(0, 8).toString("latin1"), "%PDF-1.4");
        assert.ok(bytes.subarray(-6).toString("latin1").startsWith("%%EOF"));
        assert.ok(bytes.toString("latin1").includes("/Filter /DCTDecode"), "default encoding should be JPEG");

        const secondDownloadPromise = page.waitForEvent("download", { timeout: 15000 });
        await page.evaluate(async () =>
        {
            const canvas = document.createElement("canvas");
            canvas.width = 40;
            canvas.height = 30;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#224466";
            ctx.fillRect(0, 0, 40, 30);
            const builder = new PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 40, pageHeight: 30 });
            await builder.addCanvas(canvas);
            window.__downloadPromise2 = builder.download("already.pdf");
        });
        const secondDownload = await secondDownloadPromise;
        assert.equal(secondDownload.suggestedFilename(), "already.pdf");
    });
    await context.close();
};
