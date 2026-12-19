/* Browser verification for pq-webprint (pagination + print-to-PDF + CanvasPdfBuilder).
 *
 *   bun tests/browser/check.mjs
 *
 * Needs a Chrome/Chromium binary (CHROME_PATH, or the default Windows install location).
 * Uses the built IIFE bundle in dist/, so run `bun run build` first.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const bundlePath = join(root, "dist", "pq-webprint.global.js");
assert.ok(existsSync(bundlePath), "dist/pq-webprint.global.js is missing; run `bun run build` first");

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

const tempDir = mkdtempSync(join(tmpdir(), "pq-webprint-check-"));
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });

const results = [];
const check = async (name, fn) =>
{
    try
    {
        await fn();
        results.push({ name, ok: true });
        console.log(`  ok  ${name}`);
    }
    catch(error)
    {
        results.push({ name, ok: false, error });
        console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).split("\n").join("\n      ")}`);
    }
};

const newPage = async () =>
{
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.log("      [pageerror]", error.message));
    await page.setContent("<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>");
    await page.addScriptTag({ path: bundlePath });
    return { context, page };
};

const LATIN = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ";

/* ------------------------------------------------------------------------------------------------
 * 1. Core pagination, margin boxes, string-set, isolation, destroy
 * ---------------------------------------------------------------------------------------------- */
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
}

/* ------------------------------------------------------------------------------------------------
 * 2. Breaks, keep-with-next, named pages, tables and list splitting
 * ---------------------------------------------------------------------------------------------- */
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

            // content box is 180 x 120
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
                const cardTall = pageEl.querySelector(".card");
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
                text: pageEl.querySelector(".webprint-flow").textContent,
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
}

/* ------------------------------------------------------------------------------------------------
 * 2b. Regression checks: mount-aware isolation, empty container rollback, scoped print CSS
 * ---------------------------------------------------------------------------------------------- */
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
}

/* ------------------------------------------------------------------------------------------------
 * 3. Real print-to-PDF through the browser's print pipeline
 * ---------------------------------------------------------------------------------------------- */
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
}

/* ------------------------------------------------------------------------------------------------
 * 4. printPaged(): onReady, autoPrint hook, cleanup after afterprint
 * ---------------------------------------------------------------------------------------------- */
{
    const { context, page } = await newPage();
    await check("printPaged: onReady, autoPrint, afterprint cleanup, live element restore", async () =>
    {
        const data = await page.evaluate(async () =>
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

        const noAuto = await page.evaluate(async () =>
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
    });
    await context.close();
}

/* ------------------------------------------------------------------------------------------------
 * 5. CanvasPdfBuilder in the browser
 * ---------------------------------------------------------------------------------------------- */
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
            await builder.addImage(c2, "shared-alias"); // reuses third image as a fourth page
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
    });
    await context.close();
}

await browser.close();
rmSync(tempDir, { recursive: true, force: true });

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
if(failed.length > 0) { process.exitCode = 1; }
