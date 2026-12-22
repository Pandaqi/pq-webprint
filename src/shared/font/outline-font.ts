import { emitCff, parseCff } from "./cff";
import { emitGlyf, readLoca } from "./glyf";
import { readKerning, type Kerning } from "./kerning";
import { buildCmap, readNames, readSfntTables, type TableSlice } from "./ttf";
import type { OutlineSink } from "./types";

export interface OutlineFont
{
    family: string;
    bold: boolean;
    italic: boolean;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    xHeight: number;
    glyphFor(codePoint: number): number;
    advanceOf(glyph: number): number;
    kerning: Kerning;
    outline(glyph: number, sink: OutlineSink): void;
}

const readFamily = (bytes: Uint8Array, table: TableSlice | undefined): string =>
{
    if(!table) { return ""; }
    const view = new DataView(bytes.buffer, bytes.byteOffset + table.offset, table.length);
    const strings = view.getUint16(4);
    const found = new Map<number, string>();
    for(let i = 0; i < view.getUint16(2); i++)
    {
        const record = 6 + i * 12;
        const platform = view.getUint16(record);
        const id = view.getUint16(record + 6);
        if((id !== 1 && id !== 16) || found.has(id) || platform !== 3) { continue; }
        const start = strings + view.getUint16(record + 10);
        let text = "";
        for(let k = 0; k < view.getUint16(record + 8); k += 2) { text += String.fromCharCode(view.getUint16(start + k)); }
        found.set(id, text);
    }
    return found.get(16) ?? found.get(1) ?? readNames(bytes, table, "").fontName;
};

const outlineSource = (bytes: Uint8Array, view: DataView, tables: Map<string, TableSlice>, glyphs: number): OutlineFont["outline"] =>
{
    const cffTable = tables.get("CFF ");
    if(cffTable)
    {
        const cff = parseCff(bytes.subarray(cffTable.offset, cffTable.offset + cffTable.length));
        return (glyph, sink) => emitCff(cff, glyph, sink);
    }
    const glyf = tables.get("glyf");
    const loca = tables.get("loca");
    const head = tables.get("head");
    if(!glyf || !loca || !head) { throw new Error("Unsupported font: it has no glyph outlines"); }
    const offsets = readLoca(view, loca, glyphs, view.getInt16(head.offset + 50) === 1);
    return (glyph, sink) => emitGlyf({ view, glyf, offsets }, glyph, sink, [1, 0, 0, 1, 0, 0]);
};

export const parseOutlineFont = (bytes: Uint8Array): OutlineFont =>
{
    const tables = readSfntTables(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const head = tables.get("head");
    const hhea = tables.get("hhea");
    const maxp = tables.get("maxp");
    const hmtx = tables.get("hmtx");
    if(!head || !hhea || !maxp || !hmtx) { throw new Error("Invalid font: a required table is missing"); }
    const glyphs = view.getUint16(maxp.offset + 4);
    const metrics = view.getUint16(hhea.offset + 34);
    const os2 = tables.get("OS/2");
    const unitsPerEm = view.getUint16(head.offset + 18) || 1000;
    const style = view.getUint16(head.offset + 44);
    const weight = os2 ? view.getUint16(os2.offset + 4) : 400;
    const xHeight = os2 && os2.length >= 90 ? view.getInt16(os2.offset + 86) : 0;
    const cmap = buildCmap(bytes, tables.get("cmap"));
    return {
        family: readFamily(bytes, tables.get("name")),
        bold: (style & 1) !== 0 || weight >= 600,
        italic: (style & 2) !== 0,
        unitsPerEm,
        ascent: view.getInt16(hhea.offset + 4),
        descent: view.getInt16(hhea.offset + 6),
        xHeight: xHeight > 0 ? xHeight : Math.round(unitsPerEm / 2),
        glyphFor: (codePoint) => cmap.get(codePoint) ?? 0,
        advanceOf: (glyph) => view.getUint16(hmtx.offset + Math.min(glyph, metrics - 1) * 4),
        kerning: readKerning(view, tables.get("GPOS")),
        outline: outlineSource(bytes, view, tables, glyphs),
    };
};
