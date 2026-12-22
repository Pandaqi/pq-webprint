import { PdfDocument } from "../../../pdf/core/document";
import { coverDpi, parseTrim, targetTable, wrapDetails, wrapFileName } from "./geometry";
import { compileFrontScene, compileWrapScene, coverBlock, trimOf, type CompileSceneOptions } from "./scene";
import { asRecord, boolField, numField, readField, strField } from "./template";
import type { CoverBuildFile, CoverConfig, CoverRenderer, CoverScene, WrapDetails, WrapSceneResult } from "./types";

export interface CoverBuildResult
{
    front: CoverBuildFile[];
    wraps: WrapSceneResult[];
    scenes: CoverScene[];
    warnings: string[];
}

export interface CoverBuildOptions extends CompileSceneOptions
{
    renderer: CoverRenderer;
    editions?: string[];
    platforms?: string[];
    paper?: string;
    lossless?: boolean;
    webSize?: number;
}

const pngToPdf = (pngBytes: Uint8Array, widthIn: number, heightIn: number, title?: string): Uint8Array =>
{
    const document = new PdfDocument(title ? { title } : {});
    const handle = document.addPng(pngBytes);
    const page = document.addPage({ width: widthIn, height: heightIn, unit: "in" });
    page.drawImage(handle);
    return document.toBytes();
};

const stringList = (value: object | string | number | boolean | undefined): string[] =>
{
    if(!Array.isArray(value)) { return []; }
    return value.filter((item) => typeof item === "string") as string[];
};

export const coverEditions = (cover: CoverConfig, override?: string[]): string[] =>
{
    if(override && override.length > 0) { return override; }
    const configured = stringList(readField(cover, "editions"));
    return configured.length > 0 ? configured : ["front"];
};

export const coverPlatforms = (cover: CoverConfig, override?: string[]): string[] =>
{
    if(override && override.length > 0) { return override; }
    const configured = stringList(readField(cover, "platforms"));
    return configured.length > 0 ? configured : ["kdp"];
};

export const buildCoverFront = async (options: {
    scene: CoverScene;
    renderer: CoverRenderer;
    lossless: boolean;
    webSize?: number;
    title?: string;
    dpi: number;
}): Promise<CoverBuildFile[]> =>
{
    const { scene, renderer } = options;
    const jpg = await renderer.render(scene.svg, scene.width, scene.height, "jpeg");
    const webWidth = options.webSize ?? 900;
    const webHeight = Math.max(1, Math.round(scene.height * webWidth / scene.width));
    const webp = await renderer.render(scene.svg, webWidth, webHeight, "webp");
    const files: CoverBuildFile[] = [
        { name: "cover.jpg", bytes: jpg },
        { name: "cover.webp", bytes: webp },
    ];
    if(options.lossless)
    {
        const png = await renderer.render(scene.svg, scene.width, scene.height, "png");
        files.push({ name: "cover.png", bytes: png });
        files.push({ name: "cover.pdf", bytes: pngToPdf(png, scene.width / options.dpi, scene.height / options.dpi, options.title) });
    }
    return files;
};

export const buildCoverWraps = async (options: CoverBuildOptions): Promise<{ wraps: WrapSceneResult[]; scenes: CoverScene[]; warnings: string[] }> =>
{
    const cover: CoverConfig = coverBlock(options.config, options.cover);
    const editions = coverEditions(cover, options.editions).filter((item) => item !== "front");
    const platforms = coverPlatforms(cover, options.platforms);
    const lossless = options.lossless ?? boolField(cover, ["lossless"], false);
    const pages = options.pages ?? numField(cover, ["pages"], 0);
    const warnings: string[] = [];
    const wraps: WrapSceneResult[] = [];
    const scenes: CoverScene[] = [];
    if(editions.length === 0) { return { wraps, scenes, warnings }; }
    if(!(pages > 0)) { throw new Error("A wraparound needs a page count. Build the interior PDF first or set cover.pages."); }
    const trim = trimOf(options.config, cover);
    for(const platform of platforms)
    {
        for(const edition of editions)
        {
            const table = targetTable(cover, platform, edition);
            if(!table)
            {
                warnings.push(`No cover target for ${platform} ${edition}; skipping it.`);
                continue;
            }
            const details: WrapDetails = wrapDetails({
                platform, edition, pages, trim, paper: options.paper, cover,
                config: options.config, locale: options.locale,
            });
            const scene = await compileWrapScene({ ...options, cover, platform, edition, paper: options.paper, pages });
            const safety = scene.safety ?? { warnings: [], errors: [] };
            details.warnings.push(...safety.warnings);
            details.errors.push(...safety.errors);
            for(const warning of details.warnings) { warnings.push(`${edition}: ${warning}`); }
            if(details.errors.length > 0)
            {
                throw new Error(`Cover safe-area check failed for ${platform} ${edition}: ${details.errors.join("; ")}`);
            }
            scenes.push(scene);
            const png = await options.renderer.render(scene.svg, scene.width, scene.height, "png");
            const files: CoverBuildFile[] = [
                { name: wrapFileName(platform, edition, "pdf", table), bytes: pngToPdf(png, details.widthIn, details.heightIn) },
            ];
            if(lossless) { files.push({ name: wrapFileName(platform, edition, "png", table), bytes: png }); }
            wraps.push({ platform, edition, details, files });
        }
    }
    return { wraps, scenes, warnings };
};

export const buildCoverFiles = async (options: CoverBuildOptions): Promise<CoverBuildResult> =>
{
    const cover: CoverConfig = coverBlock(options.config, options.cover);
    const lossless = options.lossless ?? boolField(cover, ["lossless"], false);
    const dpi = coverDpi(cover);
    const title = strField(asRecord(readField(options.config, "metadata")) ?? {}, ["title"], "");
    const frontScene = await compileFrontScene({ ...options, cover });
    const front = await buildCoverFront({ scene: frontScene, renderer: options.renderer, lossless, webSize: options.webSize, title, dpi });
    const wrapsResult = await buildCoverWraps({ ...options, cover, lossless });
    return { front, wraps: wrapsResult.wraps, scenes: [frontScene, ...wrapsResult.scenes], warnings: wrapsResult.warnings };
};

export { compileFrontScene, compileWrapScene, parseTrim, trimOf, wrapDetails };
export type { CompileSceneOptions };
export type * from "./types";
export { renderTemplate, buildCoverContext } from "./template";
export { createBrowserCoverRenderer, browserCoverRenderer, svgToDataUrl } from "./render";
