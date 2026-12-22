import type { TableSlice } from "./ttf";

export type Kerning = (left: number, right: number) => number;

const coverageIndex = (view: DataView, at: number, glyph: number): number =>
{
    const format = view.getUint16(at);
    const count = view.getUint16(at + 2);
    for(let i = 0; i < count; i++)
    {
        if(format === 1 && view.getUint16(at + 4 + i * 2) === glyph) { return i; }
        const record = at + 4 + i * 6;
        const inRange = format === 2 && glyph >= view.getUint16(record) && glyph <= view.getUint16(record + 2);
        if(inRange) { return view.getUint16(record + 4) + glyph - view.getUint16(record); }
    }
    return -1;
};

const classOf = (view: DataView, at: number, glyph: number): number =>
{
    const format = view.getUint16(at);
    if(format === 1)
    {
        const index = glyph - view.getUint16(at + 2);
        return index >= 0 && index < view.getUint16(at + 4) ? view.getUint16(at + 6 + index * 2) : 0;
    }
    const count = view.getUint16(at + 2);
    for(let i = 0; i < count; i++)
    {
        const record = at + 4 + i * 6;
        if(glyph >= view.getUint16(record) && glyph <= view.getUint16(record + 2)) { return view.getUint16(record + 4); }
    }
    return 0;
};

const bitCount = (value: number): number =>
{
    let count = 0;
    for(let v = value; v > 0; v >>= 1) { count += v & 1; }
    return count;
};

const pairValue = (view: DataView, at: number, left: number, right: number): number | null =>
{
    const format = view.getUint16(at);
    const index = coverageIndex(view, at + view.getUint16(at + 2), left);
    if(index < 0) { return null; }
    const first = view.getUint16(at + 4);
    const second = view.getUint16(at + 6);
    if((first & 4) === 0) { return null; }
    const advanceAt = bitCount(first & 3) * 2;
    const size = (bitCount(first) + bitCount(second)) * 2;
    if(format === 1)
    {
        const set = at + view.getUint16(at + 10 + index * 2);
        const record = Array.from({ length: view.getUint16(set) }, (_, i) => set + 2 + i * (2 + size)).find((at) => view.getUint16(at) === right);
        return record === undefined ? null : view.getInt16(record + 2 + advanceAt);
    }
    const class1 = classOf(view, at + view.getUint16(at + 8), left);
    const class2 = classOf(view, at + view.getUint16(at + 10), right);
    const class1Count = view.getUint16(at + 12);
    const class2Count = view.getUint16(at + 14);
    if(class1 >= class1Count || class2 >= class2Count) { return null; }
    return view.getInt16(at + 16 + (class1 * class2Count + class2) * size + advanceAt);
};

const pairSubtables = (view: DataView, gpos: TableSlice): number[] =>
{
    const base = gpos.offset;
    const features = base + view.getUint16(base + 6);
    const lookups = base + view.getUint16(base + 8);
    const wanted = new Set<number>();
    for(let i = 0; i < view.getUint16(features); i++)
    {
        const record = features + 2 + i * 6;
        if(view.getUint32(record) !== 0x6b65726e) { continue; }
        const feature = features + view.getUint16(record + 4);
        for(let k = 0; k < view.getUint16(feature + 2); k++) { wanted.add(view.getUint16(feature + 4 + k * 2)); }
    }
    const subtables: number[] = [];
    for(const index of wanted)
    {
        const lookup = lookups + view.getUint16(lookups + 2 + index * 2);
        const type = view.getUint16(lookup);
        for(let k = 0; k < view.getUint16(lookup + 4); k++)
        {
            const table = lookup + view.getUint16(lookup + 6 + k * 2);
            const extended = type === 9 && view.getUint16(table + 2) === 2;
            const actual = extended ? table + view.getUint32(table + 4) : table;
            if(type === 2 || extended) { subtables.push(actual); }
        }
    }
    return subtables;
};

export const readKerning = (view: DataView, gpos: TableSlice | undefined): Kerning =>
{
    const subtables = gpos ? pairSubtables(view, gpos) : [];
    return (left, right) =>
    {
        for(const table of subtables)
        {
            const value = pairValue(view, table, left, right);
            if(value !== null) { return value; }
        }
        return 0;
    };
};
