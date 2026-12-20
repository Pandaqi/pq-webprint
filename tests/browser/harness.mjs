import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

export const LATIN = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ";

export const createHarness = async () =>
{
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const bundlePath = join(root, "dist", "pq-webprint.global.js");
    const editorBundlePath = join(root, "dist", "pq-webprint.editor.global.js");
    assert.ok(existsSync(bundlePath), "dist/pq-webprint.global.js is missing; run `bun run build` first");
    assert.ok(existsSync(editorBundlePath), "dist/pq-webprint.editor.global.js is missing; run `bun run build` first");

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

    const newPage = async ({ editor = false } = {}) =>
    {
        const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
        const page = await context.newPage();
        page.on("pageerror", (error) => console.log("      [pageerror]", error.message));
        await page.setContent("<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>");
        await page.addScriptTag({ path: editor ? editorBundlePath : bundlePath });
        return { context, page };
    };

    const finish = async () =>
    {
        await browser.close();
        rmSync(tempDir, { recursive: true, force: true });
        const failed = results.filter((entry) => !entry.ok);
        console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
        if(failed.length > 0) { process.exitCode = 1; }
    };

    return { check, newPage, tempDir, finish };
};
