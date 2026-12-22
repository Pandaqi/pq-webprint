import { concatBytes, encodeAscii } from "../bytes";
import { crc32 } from "../zip";
import { zlibCompress } from "./deflate";

export const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export interface PngEncodeOptions
{
    alpha?: boolean;
    background?: number;
}

const writeU32 = (target: Uint8Array, offset: number, value: number): void =>
{
    target[offset] = (value >>> 24) & 0xff;
    target[offset + 1] = (value >>> 16) & 0xff;
    target[offset + 2] = (value >>> 8) & 0xff;
    target[offset + 3] = value & 0xff;
};

const pngChunk = (type: string, data: Uint8Array): Uint8Array =>
{
    const typeBytes = encodeAscii(type);
    const body = concatBytes([typeBytes, data]);
    const chunk = new Uint8Array(12 + data.length);
    writeU32(chunk, 0, data.length);
    chunk.set(body, 4);
    writeU32(chunk, 8 + data.length, crc32(body));
    return chunk;
};

const flattenPixel = (source: Uint8Array, index: number, background: number): [number, number, number] =>
{
    const alpha = source[index + 3];
    const mix = (value: number): number =>
    {
        if(alpha === 255) { return value; }
        if(alpha === 0) { return background; }
        return ((value * alpha + (255 - alpha) * background + 127) / 255) | 0;
    };
    return [mix(source[index]), mix(source[index + 1]), mix(source[index + 2])];
};

const filterUp = (rows: Uint8Array, stride: number, height: number): void =>
{
    for(let y = height - 1; y > 0; y--)
    {
        rows[y * stride] = 2;
        for(let x = 1; x < stride; x++) { rows[y * stride + x] -= rows[(y - 1) * stride + x]; }
    }
};

const pngPixels = (source: Uint8Array, width: number, height: number, options: PngEncodeOptions): {
    colorType: number;
    rows: Uint8Array;
} =>
{
    const pixels = width * height;
    const sourceHasAlpha = source.length >= pixels * 4;
    const keepAlpha = sourceHasAlpha && options.alpha !== false;
    const channels = keepAlpha ? 4 : 3;
    const background = options.background ?? 255;
    const rows = new Uint8Array((width * channels + 1) * height);
    let out = 0;
    for(let y = 0; y < height; y++)
    {
        rows[out++] = 0;
        for(let x = 0; x < width; x++)
        {
            const pixel = y * width + x;
            if(!sourceHasAlpha)
            {
                const index = pixel * 3;
                rows[out++] = source[index];
                rows[out++] = source[index + 1];
                rows[out++] = source[index + 2];
                continue;
            }
            const index = pixel * 4;
            if(keepAlpha)
            {
                rows[out++] = source[index];
                rows[out++] = source[index + 1];
                rows[out++] = source[index + 2];
                rows[out++] = source[index + 3];
                continue;
            }
            const rgb = flattenPixel(source, index, background);
            rows[out++] = rgb[0];
            rows[out++] = rgb[1];
            rows[out++] = rgb[2];
        }
    }
    filterUp(rows, width * channels + 1, height);
    return { colorType: keepAlpha ? 6 : 2, rows };
};

export const encodePng = (
    pixels: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    options: PngEncodeOptions = {},
): Uint8Array =>
{
    if(!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    {
        throw new Error(`Invalid PNG size: ${width} x ${height}`);
    }
    const source = pixels instanceof Uint8Array ? pixels : new Uint8Array(pixels);
    if(source.length < width * height * 3) { throw new Error("PNG pixel data is too short"); }
    const { colorType, rows } = pngPixels(source, width, height, options);
    const ihdr = new Uint8Array(13);
    writeU32(ihdr, 0, width);
    writeU32(ihdr, 4, height);
    ihdr[8] = 8;
    ihdr[9] = colorType;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    const idat = zlibCompress(rows);
    return concatBytes([
        PNG_SIGNATURE,
        pngChunk("IHDR", ihdr),
        pngChunk("IDAT", idat),
        pngChunk("IEND", new Uint8Array()),
    ]);
};
