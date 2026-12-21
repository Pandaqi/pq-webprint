import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCoverWraps, compileFrontScene } from "../../src/config/core/cover/book";
import { loadPrintConfigFromFiles } from "../../src/config/node";
import type { CoverRenderer } from "../../src/config/core/cover/types";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const fixtureDir = join(root, "fixtures", "cover");
const configPath = join(fixtureDir, "parity.printconfig");
const probePath = join(root, "fixtures", "cover", "probe.py");
const tinyPng = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));

const normalizeSvg = (svg: string): string => svg.replace(/(\d+)\.0+(?![0-9])/g, "$1").replace(/>\s+</g, "><").trim();

const probe = (): Record<string, object> =>
{
    const env = { ...process.env, PYTHONPATH: join(root, "python") };
    const result = spawnSync(process.env.PYTHON ?? "python", [probePath, fixtureDir], { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if(result.status !== 0)
    {
        throw new Error(`Python cover parity probe failed (${result.status}): ${result.stderr || result.stdout}`);
    }
    return JSON.parse(result.stdout) as Record<string, object>;
};

const loadBytes = async (ref: string): Promise<Uint8Array> =>
{
    if(ref.startsWith("file:")) { return new Uint8Array(readFileSync(fileURLToPath(ref))); }
    return new Uint8Array(readFileSync(join(fixtureDir, ref)));
};

const mediaBox = (bytes: Uint8Array): { widthIn: number; heightIn: number } =>
{
    const text = new TextDecoder("latin1").decode(bytes);
    const match = /\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/.exec(text);
    if(!match) { throw new Error("Wrap PDF has no MediaBox"); }
    return { widthIn: Number(match[1]) / 72, heightIn: Number(match[2]) / 72 };
};

const renderer: CoverRenderer = {
    render: async (): Promise<Uint8Array> => tinyPng,
};

describe("cover parity fixture", () => {
    test("TypeScript and Python compile the same front and wrap SVGs and wrap PDF boxes", async () => {
        const config = await loadPrintConfigFromFiles(configPath, { baseDir: fixtureDir });
        const front = await compileFrontScene({ config, locale: "en", loadBytes });
        const built = await buildCoverWraps({ config, locale: "en", loadBytes, renderer });
        const python = probe();
        const pyFront = python.front as { svg: string; width: number; height: number };
        expect(front.width).toBe(pyFront.width);
        expect(front.height).toBe(pyFront.height);
        expect(normalizeSvg(front.svg)).toBe(normalizeSvg(pyFront.svg));
        const pyWraps = python.wraps as Record<string, unknown>[];
        expect(built.wraps.length).toBe(pyWraps.length);
        expect(built.wraps.length).toBe(4);
        expect(built.scenes.filter((scene) => scene.kind === "wrap").length).toBe(4);
        const names = built.wraps.map((wrap) => wrap.files[0].name);
        expect(names).toEqual(["kdp-paperback-wrap.pdf", "hardcover-wraparound.pdf", "paperback-wraparound-d2d.pdf", "store-proof-special.pdf"]);
        for(let index = 0; index < built.wraps.length; index++)
        {
            const wrap = built.wraps[index];
            const expected = pyWraps[index];
            const scene = built.scenes.find((item) => item.kind === "wrap" && item.platform === wrap.platform && item.edition === wrap.edition);
            if(!scene) { throw new Error(`Missing wrap scene for ${wrap.platform} ${wrap.edition}`); }
            expect(wrap.platform).toBe(expected.platform as string);
            expect(wrap.edition).toBe(expected.edition as string);
            expect(wrap.details.paper).toBe(expected.paper as string);
            expect(wrap.details.spineIn).toBeCloseTo(expected.spineIn as number, 4);
            expect(wrap.details.widthIn).toBeCloseTo(expected.widthIn as number, 4);
            expect(wrap.details.heightIn).toBeCloseTo(expected.heightIn as number, 4);
            expect(wrap.details.bleedXIn).toBeCloseTo(expected.bleedXIn as number, 4);
            expect(wrap.details.bleedYIn).toBeCloseTo(expected.bleedYIn as number, 4);
            expect(wrap.details.panelWidthIn).toBeCloseTo(expected.panelWidthIn as number, 4);
            expect(wrap.details.panelHeightIn).toBeCloseTo(expected.panelHeightIn as number, 4);
            expect(wrap.details.warnings).toEqual(expected.warnings as string[]);
            expect(scene.width).toBe(expected.width as number);
            expect(scene.height).toBe(expected.height as number);
            expect(expected.pdfName).toBe(wrap.files[0].name);
            expect(normalizeSvg(scene.svg)).toBe(normalizeSvg(expected.svg as string));
            const box = mediaBox(wrap.files[0].bytes);
            expect(box.widthIn).toBeCloseTo(expected.pdfWidthIn as number, 3);
            expect(box.heightIn).toBeCloseTo(expected.pdfHeightIn as number, 3);
            expect(box.widthIn).toBeCloseTo(wrap.details.widthIn, 3);
            expect(box.heightIn).toBeCloseTo(wrap.details.heightIn, 3);
        }
    });
});
