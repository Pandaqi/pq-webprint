import assert from "node:assert/strict";
import { createHarness } from "../browser/harness.mjs";

const harness = await createHarness();
const { context, page } = await harness.newPage();

await harness.check("planned: footnotes render note bodies in a footnote area with markers", async () =>
{
    const data = await page.evaluate(async () =>
    {
        document.body.innerHTML = "";
        const css = `
            @page { size: 240px 180px; margin: 20px; @footnote { border-top: 1px solid black; } }
            body { margin: 0; font: 10px/14px sans-serif; }
            p { margin: 0; }
            .fn { float: footnote; }
        `;
        const html = `<p>MAIN-TEXT <span class="fn">NOTE-BODY</span> AFTER</p>`;
        const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
        const result = {
            areas: job.root.querySelectorAll(".webprint-footnote-area").length,
            calls: job.root.querySelectorAll(".webprint-footnote-call").length,
            notes: Array.from(job.root.querySelectorAll(".webprint-footnote")).map((el) => el.textContent),
            flowText: job.root.querySelector(".webprint-flow").textContent,
        };
        job.destroy();
        return result;
    });
    assert.ok(data.areas >= 1, "footnote area must exist");
    assert.ok(data.calls >= 1, "footnote call marker must exist");
    assert.ok(data.notes.join(" ").includes("NOTE-BODY"), "footnote body must render in the footnote area");
    assert.ok(!data.flowText.includes("NOTE-BODY"), "footnote body must leave the normal flow");
});

await harness.check("planned: multi-column flow fits page height, keeps two columns and preserves text", async () =>
{
    const data = await page.evaluate(async () =>
    {
        document.body.innerHTML = "";
        const css = `
            @page { size: 300px 180px; margin: 10px; }
            body { margin: 0; font: 10px/12px sans-serif; }
            p { margin: 0 0 4px; }
            .cols { column-count: 2; column-gap: 10px; }
        `;
        const text = "Multi column text flow content that is long enough to wrap over several lines inside a column and fill multiple pages of the document. ";
        const paragraphs = Array.from({ length: 10 }, (_, i) => `<p>P${i + 1} ${text.repeat(3)}</p>`).join("");
        const html = `<div class="cols">${paragraphs}</div>`;
        const expected = (() =>
        {
            const holder = document.createElement("div");
            holder.innerHTML = html;
            return holder.textContent.replace(/\s+/g, "");
        })();
        const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
        const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
        const info = pages.map((pageEl) =>
        {
            const content = pageEl.querySelector(".webprint-content");
            const flow = pageEl.querySelector(".webprint-flow");
            const contentRect = content.getBoundingClientRect();
            const paragraphsOnPage = Array.from(flow.querySelectorAll(".cols > p"));
            return {
                contentHeight: contentRect.height,
                flowHeight: flow.getBoundingClientRect().height,
                text: flow.textContent,
                secondColumn: paragraphsOnPage.some((el) => el.getBoundingClientRect().left >= contentRect.left + contentRect.width / 2 - 1),
            };
        });
        job.destroy();
        return { info, expected };
    });
    for(const entry of data.info)
    {
        assert.ok(entry.flowHeight <= entry.contentHeight + 0.5, `flow height ${entry.flowHeight} exceeds content height ${entry.contentHeight}`);
    }
    const combined = data.info.map((entry) => entry.text.replace(/\s+/g, "")).join("");
    assert.equal(combined, data.expected, "multi-column pagination must preserve text exactly");
    assert.ok(data.info[0].secondColumn, "first page must place content in a second column");
});

await harness.check("planned: flex rows split across pages instead of overflowing", async () =>
{
    const data = await page.evaluate(async () =>
    {
        document.body.innerHTML = "";
        const css = `
            @page { size: 300px 180px; margin: 10px; }
            body { margin: 0; font: 10px/12px sans-serif; }
            p { margin: 0; }
            .row { display: flex; gap: 10px; }
            .row > p { flex: 1; }
        `;
        const text = "Row split content that is long enough to wrap over several lines inside a column and fill multiple pages of the document. ";
        const html = `<div class="row"><p>F1 ${text.repeat(3)}</p><p>F2 ${text.repeat(3)}</p><p>F3 ${text.repeat(3)}</p></div>`;
        const expected = (() =>
        {
            const holder = document.createElement("div");
            holder.innerHTML = html;
            return holder.textContent.replace(/\s+/g, "");
        })();
        const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
        const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
        const info = pages.map((pageEl) =>
        {
            const content = pageEl.querySelector(".webprint-content");
            const flow = pageEl.querySelector(".webprint-flow");
            return {
                contentHeight: content.getBoundingClientRect().height,
                flowHeight: flow.getBoundingClientRect().height,
                text: flow.textContent,
            };
        });
        job.destroy();
        return { info, expected };
    });
    for(const entry of data.info)
    {
        assert.ok(entry.flowHeight <= entry.contentHeight + 0.5, `flex flow height ${entry.flowHeight} exceeds content height ${entry.contentHeight}`);
    }
    const combined = data.info.map((entry) => entry.text.replace(/\s+/g, "")).join("");
    assert.equal(combined, data.expected, "flex row pagination must preserve text exactly");
});

await harness.check("planned: grid rows clamp to page height and preserve text", async () =>
{
    const data = await page.evaluate(async () =>
    {
        document.body.innerHTML = "";
        const css = `
            @page { size: 300px 180px; margin: 10px; }
            body { margin: 0; font: 10px/12px sans-serif; }
            p { margin: 0; }
            .grid { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(3, 100px); gap: 10px; }
        `;
        const text = "Grid cell content that is long enough to wrap over several lines and overflow fixed row tracks. ";
        const html = `<div class="grid">${Array.from({ length: 6 }, (_, i) => `<p>G${i + 1} ${text.repeat(3)}</p>`).join("")}</div>`;
        const expected = (() =>
        {
            const holder = document.createElement("div");
            holder.innerHTML = html;
            return holder.textContent.replace(/\s+/g, "");
        })();
        const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
        const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
        const info = pages.map((pageEl) =>
        {
            const content = pageEl.querySelector(".webprint-content");
            const flow = pageEl.querySelector(".webprint-flow");
            return {
                contentHeight: content.getBoundingClientRect().height,
                flowHeight: flow.getBoundingClientRect().height,
                text: flow.textContent,
            };
        });
        job.destroy();
        return { info, expected };
    });
    for(const entry of data.info)
    {
        assert.ok(entry.flowHeight <= entry.contentHeight + 0.5, `grid flow height ${entry.flowHeight} exceeds content height ${entry.contentHeight}`);
    }
    const combined = data.info.map((entry) => entry.text.replace(/\s+/g, "")).join("");
    assert.equal(combined, data.expected, "grid page pagination must preserve text exactly");
});

await context.close();
await harness.finish();
