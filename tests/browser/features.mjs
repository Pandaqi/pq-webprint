import assert from "node:assert/strict";

export const runFeatures = async ({ check, newPage }) =>
{
    const first = await newPage();
    await check("paginate: string-set policies, margin-box styles and roman/alpha counters", async () =>
    {
        const data = await first.page.evaluate(async () =>
        {
            const css = `
                @page {
                    size: 300px 240px;
                    margin: 30px 20px;
                    @top-left { content: string(s, first); font-size: 8px; color: rgb(200, 0, 0); }
                    @top-center { content: string(s, start); }
                    @top-right { content: string(s, last); }
                    @bottom-left { content: string(s, first-except); }
                    @bottom-center { content: counter(page, lower-roman); }
                    @bottom-right { content: counter(pages, upper-alpha); }
                }
                body { margin: 0; font: 10px/12px sans-serif; }
                p { margin: 0; }
                .mark { string-set: s attr(data-s); }
                .newpage { break-before: page; }
            `;
            const html = `
                <p class="mark" data-s="One">MARK-ONE</p>
                <p style="height: 20px; margin: 0;">Filler one</p>
                <p class="mark" data-s="Two">MARK-TWO</p>
                <p class="newpage">PAGE-TWO</p>
                <p class="mark" data-s="Three">MARK-THREE</p>
                <p class="newpage">PAGE-THREE</p>
                <p>FINAL</p>
            `;
            const job = await window.PQ_WEBPRINT.paginate({
                content: html,
                css,
                waitForAssets: false,
                isolate: "none",
            });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) => ({
                topLeft: pageEl.querySelector(".webprint-margin-top-left").textContent,
                topCenter: pageEl.querySelector(".webprint-margin-top-center").textContent,
                topRight: pageEl.querySelector(".webprint-margin-top-right").textContent,
                bottomLeft: pageEl.querySelector(".webprint-margin-bottom-left").textContent,
                bottomCenter: pageEl.querySelector(".webprint-margin-bottom-center").textContent,
                bottomRight: pageEl.querySelector(".webprint-margin-bottom-right").textContent,
            }));
            const topLeftStyle = getComputedStyle(pages[0].querySelector(".webprint-margin-top-left"));
            const result = {
                pageCount: job.pageCount,
                info,
                fontSize: topLeftStyle.fontSize,
                color: topLeftStyle.color,
            };
            job.destroy();
            return result;
        });

        assert.equal(data.pageCount, 3);
        assert.deepEqual(data.info, [
            { topLeft: "One", topCenter: "", topRight: "Two", bottomLeft: "", bottomCenter: "i", bottomRight: "C" },
            { topLeft: "Three", topCenter: "Two", topRight: "Three", bottomLeft: "", bottomCenter: "ii", bottomRight: "C" },
            { topLeft: "Three", topCenter: "Three", topRight: "Three", bottomLeft: "Three", bottomCenter: "iii", bottomRight: "C" },
        ]);
        assert.equal(data.fontSize, "8px");
        assert.equal(data.color, "rgb(200, 0, 0)");
    });

    await check("paginate: break-before right inserts a blank page with :blank styles and first/left/right rules", async () =>
    {
        const data = await first.page.evaluate(async () =>
        {
            const css = `
                @page {
                    size: 200px 140px;
                    margin: 10px;
                    @top-left { content: "P"; }
                    @bottom-left { content: counter(page); }
                }
                @page :blank { @top-left { content: "BLANK"; } }
                @page :first { @top-right { content: "FIRST"; } }
                @page :left { @bottom-right { content: "LEFT"; } }
                @page :right { @bottom-right { content: "RIGHT"; } }
                body { margin: 0; font: 10px/12px sans-serif; }
                p { margin: 0; }
                .right { break-before: right; }
            `;
            const html = `<p>PAGE1</p><p class="right">RIGHT-PAGE</p><p>TAIL</p>`;
            const job = await window.PQ_WEBPRINT.paginate({
                content: html,
                css,
                waitForAssets: false,
                isolate: "none",
            });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) => ({
                blank: pageEl.classList.contains("webprint-blank-page"),
                number: pageEl.dataset.pageNumber,
                text: (pageEl.querySelector(".webprint-flow")?.textContent ?? "").trim(),
                topLeft: pageEl.querySelector(".webprint-margin-top-left").textContent,
                topRight: pageEl.querySelector(".webprint-margin-top-right").textContent,
                bottomLeft: pageEl.querySelector(".webprint-margin-bottom-left").textContent,
                bottomRight: pageEl.querySelector(".webprint-margin-bottom-right").textContent,
            }));
            job.destroy();
            return { pageCount: job.pageCount, info };
        });

        assert.equal(data.pageCount, 3);
        assert.deepEqual(data.info[0], {
            blank: false, number: "1", text: "PAGE1",
            topLeft: "P", topRight: "FIRST", bottomLeft: "1", bottomRight: "RIGHT",
        });
        assert.deepEqual(data.info[1], {
            blank: true, number: "2", text: "",
            topLeft: "BLANK", topRight: "", bottomLeft: "2", bottomRight: "LEFT",
        });
        assert.deepEqual(data.info[2], {
            blank: false, number: "3", text: "RIGHT-PAGETAIL",
            topLeft: "P", topRight: "", bottomLeft: "3", bottomRight: "RIGHT",
        });
    });

    await check("paginate: explicit css, custom mount/className, collectStyles and inline wrapper", async () =>
    {
        const data = await first.page.evaluate(async () =>
        {
            document.body.innerHTML = `<div id="outside">OUTSIDE</div><div id="mount"></div>`;
            const domStyle = document.createElement("style");
            domStyle.media = "print";
            domStyle.textContent = ".from-dom { color: rgb(9, 9, 9); }";
            const ignoredStyle = document.createElement("style");
            ignoredStyle.setAttribute("data-webprint", "");
            ignoredStyle.textContent = ".ignored { color: red; }";
            const alternate = document.createElement("link");
            alternate.rel = "alternate stylesheet";
            alternate.href = "data:text/css,.alt%7Bcolor%3Ablue%7D";
            document.head.append(domStyle, ignoredStyle, alternate);
            const collected = window.PQ_WEBPRINT.collectStyles(document);

            const html = 'Lead inline text <span class="inline-flag">SPAN-TEXT</span><div class="block-flag">BLOCK-TEXT</div>';
            const job = await window.PQ_WEBPRINT.paginate({
                content: html,
                css: [
                    {
                        css: "@page { size: 240px 160px; margin: 10px; } body { margin: 0; font: 12px/16px sans-serif; } .inline-flag { color: rgb(1, 2, 3); }",
                        media: "print",
                    },
                    ".block-flag { color: rgb(4, 5, 6); }",
                ],
                mount: "#mount",
                className: "custom-print",
                isolate: "screen",
                waitForAssets: false,
            });
            const mount = document.getElementById("mount");
            const outside = document.getElementById("outside");
            const page = job.root.querySelector(".webprint-page");
            const span = job.root.querySelector(".inline-flag");
            const block = job.root.querySelector(".block-flag");
            const info = {
                inMount: mount.contains(job.root),
                rootClass: job.root.className,
                pageWidth: page.getBoundingClientRect().width,
                pageHeight: page.getBoundingClientRect().height,
                outsideDisplay: getComputedStyle(outside).display,
                spanColor: getComputedStyle(span).color,
                blockColor: getComputedStyle(block).color,
                flowText: job.root.querySelector(".webprint-flow").textContent.replace(/\s+/g, " ").trim(),
                anonCount: job.root.querySelectorAll(".webprint-anon").length,
                collected: collected.map((source) => ({
                    css: typeof source === "string" ? source : (source.css ?? ""),
                    media: typeof source === "string" ? null : (source.media ?? null),
                    url: typeof source === "string" ? null : (source.url ?? null),
                })),
            };
            job.destroy();
            info.after = {
                rootPresent: mount.contains(page),
                outsideDisplay: getComputedStyle(outside).display,
                styles: document.querySelectorAll("style[data-webprint-style]").length,
            };
            return info;
        });

        assert.equal(data.inMount, true);
        assert.ok(data.rootClass.includes("webprint-output"));
        assert.ok(data.rootClass.includes("custom-print"));
        assert.equal(data.pageWidth, 240);
        assert.equal(data.pageHeight, 160);
        assert.equal(data.outsideDisplay, "none");
        assert.equal(data.spanColor, "rgb(1, 2, 3)");
        assert.equal(data.blockColor, "rgb(4, 5, 6)");
        assert.equal(data.flowText, "Lead inline text SPAN-TEXTBLOCK-TEXT");
        assert.equal(data.anonCount, 1);
        assert.equal(data.collected.length, 1, "collectStyles must skip data-webprint and alternate styles");
        assert.equal(data.collected[0].media, "print");
        assert.equal(data.collected[0].css, ".from-dom { color: rgb(9, 9, 9); }");
        assert.equal(data.after.rootPresent, false);
        assert.equal(data.after.outsideDisplay, "block");
        assert.equal(data.after.styles, 0);
    });

    await check("paginate: container break-inside avoid moves whole and waited images stay whole", async () =>
    {
        const data = await first.page.evaluate(async () =>
        {
            const css = `
                @page { size: 220px 150px; margin: 10px; }
                body { margin: 0; font: 10px/12px sans-serif; }
                p { margin: 0; }
                .keep { break-inside: avoid; }
            `;
            const html = `
                <p style="height: 102px; margin: 0; overflow: hidden;">FILLER</p>
                <div class="keep"><p>KEEP-1</p><p>KEEP-2</p><p>KEEP-3</p></div>
            `;
            const job = await window.PQ_WEBPRINT.paginate({ content: html, css, waitForAssets: false, isolate: "none" });
            const pages = Array.from(job.root.querySelectorAll(".webprint-page"));
            const info = pages.map((pageEl) => ({
                text: (pageEl.querySelector(".webprint-flow")?.textContent ?? "").replace(/\s+/g, " ").trim(),
                keeps: pageEl.querySelectorAll(".keep").length,
                keepItems: Array.from(pageEl.querySelectorAll(".keep > p")).map((el) => el.textContent),
            }));
            job.destroy();

            const svg = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="#008000"/></svg>');
            const imageHtml = `<p style="height: 65px; margin: 0;">IMG-FILLER</p><img id="test-img" src="${svg}" width="60" height="40" style="display: block;">`;
            const imageCss = `
                @page { size: 220px 110px; margin: 10px; }
                body { margin: 0; font: 10px/12px sans-serif; }
                p { margin: 0; }
                img { display: block; }
            `;
            const waitedFonts = await window.PQ_WEBPRINT.waitForFonts(1000).then(() => true);
            const imageJob = await window.PQ_WEBPRINT.paginate({
                content: imageHtml,
                css: imageCss,
                waitForAssets: true,
                isolate: "none",
            });
            const imagePages = Array.from(imageJob.root.querySelectorAll(".webprint-page"));
            const imageInfo = imagePages.map((pageEl) => {
                const img = pageEl.querySelector("img");
                const rect = img ? img.getBoundingClientRect() : null;
                return {
                    text: (pageEl.querySelector(".webprint-flow")?.textContent ?? "").trim(),
                    images: pageEl.querySelectorAll("img").length,
                    complete: img ? img.complete : null,
                    naturalWidth: img ? img.naturalWidth : 0,
                    height: rect ? rect.height : 0,
                    flowHeight: pageEl.querySelector(".webprint-flow").getBoundingClientRect().height,
                };
            });
            imageJob.destroy();
            return { info, imageInfo, waitedFonts };
        });

        assert.equal(data.info.length, 2);
        assert.equal(data.info[0].keeps, 0);
        assert.equal(data.info[0].text, "FILLER");
        assert.equal(data.info[1].keeps, 1);
        assert.deepEqual(data.info[1].keepItems, ["KEEP-1", "KEEP-2", "KEEP-3"]);
        assert.equal(data.waitedFonts, true);
        assert.equal(data.imageInfo.length, 2);
        assert.equal(data.imageInfo[0].images, 0);
        assert.equal(data.imageInfo[0].text, "IMG-FILLER");
        assert.equal(data.imageInfo[1].images, 1);
        assert.equal(data.imageInfo[1].complete, true);
        assert.equal(data.imageInfo[1].naturalWidth, 60);
        assert.equal(data.imageInfo[1].height, 40);
        assert.ok(data.imageInfo[1].flowHeight <= 90.5);
    });
    await first.context.close();

    const second = await newPage();
    await check("pdf: CanvasPdfBuilder accepts ImageData/Blob/Image/ImageBitmap sources, metadata and mode options", async () =>
    {
        const data = await second.page.evaluate(async () =>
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
                ctx.fillRect(8, 8, width - 16, height - 16);
                ctx.fillStyle = "#000000";
                ctx.font = "14px sans-serif";
                ctx.fillText(text, 14, 30);
                return canvas;
            };
            const canvas = makeCanvas(120, 80, "#336699", "SOURCES");
            const imageData = canvas.getContext("2d").getImageData(0, 0, 120, 80);
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
            const image = new Image();
            image.src = canvas.toDataURL("image/png");
            await image.decode();
            const bitmap = await createImageBitmap(blob);

            const builder = new window.PQ_WEBPRINT.CanvasPdfBuilder({
                pageWidth: 180,
                pageHeight: 120,
                unit: "px",
                mode: "jpeg",
                quality: 0.5,
                metadata: { title: "Browser Sources", author: "Pandaqi" },
            });
            await builder.addImage(imageData, "imagedata");
            await builder.addCanvas(blob, "blob");
            await builder.addCanvas(image, "image");
            await builder.addCanvas(bitmap, "bitmap");
            await builder.addImage(imageData, "imagedata");
            const bytes = await builder.toBytes();
            const text = new TextDecoder("latin1").decode(bytes);
            const pdfBlob = await builder.toBlob();

            const rawBuilder = new window.PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 180, pageHeight: 120, unit: "px", mode: "raw" });
            await rawBuilder.addCanvas(canvas);
            const rawText = new TextDecoder("latin1").decode(await rawBuilder.toBytes());

            const losslessBuilder = new window.PQ_WEBPRINT.CanvasPdfBuilder({ pageWidth: 180, pageHeight: 120, unit: "px", mode: "lossless" });
            await losslessBuilder.addCanvas(canvas);
            const losslessText = new TextDecoder("latin1").decode(await losslessBuilder.toBytes());

            const empty = document.createElement("canvas");
            empty.width = 2;
            empty.height = 2;
            const black = await window.PQ_WEBPRINT.encodeCanvas(empty, { mode: "raw", background: 0 });
            const white = await window.PQ_WEBPRINT.encodeCanvas(empty, { mode: "raw" });

            return {
                pageCount: builder.pageCount,
                pdfPages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length,
                imageObjects: (text.match(/\/Subtype \/Image/g) ?? []).length,
                dctFilters: (text.match(/\/Filter \/DCTDecode/g) ?? []).length,
                mediaBox: /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)?.slice(1),
                title: text.includes("/Title (Browser Sources)"),
                author: text.includes("/Author (Pandaqi)"),
                bytesLength: bytes.length,
                blobType: pdfBlob.type,
                blobSize: pdfBlob.size,
                raw: {
                    filters: (rawText.match(/\/Filter /g) ?? []).length,
                    lengthMatch: rawText.includes(`/Length ${120 * 80 * 3}`),
                },
                lossless: {
                    flate: (losslessText.match(/\/Filter \/FlateDecode/g) ?? []).length,
                    predictor: losslessText.includes("/DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 120 >>"),
                },
                transparentBlack: Array.from(black.data),
                transparentWhite: Array.from(white.data),
            };
        });

        assert.equal(data.pageCount, 5);
        assert.equal(data.pdfPages, 5);
        assert.equal(data.imageObjects, 4, "alias reuse must keep one image object for four distinct sources plus one reused page");
        assert.equal(data.dctFilters, 4);
        assert.deepEqual(data.mediaBox, ["135", "90"]);
        assert.equal(data.title, true);
        assert.equal(data.author, true);
        assert.ok(data.bytesLength > 4000);
        assert.equal(data.blobType, "application/pdf");
        assert.equal(data.blobSize, data.bytesLength);
        assert.equal(data.raw.filters, 0);
        assert.equal(data.raw.lengthMatch, true);
        assert.equal(data.lossless.flate, 1);
        assert.equal(data.lossless.predictor, true);
        assert.equal(data.transparentBlack.length, 12);
        assert.equal(data.transparentBlack.every((value) => value === 0), true);
        assert.equal(data.transparentWhite.every((value) => value === 255), true);
    });
    await second.context.close();
};
