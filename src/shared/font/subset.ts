import { readComponents, readLoca } from "./glyf";
import { readSfntTables, type TableSlice } from "./ttf";

const KEPT_TABLES = ["cmap", "cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "name", "prep"];

const withComponents = (view: DataView, glyf: TableSlice, offsets: number[], used: Iterable<number>): Set<number> =>
{
    const keep = new Set<number>([0]);
    const queue = [...used];
    while(queue.length > 0)
    {
        const glyph = queue.pop() as number;
        if(keep.has(glyph)) { continue; }
        keep.add(glyph);
        const start = glyf.offset + offsets[glyph];
        const composite = offsets[glyph + 1] > offsets[glyph] && view.getInt16(start) < 0;
        if(composite) { queue.push(...readComponents(view, start).map((part) => part.glyph)); }
    }
    return keep;
};

const checksum = (bytes: Uint8Array): number =>
{
    let sum = 0;
    for(let i = 0; i < bytes.length; i += 4)
    {
        sum = (sum + ((bytes[i] << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0))) >>> 0;
    }
    return sum;
};

const assemble = (tables: [string, Uint8Array][]): Uint8Array =>
{
    const header = 12 + tables.length * 16;
    const size = tables.reduce((total, [, data]) => total + ((data.length + 3) & ~3), header);
    const out = new Uint8Array(size);
    const view = new DataView(out.buffer);
    const power = Math.floor(Math.log2(tables.length));
    view.setUint32(0, 0x00010000);
    view.setUint16(4, tables.length);
    view.setUint16(6, (1 << power) * 16);
    view.setUint16(8, power);
    view.setUint16(10, tables.length * 16 - (1 << power) * 16);
    let at = header;
    tables.forEach(([tag, data], i) =>
    {
        const record = 12 + i * 16;
        for(let k = 0; k < 4; k++) { out[record + k] = tag.charCodeAt(k); }
        view.setUint32(record + 4, checksum(data));
        view.setUint32(record + 8, at);
        view.setUint32(record + 12, data.length);
        out.set(data, at);
        at += (data.length + 3) & ~3;
    });
    return out;
};

export const subsetTrueType = (bytes: Uint8Array, usedGlyphs: Iterable<number>): Uint8Array =>
{
    const tables = readSfntTables(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const head = tables.get("head");
    const maxp = tables.get("maxp");
    const glyf = tables.get("glyf");
    const loca = tables.get("loca");
    if(!head || !maxp || !glyf || !loca) { return bytes; }
    const count = view.getUint16(maxp.offset + 4);
    const offsets = readLoca(view, loca, count, view.getInt16(head.offset + 50) === 1);
    const keep = withComponents(view, glyf, offsets, usedGlyphs);
    const newLoca = new Uint8Array((count + 1) * 4);
    const locaView = new DataView(newLoca.buffer);
    const parts: Uint8Array[] = [];
    let length = 0;
    for(let glyph = 0; glyph < count; glyph++)
    {
        locaView.setUint32(glyph * 4, length);
        if(!keep.has(glyph)) { continue; }
        const data = bytes.subarray(glyf.offset + offsets[glyph], glyf.offset + offsets[glyph + 1]);
        parts.push(data);
        length += (data.length + 3) & ~3;
    }
    locaView.setUint32(count * 4, length);
    const newGlyf = new Uint8Array(length);
    let at = 0;
    for(const part of parts)
    {
        newGlyf.set(part, at);
        at += (part.length + 3) & ~3;
    }
    const newHead = bytes.slice(head.offset, head.offset + head.length);
    new DataView(newHead.buffer).setInt16(50, 1);
    new DataView(newHead.buffer).setUint32(8, 0);
    const replaced = new Map<string, Uint8Array>([["glyf", newGlyf], ["loca", newLoca], ["head", newHead]]);
    const kept: [string, Uint8Array][] = [];
    for(const tag of KEPT_TABLES)
    {
        const table = tables.get(tag);
        const data = replaced.get(tag) ?? (table ? bytes.subarray(table.offset, table.offset + table.length) : null);
        if(data) { kept.push([tag, data]); }
    }
    return assemble(kept);
};
