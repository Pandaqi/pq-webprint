import assert from "node:assert/strict";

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
