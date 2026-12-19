import assert from "node:assert/strict";

export const runFootnotes = async (harness) =>
{
    const { context, page } = await harness.newPage();

    await harness.check("footnotes render note bodies in a footnote area with markers", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const css = `@page { size: 200px 160px; margin: 20px; @footnote { border-top: 1px solid black; } } body { margin: 0; font: 10px/14px sans-serif; } p { margin: 0; } .fn { float: footnote; }`;
            const html = `<p>${"MAIN-TEXT ".repeat(40)}<span class="fn">NOTE-BODY ${"long footnote text ".repeat(12)}</span> AFTER</p>`;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
            const overlaps = Array.from(job.root.querySelectorAll(".webprint-page")).some((pageEl) =>
            {
                const flow = pageEl.querySelector(".webprint-flow");
                const area = pageEl.querySelector(".webprint-footnote-area");
                return Boolean(flow && area && flow.getBoundingClientRect().bottom > area.getBoundingClientRect().top + 0.5);
            });
            const result = {
                areas: job.root.querySelectorAll(".webprint-footnote-area").length,
                calls: job.root.querySelectorAll(".webprint-footnote-call").length,
                notes: Array.from(job.root.querySelectorAll(".webprint-footnote")).map((el) => el.textContent),
                flowText: job.root.querySelector(".webprint-flow").textContent,
                overlaps,
            };
            job.destroy();
            return result;
        });
        assert.ok(data.areas >= 1, "footnote area must exist");
        assert.ok(data.calls >= 1, "footnote call marker must exist");
        assert.ok(data.notes.join(" ").includes("NOTE-BODY"), "footnote body must render in the footnote area");
        assert.ok(!data.flowText.includes("NOTE-BODY"), "footnote body must leave the normal flow");
        assert.equal(data.overlaps, false, "footnote area must not overlap page flow");
    });

    await harness.check("multiple footnotes render numbered markers and all note bodies", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const css = `@page { size: 240px 180px; margin: 20px; @footnote { border-top: 1px solid black; } } body { margin: 0; font: 10px/14px sans-serif; } p { margin: 0; } .fn { float: footnote; }`;
            const html = `<p>Alpha<span class="fn">First note</span> beta<span class="fn">Second note</span></p>`;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
            const result = {
                calls: Array.from(job.root.querySelectorAll(".webprint-footnote-call")).map((el) => el.textContent),
                notes: Array.from(job.root.querySelectorAll(".webprint-footnote")).map((el) => el.textContent),
                flow: job.root.querySelector(".webprint-flow").textContent,
            };
            job.destroy();
            return result;
        });
        assert.equal(data.calls.length, 2, "two footnote calls expected");
        assert.ok(data.calls[0].includes("1") && data.calls[1].includes("2"), `markers must be numbered: ${data.calls.join(", ")}`);
        assert.ok(data.notes.join(" ").includes("First note") && data.notes.join(" ").includes("Second note"), "both notes must render");
        assert.ok(!data.flow.includes("First note") && !data.flow.includes("Second note"), "notes must leave the flow");
    });

    await harness.check("long footnotes split onto continuation pages without overlap", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const css = `@page { size: 200px 150px; margin: 20px; @footnote { border-top: 1px solid black; } } body { margin: 0; font: 10px/14px sans-serif; } p { margin: 0; } .fn { float: footnote; }`;
            const words = Array.from({ length: 30 }, (_, i) => `word${i + 1}`);
            const expected = `LONG-NOTE ${words.join(" ")} END-NOTE`;
            const html = `<p>MAIN-TEXT<span class="fn">${expected}</span> AFTER</p>`;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page")).map((pageEl) =>
            {
                const content = pageEl.querySelector(".webprint-content");
                const flow = pageEl.querySelector(".webprint-flow");
                const area = pageEl.querySelector(".webprint-footnote-area");
                const contentRect = content.getBoundingClientRect();
                const areaRect = area ? area.getBoundingClientRect() : null;
                const notes = area ? Array.from(area.querySelectorAll(".webprint-footnote")).map((el) => ({
                    text: el.textContent,
                    continued: el.classList.contains("webprint-footnote-continued"),
                })) : [];
                return {
                    flowText: flow.textContent,
                    flowBottom: flow.getBoundingClientRect().bottom,
                    contentBottom: contentRect.bottom,
                    areaTop: areaRect ? areaRect.top : null,
                    areaBottom: areaRect ? areaRect.bottom : null,
                    clipped: area ? area.scrollHeight > area.clientHeight + 2 : false,
                    notes,
                };
            });
            const result = {
                pages,
                calls: job.root.querySelectorAll(".webprint-footnote-call").length,
                pageCount: job.pageCount,
                expected,
            };
            job.destroy();
            return result;
        });
        const areaPages = data.pages.filter((entry) => entry.areaTop !== null);
        assert.ok(data.pages.length >= 2, `expected continuation pages, got ${data.pages.length} page(s)`);
        assert.equal(data.pageCount, data.pages.length, "pageCount must include continuation pages");
        assert.equal(data.calls, 1, "one footnote call expected");
        assert.ok(areaPages.length >= 2, "footnote must continue in an area on a later page");
        assert.ok(areaPages[0].notes.length >= 1, "first page must show the start of the note");
        assert.ok(areaPages.slice(1).some((entry) => entry.notes.some((note) => note.continued)), "a continued note must render on a later page");
        assert.ok(areaPages[0].flowText.includes("MAIN-TEXT"), "normal flow must stay on the first page");
        const combined = areaPages.flatMap((entry) => entry.notes.map((note) => note.text)).join(" ").replace(/\s+/g, " ").trim();
        assert.equal(combined, `1. ${data.expected}`, "split footnote must preserve all text");
        for(const entry of areaPages)
        {
            assert.ok(entry.flowBottom <= entry.areaTop + 0.5, `footnote area overlaps flow: ${entry.flowBottom} > ${entry.areaTop}`);
            assert.ok(entry.areaBottom <= entry.contentBottom + 0.5, `footnote area exceeds content box: ${entry.areaBottom} > ${entry.contentBottom}`);
            assert.equal(entry.clipped, false, "footnote area must not clip note content");
        }
        for(const entry of data.pages)
        {
            assert.ok(!entry.flowText.includes("LONG-NOTE"), "footnote text must stay out of the normal flow");
        }
    });

    await context.close();
};
