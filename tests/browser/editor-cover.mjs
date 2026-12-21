import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const runEditorCover = async (harness) =>
{
    await harness.check("editor Cover and Wrap previews render and download every wrap PDF", async () =>
    {
        const { context, page } = await harness.newPage({ editor: true });
        const data = await page.evaluate(async () =>
        {
            const waitFor = async (predicate, timeout = 8000) =>
            {
                const start = performance.now();
                while(performance.now() - start < timeout)
                {
                    const value = await predicate();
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
            const config = {
                formatVersion: 1,
                metadata: { title: "Wrap Book", author: "Tester", language: "en" },
                content: { chapters: [{ title: "One", markdown: "# One\n\nPreview body." }] },
                cover: {
                    dpi: 60, trim: "6x9in", pages: 100, blurb: "Back cover text.",
                    editions: ["front", "paperback", "special"],
                    platforms: ["kdp", "storex"],
                    assets: { painting: "assets/painting.png" },
                    front: {
                        background: "#102030",
                        layers: [
                            { type: "image", image: "painting", x: 0.5, y: 0.62, w: 0.4, h: 0.25, fit: "contain" },
                            { type: "text", text: "{{title}}", x: 0.5, y: 0.28, size: 40, fill: "#ffffff", align: "center" },
                        ],
                    },
                    back: {
                        background: "#203040",
                        layers: [{ type: "text", text: "{{blurb}}", x: 0.5, y: 0.5, size: 20, fill: "#ffffff", wrap: true, w: 0.8, h: 0.4 }],
                    },
                    spine: {
                        background: "#302010",
                        layers: [{ type: "text", text: "{{title}}", x: 0.5, y: 0.5, size: 20, fill: "#ffffff", rotate: 90, align: "center" }],
                    },
                    targets: {
                        kdp: { paperback: { spineExtra: 0.04 } },
                        storex: { special: {
                            spinePerPage: { cream: 0.0028 }, spineExtra: 0.1, bleedX: 0.2, bleedY: 0.15,
                            minPages: 20, maxPages: { cream: 900 }, spineTextMinPages: 50, papers: ["cream"], defaultPaper: "cream",
                            safe: 0.3, fileName: "storex-special-wrap", fileKey: "storex_special_wrap",
                        } },
                    },
                },
            };
            const editor = window.PQ_WEBPRINT.mountEditor({ target, config, files: { "assets/painting.png": png }, format: "cover", autoBuild: false, buildDelay: 10 });
            const shadow = editor.shadow;
            const waitImages = async () => await waitFor(() => Array.from(shadow.querySelectorAll(".preview-cover-item img")).every((image) => image.complete && image.naturalWidth > 0));
            const coverResult = await editor.build("cover");
            await waitImages();
            const coverOverlay = shadow.querySelector(".preview-overlay");
            const coverError = coverOverlay && coverOverlay.hidden === false ? coverOverlay.textContent ?? "" : "";
            const coverStatus = shadow.querySelector(".status")?.textContent ?? "";
            const coverItems = Array.from(shadow.querySelectorAll(".preview-cover-item")).map((item) => ({
                caption: item.querySelector("figcaption")?.textContent ?? "",
                src: item.querySelector("img")?.getAttribute("src")?.slice(0, 26) ?? "",
                width: item.querySelector("img")?.naturalWidth ?? 0,
            }));
            shadow.querySelector('.tab[data-format="wrap"]').click();
            const wrapResult = await editor.build("wrap");
            await waitImages();
            const wrapItems = Array.from(shadow.querySelectorAll(".preview-cover-item")).map((item) => ({
                caption: item.querySelector("figcaption")?.textContent ?? "",
                src: item.querySelector("img")?.getAttribute("src")?.slice(0, 26) ?? "",
                width: item.querySelector("img")?.naturalWidth ?? 0,
            }));
            const overlay = shadow.querySelector(".preview-overlay");
            const wrapInfo = {
                kind: wrapResult?.coverPreview?.kind,
                names: wrapResult?.coverPreview?.items.map((item) => item.name) ?? [],
                pages: wrapResult?.coverPreview?.pages,
                warnings: wrapResult?.coverPreview?.warnings ?? [],
                warningText: shadow.querySelector(".preview-cover-warnings")?.textContent ?? "",
                error: overlay && overlay.hidden === false ? overlay.textContent ?? "" : "",
                status: shadow.querySelector(".status")?.textContent ?? "",
                downloadLabel: shadow.querySelector(".actions .button-primary")?.textContent ?? "",
                selectedTab: shadow.querySelector('.tab[aria-selected="true"]')?.dataset.format ?? "",
            };
            window.__editor = editor;
            return {
                coverKind: coverResult?.coverPreview?.kind,
                coverError,
                coverStatus,
                coverItems,
                wrapItems,
                wrapInfo,
            };
        });
        assert.equal(data.coverKind, "front", `${data.coverError} ${data.coverStatus}`);
        assert.equal(data.coverItems.length, 1);
        assert.ok(data.coverItems[0].caption.startsWith("front \u00b7 360 \u00d7 540"), data.coverItems[0].caption);
        assert.ok(data.coverItems[0].src.startsWith("data:image/svg+xml;base64,"), JSON.stringify(data.coverItems));
        assert.equal(data.coverItems[0].width, 360);
        assert.equal(data.wrapInfo.kind, "wrap");
        assert.equal(data.wrapInfo.selectedTab, "wrap");
        assert.equal(data.wrapInfo.error, "", `${data.wrapInfo.error} ${data.wrapInfo.status}`);
        assert.equal(data.wrapInfo.downloadLabel, "Download Wrap");
        assert.deepEqual(data.wrapInfo.names, ["paperback \u00b7 kdp \u00b7 groundwood paper", "special \u00b7 storex \u00b7 cream paper"]);
        assert.deepEqual(data.wrapInfo.warnings, ["No cover target for kdp special; skipping it.", "No cover target for storex paperback; skipping it."]);
        assert.ok(data.wrapInfo.warningText.includes("No cover target for kdp special; skipping it."), data.wrapInfo.warningText);
        assert.ok(data.wrapInfo.warningText.includes("No cover target for storex paperback; skipping it."), data.wrapInfo.warningText);
        assert.equal(data.wrapItems.length, 2);
        assert.ok(data.wrapItems[0].caption.startsWith("paperback \u00b7 kdp \u00b7 groundwood paper"), JSON.stringify(data));
        assert.ok(data.wrapItems[1].caption.startsWith("special \u00b7 storex \u00b7 cream paper"), JSON.stringify(data));
        for(const item of data.wrapItems)
        {
            assert.ok(item.src.startsWith("data:image/svg+xml;base64,"), JSON.stringify(item));
            assert.ok(item.width > 0, JSON.stringify(item));
        }
        const downloads = [];
        page.on("download", (download) => { downloads.push(download); });
        await page.evaluate(() => { window.__editor.shadow.querySelector(".actions .button-primary").click(); });
        const deadline = Date.now() + 12000;
        while(downloads.length < 2 && Date.now() < deadline)
        {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.equal(downloads.length, 2, `expected 2 wrap PDF downloads, got ${downloads.length}`);
        const names = downloads.map((download) => download.suggestedFilename()).sort();
        assert.deepEqual(names, ["paperback-wraparound.pdf", "storex-special-wrap.pdf"]);
        const boxes = {};
        for(const download of downloads)
        {
            const file = join(harness.tempDir, download.suggestedFilename());
            await download.saveAs(file);
            const bytes = readFileSync(file);
            assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), "%PDF-1.4");
            const text = new TextDecoder("latin1").decode(bytes);
            const match = /\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/.exec(text);
            assert.ok(match, `missing MediaBox in ${download.suggestedFilename()}`);
            boxes[download.suggestedFilename()] = [Number(match[1]) / 72, Number(match[2]) / 72];
        }
        assert.ok(Math.abs(boxes["paperback-wraparound.pdf"][0] - 12.525) < 0.01, JSON.stringify(boxes));
        assert.ok(Math.abs(boxes["paperback-wraparound.pdf"][1] - 9.25) < 0.01, JSON.stringify(boxes));
        assert.ok(Math.abs(boxes["storex-special-wrap.pdf"][0] - 12.78) < 0.01, JSON.stringify(boxes));
        assert.ok(Math.abs(boxes["storex-special-wrap.pdf"][1] - 9.3) < 0.01, JSON.stringify(boxes));
        await context.close();
    });
};
