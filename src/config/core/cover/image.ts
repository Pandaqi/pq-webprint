const readU16BE = (bytes: Uint8Array, offset: number): number => (bytes[offset] << 8) | bytes[offset + 1];
const readU16LE = (bytes: Uint8Array, offset: number): number => bytes[offset] | (bytes[offset + 1] << 8);
const readU32LE = (bytes: Uint8Array, offset: number): number =>
{
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
};

const readU32BE = (bytes: Uint8Array, offset: number): number =>
{
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
};

const matches = (bytes: Uint8Array, offset: number, text: string): boolean =>
{
    if(bytes.length < offset + text.length) { return false; }
    for(let index = 0; index < text.length; index++)
    {
        if(bytes[offset + index] !== text.charCodeAt(index)) { return false; }
    }
    return true;
};

export const readFontCapRatio = (bytes: Uint8Array): number =>
{
    const fallback = 0.7;
    if(bytes.length < 12) { return fallback; }
    const count = readU16BE(bytes, 4);
    let head = -1;
    let os2 = -1;
    for(let index = 0; index < count; index++)
    {
        const base = 12 + index * 16;
        if(base + 16 > bytes.length) { break; }
        const tag = String.fromCharCode(bytes[base], bytes[base + 1], bytes[base + 2], bytes[base + 3]);
        const offset = ((bytes[base + 8] << 24) | (bytes[base + 9] << 16) | (bytes[base + 10] << 8) | bytes[base + 11]) >>> 0;
        if(tag === "head") { head = offset; }
        else if(tag === "OS/2") { os2 = offset; }
    }
    if(head < 0 || head + 20 > bytes.length) { return fallback; }
    const units = readU16BE(bytes, head + 18);
    if(!units) { return fallback; }
    if(os2 < 0 || os2 + 90 > bytes.length) { return fallback; }
    if(readU16BE(bytes, os2) < 2) { return fallback; }
    let capHeight = readU16BE(bytes, os2 + 88);
    if(capHeight >= 0x8000) { capHeight -= 0x10000; }
    return capHeight > 0 ? capHeight / units : fallback;
};

const fontTables = (bytes: Uint8Array): Record<string, { offset: number; length: number }> =>
{
    const tables: Record<string, { offset: number; length: number }> = {};
    if(bytes.length < 12) { return tables; }
    const count = readU16BE(bytes, 4);
    for(let index = 0; index < count; index++)
    {
        const base = 12 + index * 16;
        if(base + 16 > bytes.length) { break; }
        const tag = String.fromCharCode(bytes[base], bytes[base + 1], bytes[base + 2], bytes[base + 3]);
        tables[tag] = { offset: readU32BE(bytes, base + 8), length: readU32BE(bytes, base + 12) };
    }
    return tables;
};

const cmapFormat4 = (bytes: Uint8Array, offset: number, codepoint: number): number =>
{
    if(offset + 14 > bytes.length) { return 0; }
    const segCount = readU16BE(bytes, offset + 6) >> 1;
    const endBase = offset + 14;
    const startBase = endBase + segCount * 2 + 2;
    const deltaBase = startBase + segCount * 2;
    const rangeBase = deltaBase + segCount * 2;
    if(rangeBase + segCount * 2 > bytes.length) { return 0; }
    for(let index = 0; index < segCount; index++)
    {
        const end = readU16BE(bytes, endBase + index * 2);
        if(codepoint > end) { continue; }
        const start = readU16BE(bytes, startBase + index * 2);
        if(codepoint < start) { return 0; }
        let delta = readU16BE(bytes, deltaBase + index * 2);
        if(delta >= 0x8000) { delta -= 0x10000; }
        const rangeOffset = readU16BE(bytes, rangeBase + index * 2);
        if(rangeOffset === 0) { return (codepoint + delta) & 0xffff; }
        const address = rangeBase + index * 2 + rangeOffset + 2 * (codepoint - start);
        if(address + 2 > bytes.length) { return 0; }
        const glyph = readU16BE(bytes, address);
        return glyph ? (glyph + delta) & 0xffff : 0;
    }
    return 0;
};

const cmapFormat12 = (bytes: Uint8Array, offset: number, codepoint: number): number =>
{
    if(offset + 16 > bytes.length) { return 0; }
    const groups = readU32BE(bytes, offset + 12);
    let low = 0;
    let high = groups;
    while(low < high)
    {
        const middle = Math.floor((low + high) / 2);
        const group = offset + 16 + middle * 12;
        if(group + 12 > bytes.length) { return 0; }
        const start = readU32BE(bytes, group);
        const end = readU32BE(bytes, group + 4);
        if(codepoint < start) { high = middle; }
        else if(codepoint > end) { low = middle + 1; }
        else { return readU32BE(bytes, group + 8) + codepoint - start; }
    }
    return 0;
};

export const readFontAdvances = (bytes: Uint8Array): number[] | undefined =>
{
    const tables = fontTables(bytes);
    const head = tables.head;
    const hhea = tables.hhea;
    const hmtx = tables.hmtx;
    const cmap = tables.cmap;
    if(!head || !hhea || !hmtx || !cmap) { return undefined; }
    if(head.offset + 20 > bytes.length || hhea.offset + 36 > bytes.length || cmap.offset + 4 > bytes.length) { return undefined; }
    const units = readU16BE(bytes, head.offset + 18);
    const count = readU16BE(bytes, hhea.offset + 34);
    if(!units || !count || hmtx.offset + count * 4 > bytes.length) { return undefined; }
    const records = readU16BE(bytes, cmap.offset + 2);
    const choices: { rank: number; offset: number }[] = [];
    for(let index = 0; index < records; index++)
    {
        const base = cmap.offset + 4 + index * 8;
        if(base + 8 > bytes.length) { break; }
        const sub = cmap.offset + readU32BE(bytes, base + 4);
        if(sub + 2 > bytes.length) { continue; }
        const format = readU16BE(bytes, sub);
        if(format === 4 || format === 12) { choices.push({ rank: format === 12 ? 0 : 1, offset: sub }); }
    }
    if(choices.length === 0) { return undefined; }
    choices.sort((a, b) => a.rank - b.rank);
    const sub = choices[0].offset;
    const format = readU16BE(bytes, sub);
    const advances = new Array<number>(127).fill(0);
    for(let codepoint = 32; codepoint < 127; codepoint++)
    {
        const glyph = format === 12 ? cmapFormat12(bytes, sub, codepoint) : cmapFormat4(bytes, sub, codepoint);
        if(glyph <= 0) { continue; }
        const address = hmtx.offset + (glyph < count ? glyph : count - 1) * 4;
        advances[codepoint] = readU16BE(bytes, address) / units;
    }
    return advances;
};

export const mimeOfBytes = (bytes: Uint8Array): string | undefined =>
{
    if(bytes.length >= 8 && bytes[0] === 0x89 && matches(bytes, 1, "PNG")) { return "image/png"; }
    if(bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) { return "image/jpeg"; }
    if(bytes.length >= 6 && matches(bytes, 0, "GIF8")) { return "image/gif"; }
    if(bytes.length >= 12 && matches(bytes, 0, "RIFF") && matches(bytes, 8, "WEBP")) { return "image/webp"; }
    return undefined;
};

const jpegSize = (bytes: Uint8Array): { width: number; height: number } | undefined =>
{
    let offset = 2;
    while(offset + 9 < bytes.length)
    {
        if(bytes[offset] !== 0xff) { offset++; continue; }
        const marker = bytes[offset + 1];
        if(marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
        const length = readU16BE(bytes, offset + 2);
        if(length < 2) { return undefined; }
        if(marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        {
            return { height: readU16BE(bytes, offset + 5), width: readU16BE(bytes, offset + 7) };
        }
        offset += 2 + length;
    }
    return undefined;
};

const webpSize = (bytes: Uint8Array): { width: number; height: number } | undefined =>
{
    if(bytes.length < 30) { return undefined; }
    if(matches(bytes, 12, "VP8X"))
    {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return { width, height };
    }
    if(matches(bytes, 12, "VP8L"))
    {
        const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if(matches(bytes, 12, "VP8 "))
    {
        return { width: readU16LE(bytes, 26) & 0x3fff, height: readU16LE(bytes, 28) & 0x3fff };
    }
    return undefined;
};

export const readImageSize = (bytes: Uint8Array): { width: number; height: number } | undefined =>
{
    if(bytes.length >= 24 && bytes[0] === 0x89 && matches(bytes, 1, "PNG"))
    {
        const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
        const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
        return { width, height };
    }
    if(bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) { return jpegSize(bytes); }
    if(bytes.length >= 10 && matches(bytes, 0, "GIF8"))
    {
        return { width: readU16LE(bytes, 6), height: readU16LE(bytes, 8) };
    }
    if(bytes.length >= 12 && matches(bytes, 0, "RIFF") && matches(bytes, 8, "WEBP")) { return webpSize(bytes); }
    if(bytes.length >= 4) { readU32LE(bytes, 0); }
    return undefined;
};

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export const bytesToBase64 = (bytes: Uint8Array): string =>
{
    let output = "";
    for(let index = 0; index < bytes.length; index += 3)
    {
        const a = bytes[index];
        const b = index + 1 < bytes.length ? bytes[index + 1] : 0;
        const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
        output += BASE64_ALPHABET[a >> 2];
        output += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)];
        output += index + 1 < bytes.length ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] : "=";
        output += index + 2 < bytes.length ? BASE64_ALPHABET[c & 63] : "=";
    }
    return output;
};

export const bytesToDataUrl = (bytes: Uint8Array, mime?: string): string | undefined =>
{
    const type = mime ?? mimeOfBytes(bytes);
    if(!type) { return undefined; }
    return `data:${type};base64,${bytesToBase64(bytes)}`;
};

export const textToDataUrl = (text: string, mime: string): string =>
{
    return `data:${mime};base64,${bytesToBase64(new TextEncoder().encode(text))}`;
};
