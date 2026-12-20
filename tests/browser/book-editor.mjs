import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const runBookEditor = async (harness) =>
{
    const { context, page } = await harness.newPage();

    await harness.check("reader displays EPUB and PDF sources and supports paged reading", async () =>
    {
        const data = await page.evaluate(async () =>
        {
            const waitFor = async (predicate, timeout = 5000) =>
            {
                const start = performance.now();
                while(performance.now() - start < timeout)
                {
                    const value = predicate();
                    if(value) { return value; }
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
                return null;
            };
            document.body.innerHTML = "";
            const coverPng = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
            const epub = await window.PQ_WEBPRINT.buildReflowableEpub({
                title: "Reader EPUB", author: "Author", coverImage: coverPng,
                chapters: [
                    { title: "One", html: "<h1>One</h1><p>EPUB body one</p>" },
                    { title: "Two", html: "<h1>Two</h1><p>EPUB body two</p>" },
                ],
            });
            const epubTarget = document.createElement("div");
            document.body.append(epubTarget);
            const epubReader = window.PQ_WEBPRINT.mountReader({ target: epubTarget, source: { epub }, tocTitle: "Inhoud" });
            await waitFor(() => epubReader.getSections().length >= 2);
            const epubShadow = epubReader.shadow;
            const epubInfo = {
                kind: epubReader.kind,
                title: epubShadow.querySelector(".pq-reader-title")?.textContent,
                author: epubShadow.querySelector(".pq-reader-author")?.textContent,
                sections: epubReader.getSections().map((section) => section.title),
                text: epubShadow.querySelector(".pq-reader-content")?.textContent ?? "",
                cover: epubShadow.querySelector(".pq-reader-cover")?.hidden,
                tocTitle: epubShadow.querySelector(".pq-reader-toc h2")?.textContent,
                tocButton: epubShadow.querySelector('button[aria-label="Toggle table of contents"]')?.textContent,
            };
            epubReader.setSource({ markdown: "# Switched\n\nNew text" }, "markdown");
            const switched = { kind: epubReader.kind, sections: epubReader.getSections().length };
            epubReader.destroy();

            const pdfDoc = new window.PQ_WEBPRINT.PdfDocument({ title: "PDF Reader" });
            const pdfPage = pdfDoc.addPage({ preset: "a4" });
            pdfPage.drawText("PDF page text", { x: 40, y: 60, size: 14 });
            const pdfBytes = pdfDoc.toBytes();
            const pdfTarget = document.createElement("div");
            document.body.append(pdfTarget);
            const pdfReader = window.PQ_WEBPRINT.mountReader({ target: pdfTarget, source: pdfBytes, title: "PDF Book" });
            const pdfShadow = pdfReader.shadow;
            const frame = pdfShadow.querySelector(".pq-reader-pdf-frame");
            const pdfInfo = {
                kind: pdfReader.kind,
                frameSrc: frame?.getAttribute("src") ?? "",
                panelHidden: pdfShadow.querySelector(".pq-reader-pdf")?.hidden,
                viewportHidden: pdfShadow.querySelector(".pq-reader-viewport")?.hidden,
                title: pdfShadow.querySelector(".pq-reader-title")?.textContent,
                meta: pdfShadow.querySelector(".pq-reader-meta")?.textContent,
            };
            pdfReader.setSource({ pdf: new Blob([pdfBytes], { type: "application/pdf" }), title: "Blob PDF" });
            const pdfAfter = { kind: pdfReader.kind, frameSrc: pdfShadow.querySelector(".pq-reader-pdf-frame")?.getAttribute("src") ?? "" };
            pdfReader.destroy();

            const pagedTarget = document.createElement("div");
            document.body.append(pagedTarget);
            const paragraphs = Array.from({ length: 40 }, (_, index) => `Paragraph ${index + 1} with enough words to wrap and fill several pages of the paged reader layout in a narrow viewport.`).join("\n\n");
            const paged = window.PQ_WEBPRINT.mountReader({
                target: pagedTarget, source: `# Paged\n\n${paragraphs}`, format: "markdown",
                mode: "paged", height: "360px", progress: "both",
            });
            const pagedShadow = paged.shadow;
            const viewport = pagedShadow.querySelector(".pq-reader-viewport");
            const article = pagedShadow.querySelector(".pq-reader-content");
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const before = {
                mode: pagedShadow.querySelector(".pq-reader")?.dataset.mode,
                columnFill: getComputedStyle(article).columnFill,
                scrollWidth: viewport.scrollWidth,
                clientWidth: viewport.clientWidth,
                progress: paged.getProgress(),
                meta: pagedShadow.querySelector(".pq-reader-meta")?.textContent,
            };
            paged.next();
            await new Promise((resolve) => setTimeout(resolve, 650));
            const afterNext = { progress: paged.getProgress(), scrollLeft: viewport.scrollLeft };
            paged.previous();
            await new Promise((resolve) => setTimeout(resolve, 650));
            const afterPrevious = { progress: paged.getProgress(), scrollLeft: viewport.scrollLeft };
            paged.destroy();
            return { epubInfo, switched, pdfInfo, pdfAfter, before, afterNext, afterPrevious };
        });
        assert.equal(data.epubInfo.kind, "epub");
        assert.equal(data.epubInfo.title, "Reader EPUB");
        assert.equal(data.epubInfo.author, "Author");
        assert.equal(data.epubInfo.tocTitle, "Inhoud");
        assert.equal(data.epubInfo.tocButton, "Inhoud");
        assert.ok(data.epubInfo.sections.includes("One") && data.epubInfo.sections.includes("Two"));
        assert.ok(data.epubInfo.text.includes("EPUB body one") && data.epubInfo.text.includes("EPUB body two"));
        assert.equal(data.epubInfo.cover, false);
        assert.equal(data.switched.kind, "text");
        assert.equal(data.switched.sections, 1);
        assert.equal(data.pdfInfo.kind, "pdf");
        assert.ok(data.pdfInfo.frameSrc.startsWith("blob:"));
        assert.equal(data.pdfInfo.panelHidden, false);
        assert.equal(data.pdfInfo.viewportHidden, true);
        assert.equal(data.pdfInfo.title, "PDF Book");
        assert.equal(data.pdfInfo.meta, "PDF");
        assert.equal(data.pdfAfter.kind, "pdf");
        assert.ok(data.pdfAfter.frameSrc.startsWith("blob:"));
        assert.equal(data.before.mode, "paged");
        assert.equal(data.before.columnFill, "auto");
        assert.ok(data.before.scrollWidth > data.before.clientWidth, "paged reader must lay out multiple columns");
        assert.ok(data.afterNext.progress > data.before.progress, `next() must advance paged progress ${JSON.stringify({ before: data.before, afterNext: data.afterNext, afterPrevious: data.afterPrevious })}`);
        assert.ok(data.afterNext.scrollLeft > 0, "next() must scroll to the next page");
        assert.ok(data.afterPrevious.progress <= data.afterNext.progress, "previous() must move back");
    });
    await context.close();

    await harness.check("paged documents export to fixed-layout EPUB with stylesheet and leader fill", async () =>
    {
        const { context: secondContext, page: secondPage } = await harness.newPage();
        const data = await secondPage.evaluate(async () =>
        {
            const unzip = async (bytes) =>
            {
                const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                const entries = new Map();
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
                    entries.set(name, new TextDecoder().decode(content));
                    offset = start + compressedSize;
                }
                return entries;
            };
            document.body.innerHTML = "";
            const css = `@page { size: 300px 180px; margin: 20px; @bottom-center { content: target-counter("#second", page) leader(". ") "END"; } } body { margin: 0; font: 10px/12px sans-serif; } p { margin: 0; } .break { break-before: page; }`;
            const job = await window.PQ_WEBPRINT.paginate({
                content: `<p>Paged first page</p><p id="second" class="break">Paged second page</p>`,
                css, waitForAssets: false, isolate: "none",
            });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const fill = job.root.querySelector(".webprint-leader-fill");
            const leader = {
                exists: !!fill,
                flexGrow: fill ? getComputedStyle(fill).flexGrow : "",
                text: fill?.textContent ?? "",
                width: fill?.getBoundingClientRect().width ?? 0,
                overflow: fill ? fill.scrollWidth <= fill.clientWidth + 1 : false,
            };
            const geometry = { width: job.width, height: job.height, pageCount: pages.length, hasStylesheet: typeof job.stylesheet === "string" && job.stylesheet.length > 0 };
            const epub = await window.PQ_WEBPRINT.buildPagedEpub(
                { pages, width: job.width, height: job.height, stylesheet: job.stylesheet ?? "" },
                { title: "Paged Book", author: "Tester", pageLabels: ["First", "Second"] },
            );
            const entries = await unzip(epub);
            const parser = new DOMParser();
            const parseOk = (text) => parser.parseFromString(text, "application/xml").querySelector("parsererror") === null;
            const checks = {
                mimetype: entries.get("mimetype"),
                opf: entries.get("EPUB/package.opf"),
                css: entries.get("EPUB/style.css"),
                nav: entries.get("EPUB/nav.xhtml"),
                page1: entries.get("EPUB/page-1.xhtml"),
                page2: entries.get("EPUB/page-2.xhtml"),
                page1Ok: parseOk(entries.get("EPUB/page-1.xhtml")),
                page2Ok: parseOk(entries.get("EPUB/page-2.xhtml")),
            };
            job.destroy();
            return { leader, geometry, checks };
        });
        assert.equal(data.leader.exists, true);
        assert.equal(data.leader.flexGrow, "1");
        assert.ok(data.leader.width > 0, "leader fill must take available width");
        assert.ok(data.leader.text.startsWith("."), "leader fill must repeat the leader token");
        assert.equal(data.leader.overflow, true);
        assert.equal(data.geometry.pageCount, 2);
        assert.equal(data.geometry.hasStylesheet, true);
        assert.equal(data.checks.mimetype, "application/epub+zip");
        assert.equal(data.checks.page1Ok, true);
        assert.equal(data.checks.page2Ok, true);
        assert.ok(data.checks.opf.includes("pre-paginated"));
        assert.ok(data.checks.opf.includes(`width=${data.geometry.width}, height=${data.geometry.height}`));
        assert.ok(data.checks.page1.includes("webprint-paged-output"));
        assert.ok(data.checks.page1.includes("webprint-page"));
        assert.ok(data.checks.page1.includes("Paged first page"));
        assert.ok(data.checks.page2.includes("Paged second page"));
        assert.ok(data.checks.css.includes(".webprint-fixed-page"));
        assert.ok(data.checks.css.includes(".webprint-page"));
        assert.ok(data.checks.nav.includes(">First<"));
        assert.ok(data.checks.nav.includes("Second"));
        await secondContext.close();
    });

    await harness.check("editor mounts, edits config, switches formats and previews PDF, EPUB and reader", async () =>
    {
        const { context: editorContext, page: editorPage } = await harness.newPage({ editor: true });
        const data = await editorPage.evaluate(async () =>
        {
            const waitFor = async (predicate, timeout = 5000) =>
            {
                const start = performance.now();
                while(performance.now() - start < timeout)
                {
                    const value = predicate();
                    if(value) { return value; }
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
                return null;
            };
            document.body.innerHTML = "";
            const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
            const target = document.createElement("div");
            target.style.height = "900px";
            document.body.append(target);
            const files = {
                "book.printconfig": JSON.stringify({
                    version: 1, metadata: { title: "Editor Book", author: "Tester", cover: "cover.png" },
                    content: { chapters: [{ file: "chapter-1.md" }] }, style: { fontSize: 13 },
                    hooks: ["extra-hooks.js"],
                    outputs: { pdf: { page: { preset: "a5" } }, epub: {}, reader: { theme: "sepia", mode: "paged", fontSize: 21 } },
                }),
                "chapter-1.md": "# First\n\nEditor body text with **bold**.",
                "extra-hooks.js": "module.exports = { beforeBuild() {} };",
                "cover.png": png,
            };
            const editor = window.PQ_WEBPRINT.mountEditor({ target, files, format: "pdf", buildDelay: 20 });
            const shadow = editor.shadow;
            const first = await editor.build("pdf");
            const groupsOf = () => Array.from(shadow.querySelectorAll(".group-title")).map((node) => node.textContent);
            const titleField = Array.from(shadow.querySelectorAll(".field")).find((field) => field.querySelector(".field-label")?.textContent === "Title");
            const titleInput = titleField?.querySelector("input");
            const filesInfo = {
                rows: Array.from(shadow.querySelectorAll(".file-row .file-name")).map((node) => node.textContent),
                badge: Array.from(shadow.querySelectorAll(".file-badge")).map((node) => node.textContent),
                configOptions: Array.from(shadow.querySelectorAll(".files-config-select option")).map((node) => node.value),
                selectedConfig: shadow.querySelector(".files-config-select")?.value,
            };
            const pdfInfo = {
                selectedTab: shadow.querySelector('.tab[aria-selected="true"]')?.dataset.format,
                groups: groupsOf(),
                iframe: shadow.querySelector(".preview-pdf")?.getAttribute("src") ?? "",
                jsonTitle: JSON.parse(shadow.querySelector(".json-panel textarea").value).metadata.title,
                titleInput: titleInput?.value,
                pdfHeader: new TextDecoder().decode(first.pdf.subarray(0, 8)),
            };
            titleInput.value = "Renamed Book";
            titleInput.dispatchEvent(new Event("input", { bubbles: true }));
            const renamed = await editor.build("pdf");
            const renamedConfig = editor.getConfig().metadata.title;

            shadow.querySelector('.tab[data-format="epub"]').click();
            const epubResult = await editor.build();
            const epubHost = shadow.querySelector('.preview-reader-host[data-reader-kind="epub"] .pq-reader-host');
            await waitFor(() => (epubHost?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "").includes("Editor body text"));
            const epubShell = epubHost?.shadowRoot?.querySelector(".pq-reader");
            const epubInfo = {
                selectedTab: shadow.querySelector('.tab[aria-selected="true"]')?.dataset.format,
                groups: groupsOf(),
                label: shadow.querySelector(".preview-label")?.textContent,
                contentType: shadow.querySelector(".preview-reader-host")?.dataset.readerKind,
                readerText: epubHost?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "",
                theme: epubShell?.dataset.theme,
                mode: epubShell?.dataset.mode,
                fontSize: epubShell?.style.getPropertyValue("--pq-font-size"),
                hasReaderOutput: typeof epubResult.reader?.options === "object",
                epubHeader: Array.from(epubResult.epub.slice(0, 2)),
            };

            shadow.querySelector('.tab[data-format="reader"]').click();
            const readerResult = await editor.build();
            const readerHost = shadow.querySelector('.preview-reader-host[data-reader-kind="reader"] .pq-reader-host');
            await waitFor(() => (readerHost?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "").includes("Editor body text"));
            const hooks = shadow.querySelector(".hooks-panel textarea");
            hooks.value = 'export function transformChapter(chapter) { return chapter.html + \'<p class="editor-hook">Edited by hook</p>\'; }';
            hooks.dispatchEvent(new Event("input", { bubbles: true }));
            const hooked = await editor.build();
            const hookedHost = shadow.querySelector('.preview-reader-host[data-reader-kind="reader"] .pq-reader-host');
            await waitFor(() => (hookedHost?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "").includes("Edited by hook"));
            const readerInfo = {
                selectedTab: shadow.querySelector('.tab[aria-selected="true"]')?.dataset.format,
                groups: groupsOf(),
                downloadHidden: shadow.querySelector(".actions .button-primary")?.hidden,
                contentType: shadow.querySelector(".preview-reader-host")?.dataset.readerKind,
                readerText: hookedHost?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "",
                hookedHtml: hooked.reader?.source.html.includes("editor-hook"),
                title: readerResult.metadata.title,
            };

            const jsonArea = shadow.querySelector(".json-panel textarea");
            jsonArea.value = JSON.stringify({ version: 1, metadata: { title: "JSON Book" }, content: { chapters: [{ file: "chapter-1.md" }] } });
            shadow.querySelector(".json-actions button").click();
            const jsonResult = await editor.build("pdf");
            const jsonInfo = {
                title: jsonResult.metadata.title,
                formTitle: Array.from(shadow.querySelectorAll(".field")).find((field) => field.querySelector(".field-label")?.textContent === "Title")?.querySelector("input")?.value,
                jsonError: shadow.querySelector(".json-error")?.textContent,
            };

            jsonArea.value = JSON.stringify({ version: 1, metadata: { title: "Auto Book" } });
            shadow.querySelector(".json-actions button").click();
            const fileInput = shadow.querySelector(".files-panel input[type=file]");
            const transfer = new DataTransfer();
            transfer.items.add(new File(["# Second\n\nSecond chapter body"], "chapter-2.md", { type: "text/markdown" }));
            fileInput.files = transfer.files;
            fileInput.dispatchEvent(new Event("change", { bubbles: true }));
            const autoResult = await editor.build("reader");
            await waitFor(() => (shadow.querySelector('.preview-reader-host[data-reader-kind="reader"] .pq-reader-host')?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "").includes("Second chapter body"));
            const autoInfo = {
                chapters: autoResult.chapters.map((chapter) => chapter.title),
                html: autoResult.reader?.source.html.includes("Second chapter body"),
                preview: shadow.querySelector('.preview-reader-host[data-reader-kind="reader"] .pq-reader-host')?.shadowRoot?.querySelector(".pq-reader-content")?.textContent ?? "",
                files: Array.from(shadow.querySelectorAll(".file-row .file-name")).map((node) => node.textContent),
            };
            const autoCount = editor.getFiles() && Object.keys(editor.getFiles()).length;
            editor.destroy();
            const removed = document.querySelector(".pq-webprint-editor-host") === null;
            return { first: { title: first.metadata.title, readerChapters: first.chapters.length }, filesInfo, pdfInfo, renamed: { title: renamed.metadata.title, configTitle: renamedConfig }, epubInfo, readerInfo, jsonInfo, autoInfo, autoCount, removed };
        });
        assert.equal(data.first.title, "Editor Book");
        assert.equal(data.first.readerChapters, 1);
        assert.ok(data.filesInfo.rows.includes("book.printconfig"), "files rows config");
        assert.ok(data.filesInfo.rows.includes("chapter-1.md"), "files rows chapter");
        assert.ok(data.filesInfo.rows.includes("cover.png"), "files rows cover");
        assert.ok(data.filesInfo.badge.includes("config"), "files badge config");
        assert.ok(data.filesInfo.configOptions.includes("book.printconfig"), "files config options");
        assert.equal(data.filesInfo.selectedConfig, "book.printconfig");
        assert.equal(data.pdfInfo.selectedTab, "pdf");
        assert.ok(data.pdfInfo.groups.includes("PDF layout"), "pdf groups layout");
        assert.ok(data.pdfInfo.groups.includes("Book details"), "pdf groups details");
        assert.ok(!data.pdfInfo.groups.includes("EPUB options"), "pdf hides epub options");
        assert.ok(!data.pdfInfo.groups.includes("Reader options"), "pdf hides reader options");
        assert.ok(data.pdfInfo.iframe.startsWith("blob:"), "pdf iframe blob");
        assert.equal(data.pdfInfo.pdfHeader, "%PDF-1.4");
        assert.equal(data.pdfInfo.jsonTitle, "Editor Book");
        assert.equal(data.pdfInfo.titleInput, "Editor Book");
        assert.equal(data.renamed.title, "Renamed Book");
        assert.equal(data.renamed.configTitle, "Renamed Book");
        assert.equal(data.epubInfo.selectedTab, "epub");
        assert.ok(data.epubInfo.groups.includes("EPUB options"), "epub groups options");
        assert.ok(!data.epubInfo.groups.includes("PDF layout"), "epub hides pdf layout");
        assert.equal(data.epubInfo.label, "EPUB preview");
        assert.equal(data.epubInfo.contentType, "epub");
        assert.ok(data.epubInfo.readerText.includes("Editor body text"), "epub reader text");
        assert.equal(data.epubInfo.theme, "sepia");
        assert.equal(data.epubInfo.mode, "paged");
        assert.equal(data.epubInfo.fontSize, "21px");
        assert.equal(data.epubInfo.hasReaderOutput, true);
        assert.deepEqual(data.epubInfo.epubHeader, [0x50, 0x4b]);
        assert.equal(data.readerInfo.selectedTab, "reader");
        assert.ok(data.readerInfo.groups.includes("Reader options"), "reader groups options");
        assert.ok(!data.readerInfo.groups.includes("EPUB options"), "reader hides epub options");
        assert.ok(data.readerInfo.downloadHidden === true, "reader download button hidden");
        assert.equal(data.readerInfo.contentType, "reader");
        assert.ok(data.readerInfo.readerText.includes("Editor body text"), "reader text");
        assert.ok(data.readerInfo.readerText.includes("Edited by hook"), "reader hook text");
        assert.ok(data.readerInfo.hookedHtml === true, "hooked reader html");
        assert.equal(data.readerInfo.title, "Renamed Book");
        assert.equal(data.jsonInfo.title, "JSON Book");
        assert.equal(data.jsonInfo.formTitle, "JSON Book");
        assert.equal(data.jsonInfo.jsonError, "");
        assert.deepEqual(data.autoInfo.chapters, ["First", "Second"]);
        assert.ok(data.autoInfo.html === true, "auto reader html");
        assert.ok(data.autoInfo.preview.includes("Second chapter body"), "auto preview second chapter");
        assert.ok(data.autoInfo.files.includes("chapter-2.md"), "auto files uploaded chapter");
        assert.equal(data.autoCount, 5);
        assert.equal(data.removed, true);
        await editorContext.close();
    });

    await harness.check("editor downloads PDF and EPUB files with the book title", async () =>
    {
        const { context: downloadContext, page: downloadPage } = await harness.newPage({ editor: true });
        await downloadPage.evaluate(async () =>
        {
            document.body.innerHTML = "";
            const target = document.createElement("div");
            document.body.append(target);
            const editor = window.PQ_WEBPRINT.mountEditor({
                target, format: "pdf", autoBuild: false,
                config: { version: 1, metadata: { title: "Download Book", author: "Tester" }, content: { chapters: [{ title: "One", markdown: "# One\n\nDownload body." }] } },
            });
            await editor.build("pdf");
            const field = Array.from(editor.shadow.querySelectorAll(".field")).find((node) => node.querySelector(".field-label")?.textContent === "Title");
            const input = field.querySelector("input");
            input.value = "Fresh Title";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            window.__editor = editor;
        });
        const pdfDownloadPromise = downloadPage.waitForEvent("download");
        const pdfCall = downloadPage.evaluate(() => window.__editor.download("pdf"));
        const pdfDownload = await pdfDownloadPromise;
        await pdfCall;
        assert.equal(pdfDownload.suggestedFilename(), "fresh-title.pdf");
        const pdfPath = join(harness.tempDir, "editor-download.pdf");
        await pdfDownload.saveAs(pdfPath);
        assert.equal(new TextDecoder().decode(readFileSync(pdfPath).subarray(0, 8)), "%PDF-1.4");

        const epubDownloadPromise = downloadPage.waitForEvent("download");
        const epubCall = downloadPage.evaluate(() => window.__editor.download("epub"));
        const epubDownload = await epubDownloadPromise;
        await epubCall;
        assert.equal(epubDownload.suggestedFilename(), "fresh-title.epub");
        const epubPath = join(harness.tempDir, "editor-download.epub");
        await epubDownload.saveAs(epubPath);
        const epubBytes = readFileSync(epubPath);
        assert.equal(epubBytes[0], 0x50);
        assert.equal(epubBytes[1], 0x4b);
        await downloadContext.close();
    });

    await harness.check("editor EPUB preview applies outputs.epub.css and fixed-layout page sizes", async () =>
    {
        const { context, page } = await harness.newPage({ editor: true });
        const data = await page.evaluate(async () =>
        {
            const waitFor = async (predicate, timeout = 5000) =>
            {
                const start = performance.now();
                while(performance.now() - start < timeout)
                {
                    const value = predicate();
                    if(value) { return value; }
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
                return null;
            };
            document.body.innerHTML = "";
            const target = document.createElement("div");
            target.style.height = "900px";
            document.body.append(target);
            const config = {
                version: 1, metadata: { title: "EPUB Preview" },
                content: { chapters: [
                    { title: "One", html: `<h1>One</h1><p class="epub-marker">Styled text.</p>` },
                    { title: "Two", html: `<h1>Two</h1><p>Second page.</p>` },
                ] },
                outputs: {
                    epub: { layout: "fixed", pageWidth: 640, pageHeight: 960, css: ".epub-marker { color: rgb(12, 34, 56); }" },
                    reader: { mode: "scroll", controls: false },
                },
            };
            const editor = window.PQ_WEBPRINT.mountEditor({ target, config, format: "epub", autoBuild: false });
            await editor.build("epub");
            const host = editor.shadow.querySelector('.preview-reader-host[data-reader-kind="epub"] .pq-reader-host');
            await waitFor(() => host?.shadowRoot?.querySelector(".epub-marker"));
            const root = host.shadowRoot;
            const shell = root.querySelector(".pq-reader");
            const pages = Array.from(root.querySelectorAll(".pq-reader-epub-chapter"));
            const rect = pages[0]?.getBoundingClientRect();
            const info = {
                color: getComputedStyle(root.querySelector(".epub-marker")).color,
                layout: shell?.dataset.epubLayout,
                pageWidth: shell?.style.getPropertyValue("--pq-epub-page-width"),
                pageHeight: shell?.style.getPropertyValue("--pq-epub-page-height"),
                pages: pages.length,
                width: Math.round(rect?.width ?? 0),
                height: Math.round(rect?.height ?? 0),
                text: pages[0]?.textContent ?? "",
                styleTag: !!root.querySelector("style[data-epub-style]"),
            };
            editor.destroy();
            return info;
        });
        assert.equal(data.color, "rgb(12, 34, 56)");
        assert.equal(data.styleTag, true);
        assert.equal(data.layout, "fixed");
        assert.equal(data.pageWidth, "640px");
        assert.equal(data.pageHeight, "960px");
        assert.equal(data.pages, 2);
        assert.equal(data.width, 640);
        assert.equal(data.height, 960);
        assert.ok(data.text.includes("Styled text."), "fixed page text");
        await context.close();
    });
};
