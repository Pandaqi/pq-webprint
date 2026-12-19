import assert from "node:assert/strict";
import { LATIN } from "./harness.mjs";

export const runPaginateBasic = async ({ check, newPage }) =>
{
    const { context, page } = await newPage();
    await check("paginate: pages, sizes, margin boxes, string-set, text conservation, isolation", async () =>
    {
        const data = await page.evaluate(async (latin) =>
        {
            document.body.innerHTML = `<div id="outside">Outside content</div>`;
            const css = `
                @page {
                    size: 300px 220px;
                    margin: 30px 20px 30px 20px;
                    @top-left { content: string(section, first); font-size: 8px; }
                    @bottom-right { content: counter(page) " / " counter(pages); font-size: 8px; }
                    @bottom-left { content: "Fixed"; font-size: 8px; }
                }
                body { margin: 0; font-family: sans-serif; font-size: 10px; line-height: 14px; color: #000; }
                p { margin: 0 0 3px; }
                .section-header { break-after: avoid; margin: 0; string-set: section attr(data-title); }
                .new-section { break-before: page; }
                .no-print { display: none; }
                .hidden-text { display: none; }
            `;
            const style = document.createElement("style");
            style.textContent = css;
            document.head.appendChild(style);

            const paragraphs = Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i + 1}: ${latin}${latin}</p>`).join("");
            const html = `
                <div class="section-header" data-title="Alpha"><h2>Alpha Heading</h2></div>
                ${paragraphs}
                <div class="no-print">SHOULD NOT BE PRINTED</div>
                <div class="hidden-text">HIDDEN</div>
                <div class="new-section section-header" data-title="Beta"><h2>Beta Heading</h2></div>
                <p>Beta paragraph one.</p>
                <p>Beta paragraph two.</p>
            `;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, waitForAssets: false, isolate: "both" });
            window.__job = job;
            window.__sourceText = html.replace(/<div class="no-print">[\s\S]*?<\/div>/, "").replace(/<div class="hidden-text">[\s\S]*?<\/div>/, "");

            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const outsideDisplay = getComputedStyle(document.getElementById("outside")).display;
            const pageInfo = pages.map((pageEl) =>
            {
                const content = pageEl.querySelector(".webprint-content");
                const rect = pageEl.getBoundingClientRect();
                const contentRect = content.getBoundingClientRect();
                return {
                    width: rect.width,
                    height: rect.height,
                    contentWidth: contentRect.width,
                    contentHeight: contentRect.height,
                    topLeft: pageEl.querySelector(".webprint-margin-top-left").textContent,
                    bottomRight: pageEl.querySelector(".webprint-margin-bottom-right").textContent,
                    bottomLeft: pageEl.querySelector(".webprint-margin-bottom-left").textContent,
                    flowText: pageEl.querySelector(".webprint-flow").textContent,
                    flowRectHeight: pageEl.querySelector(".webprint-flow").getBoundingClientRect().height,
                };
            });

            return {
                pageCount: job.pageCount,
                width: job.width,
                height: job.height,
                outsideDisplay,
                pageInfo,
                injectedStyles: document.querySelectorAll("style[data-webprint-style]").length,
                rootClass: job.root.className,
                hasSourceStage: document.querySelector(".webprint-source-stage") !== null,
            };
        }, LATIN);

        assert.equal(data.width, 300);
        assert.equal(data.height, 220);
        assert.ok(data.pageCount >= 4, `expected at least 4 pages, got ${data.pageCount}`);
        assert.equal(data.outsideDisplay, "none", "isolate: both must hide other body children on screen");
        assert.ok(data.rootClass.includes("webprint-output"));
        assert.ok(data.injectedStyles >= 3, "engine, css and geometry styles must be injected");
        assert.equal(data.hasSourceStage, false);

        for(const [index, info] of data.pageInfo.entries())
        {
            assert.equal(info.width, 300, `page ${index + 1} width`);
            assert.equal(info.height, 220, `page ${index + 1} height`);
            assert.equal(info.contentWidth, 260, `page ${index + 1} content width`);
            assert.equal(info.contentHeight, 160, `page ${index + 1} content height`);
            assert.equal(info.bottomRight, `${index + 1} / ${data.pageCount}`, `page ${index + 1} footer`);
            assert.equal(info.bottomLeft, "Fixed", `page ${index + 1} bottom-left`);
            assert.ok(info.flowRectHeight <= 160.5, `page ${index + 1} flow overflows content height (${info.flowRectHeight})`);
            assert.ok(!info.flowText.includes("SHOULD NOT BE PRINTED"), "display:none content must be skipped");
            assert.ok(!info.flowText.includes("HIDDEN"), "display:none content must be skipped");
        }

        const firstPageWithBeta = data.pageInfo.findIndex((info) => info.flowText.includes("Beta Heading"));
        assert.ok(firstPageWithBeta > 0, "Beta section must start on a new page");
        assert.equal(data.pageInfo[0].topLeft, "Alpha");
        assert.equal(data.pageInfo[firstPageWithBeta].topLeft, "Beta");
        for(let i = 1; i < data.pageInfo.length; i++)
        {
            if(i < firstPageWithBeta) { assert.equal(data.pageInfo[i].topLeft, "Alpha"); }
            else { assert.equal(data.pageInfo[i].topLeft, "Beta"); }
        }

        const stripWhitespace = (value) => value.replace(/\s+/g, "");
        const flowText = data.pageInfo.map((info) => info.flowText).join("");
        const expectedText = await page.evaluate(() => window.__sourceText.replace(/<[^>]+>/g, ""));
        assert.equal(stripWhitespace(flowText), stripWhitespace(expectedText), "pagination must not lose or duplicate text");

        const afterDestroy = await page.evaluate(() =>
        {
            window.__job.destroy();
            return {
                rootPresent: document.querySelector(".webprint-output") !== null,
                styles: document.querySelectorAll("style[data-webprint-style]").length,
                outsideDisplay: getComputedStyle(document.getElementById("outside")).display,
            };
        });
        assert.equal(afterDestroy.rootPresent, false, "destroy() removes the output root");
        assert.equal(afterDestroy.styles, 0, "destroy() removes injected styles");
        assert.equal(afterDestroy.outsideDisplay, "block", "destroy() restores normal visibility");
    });
    await context.close();
};
