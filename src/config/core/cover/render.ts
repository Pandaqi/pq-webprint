import { bytesToBase64 } from "./image";
import type { CoverRenderFormat, CoverRenderer } from "./types";

export const svgToDataUrl = (svg: string): string =>
{
    return `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(svg))}`;
};

const mimeFor = (format: CoverRenderFormat): string =>
{
    if(format === "jpeg") { return "image/jpeg"; }
    if(format === "webp") { return "image/webp"; }
    return "image/png";
};

const loadSvgImage = (svg: string): Promise<HTMLImageElement> =>
{
    return new Promise((resolve, reject) =>
    {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Could not rasterize the cover SVG"));
        image.src = svgToDataUrl(svg);
    });
};

const blobBytes = async (blob: Blob | null): Promise<Uint8Array> =>
{
    if(!blob) { throw new Error("Could not encode the cover image"); }
    return new Uint8Array(await blob.arrayBuffer());
};

export const createBrowserCoverRenderer = (): CoverRenderer =>
{
    return {
        async render(svg: string, width: number, height: number, format: CoverRenderFormat): Promise<Uint8Array>
        {
            if(typeof document === "undefined") { throw new Error("The browser cover renderer needs a document"); }
            const image = await loadSvgImage(svg);
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(width));
            canvas.height = Math.max(1, Math.round(height));
            const context = canvas.getContext("2d");
            if(!context) { throw new Error("Could not create a 2D canvas context"); }
            if(format === "jpeg")
            {
                context.fillStyle = "#ffffff";
                context.fillRect(0, 0, canvas.width, canvas.height);
            }
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            const mime = mimeFor(format);
            const quality = format === "png" ? undefined : 0.92;
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
            return await blobBytes(blob);
        },
    };
};

export const browserCoverRenderer = createBrowserCoverRenderer();
