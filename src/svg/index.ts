import { PdfDocument, type PdfPage } from "../pdf/core/document";
import type { PdfMetadata } from "../pdf/core/types";
import { encodePng } from "../shared/codec/png-encode";
import { parseColor, type Rgb } from "./parse/values";
import { parseXml } from "./parse/xml";
import { renderScene } from "./raster/render";
import { buildScene, svgSize } from "./scene/build";
import type { Scene, SvgOptions } from "./scene/types";
import { drawScene, needsRaster, type PdfBox } from "./pdf";

export type { SvgOptions, Scene } from "./scene/types";
export type { PdfBox } from "./pdf";

export interface SvgRenderOptions extends SvgOptions
{
    strict?: boolean;
    background?: string;
    maxPixels?: number;
}

export interface SvgPngOptions extends SvgRenderOptions
{
    dpi?: number;
    width?: number;
}

export interface SvgPdfOptions extends SvgRenderOptions
{
    dpi?: number;
    metadata?: PdfMetadata;
}

export interface SvgReport
{
    width: number;
    height: number;
    issues: string[];
}

export interface SvgPng extends SvgReport
{
    bytes: Uint8Array;
}

export interface SvgPdf extends SvgPng
{
    rasterized: boolean;
}

export class SvgUnsupportedError extends Error
{
    readonly issues: string[];

    constructor(issues: string[])
    {
        super(`Unsupported SVG features: ${issues.join(", ")}`);
        this.name = "SvgUnsupportedError";
        this.issues = issues;
    }
}

const CSS_DPI = 96;
const DEFAULT_PRINT_DPI = 300;
const MAX_PIXELS = 40_000_000;

const sceneOf = (svg: string, options: SvgRenderOptions): Scene =>
{
    const scene = buildScene(svg, options);
    if(options.strict && scene.issues.length > 0) { throw new SvgUnsupportedError(scene.issues); }
    return scene;
};

const backgroundOf = (value: string | undefined): Rgb | null =>
{
    return value ? parseColor(value)?.rgb ?? null : null;
};

const rasterSize = (scene: Scene, width: number, max: number): { width: number; height: number } =>
{
    const wanted = Math.max(1, Math.round(width));
    const height = Math.max(1, Math.round(wanted * scene.height / scene.width));
    if(wanted * height > max) { throw new Error(`SVG render of ${wanted} x ${height} pixels is larger than the ${max} pixel limit`); }
    return { width: wanted, height };
};

const rasterOf = (scene: Scene, options: SvgPngOptions, dpi: number): { bytes: Uint8Array; width: number; height: number } =>
{
    const size = rasterSize(scene, options.width ?? scene.width * dpi / CSS_DPI, options.maxPixels ?? MAX_PIXELS);
    const rgba = renderScene(scene, size.width, size.height, backgroundOf(options.background));
    let opaque = true;
    for(let i = 3; i < rgba.length && opaque; i += 4) { opaque = rgba[i] === 255; }
    return { bytes: encodePng(rgba, size.width, size.height, { alpha: !opaque }), ...size };
};

export const inspectSvg = (svg: string, options: SvgOptions = {}): SvgReport =>
{
    const scene = buildScene(svg, options);
    return { width: scene.width, height: scene.height, issues: scene.issues };
};

export const readSvgSize = (svg: string): { width: number; height: number } => svgSize(parseXml(svg));

export const svgToPng = (svg: string, options: SvgPngOptions = {}): SvgPng =>
{
    const scene = sceneOf(svg, options);
    return { ...rasterOf(scene, options, options.dpi ?? CSS_DPI), issues: scene.issues };
};

const paintPage = (document: PdfDocument, page: PdfPage, scene: Scene, box: PdfBox, options: SvgPdfOptions): boolean =>
{
    const background = backgroundOf(options.background);
    if(background) { page.save().setFillColor(background).rect(box.x, box.y, box.width, box.height).fill().restore(); }
    if(!needsRaster(scene.items))
    {
        drawScene(document, page, scene, box);
        return false;
    }
    const width = box.width / 72 * (options.dpi ?? DEFAULT_PRINT_DPI);
    const image = rasterOf(scene, { ...options, width, background: undefined }, CSS_DPI);
    page.drawImage(document.addPng(image.bytes), box);
    return true;
};

export const drawSvg = (document: PdfDocument, page: PdfPage, svg: string, box: PdfBox, options: SvgPdfOptions = {}): SvgReport & { rasterized: boolean } =>
{
    const scene = sceneOf(svg, options);
    const rasterized = paintPage(document, page, scene, box, options);
    return { width: scene.width, height: scene.height, issues: scene.issues, rasterized };
};

export const svgToPdf = (svg: string, options: SvgPdfOptions = {}): SvgPdf =>
{
    const scene = sceneOf(svg, options);
    const width = scene.width * 72 / CSS_DPI;
    const height = scene.height * 72 / CSS_DPI;
    const document = new PdfDocument(options.metadata);
    const page = document.addPage({ width, height });
    const rasterized = paintPage(document, page, scene, { x: 0, y: 0, width, height }, options);
    return { bytes: document.toBytes(), width, height, issues: scene.issues, rasterized };
};
