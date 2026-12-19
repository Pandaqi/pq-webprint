import { encodeCanvas, sourceToCanvas, type CanvasLike, type CanvasSource, type ImageEncodeMode } from "./canvas";
import { PdfDocument, type PdfImageHandle, type PdfMetadata, type PdfUnit, toPoints } from "./core/document";
import { pdfPagePreset } from "./features/presets";
import type { PdfEncryptionOptions } from "./features/security";
import type { PaperOrientation } from "../shared/paper";
import { downloadBlob } from "../shared/download";

export type PdfCompression = "NONE" | "FAST" | "MEDIUM" | "SLOW";

export interface ImagePdfBuilderOptions
{
    pageWidth?: number;
    pageHeight?: number;
    preset?: string;
    orientation?: PaperOrientation;
    unit?: PdfUnit;
    mode?: ImageEncodeMode;
    quality?: number;
    lossless?: boolean;
    compression?: PdfCompression;
    maxPages?: number;
    metadata?: PdfMetadata;
    encryption?: PdfEncryptionOptions;
}

export interface ResolvedEncoding
{
    mode: ImageEncodeMode;
    quality?: number;
}

export const resolveEncoding = (lossless: boolean, compression?: PdfCompression): ResolvedEncoding =>
{
    if(compression === "NONE") { return { mode: "raw" }; }
    if(lossless) { return { mode: "lossless" }; }
    switch(compression)
    {
        case "FAST": return { mode: "jpeg", quality: 0.78 };
        case "SLOW": return { mode: "jpeg", quality: 0.95 };
        case "MEDIUM":
        default: return { mode: "jpeg", quality: 0.88 };
    }
};

const builderEncoding = (options: ImagePdfBuilderOptions): ResolvedEncoding =>
{
    if(options.mode) { return { mode: options.mode, quality: options.quality }; }
    const resolved = resolveEncoding(options.lossless ?? false, options.compression);
    if(options.quality === undefined) { return resolved; }
    return { mode: resolved.mode, quality: options.quality };
};

export class CanvasPdfBuilder
{
    readonly document: PdfDocument;
    readonly pageWidth: number;
    readonly pageHeight: number;
    readonly maxPages: number;

    private readonly encoding: ResolvedEncoding;
    private readonly aliases = new WeakMap<object, string>();
    private readonly handlesByAlias = new Map<string, PdfImageHandle>();
    private readonly pageUnit: PdfUnit;
    private aliasCounter = 0;
    private queue: Promise<unknown> = Promise.resolve();

    constructor(options: ImagePdfBuilderOptions)
    {
        const preset = options.preset ? pdfPagePreset(options.preset, options.orientation ?? "portrait") : null;
        const width = options.pageWidth ?? preset?.width ?? 0;
        const height = options.pageHeight ?? preset?.height ?? 0;
        if(!(width > 0) || !(height > 0))
        {
            throw new Error("CanvasPdfBuilder needs pageWidth and pageHeight, or a preset");
        }
        this.pageWidth = width;
        this.pageHeight = height;
        this.maxPages = Math.max(0, options.maxPages ?? 0);
        this.document = new PdfDocument(options.metadata, { encryption: options.encryption });
        this.encoding = builderEncoding(options);
        this.pageUnit = options.unit ?? "pt";
    }

    get pageCount(): number { return this.document.pageCount; }
    get isFull(): boolean { return this.maxPages > 0 && this.document.pageCount >= this.maxPages; }

    aliasKey(alias?: string | object): string | undefined
    {
        if(alias === undefined || alias === null) { return undefined; }
        if(typeof alias === "string") { return alias; }
        const known = this.aliases.get(alias);
        if(known) { return known; }
        const generated = `alias${this.aliasCounter++}`;
        this.aliases.set(alias, generated);
        return generated;
    }

    private enqueue(task: () => Promise<void>): Promise<void>
    {
        const run = this.queue.then(task, task);
        this.queue = run.catch(() => undefined);
        return run;
    }

    private appendPage(handle: PdfImageHandle): void
    {
        if(this.isFull) { return; }
        const page = this.document.addPage({
            width: this.pageWidth,
            height: this.pageHeight,
            unit: this.pageUnit,
        });
        page.drawImage(handle);
    }

    private appendExistingAlias(key: string): boolean
    {
        const existing = this.handlesByAlias.get(key);
        if(!existing) { return false; }
        this.appendPage(existing);
        return true;
    }

    private async addCanvasTask(canvas: CanvasSource, alias?: string | object): Promise<void>
    {
        const key = this.aliasKey(alias);
        if(key && this.appendExistingAlias(key)) { return; }
        const sourceCanvas: CanvasLike = await sourceToCanvas(canvas);
        const encoded = await encodeCanvas(sourceCanvas, { mode: this.encoding.mode, quality: this.encoding.quality });
        const handle = this.document.addImage({ ...encoded, key });
        if(key) { this.handlesByAlias.set(key, handle); }
        this.appendPage(handle);
    }

    addCanvas(source: CanvasSource, alias?: string | object): Promise<void>
    {
        return this.enqueue(() => this.addCanvasTask(source, alias));
    }

    addImage(source: CanvasSource, alias?: string | object): Promise<void>
    {
        return this.addCanvas(source, alias);
    }

    async toBytes(): Promise<Uint8Array>
    {
        await this.queue;
        return this.document.toBytes();
    }

    async toBlob(): Promise<Blob>
    {
        await this.queue;
        return this.document.toBlob();
    }

    async download(fileName: string): Promise<void>
    {
        const blob = await this.toBlob();
        const name = /\.pdf$/i.test(fileName) ? fileName : `${fileName}.pdf`;
        downloadBlob(blob, name);
    }

    getPageSizeInPoints(): { width: number; height: number }
    {
        return {
            width: toPoints(this.pageWidth, this.pageUnit),
            height: toPoints(this.pageHeight, this.pageUnit),
        };
    }
}
