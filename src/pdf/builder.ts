/* High-level builder for PDFs whose pages are canvases or images, one full-page image per page.
 * This is the path pq-game-material needs; exposing it here keeps that library free of PDF plumbing.
 */
import { encodeCanvas, sourceToCanvas, type CanvasLike, type CanvasSource, type ImageEncodeMode } from "./canvas";
import { PdfDocument, type PdfImageHandle, type PdfMetadata, type PdfUnit, toPoints } from "./document";
import { downloadBlob } from "./download";

export type PdfCompression = "NONE" | "FAST" | "MEDIUM" | "SLOW";

export interface ImagePdfBuilderOptions
{
    /** Page size in `unit` (PDF points by default: 1/72 inch). */
    pageWidth: number;
    pageHeight: number;
    unit?: PdfUnit;
    /** Explicit encoding; when omitted it is derived from `lossless` and `compression`. */
    mode?: ImageEncodeMode;
    /** JPEG quality, 0..1. Defaults to the quality implied by `compression`. */
    quality?: number;
    /** Lossless Flate compression instead of JPEG. */
    lossless?: boolean;
    /** "NONE" stores raw pixels, "FAST"/"MEDIUM"/"SLOW" are JPEG qualities. */
    compression?: PdfCompression;
    /** 0 or undefined means no limit. */
    maxPages?: number;
    metadata?: PdfMetadata;
}

export interface ResolvedEncoding
{
    mode: ImageEncodeMode;
    quality?: number;
}

/** Maps the public compression/lossless vocabulary to an encoder choice. */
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

export class CanvasPdfBuilder
{
    readonly document: PdfDocument;
    readonly pageWidth: number;
    readonly pageHeight: number;
    readonly maxPages: number;

    private readonly encoding: ResolvedEncoding;
    private readonly aliases = new WeakMap<object, string>();
    private readonly handlesByAlias = new Map<string, PdfImageHandle>();
    private aliasCounter = 0;
    private queue: Promise<unknown> = Promise.resolve();

    constructor(options: ImagePdfBuilderOptions)
    {
        this.pageWidth = options.pageWidth;
        this.pageHeight = options.pageHeight;
        this.maxPages = Math.max(0, options.maxPages ?? 0);
        this.document = new PdfDocument(options.metadata);
        this.encoding = options.mode
            ? { mode: options.mode, quality: options.quality }
            : { ...resolveEncoding(options.lossless ?? false, options.compression), ...(options.quality !== undefined ? { quality: options.quality } : {}) };
        this.pageUnit = options.unit ?? "pt";
    }

    private readonly pageUnit: PdfUnit;

    get pageCount(): number { return this.document.pageCount; }
    get isFull(): boolean { return this.maxPages > 0 && this.document.pageCount >= this.maxPages; }

    /** Stable key for an alias: strings are used as-is, objects get an identity-based counter. */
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

    private async addCanvasTask(canvas: CanvasSource, alias?: string | object): Promise<void>
    {
        const key = this.aliasKey(alias);
        if(key)
        {
            const existing = this.handlesByAlias.get(key);
            if(existing)
            {
                this.appendPage(existing);
                return;
            }
        }

        const sourceCanvas: CanvasLike = await sourceToCanvas(canvas);
        const encoded = await encodeCanvas(sourceCanvas, { mode: this.encoding.mode, quality: this.encoding.quality });
        const handle = this.document.addImage({ ...encoded, key });
        if(key) { this.handlesByAlias.set(key, handle); }
        this.appendPage(handle);
    }

    /** Encodes one canvas/image and appends it as a full page. Calls are queued in order. */
    addCanvas(source: CanvasSource, alias?: string | object): Promise<void>
    {
        return this.enqueue(() => this.addCanvasTask(source, alias));
    }

    /** Alias of addCanvas() for callers that think in images rather than canvases. */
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

    /** Builds the PDF and triggers a browser download. Appends ".pdf" when missing. */
    async download(fileName: string): Promise<void>
    {
        const blob = await this.toBlob();
        const name = /\.pdf$/i.test(fileName) ? fileName : `${fileName}.pdf`;
        downloadBlob(blob, name);
    }

    /** Point size in points, for callers that need it. */
    getPageSizeInPoints(): { width: number; height: number }
    {
        return {
            width: toPoints(this.pageWidth, this.pageUnit),
            height: toPoints(this.pageHeight, this.pageUnit),
        };
    }
}
