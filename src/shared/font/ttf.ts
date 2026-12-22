import type { TrueTypeFontData } from "./types";

export type { TrueTypeFontData } from "./types";

const readU16 = (bytes: Uint8Array, offset: number): number => (bytes[offset] << 8) | bytes[offset + 1];
const readI16 = (bytes: Uint8Array, offset: number): number =>
{
    const value = readU16(bytes, offset);
    return value >= 0x8000 ? value - 0x10000 : value;
};
const readU32 = (bytes: Uint8Array, offset: number): number =>
{
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
};
const readI32 = (bytes: Uint8Array, offset: number): number => readU32(bytes, offset) | 0;

const tagAt = (bytes: Uint8Array, offset: number): string =>
{
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
};

export interface TableSlice
{
    offset: number;
    length: number;
}

export const readSfntTables = (bytes: Uint8Array): Map<string, TableSlice> =>
{
    if(bytes.length < 12) { throw new Error("Invalid TrueType font: file is too short"); }
    const version = readU32(bytes, 0);
    if(version !== 0x00010000 && version !== 0x74727565 && version !== 0x4f54544f)
    {
        throw new Error("Invalid TrueType font: missing sfnt header");
    }
    const count = readU16(bytes, 4);
    const tables = new Map<string, TableSlice>();
    for(let i = 0; i < count; i++)
    {
        const base = 12 + i * 16;
        if(base + 16 > bytes.length) { break; }
        const tag = tagAt(bytes, base);
        const offset = readU32(bytes, base + 8);
        const length = readU32(bytes, base + 12);
        if(offset + length > bytes.length) { throw new Error(`Invalid TrueType table: ${tag}`); }
        tables.set(tag, { offset, length });
    }
    return tables;
};

const decodeUtf16Be = (bytes: Uint8Array, offset: number, length: number): string =>
{
    let out = "";
    for(let i = 0; i + 1 < length; i += 2)
    {
        out += String.fromCharCode(readU16(bytes, offset + i));
    }
    return out;
};

const decodeAscii = (bytes: Uint8Array, offset: number, length: number): string =>
{
    let out = "";
    for(let i = 0; i < length; i++) { out += String.fromCharCode(bytes[offset + i]); }
    return out;
};

const readNameEntries = (bytes: Uint8Array, table: TableSlice, names: Map<number, string>): void =>
{
    const base = table.offset;
    const count = readU16(bytes, base + 2);
    const strings = base + readU16(bytes, base + 4);
    for(let i = 0; i < count; i++)
    {
        const record = base + 6 + i * 12;
        if(record + 12 > bytes.length) { break; }
        const platform = readU16(bytes, record);
        const nameID = readU16(bytes, record + 6);
        const length = readU16(bytes, record + 8);
        const offset = readU16(bytes, record + 10);
        if(nameID > 6 || strings + offset + length > bytes.length) { continue; }
        const value = platform === 0 || platform === 3 ? decodeUtf16Be(bytes, strings + offset, length) : decodeAscii(bytes, strings + offset, length);
        if(value.trim() && !names.has(nameID)) { names.set(nameID, value.trim()); }
    }
};

export const readNames = (bytes: Uint8Array, table: TableSlice | undefined, fallback: string): { fontName: string; postScriptName: string } =>
{
    const names = new Map<number, string>();
    if(table) { readNameEntries(bytes, table, names); }
    const postScriptName = names.get(6) ?? fallback;
    const fontName = names.get(4) ?? names.get(1) ?? fallback;
    return { fontName, postScriptName: postScriptName.replace(/[^\x21-\x7e]/g, "") || fallback };
};

interface CmapTables
{
    format4: TableSlice[];
    format12: TableSlice[];
}

const findCmapSubtables = (bytes: Uint8Array, cmap: TableSlice): CmapTables =>
{
    const format4: TableSlice[] = [];
    const format12: TableSlice[] = [];
    const base = cmap.offset;
    const count = readU16(bytes, base + 2);
    for(let i = 0; i < count; i++)
    {
        const record = base + 4 + i * 8;
        const platform = readU16(bytes, record);
        const encoding = readU16(bytes, record + 2);
        const subOffset = base + readU32(bytes, record + 4);
        const format = readU16(bytes, subOffset);
        const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
        if(!unicode) { continue; }
        if(format === 4) { format4.push({ offset: subOffset, length: cmap.offset + cmap.length - subOffset }); }
        if(format === 12) { format12.push({ offset: subOffset, length: cmap.offset + cmap.length - subOffset }); }
    }
    return { format4, format12 };
};

const readFormat12 = (bytes: Uint8Array, table: TableSlice, map: Map<number, number>): void =>
{
    const base = table.offset;
    const groups = readU32(bytes, base + 12);
    for(let i = 0; i < groups; i++)
    {
        const offset = base + 16 + i * 12;
        if(offset + 12 > bytes.length) { break; }
        const start = readU32(bytes, offset);
        const end = Math.min(readU32(bytes, offset + 4), start + 65535, 0x10ffff);
        const startGlyph = readU32(bytes, offset + 8);
        for(let code = start; code <= end; code++)
        {
            if(!map.has(code)) { map.set(code, startGlyph + (code - start)); }
        }
    }
};

const format4Glyph = (bytes: Uint8Array, code: number, start: number, delta: number, rangeOffset: number, rangeOffsets: number, index: number): number =>
{
    if(rangeOffset === 0) { return (code + delta) & 0xffff; }
    const glyphOffset = rangeOffsets + index * 2 + rangeOffset + (code - start) * 2;
    if(glyphOffset + 2 > bytes.length) { return 0; }
    const glyph = readU16(bytes, glyphOffset);
    if(glyph === 0) { return 0; }
    return (glyph + delta) & 0xffff;
};

const readFormat4 = (bytes: Uint8Array, table: TableSlice, map: Map<number, number>): void =>
{
    const base = table.offset;
    const segCount = readU16(bytes, base + 6) / 2;
    const endCodes = base + 14;
    const startCodes = endCodes + segCount * 2 + 2;
    const deltas = startCodes + segCount * 2;
    const rangeOffsets = deltas + segCount * 2;
    for(let i = 0; i < segCount; i++)
    {
        const start = readU16(bytes, startCodes + i * 2);
        const end = readU16(bytes, endCodes + i * 2);
        const delta = readI16(bytes, deltas + i * 2);
        const rangeOffset = readU16(bytes, rangeOffsets + i * 2);
        if(start === 0xffff && end === 0xffff) { continue; }
        for(let code = start; code <= end; code++)
        {
            const glyph = format4Glyph(bytes, code, start, delta, rangeOffset, rangeOffsets, i);
            if(glyph !== 0 && !map.has(code)) { map.set(code, glyph); }
        }
    }
};

export const buildCmap = (bytes: Uint8Array, cmap: TableSlice | undefined): Map<number, number> =>
{
    const map = new Map<number, number>();
    if(!cmap) { return map; }
    const found = findCmapSubtables(bytes, cmap);
    for(const table of found.format12) { readFormat12(bytes, table, map); }
    if(found.format4.length > 0) { readFormat4(bytes, found.format4[0], map); }
    return map;
};

const parseTables = (bytes: Uint8Array, tables: Map<string, TableSlice>): TrueTypeFontData =>
{
    const required = ["head", "hhea", "maxp", "hmtx"];
    for(const tag of required)
    {
        if(!tables.has(tag)) { throw new Error(`Invalid TrueType font: missing ${tag} table`); }
    }
    const head = tables.get("head") as TableSlice;
    const hhea = tables.get("hhea") as TableSlice;
    const maxp = tables.get("maxp") as TableSlice;
    const hmtx = tables.get("hmtx") as TableSlice;
    const unitsPerEm = readU16(bytes, head.offset + 18) || 1000;
    const bbox: [number, number, number, number] = [
        readI16(bytes, head.offset + 36), readI16(bytes, head.offset + 38),
        readI16(bytes, head.offset + 40), readI16(bytes, head.offset + 42),
    ];
    const ascent = readI16(bytes, hhea.offset + 4);
    const descent = readI16(bytes, hhea.offset + 6);
    const numberOfHMetrics = readU16(bytes, hhea.offset + 34);
    const numGlyphs = readU16(bytes, maxp.offset + 4);
    const cmapMap = buildCmap(bytes, tables.get("cmap"));
    const nameInfo = readNames(bytes, tables.get("name"), "PQFont");
    const post = tables.get("post");
    const italicAngle = post ? readI32(bytes, post.offset + 4) / 65536 : 0;
    const os2 = tables.get("OS/2");
    const capHeightRaw = os2 && os2.length >= 90 ? readI16(bytes, os2.offset + 88) : 0;
    const capHeight = capHeightRaw > 0 ? capHeightRaw : Math.round(ascent * 0.7);
    const advanceOf = (gid: number): number =>
    {
        const index = Math.max(0, Math.min(gid, Math.max(0, numGlyphs - 1)));
        const metric = Math.min(index, Math.max(0, numberOfHMetrics - 1));
        const offset = hmtx.offset + metric * 4;
        if(offset + 2 > bytes.length) { return unitsPerEm / 2; }
        return readU16(bytes, offset);
    };
    return {
        data: bytes,
        unitsPerEm,
        bbox,
        ascent,
        descent,
        italicAngle,
        capHeight,
        stemV: 80,
        numGlyphs,
        numberOfHMetrics,
        advanceOf,
        glyphForCodePoint: (codePoint: number) => cmapMap.get(codePoint) ?? 0,
        fontName: nameInfo.fontName,
        postScriptName: nameInfo.postScriptName,
    };
};

export const parseTrueTypeFont = (bytes: Uint8Array, fallbackName = "PQFont"): TrueTypeFontData =>
{
    const tables = readSfntTables(bytes);
    if(tables.has("CFF ")) { throw new Error("CFF/OpenType fonts are not supported; use TrueType (.ttf)"); }
    const parsed = parseTables(bytes, tables);
    if(parsed.fontName === "PQFont") { parsed.fontName = fallbackName; }
    if(parsed.postScriptName === "PQFont") { parsed.postScriptName = fallbackName; }
    return parsed;
};

export const trueTypeGlyphWidth = (font: TrueTypeFontData, gid: number): number =>
{
    return Math.round(font.advanceOf(gid) * 1000 / font.unitsPerEm);
};

export const trueTypeCharWidth = (font: TrueTypeFontData, codePoint: number): number =>
{
    const gid = font.glyphForCodePoint(codePoint);
    return Math.round(font.advanceOf(gid) * 1000 / font.unitsPerEm);
};

export const measureTrueTypeText = (font: TrueTypeFontData, text: string, size: number): number =>
{
    let units = 0;
    for(const char of text)
    {
        const point = char.codePointAt(0) ?? 0x3f;
        const gid = font.glyphForCodePoint(point);
        units += font.advanceOf(gid);
    }
    return units * size / font.unitsPerEm;
};

const rememberGlyph = (used: Map<number, number>, gid: number, codePoint: number): void =>
{
    if(!used.has(gid)) { used.set(gid, codePoint); }
};

const resolveGlyphForEncoding = (font: TrueTypeFontData, point: number, used: Map<number, number>): number =>
{
    const gid = font.glyphForCodePoint(point);
    if(gid !== 0)
    {
        rememberGlyph(used, gid, point);
        return gid;
    }
    const fallback = font.glyphForCodePoint(0x3f);
    if(fallback === 0 || point === 0x3f) { return gid; }
    rememberGlyph(used, fallback, 0x3f);
    return fallback;
};

export const encodeTrueTypeText = (font: TrueTypeFontData, text: string, used: Map<number, number>): string =>
{
    let hex = "";
    for(const char of text)
    {
        const point = char.codePointAt(0) ?? 0x3f;
        const gid = resolveGlyphForEncoding(font, point, used);
        hex += gid.toString(16).padStart(4, "0");
    }
    return `<${hex}>`;
};

const toHex4 = (value: number): string => value.toString(16).padStart(4, "0").toUpperCase();

export const buildToUnicodeCMap = (used: Map<number, number>): string =>
{
    const entries = [...used.entries()].sort((a, b) => a[0] - b[0]);
    const chunks: string[] = [];
    for(let i = 0; i < entries.length; i += 100)
    {
        const slice = entries.slice(i, i + 100);
        const lines = slice.map(([gid, codePoint]) =>
        {
            const target = codePoint > 0xffff ? toHex4(0xd800 + ((codePoint - 0x10000) >> 10)) + toHex4(0xdc00 + ((codePoint - 0x10000) & 0x3ff)) : toHex4(codePoint);
            return `<${toHex4(gid)}> <${target}>`;
        });
        chunks.push(`${slice.length} beginbfchar\n${lines.join("\n")}\nendbfchar`);
    }
    return [
        "/CIDInit /ProcSet findresource begin",
        "12 dict begin",
        "begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /Adobe-Identity-UCS def",
        "/CMapType 2 def",
        "1 begincodespacerange",
        "<0000> <FFFF>",
        "endcodespacerange",
        ...chunks,
        "endcmap",
        "CMapName currentdict /CMap defineresource pop",
        "end",
        "end",
    ].join("\n");
};
