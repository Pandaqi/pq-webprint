import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bytesToBase64, readImageSize } from "./image";
import type { CoverRenderFormat, CoverRenderer } from "./types";

export interface ChromeCoverRendererOptions
{
    chromePath?: string;
    timeoutMs?: number;
}

const CHROME_CANDIDATES = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

export const findChrome = (configured?: string): string =>
{
    const options = [configured, process.env.CHROME_PATH, ...CHROME_CANDIDATES].filter((item): item is string => typeof item === "string" && item.length > 0);
    for(const candidate of options)
    {
        if(existsSync(candidate)) { return candidate; }
    }
    throw new Error("Chrome not found. Set CHROME_PATH to the Chrome executable.");
};

const base64ToBytes = (text: string): Uint8Array =>
{
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for(let index = 0; index < binary.length; index++) { bytes[index] = binary.charCodeAt(index); }
    return bytes;
};

const tail = (text: string): string => text.length > 1200 ? text.slice(text.length - 1200) : text;

const runChrome = (chrome: string, args: string[], timeoutMs: number): { stdout: string; stderr: string } =>
{
    const result = spawnSync(chrome, args, { timeout: timeoutMs, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
    if(result.error) { throw new Error(`Chrome could not start: ${result.error.message}`); }
    return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

export const createChromeCoverRenderer = (options: ChromeCoverRendererOptions = {}): CoverRenderer =>
{
    return {
        async render(svg: string, width: number, height: number, format: CoverRenderFormat): Promise<Uint8Array>
        {
            const chrome = findChrome(options.chromePath);
            const timeoutMs = options.timeoutMs ?? 120000;
            const work = mkdtempSync(join(tmpdir(), "pq-webprint-cover-"));
            try
            {
                const outW = Math.max(1, Math.round(width));
                const outH = Math.max(1, Math.round(height));
                const dataUrl = `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(svg))}`;
                const background = format === "jpeg" ? "#ffffff" : "transparent";
                const page = join(work, "scene.html");
                writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><style>`
                    + `html,body{margin:0;padding:0;background:${background};overflow:hidden}`
                    + `img{display:block;width:${outW}px;height:${outH}px;border:0}</style></head>`
                    + `<body><img src="${dataUrl}"></body></html>`, "utf8");
                const pngPath = join(work, "scene.png");
                const baseArgs = ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--run-all-compositor-stages-before-draw"];
                const screenshot = runChrome(chrome, [
                    ...baseArgs,
                    `--user-data-dir=${join(work, "profile")}`,
                    `--window-size=${outW},${outH}`,
                    `--screenshot=${pngPath}`,
                    "--virtual-time-budget=3000",
                    pathToFileURL(page).href,
                ], timeoutMs);
                if(!existsSync(pngPath) || readFileSync(pngPath).length === 0)
                {
                    throw new Error(`Chrome could not render the cover: ${tail(screenshot.stderr)}`);
                }
                const png = new Uint8Array(readFileSync(pngPath));
                if(format === "png") { return png; }
                const size = readImageSize(png);
                if(size && (size.width !== outW || size.height !== outH))
                {
                    throw new Error(`Chrome rendered ${size.width}x${size.height}, expected ${outW}x${outH}`);
                }
                const mime = format === "jpeg" ? "image/jpeg" : "image/webp";
                const fill = format === "jpeg" ? "ctx.fillStyle='#ffffff';ctx.fillRect(0,0,c.width,c.height);" : "";
                const converter = join(work, "convert.html");
                writeFileSync(converter, `<!doctype html><html><head><meta charset="utf-8"></head><body><pre id="out"></pre><script>`
                    + `const img=new Image();img.onload=()=>{const c=document.createElement('canvas');c.width=${outW};c.height=${outH};`
                    + `const ctx=c.getContext('2d');${fill}ctx.drawImage(img,0,0,c.width,c.height);`
                    + `document.getElementById('out').textContent=c.toDataURL('${mime}',0.92);};`
                    + `img.src='data:image/png;base64,${bytesToBase64(png)}';</script></body></html>`, "utf8");
                const converted = runChrome(chrome, [
                    "--headless=new", "--no-sandbox", "--disable-gpu",
                    `--user-data-dir=${join(work, "profile-convert")}`,
                    `--window-size=${outW},${outH}`,
                    "--virtual-time-budget=3000",
                    "--dump-dom",
                    pathToFileURL(converter).href,
                ], timeoutMs);
                const match = new RegExp(`data:${mime.replace("/", "\\/")};base64,([A-Za-z0-9+/=]+)`).exec(converted.stdout);
                if(!match)
                {
                    throw new Error(`Chrome could not encode the cover as ${format}: ${tail(converted.stderr)}`);
                }
                return base64ToBytes(match[1]);
            }
            finally
            {
                rmSync(work, { recursive: true, force: true });
            }
        },
    };
};
