import { encodeRgbLossless, encodeRgbRaw, readJpegSize, rgbaToRgb, type EncodedImage } from "./encode";

export type ImageEncodeMode = "jpeg" | "lossless" | "raw";
export interface CanvasEncodeOptions
{
    mode?: ImageEncodeMode;
    quality?: number;
    background?: number;
}

export type CanvasLike = HTMLCanvasElement | OffscreenCanvas;
export type CanvasSource = CanvasLike | HTMLImageElement | ImageBitmap | ImageData | Blob;

const context2d = (canvas: CanvasLike): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null =>
{
    return canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
};

export const flattenCanvasOnWhite = (canvas: CanvasLike, background = "#FFFFFF"): void =>
{
    const ctx = context2d(canvas);
    if(!ctx) { return; }
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
};

const canvasToBlob = async (canvas: CanvasLike, type: string, quality: number): Promise<Blob> =>
{
    const maybeOffscreen = canvas as OffscreenCanvas;
    if(typeof maybeOffscreen.convertToBlob === "function")
    {
        return maybeOffscreen.convertToBlob({ type, quality });
    }
    return new Promise<Blob>((resolve, reject) =>
    {
        (canvas as HTMLCanvasElement).toBlob((blob) =>
        {
            if(blob) { resolve(blob); return; }
            reject(new Error(`Could not encode canvas as ${type}`));
        }, type, quality);
    });
};

const blobToBytes = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

export const encodeCanvasToJpeg = async (canvas: CanvasLike, quality = 0.88, background = "#FFFFFF"): Promise<EncodedImage> =>
{
    const width = canvas.width;
    const height = canvas.height;
    if(!(width > 0) || !(height > 0)) { throw new Error("Cannot encode an empty canvas"); }
    flattenCanvasOnWhite(canvas, background);
    const blob = await canvasToBlob(canvas, "image/jpeg", quality);
    const data = await blobToBytes(blob);
    const size = readJpegSize(data);
    return { width: size.width, height: size.height, format: "jpeg", data };
};

export const encodeCanvas = async (canvas: CanvasLike, options: CanvasEncodeOptions = {}): Promise<EncodedImage> =>
{
    const mode = options.mode ?? "jpeg";
    const width = canvas.width;
    const height = canvas.height;
    if(!(width > 0) || !(height > 0)) { throw new Error("Cannot encode an empty canvas"); }
    if(mode === "jpeg")
    {
        const background = options.background !== undefined ? `rgb(${options.background},${options.background},${options.background})` : "#FFFFFF";
        return encodeCanvasToJpeg(canvas, options.quality ?? 0.88, background);
    }
    const ctx = context2d(canvas);
    if(!ctx) { throw new Error("Canvas has no 2D context to read pixels from"); }
    const image = ctx.getImageData(0, 0, width, height);
    const background = options.background ?? 255;
    if(mode === "raw") { return encodeRgbRaw(rgbaToRgb(image.data, width, height, background), width, height); }
    return encodeRgbLossless(rgbaToRgb(image.data, width, height, background), width, height);
};

const makeCanvas = (width: number, height: number): HTMLCanvasElement =>
{
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
};

const makeCanvasWithContext = (
    width: number,
    height: number,
    message: string,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } =>
{
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if(!ctx) { throw new Error(message); }
    return { canvas, ctx };
};

const drawBitmapToCanvas = (
    bitmap: CanvasImageSource,
    width: number,
    height: number,
    message: string,
): HTMLCanvasElement =>
{
    const prepared = makeCanvasWithContext(width, height, message);
    prepared.ctx.fillStyle = "#FFFFFF";
    prepared.ctx.fillRect(0, 0, prepared.canvas.width, prepared.canvas.height);
    prepared.ctx.drawImage(bitmap, 0, 0);
    return prepared.canvas;
};

const waitForImage = (image: HTMLImageElement): Promise<void> =>
{
    if(image.complete && image.naturalWidth > 0) { return Promise.resolve(); }
    return new Promise<void>((resolve, reject) =>
    {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => reject(new Error("Could not load image for PDF export")), { once: true });
    });
};

export const sourceToCanvas = async (source: CanvasSource): Promise<CanvasLike> =>
{
    if(typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) { return source; }
    if(typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) { return source; }

    if(typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement)
    {
        await waitForImage(source);
        return drawBitmapToCanvas(source, source.naturalWidth, source.naturalHeight, "Could not create a 2D canvas for the image");
    }

    if(typeof ImageData !== "undefined" && source instanceof ImageData)
    {
        const prepared = makeCanvasWithContext(source.width, source.height, "Could not create a 2D canvas for the ImageData");
        prepared.ctx.putImageData(source, 0, 0);
        return prepared.canvas;
    }

    if(typeof Blob !== "undefined" && source instanceof Blob)
    {
        const bitmap = await createImageBitmap(source);
        try
        {
            return drawBitmapToCanvas(bitmap, bitmap.width, bitmap.height, "Could not create a 2D canvas for the blob");
        }
        finally
        {
            bitmap.close();
        }
    }

    const bitmap = source as ImageBitmap;
    return drawBitmapToCanvas(bitmap, bitmap.width, bitmap.height, "Could not create a 2D canvas for the bitmap");
};
