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


export const runBreaks = async ({ check, newPage }) =>
{
    const { context, page } = await newPage();
    await check("breaks: break-inside avoid, keep-with-next heading, named pages", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const css = `
                @page { size: 200px 140px; margin: 10px; }
                @page wide { size: 320px 140px; }
                body { margin: 0; font-family: sans-serif; font-size: 10px; line-height: 12px; }
                p { margin: 0; }
                h2 { margin: 0; font-size: 10px; line-height: 12px; break-after: avoid; }
                .card { border: 1px solid #000; margin: 0; break-inside: avoid; }
                .landscape { page: wide; }
                .page-break { break-before: page; }
            `;
            const style = document.createElement("style");
            style.textContent = css;
            document.head.appendChild(style);

            const html = `
                <p style="height: 84px; margin: 0; overflow: hidden">Filler</p>
                <h2>Keep Me</h2>
                <p>Paragraph after heading that should stay with it on the next page.</p>
                <div class="card" style="height: 20px">CARD-SHORT</div>
                <div class="card" style="height: 70px">CARD-TALL LINE 2<br>LINE 3</div>
                <p class="page-break">After explicit break</p>
                <div class="landscape">Landscape only content</div>
            `;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, waitForAssets: false, isolate: "print" });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) =>
            {
                const rect = pageEl.getBoundingClientRect();
                const cards = Array.from(pageEl.querySelectorAll(".card")).map((el) => el.textContent);
                const tall = Array.from(pageEl.querySelectorAll(".card")).find((el) => el.textContent.includes("CARD-TALL"));
                const tallRect = tall ? tall.getBoundingClientRect() : null;
                const pageRect = pageEl.getBoundingClientRect();
                return {
                    width: rect.width,
                    height: rect.height,
                    text: pageEl.querySelector(".webprint-flow").textContent,
                    cards,
                    tallFits: tallRect ? tallRect.top >= pageRect.top && tallRect.bottom <= pageRect.bottom + 0.5 : null,
                    headings: pageEl.querySelectorAll("h2").length,
                    name: pageEl.dataset.pageName ?? null,
                };
            });
            const headingPage = info.findIndex((entry) => entry.text.includes("Keep Me"));
            const followingPage = info.findIndex((entry) => entry.text.includes("Paragraph after heading"));
            const fillerPage = info.findIndex((entry) => entry.text.includes("Filler"));
            const tallCardPage = info.findIndex((entry) => entry.cards.some((card) => card.includes("CARD-TALL")));
            const landscapePage = info.findIndex((entry) => entry.text.includes("Landscape only content"));
            const afterBreakPage = info.findIndex((entry) => entry.text.includes("After explicit break"));
            job.destroy();
            return { pageCount: job.pageCount, info, headingPage, followingPage, fillerPage, tallCardPage, landscapePage, afterBreakPage };
        });

        assert.ok(data.pageCount >= 4, `expected at least 4 pages, got ${data.pageCount}`);
        assert.ok(data.fillerPage >= 0);
        assert.ok(data.headingPage > data.fillerPage, "heading must move to the next page instead of being orphaned");
        assert.equal(data.headingPage, data.followingPage, "heading and following paragraph must share a page");
        assert.equal(data.info[data.headingPage].headings, 1, "heading must appear exactly once");
        assert.ok(data.tallCardPage > data.headingPage, "break-inside: avoid card must move to a later page instead of splitting");
        assert.equal(data.info[data.tallCardPage].tallFits, true, "break-inside: avoid card must be whole on its page");
        assert.ok(data.afterBreakPage > data.tallCardPage, "break-before: page must start a new page after the card");
        assert.equal(data.info[data.landscapePage].name, "wide");
        assert.equal(data.info[data.landscapePage].width, 320, "named page must use @page wide width");
        assert.equal(data.info[data.landscapePage].height, 140);
        assert.equal(data.info[data.landscapePage].cards.length, 0);
    });

    await check("tables: header row repeats and all rows survive", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const css = `
                @page { size: 200px 140px; margin: 10px; }
                body { margin: 0; font-family: sans-serif; font-size: 10px; line-height: 12px; }
                table { width: 100%; border-collapse: collapse; }
                th, td { border: 1px solid #000; padding: 2px; height: 14px; }
            `;
            const style = document.createElement("style");
            style.textContent = css;
            document.head.appendChild(style);
            const rows = Array.from({ length: 14 }, (_, i) => `<tr><td>ROW-${String(i + 1).padStart(2, "0")}</td><td>Value ${i + 1}</td></tr>`).join("");
            const html = `<table><thead><tr><th>HEADER-COL</th><th>HEADER-VAL</th></tr></thead><tbody>${rows}</tbody></table>`;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, waitForAssets: false, isolate: "print" });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) => ({
                text: pageEl.querySelector(".webprint-flow").textContent,
                theads: Array.from(pageEl.querySelectorAll(".webprint-flow thead")).map((el) => el.textContent),
                tbodyCount: pageEl.querySelectorAll(".webprint-flow tbody").length,
            }));
            job.destroy();
            return { pageCount: job.pageCount, info };
        });

        assert.ok(data.pageCount >= 2, `table should span pages, got ${data.pageCount}`);
        for(const [index, entry] of data.info.entries())
        {
            assert.ok(entry.theads.length >= 1, `page ${index + 1} with table content must have a repeated thead`);
            assert.ok(entry.theads[0].includes("HEADER-COL"), `page ${index + 1} thead text`);
        }
        const combined = data.info.map((entry) => entry.text).join("");
        for(let i = 1; i <= 14; i++)
        {
            const name = `ROW-${String(i).padStart(2, "0")}`;
            assert.ok(combined.includes(name), `missing ${name}`);
            assert.equal(combined.split(name).length - 1, 1, `${name} must appear exactly once`);
        }
    });

    await check("lists: ordered list continues numbering across pages", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const css = `
                @page { size: 200px 140px; margin: 10px; }
                body { margin: 0; font-family: sans-serif; font-size: 10px; line-height: 12px; }
                ol { margin: 0; padding-left: 20px; }
                li { margin: 0; }
            `;
            const style = document.createElement("style");
            style.textContent = css;
            document.head.appendChild(style);
            const long = "Long item text that keeps going and going to force this list item across a page boundary. ".repeat(6);
            const html = `<ol start="3"><li>ITEM-A</li><li>${long}</li><li>ITEM-C</li></ol>`;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, waitForAssets: false, isolate: "print" });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) => ({
                text: pageEl.querySelector(".webprint-flow")?.textContent ?? "",
                ols: Array.from(pageEl.querySelectorAll(".webprint-flow ol")).map((ol) => ({
                    start: ol.getAttribute("start"),
                    lis: Array.from(ol.querySelectorAll(":scope > li")).map((li) => ({
                        className: li.className,
                        text: (li.textContent ?? "").slice(0, 30),
                    })),
                })),
            }));
            job.destroy();
            return { pageCount: job.pageCount, info };
        });

        assert.ok(data.pageCount >= 2, `list must span pages, got ${data.pageCount}`);
        const splitPageIndex = data.info.findIndex((entry) => entry.ols.some((ol) => ol.lis.some((li) => li.className.includes("webprint-split-from"))));
        assert.ok(splitPageIndex > 0, "a continuation li with webprint-split-from must exist on a later page");
        const continuationOl = data.info[splitPageIndex].ols.find((ol) => ol.lis.some((li) => li.className.includes("webprint-split-from")));
        assert.equal(continuationOl.start, "4", "continued list must restart at the split item's number");
        const combined = data.info.map((entry) => entry.text).join("");
        assert.ok(combined.includes("ITEM-A"));
        assert.ok(combined.includes("ITEM-C"));
        assert.equal(combined.split("ITEM-C").length - 1, 1, "ITEM-C must appear exactly once");
    });
    await context.close();
};
