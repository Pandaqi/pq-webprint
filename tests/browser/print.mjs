import assert from "node:assert/strict";
import { LATIN } from "./harness.mjs";

export const runPrint = async ({ check, newPage }) =>
{
    const { context, page } = await newPage();
    await check("print: browser PDF has one sheet per paged page and the right page size", async () =>
    {
        const info = await page.evaluate(async (latin) =>
        {
            const css = `
                @page { size: A4; margin: 16mm 15mm 18mm 15mm; @bottom-right { content: counter(page) " / " counter(pages); font-size: 9pt; } }
                body { margin: 0; font-family: sans-serif; font-size: 12pt; line-height: 1.4; }
                h2 { break-after: avoid; }
                p { margin: 0 0 8pt; }
            `;
            const style = document.createElement("style");
            style.textContent = css;
            document.head.appendChild(style);
            const body = Array.from({ length: 9 }, (_, i) => `<p>Paragraph ${i + 1}. ${latin}${latin}</p>`).join("");
            const job = await window.PQ_WEBPRINT.paginate({ content: `<h1>PDF Check</h1>${body}`, waitForAssets: false, isolate: "both" });
            window.__job = job;
            return { pageCount: job.pageCount, width: job.width, height: job.height };
        }, LATIN);

        assert.ok(info.pageCount >= 2, `expected a multi-page A4 document, got ${info.pageCount}`);
        const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
        const pdfText = pdf.toString("latin1");
        const counted = (pdfText.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
        assert.equal(counted, info.pageCount, `browser PDF page count (${counted}) must equal paged page count (${info.pageCount})`);

        const mediaBoxes = [...pdfText.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [parseFloat(m[1]), parseFloat(m[2])]);
        assert.ok(mediaBoxes.length >= 1, "PDF must contain MediaBox entries");
        for(const [width, height] of mediaBoxes)
        {
            assert.ok(Math.abs(width - 595.28) < 1.5, `A4 width in points was ${width}`);
            assert.ok(Math.abs(height - 841.89) < 1.5, `A4 height in points was ${height}`);
        }
    });
    await context.close();

    const second = await newPage();
    await check("printPaged: onReady, autoPrint, afterprint cleanup, live element restore", async () =>
    {
        const data = await second.page.evaluate(async () =>
        {
            document.body.innerHTML = `<div id="live-source"><p>Live source paragraph one.</p><p>Live source paragraph two.</p></div><div id="other">Other</div>`;
            const style = document.createElement("style");
            style.textContent = `@page { size: 300px 200px; margin: 10px; } body { margin: 0; }`;
            document.head.appendChild(style);

            let printed = 0;
            window.print = () => { printed++; };
            let readyPages = 0;
            let afterPrintCalls = 0;
            const source = document.getElementById("live-source");

            const job = await window.PQ_WEBPRINT.printPaged({
                content: source,
                waitForAssets: false,
                isolate: "both",
                onReady: (document_) => { readyPages = document_.pageCount; },
                onAfterPrint: () => { afterPrintCalls++; },
            });

            const whileActive = {
                printed,
                readyPages,
                otherDisplay: getComputedStyle(document.getElementById("other")).display,
                sourceInStage: source.closest(".webprint-source-stage") !== null,
                pages: job.pageCount,
                rootInBody: document.body.contains(job.root),
            };
            window.dispatchEvent(new Event("afterprint"));

            return {
                whileActive,
                after: {
                    rootInBody: document.body.contains(job.root),
                    sourceRestored: source.parentElement?.id === "live-source-parent" || source.parentElement === document.body,
                    sourceVisible: getComputedStyle(source).display !== "none",
                    styles: document.querySelectorAll("style[data-webprint-style]").length,
                    afterPrintCalls,
                },
            };
        });

        assert.equal(data.whileActive.printed, 1, "window.print must be called once");
        assert.ok(data.whileActive.readyPages >= 1);
        assert.equal(data.whileActive.pages, data.whileActive.readyPages);
        assert.equal(data.whileActive.otherDisplay, "none");
        assert.equal(data.whileActive.sourceInStage, true, "live source must move into the hidden stage");
        assert.equal(data.whileActive.rootInBody, true);
        assert.equal(data.after.rootInBody, false, "afterprint must remove the output");
        assert.equal(data.after.sourceRestored, true, "live source must return to its original parent");
        assert.equal(data.after.sourceVisible, true);
        assert.equal(data.after.styles, 0);
        assert.equal(data.after.afterPrintCalls, 1, "onAfterPrint must run once after cleanup");

        const noAuto = await second.page.evaluate(async () =>
        {
            let printed = 0;
            window.print = () => { printed++; };
            const job = await window.PQ_WEBPRINT.printPaged({ content: "<p>No auto print</p>", waitForAssets: false, autoPrint: false, isolate: "none" });
            const pages = job.pageCount;
            job.destroy();
            return { printed, pages };
        });
        assert.equal(noAuto.printed, 0, "autoPrint:false must not call window.print");
        assert.equal(noAuto.pages, 1);

        const manual = await second.page.evaluate(async () =>
        {
            let printed = 0;
            let afterPrint = 0;
            window.print = () => { printed++; };
            const job = await window.PQ_WEBPRINT.printPaged({
                content: "<p>Manual cleanup</p>",
                waitForAssets: false,
                cleanupAfterPrint: false,
                isolate: "none",
                onAfterPrint: () => { afterPrint++; },
            });
            window.dispatchEvent(new Event("afterprint"));
            const beforeDestroy = {
                printed,
                afterPrint,
                rootPresent: document.body.contains(job.root),
                pages: job.pageCount,
            };
            job.destroy();
            return { ...beforeDestroy, rootAfterDestroy: document.body.contains(job.root) };
        });
        assert.equal(manual.printed, 1, "cleanupAfterPrint:false must still call window.print");
        assert.equal(manual.afterPrint, 0, "cleanupAfterPrint:false must not run onAfterPrint automatically");
        assert.equal(manual.rootPresent, true, "cleanupAfterPrint:false leaves cleanup to the caller");
        assert.equal(manual.pages, 1);
        assert.equal(manual.rootAfterDestroy, false, "manual destroy() still removes the output");
    });
    await second.context.close();
};
