import { PNG_SIGNATURE, encodePng, type PngEncodeOptions } from "../../shared/png";
import { inflateZlib } from "./inflate";

export { encodePng, PNG_SIGNATURE };
export type { PngEncodeOptions };

export interface DecodedPng
{
    width: number;
    height: number;
    rgba: Uint8Array;
    hasAlpha: boolean;
    bitDepth: number;
    colorType: number;
    interlace: number;
}

interface PngHeader
{
    width: number;
    height: number;
    bitDepth: number;
    colorType: number;
    compression: number;
    filter: number;
    interlace: number;
}

interface PngPalette
{
    rgb: Uint8Array;
    alpha: Uint8Array | null;
    gray: number | null;
    red: number | null;
    green: number | null;
    blue: number | null;
}

const readU32 = (bytes: Uint8Array, offset: number): number =>
{
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
};

const chunkType = (bytes: Uint8Array, offset: number): string =>
{
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
};

const concatChunks = (chunks: Uint8Array[]): Uint8Array =>
{
    let total = 0;
    for(const chunk of chunks) { total += chunk.length; }
    const out = new Uint8Array(total);
    let offset = 0;
    for(const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out;
};

const validDepthsFor = (colorType: number, bitDepth: number): boolean =>
{
    if(colorType === 0) { return [1, 2, 4, 8, 16].includes(bitDepth); }
    if(colorType === 3) { return [1, 2, 4, 8].includes(bitDepth); }
    if(colorType === 2 || colorType === 4 || colorType === 6) { return bitDepth === 8 || bitDepth === 16; }
    return false;
};

const parseHeader = (data: Uint8Array): PngHeader =>
{
    if(data.length < 33) { throw new Error("Invalid PNG: file is too short"); }
    for(let i = 0; i < PNG_SIGNATURE.length; i++)
    {
        if(data[i] !== PNG_SIGNATURE[i]) { throw new Error("Invalid PNG signature"); }
    }
    if(chunkType(data, 12) !== "IHDR") { throw new Error("Invalid PNG: missing IHDR"); }
    const header: PngHeader = {
        width: readU32(data, 16),
        height: readU32(data, 20),
        bitDepth: data[24],
        colorType: data[25],
        compression: data[26],
        filter: data[27],
        interlace: data[28],
    };
    if(header.width <= 0 || header.height <= 0) { throw new Error("Invalid PNG dimensions"); }
    if(header.compression !== 0 || header.filter !== 0) { throw new Error("Unsupported PNG compression or filter method"); }
    if(header.interlace !== 0 && header.interlace !== 1) { throw new Error("Unsupported PNG interlace method"); }
    if(!validDepthsFor(header.colorType, header.bitDepth)) { throw new Error("Unsupported PNG color type or bit depth"); }
    return header;
};

const parseChunks = (data: Uint8Array, colorType: number): { palette: PngPalette; idat: Uint8Array } =>
{
    const palette: PngPalette = { rgb: new Uint8Array(), alpha: null, gray: null, red: null, green: null, blue: null };
    const idatChunks: Uint8Array[] = [];
    let offset = 8;
    while(offset + 12 <= data.length)
    {
        const length = readU32(data, offset);
        const type = chunkType(data, offset + 4);
        const start = offset + 8;
        const end = start + length;
        if(end + 4 > data.length) { throw new Error("Invalid PNG chunk length"); }
        const chunk = data.subarray(start, end);
        if(type === "IDAT") { idatChunks.push(chunk); }
        if(type === "PLTE") { palette.rgb = chunk.slice(); }
        if(type === "tRNS") { readTrns(chunk, palette, colorType); }
        if(type === "IEND") { break; }
        offset = end + 4;
    }
    if(idatChunks.length === 0) { throw new Error("Invalid PNG: missing IDAT"); }
    return { palette, idat: concatChunks(idatChunks) };
};

const readTrns = (chunk: Uint8Array, palette: PngPalette, colorType: number): void =>
{
    if(colorType === 3)
    {
        palette.alpha = chunk.length > 0 ? chunk.slice() : palette.alpha;
        return;
    }
    if(colorType === 0 && chunk.length >= 2)
    {
        palette.gray = (chunk[0] << 8) | chunk[1];
        return;
    }
    if(colorType === 2 && chunk.length >= 6)
    {
        palette.red = (chunk[0] << 8) | chunk[1];
        palette.green = (chunk[2] << 8) | chunk[3];
        palette.blue = (chunk[4] << 8) | chunk[5];
    }
};

const paeth = (left: number, up: number, upLeft: number): number =>
{
    const p = left + up - upLeft;
    const pa = Math.abs(p - left);
    const pb = Math.abs(p - up);
    const pc = Math.abs(p - upLeft);
    if(pa <= pb && pa <= pc) { return left; }
    return pb <= pc ? up : upLeft;
};

const unfilterRow = (filter: number, row: Uint8Array, previous: Uint8Array, bpp: number, out: Uint8Array, offset: number): void =>
{
    for(let i = 0; i < row.length; i++)
    {
        const raw = row[i];
        const left = i >= bpp ? out[offset + i - bpp] : 0;
        const up = previous ? previous[i] : 0;
        const upLeft = previous && i >= bpp ? previous[i - bpp] : 0;
        if(filter === 0) { out[offset + i] = raw; continue; }
        if(filter === 1) { out[offset + i] = raw + left; continue; }
        if(filter === 2) { out[offset + i] = raw + up; continue; }
        if(filter === 3) { out[offset + i] = raw + ((left + up) >> 1); continue; }
        if(filter === 4) { out[offset + i] = raw + paeth(left, up, upLeft); continue; }
        throw new Error("Invalid PNG filter type");
    }
};

interface RowsResult
{
    rows: Uint8Array;
    consumed: number;
}

const unfilterRows = (
    input: Uint8Array,
    offset: number,
    width: number,
    height: number,
    channels: number,
    bitDepth: number,
): RowsResult =>
{
    if(width <= 0 || height <= 0) { return { rows: new Uint8Array(), consumed: 0 }; }
    const rowBytes = Math.ceil(width * channels * bitDepth / 8);
    const bpp = Math.max(1, Math.ceil(channels * bitDepth / 8));
    const rows = new Uint8Array(rowBytes * height);
    let position = offset;
    for(let y = 0; y < height; y++)
    {
        if(position + 1 + rowBytes > input.length) { throw new Error("Invalid PNG image data"); }
        const filter = input[position++];
        const row = input.subarray(position, position + rowBytes);
        const previous = y > 0 ? rows.subarray((y - 1) * rowBytes, y * rowBytes) : null;
        unfilterRow(filter, row, previous as Uint8Array, bpp, rows, y * rowBytes);
        position += rowBytes;
    }
    return { rows, consumed: position - offset };
};

const readSample = (rows: Uint8Array, rowOffset: number, pixelIndex: number, channel: number, channels: number, bitDepth: number): number =>
{
    if(bitDepth === 8) { return rows[rowOffset + pixelIndex * channels + channel]; }
    if(bitDepth === 16) { return rows[rowOffset + (pixelIndex * channels + channel) * 2]; }
    const bitOffset = pixelIndex * bitDepth;
    const byte = rows[rowOffset + (bitOffset >> 3)];
    const shift = 8 - bitDepth - (bitOffset & 7);
    return (byte >> shift) & ((1 << bitDepth) - 1);
};

const scaleSample = (value: number, bitDepth: number): number =>
{
    if(bitDepth === 8 || bitDepth === 16) { return value; }
    return Math.round(value * 255 / ((1 << bitDepth) - 1));
};

const channelsFor = (colorType: number): number =>
{
    if(colorType === 0 || colorType === 3) { return 1; }
    if(colorType === 2) { return 3; }
    if(colorType === 4) { return 2; }
    return 4;
};

interface PixelContext
{
    header: PngHeader;
    palette: PngPalette;
    rgba: Uint8Array;
    fullWidth: number;
    xStart: number;
    xStep: number;
    yStart: number;
    yStep: number;
}

const writePixel = (ctx: PixelContext, row: Uint8Array, rowOffset: number, x: number, y: number, bitDepth: number, channels: number): void =>
{
    const type = ctx.header.colorType;
    const targetX = ctx.xStart + x * ctx.xStep;
    const targetY = ctx.yStart + y * ctx.yStep;
    const outIndex = (targetY * ctx.fullWidth + targetX) * 4;
    const s0 = readSample(row, rowOffset, x, 0, channels, bitDepth);
    if(type === 6)
    {
        ctx.rgba[outIndex] = s0;
        ctx.rgba[outIndex + 1] = readSample(row, rowOffset, x, 1, channels, bitDepth);
        ctx.rgba[outIndex + 2] = readSample(row, rowOffset, x, 2, channels, bitDepth);
        ctx.rgba[outIndex + 3] = readSample(row, rowOffset, x, 3, channels, bitDepth);
        return;
    }
    if(type === 2)
    {
        const g = readSample(row, rowOffset, x, 1, channels, bitDepth);
        const b = readSample(row, rowOffset, x, 2, channels, bitDepth);
        const transparent = ctx.palette.red !== null && s0 === ctx.palette.red && g === ctx.palette.green && b === ctx.palette.blue;
        ctx.rgba[outIndex] = s0;
        ctx.rgba[outIndex + 1] = g;
        ctx.rgba[outIndex + 2] = b;
        ctx.rgba[outIndex + 3] = transparent ? 0 : 255;
        return;
    }
    if(type === 4)
    {
        const gray = s0;
        ctx.rgba[outIndex] = gray;
        ctx.rgba[outIndex + 1] = gray;
        ctx.rgba[outIndex + 2] = gray;
        ctx.rgba[outIndex + 3] = readSample(row, rowOffset, x, 1, channels, bitDepth);
        return;
    }
    if(type === 3)
    {
        const paletteIndex = s0;
        const rgbBase = paletteIndex * 3;
        const alpha = ctx.palette.alpha && paletteIndex < ctx.palette.alpha.length ? ctx.palette.alpha[paletteIndex] : 255;
        ctx.rgba[outIndex] = ctx.palette.rgb[rgbBase] ?? 0;
        ctx.rgba[outIndex + 1] = ctx.palette.rgb[rgbBase + 1] ?? 0;
        ctx.rgba[outIndex + 2] = ctx.palette.rgb[rgbBase + 2] ?? 0;
        ctx.rgba[outIndex + 3] = alpha;
        return;
    }
    const gray = scaleSample(s0, bitDepth);
    const transparent = ctx.palette.gray !== null && s0 === ctx.palette.gray;
    ctx.rgba[outIndex] = gray;
    ctx.rgba[outIndex + 1] = gray;
    ctx.rgba[outIndex + 2] = gray;
    ctx.rgba[outIndex + 3] = transparent ? 0 : 255;
};

const renderPass = (ctx: PixelContext, rows: Uint8Array, width: number, height: number, channels: number, bitDepth: number): void =>
{
    const rowBytes = Math.ceil(width * channels * bitDepth / 8);
    for(let y = 0; y < height; y++)
    {
        const rowOffset = y * rowBytes;
        for(let x = 0; x < width; x++)
        {
            writePixel(ctx, rows, rowOffset, x, y, bitDepth, channels);
        }
    }
};

const ADAM7 = [
    [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
    [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
];

const decodePasses = (inflated: Uint8Array, header: PngHeader, palette: PngPalette, rgba: Uint8Array): void =>
{
    const channels = channelsFor(header.colorType);
    if(header.interlace === 0)
    {
        const result = unfilterRows(inflated, 0, header.width, header.height, channels, header.bitDepth);
        const ctx: PixelContext = {
            header, palette, rgba, fullWidth: header.width, xStart: 0, xStep: 1, yStart: 0, yStep: 1,
        };
        renderPass(ctx, result.rows, header.width, header.height, channels, header.bitDepth);
        return;
    }
    let offset = 0;
    for(const [xStart, yStart, xStep, yStep] of ADAM7)
    {
        const passWidth = Math.ceil((header.width - xStart) / xStep);
        const passHeight = Math.ceil((header.height - yStart) / yStep);
        if(passWidth <= 0 || passHeight <= 0) { continue; }
        const result = unfilterRows(inflated, offset, passWidth, passHeight, channels, header.bitDepth);
        offset += result.consumed;
        const ctx: PixelContext = {
            header, palette, rgba, fullWidth: header.width, xStart, xStep, yStart, yStep,
        };
        renderPass(ctx, result.rows, passWidth, passHeight, channels, header.bitDepth);
    }
};

export const decodePng = (data: Uint8Array): DecodedPng =>
{
    const header = parseHeader(data);
    const { palette, idat } = parseChunks(data, header.colorType);
    const inflated = inflateZlib(idat);
    const rgba = new Uint8Array(header.width * header.height * 4);
    decodePasses(inflated, header, palette, rgba);
    let hasAlpha = false;
    for(let i = 3; i < rgba.length; i += 4)
    {
        if(rgba[i] !== 255) { hasAlpha = true; break; }
    }
    return {
        width: header.width,
        height: header.height,
        rgba,
        hasAlpha,
        bitDepth: header.bitDepth,
        colorType: header.colorType,
        interlace: header.interlace,
    };
};

export const readPngSize = (data: Uint8Array): { width: number; height: number } =>
{
    const header = parseHeader(data);
    return { width: header.width, height: header.height };
};
