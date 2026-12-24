import assert from "node:assert/strict";

export const runPagedPdf = async ({ check, newPage }) =>
{
    const { context, page } = await newPage();
    await check("pagedToPdf: builds a PDF from paged pages with the right size, pages and metadata", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const style = document.createElement("style");
            style.textContent = "@page { size: 300px 400px; margin: 20px; } body { margin: 0; font-family: sans-serif; font-size: 14px; line-height: 1.4; color: #112233; } p { margin: 0 0 8px; }";
            document.head.appendChild(style);
            const content = Array.from({ length: 14 }, (_, index) => `<p>Paragraph ${index + 1}. Paged PDF export check with some text that flows across the pages.</p>`).join("");
            const job = await window.PQ_WEBPRINT.paginate({ content, waitForAssets: false, isolate: "none" });
            const progress = [];
            const blob = await window.PQ_WEBPRINT.pagedToPdf(job, {
                metadata: { title: "Paged PDF Check", author: "Check" },
                onProgress: (done, total) => progress.push([done, total]),
            });
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const text = new TextDecoder("latin1").decode(bytes);
            const info = {
                pageCount: job.pageCount,
                width: job.width,
                height: job.height,
                size: blob.size,
                header: new TextDecoder().decode(bytes.subarray(0, 8)),
                pdfPages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length,
                images: (text.match(/\/Subtype \/Image/g) ?? []).length,
                mediaBox: /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)?.slice(1) ?? [],
                hasTitle: text.includes("(Paged PDF Check)"),
                hasAuthor: text.includes("(Check)"),
                progress,
            };
            job.destroy();
            return info;
        });

        assert.equal(data.header, "%PDF-1.4");
        assert.ok(data.pageCount >= 2, `expected several pages, got ${data.pageCount}`);
        assert.equal(data.pdfPages, data.pageCount, "one PDF page per paged page");
        assert.equal(data.images, data.pageCount, "one image per page");
        assert.ok(data.size > 5000, `PDF unexpectedly small (${data.size} bytes)`);
        assert.ok(Math.abs(parseFloat(data.mediaBox[0]) - data.width * 72 / 96) < 0.05, `unexpected PDF page width ${data.mediaBox[0]}`);
        assert.ok(Math.abs(parseFloat(data.mediaBox[1]) - data.height * 72 / 96) < 0.05, `unexpected PDF page height ${data.mediaBox[1]}`);
        assert.equal(data.progress.length, data.pageCount);
        assert.deepEqual(data.progress[data.progress.length - 1], [data.pageCount, data.pageCount]);
        assert.equal(data.hasTitle, true, "metadata title missing");
        assert.equal(data.hasAuthor, true, "metadata author missing");
    });
    await context.close();
};
