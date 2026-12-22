import { downloadBlob } from "../../shared/download";
import { toPoints } from "../../shared/units";
import { zlibCompress } from "../../shared/codec/deflate";
import { applyPngUpFilter, rgbaToRgb } from "../encode";
import { decodePng, type DecodedPng } from "../../shared/codec/png-decode";
import { resolveStandardFontName } from "../draw/standard-fonts";
import { parseTrueTypeFont } from "../../shared/font/ttf";
import { measurePdfText, type PdfTextOptions } from "../draw/text";
import { pdfPagePreset } from "../features/presets";
import type { PdfEncryptionOptions } from "../features/security";
import type { PdfFontHandle, PdfFontInput } from "../draw/font-types";
import { PdfPage } from "./page";
import { serializePdfDocument } from "./writer";
import type {
    PdfAttachment, PdfDocumentOptions, PdfImageHandle, PdfImageInput, PdfJavaScript, PdfMetadata,
    PdfOutlineEntry, PdfPageOptions, PdfTemplateHandle,
} from "./types";

export type * from "./types";
export { PdfPage } from "./page";
export type { PagePlacement } from "./page";
export type { PdfFontHandle, PdfFontInput } from "../draw/font-types";
export { UNIT_TO_POINTS, toPoints } from "../../shared/units";
export { pdfPagePreset } from "../features/presets";

const applyPngUpFilterGray = (gray: Uint8Array, width: number, height: number): Uint8Array =>
{
    const out = new Uint8Array((width + 1) * height);
    for(let y = 0; y < height; y++)
    {
        const rowIn = y * width;
        const rowOut = y * (width + 1);
        out[rowOut] = 2;
        if(y === 0)
        {
            out.set(gray.subarray(rowIn, rowIn + width), rowOut + 1);
            continue;
        }
        const prev = rowIn - width;
        for(let x = 0; x < width; x++)
        {
            out[rowOut + 1 + x] = (gray[rowIn + x] - gray[prev + x]) & 0xff;
        }
    }
    return out;
};

export class PdfDocument
{
    readonly metadata: PdfMetadata;
    readonly pages: PdfPage[] = [];
    readonly outlines: PdfOutlineEntry[] = [];
    readonly attachments: PdfAttachment[] = [];
    readonly scripts: PdfJavaScript[] = [];
    readonly fonts: PdfFontHandle[] = [];
    readonly options: PdfDocumentOptions;

    private readonly images: PdfImageHandle[] = [];
    private readonly imagesByKey = new Map<string, PdfImageHandle>();
    private readonly fontsByStandard = new Map<string, PdfFontHandle>();
    private readonly fontsByKey = new Map<string, PdfFontHandle>();
    private nextImageID = 1;
    private nextFontID = 1;

    constructor(metadata: PdfMetadata = {}, options: PdfDocumentOptions = {})
    {
        this.metadata = metadata;
        this.options = options;
    }

    get pageCount(): number { return this.pages.length; }

    addPage(options: PdfPageOptions): PdfPage
    {
        const resolved = this.resolvePageSize(options);
        if(!(resolved.width > 0) || !(resolved.height > 0))
        {
            throw new Error(`Invalid PDF page size: ${resolved.width} x ${resolved.height}`);
        }
        const page = new PdfPage(resolved.width, resolved.height, this);
        this.pages.push(page);
        return page;
    }

    private resolvePageSize(options: PdfPageOptions): { width: number; height: number }
    {
        if(options.preset)
        {
            const preset = pdfPagePreset(options.preset, options.orientation ?? "portrait");
            return { width: preset.width, height: preset.height };
        }
        if(options.width === undefined || options.height === undefined)
        {
            throw new Error("addPage() needs width and height, or a preset");
        }
        return { width: toPoints(options.width, options.unit ?? "pt"), height: toPoints(options.height, options.unit ?? "pt") };
    }

    addImage(input: PdfImageInput): PdfImageHandle
    {
        const existing = input.key ? this.imagesByKey.get(input.key) : undefined;
        if(existing) { return existing; }
        if(!(input.width > 0) || !(input.height > 0))
        {
            throw new Error(`Invalid PDF image size: ${input.width} x ${input.height}`);
        }
        const handle: PdfImageHandle = {
            id: this.nextImageID++,
            width: Math.round(input.width),
            height: Math.round(input.height),
            key: input.key,
            format: input.format,
            data: input.data,
            decodeParms: input.decodeParms,
            colorSpace: input.colorSpace ?? "DeviceRGB",
            softMask: input.softMask,
        };
        this.images.push(handle);
        if(input.key) { this.imagesByKey.set(input.key, handle); }
        return handle;
    }

    addImagePage(image: PdfImageInput, page: PdfPageOptions): PdfPage
    {
        const handle = this.addImage(image);
        const created = this.addPage(page);
        created.drawImage(handle);
        return created;
    }

    addPng(pngBytes: Uint8Array, options: { key?: string; alpha?: boolean } = {}): PdfImageHandle
    {
        return this.addDecodedPng(decodePng(pngBytes), options);
    }

    async addPngAsync(pngBytes: Uint8Array, options: { key?: string; alpha?: boolean } = {}): Promise<PdfImageHandle>
    {
        try
        {
            return this.addPng(pngBytes, options);
        }
        catch(error)
        {
            if(typeof createImageBitmap !== "function" || typeof document === "undefined") { throw error; }
        }
        const bitmap = await createImageBitmap(new Blob([pngBytes as BlobPart], { type: "image/png" }));
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        const width = bitmap.width;
        const height = bitmap.height;
        if(ctx) { ctx.drawImage(bitmap, 0, 0); }
        bitmap.close();
        if(!ctx) { throw new Error("Could not decode PNG: no 2D canvas context"); }
        const image = ctx.getImageData(0, 0, width, height);
        const rgba = new Uint8Array(image.data.length);
        rgba.set(image.data);
        return this.addDecodedPng({
            width, height, rgba,
            hasAlpha: true, bitDepth: 8, colorType: 6, interlace: 0,
        }, options);
    }

    private addDecodedPng(decoded: DecodedPng, options: { key?: string; alpha?: boolean }): PdfImageHandle
    {
        const { width, height, rgba } = decoded;
        const keepAlpha = options.alpha !== false && decoded.hasAlpha;
        const rgb = new Uint8Array(width * height * 3);
        const alpha = keepAlpha ? new Uint8Array(width * height) : null;
        for(let i = 0, dst = 0; i < rgba.length; i += 4, dst += 3)
        {
            if(keepAlpha && alpha)
            {
                rgb[dst] = rgba[i];
                rgb[dst + 1] = rgba[i + 1];
                rgb[dst + 2] = rgba[i + 2];
                alpha[i >> 2] = rgba[i + 3];
                continue;
            }
            const flat = rgba[i + 3] === 255 ? rgba : rgbaToRgb(rgba.subarray(i, i + 4), 1, 1, 255);
            rgb[dst] = flat[0];
            rgb[dst + 1] = flat[1];
            rgb[dst + 2] = flat[2];
        }
        const rgbData = zlibCompress(applyPngUpFilter(rgb, width, height));
        const softMask = alpha ? {
            width,
            height,
            format: "flate" as const,
            data: zlibCompress(applyPngUpFilterGray(alpha, width, height)),
            decodeParms: `/Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns ${width}`,
        } : undefined;
        return this.addImage({
            width,
            height,
            format: "flate",
            data: rgbData,
            decodeParms: `/Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width}`,
            key: options.key,
            softMask,
        });
    }

    resolveFont(input?: PdfFontInput): PdfFontHandle
    {
        if(input && typeof input === "object") { return input; }
        const raw = typeof input === "string" ? input : "Helvetica";
        const canonical = resolveStandardFontName(raw);
        if(!canonical) { throw new Error(`Unknown standard font: ${raw}`); }
        const existing = this.fontsByStandard.get(canonical);
        if(existing) { return existing; }
        const handle: PdfFontHandle = {
            id: this.nextFontID++,
            kind: "standard",
            baseName: canonical,
            standardName: canonical,
            usedGlyphs: new Map(),
        };
        this.fontsByStandard.set(canonical, handle);
        this.fonts.push(handle);
        return handle;
    }

    addFont(fontBytes: Uint8Array, options: { name?: string; key?: string } = {}): PdfFontHandle
    {
        const existing = options.key ? this.fontsByKey.get(options.key) : undefined;
        if(existing) { return existing; }
        const parsed = parseTrueTypeFont(fontBytes, options.name ?? "PQFont");
        const id = this.nextFontID++;
        const handle: PdfFontHandle = {
            id,
            kind: "truetype",
            baseName: options.name ?? parsed.postScriptName,
            trueType: parsed,
            usedGlyphs: new Map(),
            embeddedName: `PQFont${id}`,
        };
        this.fonts.push(handle);
        if(options.key) { this.fontsByKey.set(options.key, handle); }
        return handle;
    }

    measureText(text: string, options: PdfTextOptions = {}): number
    {
        return measurePdfText(text, this.resolveFont(options.font), options);
    }

    addOutline(entry: PdfOutlineEntry): this
    {
        if(entry.pageIndex < 0 || !Number.isInteger(entry.pageIndex))
        {
            throw new Error(`Invalid outline page index: ${entry.pageIndex}`);
        }
        this.outlines.push({ ...entry, level: Math.max(0, Math.floor(entry.level ?? 0)) });
        return this;
    }

    addTemplate(page: PdfPage): PdfTemplateHandle
    {
        return { width: page.width, height: page.height, page };
    }

    attachFile(fileName: string, data: Uint8Array | string, options: Omit<PdfAttachment, "fileName" | "data"> = {}): this
    {
        if(!fileName.trim()) { throw new Error("Attachment needs a file name"); }
        const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
        this.attachments.push({ ...options, fileName, data: bytes });
        return this;
    }

    addJavaScript(name: string, script: string, options: { autoRun?: boolean } = {}): this
    {
        this.scripts.push({ name, script, autoRun: options.autoRun });
        return this;
    }

    setEncryption(options: PdfEncryptionOptions | undefined): this
    {
        this.options.encryption = options;
        return this;
    }

    toBlob(): Blob
    {
        return new Blob([this.toBytes() as BlobPart], { type: "application/pdf" });
    }

    toBytes(): Uint8Array
    {
        return serializePdfDocument(this);
    }

    async download(fileName: string): Promise<void>
    {
        const name = /\.pdf$/i.test(fileName) ? fileName : `${fileName}.pdf`;
        downloadBlob(this.toBlob(), name);
    }
}
