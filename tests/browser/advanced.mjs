import assert from "node:assert/strict";

const installMemoryStorage = () =>
{
    const memory = {};
    Object.defineProperty(window, "localStorage", {
        configurable: true,
        value: {
            getItem: (key) => Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null,
            setItem: (key, value) => { memory[key] = String(value); },
            removeItem: (key) => { delete memory[key]; },
            clear: () => { for(const key of Object.keys(memory)) { delete memory[key]; } },
        },
    });
};

export const runAdvanced = async (harness) =>
{
    const { context, page } = await harness.newPage();

    await harness.check("bleed, crop marks and cross marks render on pages and geometry CSS", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const css = `@page { size: 200px 300px; margin: 10px; bleed: 5px; marks: crop cross; } body { margin: 0; font: 10px/12px sans-serif; } p { margin: 0; }`;
            const job = await window.PQ_WEBPRINT.paginate({ content: "<p>BLEED-TEXT</p>", css, waitForAssets: false, isolate: "none" });
            const pageEl = job.root.querySelector(".webprint-page");
            const box = job.root.querySelector(".webprint-pagebox");
            const result = {
                width: job.width,
                height: job.height,
                pageWidth: pageEl.style.width,
                pageHeight: pageEl.style.height,
                boxLeft: box.style.left,
                boxTop: box.style.top,
                crop: pageEl.querySelectorAll(".webprint-mark-crop").length,
                cross: pageEl.querySelectorAll(".webprint-mark-cross").length,
                text: pageEl.textContent,
            };
            job.destroy();
            return result;
        });
        assert.equal(data.width, 210);
        assert.equal(data.height, 310);
        assert.equal(data.pageWidth, "210px");
        assert.equal(data.pageHeight, "310px");
        assert.equal(data.boxLeft, "5px");
        assert.equal(data.boxTop, "5px");
        assert.equal(data.crop, 4);
        assert.equal(data.cross, 4);
        assert.ok(data.text.includes("BLEED-TEXT"));
    });

    await harness.check("target-counter() resolves anchors and leaders in margin boxes", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const css = `@page { size: 200px 160px; margin: 20px; @bottom-center { content: target-counter("#second", page) leader(". ") "END"; } } body { margin: 0; font: 10px/12px sans-serif; } p { margin: 0; } .break { break-before: page; }`;
            const html = `<p>First page</p><p id="second" class="break">Second page</p>`;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
            const texts = Array.from(job.root.querySelectorAll(".webprint-page")).map((pageEl) =>
            {
                const margin = pageEl.querySelector(".webprint-margin-bottom-center");
                return margin ? margin.textContent : "";
            });
            job.destroy();
            return texts;
        });
        assert.equal(data.length, 2);
        assert.ok(data[0].startsWith("2"), `margin box must resolve page 2, got ${data[0]}`);
        assert.ok(data[0].includes("END"), `leader content missing: ${data[0]}`);
        assert.ok(data[1].startsWith("2"), `margin box on every page must resolve page 2, got ${data[1]}`);
    });

    await harness.check("multi-column flow fits page height, keeps two columns and preserves text", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const css = `@page { size: 300px 180px; margin: 10px; } body { margin: 0; font: 10px/12px sans-serif; } p { margin: 0 0 4px; } .cols { column-count: 2; column-gap: 10px; }`;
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

    await harness.check("flex rows split across pages instead of overflowing", async () =>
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

    await harness.check("grid rows clamp to page height and preserve text", async () =>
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

    await harness.check("reader mounts in shadow DOM with TOC, keyboard navigation, themes and persistence", async () =>
    {
        await page.evaluate(installMemoryStorage);
        const data = await page.evaluate(() =>
        {
            document.body.innerHTML = "";
            const target = document.createElement("div");
            document.body.appendChild(target);
            const sectionEvents = [];
            const progressEvents = [];
            const reader = window.PQ_WEBPRINT.mountReader({
                target,
                source: "# Chapter One\n\nAlpha text\n\n## Chapter Two\n\nBeta text\n\n### Chapter Three\n\nGamma",
                format: "markdown",
                title: "Reader Book",
                author: "Pandaqi",
                theme: "light",
                height: "260px",
                progressKey: "unused",
                persistKey: "browser-reader-test",
                progress: "pages",
                onSection: (section) => sectionEvents.push(section.id),
                onProgress: (progress) => progressEvents.push(progress),
            });
            const shadow = reader.shadow;
            const shell = shadow.querySelector(".pq-reader");
            const title = shadow.querySelector(".pq-reader-title").textContent;
            const author = shadow.querySelector(".pq-reader-author").textContent;
            const tocLinks = shadow.querySelectorAll(".pq-reader-toc a").length;
            const sections = reader.getSections().map((section) => ({ id: section.id, title: section.title }));
            const viewport = shadow.querySelector(".pq-reader-viewport");
            viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
            const afterNext = reader.getProgress();
            const afterNextSection = sectionEvents[sectionEvents.length - 1];
            viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
            const afterEnd = reader.getProgress();
            const afterEndSection = sectionEvents[sectionEvents.length - 1];
            viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
            const afterHomeSection = sectionEvents[sectionEvents.length - 1];
            const toc = shadow.querySelector(".pq-reader-toc");
            const tocButton = shadow.querySelector('button[aria-label="Toggle table of contents"]');
            tocButton.click();
            const tocHiddenAfterClick = toc.hidden;
            tocButton.click();
            const tocVisible = !toc.hidden;
            shadow.querySelector('button[aria-label="Change theme"]').click();
            const clickedTheme = shell.dataset.theme;
            reader.setTheme("sepia");
            const directTheme = shell.dataset.theme;
            const stored = JSON.parse(localStorage.getItem("browser-reader-test"));
            const storedTheme = localStorage.getItem("browser-reader-test:theme");
            const badGoTo = reader.goTo("does-not-exist");
            const goodGoTo = reader.goTo("#reader-section-2");
            reader.setSource({ markdown: "# New One\n\nNew text" }, "markdown");
            const updatedSections = reader.getSections().length;
            const updatedTitle = shadow.querySelector(".pq-reader-title").textContent;
            reader.destroy();
            const removed = target.querySelector(".pq-reader-host") === null;
            return {
                title, author, tocLinks, sections, afterNext, afterNextSection, afterEnd, afterEndSection, afterHomeSection,
                tocHiddenAfterClick, tocVisible, clickedTheme, directTheme, stored, storedTheme, badGoTo, goodGoTo, updatedSections,
                updatedTitle, removed, progressEvents: progressEvents.length,
            };
        });
        assert.equal(data.title, "Reader Book");
        assert.equal(data.author, "Pandaqi");
        assert.equal(data.tocLinks, 3);
        assert.equal(data.sections.length, 3);
        assert.equal(data.sections[0].title, "Chapter One");
        assert.equal(data.sections[1].title, "Chapter Two");
        assert.equal(data.sections[2].title, "Chapter Three");
        assert.equal(data.afterNextSection, data.sections[1].id);
        assert.equal(data.afterNext, 0.5);
        assert.equal(data.afterEndSection, data.sections[2].id);
        assert.equal(data.afterEnd, 1);
        assert.equal(data.afterHomeSection, data.sections[0].id);
        assert.equal(data.tocHiddenAfterClick, true);
        assert.equal(data.tocVisible, true);
        assert.equal(data.clickedTheme, "dark");
        assert.equal(data.directTheme, "sepia");
        assert.equal(data.stored.sectionId, data.sections[0].id);
        assert.equal(data.storedTheme, "sepia");
        assert.equal(data.badGoTo, false);
        assert.equal(data.goodGoTo, true);
        assert.equal(data.updatedSections, 1);
        assert.equal(data.updatedTitle, "Reader Book");
        assert.equal(data.removed, true);
        assert.ok(data.progressEvents >= 3);
    });

    await harness.check("reader restores persisted section and supports the custom element", async () =>
    {
        await page.evaluate(installMemoryStorage);
        const data = await page.evaluate(() =>
        {
            document.body.innerHTML = "";
            const first = window.PQ_WEBPRINT.mountReader({
                target: document.body,
                source: "# One\n\nA\n\n## Two\n\nB",
                format: "markdown",
                persistKey: "restore-reader",
                onSection: () => {},
            });
            first.goTo("#reader-section-2");
            first.destroy();
            const restoredEvents = [];
            const second = window.PQ_WEBPRINT.mountReader({
                target: document.body,
                source: "# One\n\nA\n\n## Two\n\nB",
                format: "markdown",
                persistKey: "restore-reader",
                onSection: (section) => restoredEvents.push(section.title),
            });
            const restoredFirst = restoredEvents[0];
            second.destroy();
            const defined = window.PQ_WEBPRINT.defineReaderElement("pq-reader-test");
            const definedAgain = window.PQ_WEBPRINT.defineReaderElement("pq-reader-test");
            const el = document.createElement("pq-reader-test");
            el.setAttribute("title", "Custom Reader");
            el.setAttribute("format", "markdown");
            el.setAttribute("controls", "false");
            el.setAttribute("theme", "dark");
            el.textContent = "# Custom Head\n\nSome text";
            document.body.appendChild(el);
            const host = el.querySelector(".pq-reader-host");
            const shadow = host.shadowRoot;
            const title = shadow.querySelector(".pq-reader-title").textContent;
            const controlsHidden = shadow.querySelector(".pq-reader-controls").hidden;
            const actionsHidden = shadow.querySelector(".pq-reader-actions").hidden;
            const theme = shadow.querySelector(".pq-reader").dataset.theme;
            const sections = shadow.querySelectorAll(".pq-reader-toc a").length;
            el.remove();
            const destroyed = el.querySelector(".pq-reader-host") === null;
            return { restoredFirst, defined, definedAgain, title, controlsHidden, actionsHidden, theme, sections, destroyed };
        });
        assert.equal(data.restoredFirst, "Two");
        assert.equal(data.defined, true);
        assert.equal(data.definedAgain, false);
        assert.equal(data.title, "Custom Reader");
        assert.equal(data.controlsHidden, true);
        assert.equal(data.actionsHidden, true);
        assert.equal(data.theme, "dark");
        assert.equal(data.sections, 1);
        assert.equal(data.destroyed, true);
    });

    await harness.check("EPUB builders produce valid XHTML archives checked with DOMParser", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const unzip = async (bytes) =>
            {
                const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                const out = new Map();
                let offset = 0;
                while(offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50)
                {
                    const method = view.getUint16(offset + 8, true);
                    const compressedSize = view.getUint32(offset + 18, true);
                    const nameLength = view.getUint16(offset + 26, true);
                    const extraLength = view.getUint16(offset + 28, true);
                    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
                    const start = offset + 30 + nameLength + extraLength;
                    const stored = bytes.subarray(start, start + compressedSize);
                    let content = stored;
                    if(method === 8)
                    {
                        const stream = new Blob([stored]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
                        content = new Uint8Array(await new Response(stream).arrayBuffer());
                    }
                    out.set(name, new TextDecoder().decode(content));
                    offset = start + compressedSize;
                }
                return out;
            };
            const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (c) => c.charCodeAt(0));
            const reflow = await window.PQ_WEBPRINT.buildReflowableEpub({
                title: "Browser Book",
                author: "Tester",
                chapters: [
                    { title: "One", html: "<p>Hello</p><script>alert(1)</script><h2 id=\"intro\">Intro</h2>" },
                    { title: "Two", markdown: "# Two\n\n**Bold** text" },
                ],
                coverImage: png,
            });
            const reflowEntries = await unzip(reflow);
            const parser = new DOMParser();
            const parseOk = (text) => parser.parseFromString(text, "application/xml").querySelector("parsererror") === null;
            const reflowChecks = {
                mimetype: reflowEntries.get("mimetype"),
                opfOk: parseOk(reflowEntries.get("EPUB/package.opf")),
                navOk: parseOk(reflowEntries.get("EPUB/nav.xhtml")),
                chapterOk: parseOk(reflowEntries.get("EPUB/chapter-1.xhtml")),
                chapter1: reflowEntries.get("EPUB/chapter-1.xhtml"),
                nav: reflowEntries.get("EPUB/nav.xhtml"),
                coverOk: parseOk(reflowEntries.get("EPUB/cover.xhtml")),
            };
            const fixed = await window.PQ_WEBPRINT.buildFixedLayoutEpub({
                title: "Fixed Browser",
                pageWidth: 120,
                pageHeight: 160,
                pages: [{ image: png, alt: "First" }, { html: "<p>Text page a < b & c</p>", alt: "Second", spread: "left" }],
            });
            const fixedEntries = await unzip(fixed);
            const fixedChecks = {
                mimetype: fixedEntries.get("mimetype"),
                opfOk: parseOk(fixedEntries.get("EPUB/package.opf")),
                navOk: parseOk(fixedEntries.get("EPUB/nav.xhtml")),
                page1Ok: parseOk(fixedEntries.get("EPUB/page-1.xhtml")),
                page2Ok: parseOk(fixedEntries.get("EPUB/page-2.xhtml")),
                opf: fixedEntries.get("EPUB/package.opf"),
                page1: fixedEntries.get("EPUB/page-1.xhtml"),
                page2: fixedEntries.get("EPUB/page-2.xhtml"),
            };
            return { reflowChecks, fixedChecks };
        });
        assert.equal(data.reflowChecks.mimetype, "application/epub+zip");
        assert.equal(data.reflowChecks.opfOk, true);
        assert.equal(data.reflowChecks.navOk, true);
        assert.equal(data.reflowChecks.chapterOk, true);
        assert.equal(data.reflowChecks.coverOk, true);
        assert.ok(data.reflowChecks.chapter1.includes("<p>Hello</p>"));
        assert.ok(!data.reflowChecks.chapter1.includes("<script"));
        assert.ok(data.reflowChecks.nav.includes("chapter-1.xhtml#intro"));
        assert.equal(data.fixedChecks.mimetype, "application/epub+zip");
        assert.equal(data.fixedChecks.opfOk, true);
        assert.equal(data.fixedChecks.navOk, true);
        assert.equal(data.fixedChecks.page1Ok, true);
        assert.equal(data.fixedChecks.page2Ok, true);
        assert.ok(data.fixedChecks.opf.includes("pre-paginated"));
        assert.ok(data.fixedChecks.page1.includes(`content="width=120, height=160"`));
        assert.ok(data.fixedChecks.page1.includes("images/page-1.png"));
        assert.ok(data.fixedChecks.page2.includes("Text page a &lt; b &amp; c"));
    });

    await context.close();
};
