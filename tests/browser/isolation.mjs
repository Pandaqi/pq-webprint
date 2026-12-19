import assert from "node:assert/strict";

export const runIsolation = async ({ check, newPage }) =>
{
    const { context, page } = await newPage();
    await check("isolation: a custom mount stays visible and print rules stay out of the live page", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = `
                <div id="outside" style="height: 20px">Outside</div>
                <div id="box" style="padding: 8px">
                    <div id="box-sibling">Sibling inside mount</div>
                </div>
            `;
            document.body.style.background = "rgb(250, 250, 250)";
            const style = document.createElement("style");
            style.textContent = `
                @page { size: 300px 200px; margin: 10px; }
                @media print {
                    body { background: rgb(9, 9, 9); }
                    #outside, #box-sibling { display: none !important; }
                    .secret { color: rgb(9, 9, 9); }
                }
            `;
            document.head.appendChild(style);

            const job = await window.PQ_WEBPRINT.paginate({
                content: `<div class="secret">PRINT STYLED</div>`,
                mount: "#box",
                isolate: "both",
                waitForAssets: false,
            });
            const box = document.getElementById("box");
            const outside = document.getElementById("outside");
            const output = job.root;
            window.__job = job;
            return {
                boxDisplay: getComputedStyle(box).display,
                boxHeight: box.getBoundingClientRect().height,
                outputInsideBox: box.contains(output),
                outputHeight: output.getBoundingClientRect().height,
                outputDisplay: getComputedStyle(output).display,
                outsideDisplay: getComputedStyle(outside).display,
                bodyBackgroundAfter: getComputedStyle(document.body).backgroundColor,
                secretColor: getComputedStyle(output.querySelector(".secret")).color,
                pathAncestors: document.querySelectorAll("[data-webprint-path]").length,
            };
        });
        await page.emulateMedia({ media: "print" });
        data.print = await page.evaluate(() =>
        {
            const box = document.getElementById("box");
            const output = document.querySelector(".webprint-output");
            return {
                outputDisplay: getComputedStyle(output).display,
                outputHeight: output.getBoundingClientRect().height,
                boxDisplay: getComputedStyle(box).display,
                outsideDisplay: getComputedStyle(document.getElementById("outside")).display,
            };
        });
        await page.emulateMedia({ media: "screen" });
        data.after = await page.evaluate(() =>
        {
            window.__job.destroy();
            return {
                pathAncestors: document.querySelectorAll("[data-webprint-path]").length,
                outsideDisplay: getComputedStyle(document.getElementById("outside")).display,
                boxDisplay: getComputedStyle(document.getElementById("box")).display,
            };
        });

        assert.notEqual(data.boxDisplay, "none", "the mount itself must stay visible");
        assert.ok(data.boxHeight > 100, `mount collapsed to ${data.boxHeight}px`);
        assert.equal(data.outputInsideBox, true);
        assert.notEqual(data.outputDisplay, "none");
        assert.ok(data.outputHeight > 100, "output inside the mount must be visible");
        assert.equal(data.outsideDisplay, "none");
        assert.equal(data.bodyBackgroundAfter, "rgb(250, 250, 250)", "print body rules must not leak onto the live page");
        assert.equal(data.secretColor, "rgb(9, 9, 9)", "print rules must still style the paginated output");
        assert.equal(data.pathAncestors, 1, "the mount ancestor carries the isolation path marker");
        assert.equal(data.print.outputDisplay, "block");
        assert.ok(data.print.outputHeight > 100, "the output must still have size when printing");
        assert.notEqual(data.print.boxDisplay, "none");
        assert.equal(data.print.outsideDisplay, "none");
        assert.equal(data.after.pathAncestors, 0, "destroy() removes path markers");
        assert.equal(data.after.outsideDisplay, "block");
        assert.equal(data.after.boxDisplay, "block");
    });

    await check("breaks: empty container clones are rolled back when their first child moves to the next page", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            document.body.style.margin = "0";
            const style = document.createElement("style");
            style.textContent = `
                @page { size: 400px 140px; margin: 0; }
                body { margin: 0; font: 16px/20px sans-serif; }
                p { margin: 0; }
                .filler { height: 115px; }
                .box { border: 2px solid black; padding: 4px; }
            `;
            document.head.appendChild(style);
            const job = await window.PQ_WEBPRINT.paginate({
                content: `<div class="filler">FILLER</div><div class="box"><p>BOX TEXT</p></div>`,
                waitForAssets: false,
                isolate: "none",
            });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) => ({
                text: (pageEl.querySelector(".webprint-flow")?.textContent ?? "").trim(),
                boxes: pageEl.querySelectorAll(".box").length,
                boxHeight: Array.from(pageEl.querySelectorAll(".box")).map((el) => el.getBoundingClientRect().height),
            }));
            job.destroy();
            return info;
        });

        assert.ok(data.length >= 2, `expected at least two pages, got ${data.length}`);
        assert.equal(data[0].boxes, 0, "page 1 must not keep an empty bordered .box clone");
        assert.ok(!data[0].text.includes("BOX TEXT"));
        const boxPage = data.findIndex((entry) => entry.text.includes("BOX TEXT"));
        assert.ok(boxPage >= 1, "BOX TEXT must continue on a later page");
        assert.equal(data[boxPage].boxes, 1, "the box is rendered whole on the continuation page");
    });
    await context.close();
};
