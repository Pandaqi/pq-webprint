import type { TableSlice } from "./ttf";
import type { OutlineSink } from "./types";

export type Matrix6 = [number, number, number, number, number, number];

const MAX_COMPONENT_DEPTH = 6;

interface Point
{
    x: number;
    y: number;
    on: boolean;
}

export interface GlyfSource
{
    view: DataView;
    glyf: TableSlice;
    offsets: number[];
}

export const readLoca = (view: DataView, loca: TableSlice, count: number, long: boolean): number[] =>
{
    const offsets: number[] = [];
    for(let i = 0; i <= count; i++)
    {
        const at = loca.offset + i * (long ? 4 : 2);
        offsets.push(long ? view.getUint32(at) : view.getUint16(at) * 2);
    }
    return offsets;
};

const readFlags = (view: DataView, position: number, count: number): { flags: number[]; position: number } =>
{
    const flags: number[] = [];
    let at = position;
    while(flags.length < count)
    {
        const flag = view.getUint8(at++);
        const repeat = (flag & 8) !== 0 ? view.getUint8(at++) : 0;
        for(let i = 0; i <= repeat; i++) { flags.push(flag); }
    }
    return { flags, position: at };
};

const readAxis = (view: DataView, position: number, flags: number[], shortBit: number, sameBit: number): { values: number[]; position: number } =>
{
    const values: number[] = [];
    let at = position;
    let value = 0;
    for(const flag of flags)
    {
        const short = (flag & shortBit) !== 0;
        const same = (flag & sameBit) !== 0;
        if(short) { value += view.getUint8(at) * (same ? 1 : -1); }
        else if(!same) { value += view.getInt16(at); }
        const skipped = same ? 0 : 2;
        at += short ? 1 : skipped;
        values.push(value);
    }
    return { values, position: at };
};

const emitContour = (points: Point[], sink: OutlineSink, matrix: Matrix6): void =>
{
    if(points.length < 2) { return; }
    const [a, b, c, d, e, f] = matrix;
    const tx = (p: Point): number => a * p.x + c * p.y + e;
    const ty = (p: Point): number => b * p.x + d * p.y + f;
    const middle = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, on: true });
    const firstOn = points.findIndex((p) => p.on);
    const ordered = firstOn >= 0
        ? [...points.slice(firstOn), ...points.slice(0, firstOn)]
        : [middle(points[0], points[points.length - 1]), ...points];
    let current = ordered[0];
    let control: Point | null = null;
    sink.move(tx(current), ty(current));
    const quad = (q: Point, end: Point): void =>
    {
        const x0 = tx(current);
        const y0 = ty(current);
        const x1 = tx(q);
        const y1 = ty(q);
        const x2 = tx(end);
        const y2 = ty(end);
        sink.curve(x0 + 2 / 3 * (x1 - x0), y0 + 2 / 3 * (y1 - y0), x2 + 2 / 3 * (x1 - x2), y2 + 2 / 3 * (y1 - y2), x2, y2);
        current = end;
    };
    const line = (p: Point): void =>
    {
        sink.line(tx(p), ty(p));
        current = p;
    };
    const reach = (from: Point | null, to: Point): void =>
    {
        if(from) { quad(from, middle(from, to)); }
    };
    for(const point of [...ordered.slice(1), ordered[0]])
    {
        if(!point.on)
        {
            reach(control, point);
            control = point;
            continue;
        }
        if(control) { quad(control, point); }
        else { line(point); }
        control = null;
    }
    sink.close();
};

const emitSimple = (source: GlyfSource, start: number, contours: number, sink: OutlineSink, matrix: Matrix6): void =>
{
    const { view } = source;
    const ends: number[] = [];
    for(let i = 0; i < contours; i++) { ends.push(view.getUint16(start + 10 + i * 2)); }
    const count = (ends[ends.length - 1] ?? -1) + 1;
    const instructions = view.getUint16(start + 10 + contours * 2);
    const flags = readFlags(view, start + 12 + contours * 2 + instructions, count);
    const xs = readAxis(view, flags.position, flags.flags, 2, 16);
    const ys = readAxis(view, xs.position, flags.flags, 4, 32);
    let from = 0;
    for(const end of ends)
    {
        const points: Point[] = [];
        for(let i = from; i <= end; i++) { points.push({ x: xs.values[i], y: ys.values[i], on: (flags.flags[i] & 1) !== 0 }); }
        emitContour(points, sink, matrix);
        from = end + 1;
    }
};

export interface GlyphComponent
{
    glyph: number;
    matrix: Matrix6;
    idOffset: number;
}

const f2dot14 = (view: DataView, at: number): number => view.getInt16(at) / 16384;

export const readComponents = (view: DataView, start: number): GlyphComponent[] =>
{
    const components: GlyphComponent[] = [];
    let at = start + 10;
    let flags = 0x20;
    while((flags & 0x20) !== 0 && components.length < 64)
    {
        flags = view.getUint16(at);
        const glyph = view.getUint16(at + 2);
        const idOffset = at + 2;
        at += 4;
        const words = (flags & 1) !== 0;
        const e = words ? view.getInt16(at) : view.getInt8(at);
        const f = words ? view.getInt16(at + 2) : view.getInt8(at + 1);
        at += words ? 4 : 2;
        const matrix: Matrix6 = [1, 0, 0, 1, (flags & 2) !== 0 ? e : 0, (flags & 2) !== 0 ? f : 0];
        if((flags & 8) !== 0)
        {
            matrix[0] = matrix[3] = f2dot14(view, at);
            at += 2;
        }
        if((flags & 0x40) !== 0)
        {
            matrix[0] = f2dot14(view, at);
            matrix[3] = f2dot14(view, at + 2);
            at += 4;
        }
        if((flags & 0x80) !== 0)
        {
            matrix[0] = f2dot14(view, at);
            matrix[1] = f2dot14(view, at + 2);
            matrix[2] = f2dot14(view, at + 4);
            matrix[3] = f2dot14(view, at + 6);
            at += 8;
        }
        components.push({ glyph, matrix, idOffset });
    }
    return components;
};

const combine = (outer: Matrix6, inner: Matrix6): Matrix6 => [
    outer[0] * inner[0] + outer[2] * inner[1], outer[1] * inner[0] + outer[3] * inner[1],
    outer[0] * inner[2] + outer[2] * inner[3], outer[1] * inner[2] + outer[3] * inner[3],
    outer[0] * inner[4] + outer[2] * inner[5] + outer[4], outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
];

export const emitGlyf = (source: GlyfSource, glyph: number, sink: OutlineSink, matrix: Matrix6, depth = 0): void =>
{
    const from = source.offsets[glyph];
    const to = source.offsets[glyph + 1];
    if(from === undefined || to === undefined || to <= from || depth > MAX_COMPONENT_DEPTH) { return; }
    const start = source.glyf.offset + from;
    const contours = source.view.getInt16(start);
    if(contours >= 0)
    {
        emitSimple(source, start, contours, sink, matrix);
        return;
    }
    for(const part of readComponents(source.view, start))
    {
        emitGlyf(source, part.glyph, sink, combine(matrix, part.matrix), depth + 1);
    }
};
