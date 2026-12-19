/* Pure image encoding: pixel buffers in, PDF-ready streams out. No DOM, so it runs in Bun/Node too. */
import { deflateZlib } from "./compress";

export type EncodedImageFormat = "jpeg" | "raw" | "flate";

export interface EncodedImage
{
    width: number;
    height: number;
    format: EncodedImageFormat;
    data: Uint8Array;
    /** PDF /DecodeParms body without the surrounding << >>, for predictor-compressed streams. */
    decodeParms?: string;
}

/** Drops the alpha channel, compositing transparent pixels onto a solid background (default white). */
export const rgbaToRgb = (rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, background = 255): Uint8Array =>
{
    const pixels = width * height;
    const out = new Uint8Array(pixels * 3);
    let src = 0;
    let dst = 0;
    for(let i = 0; i < pixels; i++)
    {
        const r = rgba[src];
        const g = rgba[src + 1];
        const b = rgba[src + 2];
        const a = rgba[src + 3];
        src += 4;
        if(a === 255)
        {
            out[dst++] = r;
            out[dst++] = g;
            out[dst++] = b;
        }
        else if(a === 0)
        {
            out[dst++] = background;
            out[dst++] = background;
            out[dst++] = background;
        }
        else
        {
            const inverse = (255 - a) * background + 127;
            out[dst++] = ((r * a + inverse) / 255) | 0;
            out[dst++] = ((g * a + inverse) / 255) | 0;
            out[dst++] = ((b * a + inverse) / 255) | 0;
        }
    }
    return out;
};

/**
 * Applies the PNG "Up" filter to every row and prefixes each row with filter type 2.
 * That is PDF Predictor 15: the Deflate stream is much smaller for the flat areas that make up
 * printed cards and boards, and decoders undo it before painting.
 */
export const applyPngUpFilter = (rgb: Uint8Array, width: number, height: number): Uint8Array =>
{
    const rowBytes = width * 3;
    const out = new Uint8Array((rowBytes + 1) * height);
    for(let y = 0; y < height; y++)
    {
        const rowIn = y * rowBytes;
        const rowOut = y * (rowBytes + 1);
        out[rowOut] = 2; // Up
        if(y === 0)
        {
            out.set(rgb.subarray(rowIn, rowIn + rowBytes), rowOut + 1);
            continue;
        }
        const prevIn = rowIn - rowBytes;
        for(let i = 0; i < rowBytes; i++)
        {
            out[rowOut + 1 + i] = (rgb[rowIn + i] - rgb[prevIn + i]) & 0xff;
        }
    }
    return out;
};

export const encodeRgbRaw = (rgb: Uint8Array, width: number, height: number): EncodedImage =>
{
    return { width, height, format: "raw", data: rgb };
};

export const encodeRgbLossless = async (rgb: Uint8Array, width: number, height: number): Promise<EncodedImage> =>
{
    const filtered = applyPngUpFilter(rgb, width, height);
    const data = await deflateZlib(filtered);
    return {
        width,
        height,
        format: "flate",
        data,
        decodeParms: `/Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width}`,
    };
};

export const encodeRgbaToImage = async (
    rgba: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
    mode: "raw" | "lossless",
    background = 255,
): Promise<EncodedImage> =>
{
    const rgb = rgbaToRgb(rgba, width, height, background);
    return mode === "raw" ? encodeRgbRaw(rgb, width, height) : encodeRgbLossless(rgb, width, height);
};

/** Reads width and height from a JPEG's Start-Of-Frame marker, without decoding the pixels. */
export const readJpegSize = (bytes: Uint8Array): { width: number; height: number } =>
{
    if(bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
    {
        throw new Error("Not a JPEG image (missing SOI marker)");
    }

    let offset = 2;
    while(offset + 3 < bytes.length)
    {
        if(bytes[offset] !== 0xff)
        {
            offset++;
            continue;
        }
        const marker = bytes[offset + 1];
        offset += 2;
        if(marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { continue; }
        if(marker === 0xda || marker === 0xd9) { break; }
        if(offset + 1 >= bytes.length) { break; }
        const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
        const isStartOfFrame =
            (marker >= 0xc0 && marker <= 0xc3) ||
            (marker >= 0xc5 && marker <= 0xc7) ||
            (marker >= 0xc9 && marker <= 0xcb) ||
            (marker >= 0xcd && marker <= 0xcf);
        if(isStartOfFrame)
        {
            if(offset + 6 >= bytes.length) { break; }
            const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
            const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
            if(width > 0 && height > 0) { return { width, height }; }
            break;
        }
        offset += segmentLength;
    }
    throw new Error("JPEG has no Start-Of-Frame marker");
};
