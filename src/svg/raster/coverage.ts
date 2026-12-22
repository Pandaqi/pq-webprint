import type { Segment } from "../parse/path-data";
import type { Matrix } from "../parse/values";
import type { FillRule } from "../scene/types";

export interface Polyline
{
    points: number[];
    closed: boolean;
}

export interface Coverage
{
    x: number;
    y: number;
    width: number;
    height: number;
    data: Uint8Array;
}

const flattenCurve = (out: number[], c: number[], tolerance: number): void =>
{
    const [x0, y0, x1, y1, x2, y2, x3, y3] = c;
    const bend = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
    const steps = Math.max(1, Math.min(200, Math.ceil(Math.sqrt(0.75 * bend / tolerance))));
    for(let i = 1; i <= steps; i++)
    {
        const t = i / steps;
        const u = 1 - t;
        out.push(
            u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
            u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
        );
    }
};

const close = (line: Polyline | null): void =>
{
    if(line) { line.closed = true; }
};

export const flatten = (path: Segment[], tolerance: number): Polyline[] =>
{
    const lines: Polyline[] = [];
    let current: Polyline | null = null;
    let start: [number, number] = [0, 0];
    for(const segment of path)
    {
        if(segment[0] === "M")
        {
            start = [segment[1], segment[2]];
            current = { points: [...start], closed: false };
            lines.push(current);
            continue;
        }
        if(segment[0] === "Z")
        {
            close(current);
            current = null;
            continue;
        }
        if(!current)
        {
            current = { points: [...start], closed: false };
            lines.push(current);
        }
        if(segment[0] === "L") { current.points.push(segment[1], segment[2]); continue; }
        const at = current.points.length;
        flattenCurve(current.points, [current.points[at - 2], current.points[at - 1], ...segment.slice(1) as number[]], tolerance);
    }
    return lines;
};

export const transformPoints = (points: number[], m: Matrix): number[] =>
{
    const out = new Array<number>(points.length);
    for(let i = 0; i < points.length; i += 2)
    {
        out[i] = m[0] * points[i] + m[2] * points[i + 1] + m[4];
        out[i + 1] = m[1] * points[i] + m[3] * points[i + 1] + m[5];
    }
    return out;
};

class Accumulator
{
    readonly cells: Float32Array;

    constructor(private readonly width: number, private readonly height: number)
    {
        this.cells = new Float32Array((width + 2) * height);
    }

    edge(x0: number, y0: number, x1: number, y1: number): void
    {
        const low = Math.min(x0, x1);
        const high = Math.max(x0, x1);
        const crossing = [0, this.width].filter((side) => low < side && high > side);
        if(crossing.length === 0)
        {
            const clamp = (x: number): number => Math.max(0, Math.min(this.width, x));
            this.line(clamp(x0), y0, clamp(x1), y1);
            return;
        }
        const side = crossing[0];
        const y = y0 + (y1 - y0) * (side - x0) / (x1 - x0);
        this.edge(x0, y0, side, y);
        this.edge(side, y, x1, y1);
    }

    private line(ax: number, ay: number, bx: number, by: number): void
    {
        if(Math.abs(ay - by) < 1e-9) { return; }
        const direction = ay < by ? 1 : -1;
        const [x0, y0, x1, y1] = ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay];
        const slope = (x1 - x0) / (y1 - y0);
        const first = Math.max(0, Math.floor(y0));
        let x = x0 + (Math.max(y0, first) - y0) * slope;
        const last = Math.min(this.height, Math.ceil(y1));
        for(let y = first; y < last; y++)
        {
            const dy = Math.min(y + 1, y1) - Math.max(y, y0);
            const next = x + slope * dy;
            this.span(y * (this.width + 2), Math.min(x, next), Math.max(x, next), dy * direction);
            x = next;
        }
    }

    private span(row: number, left: number, right: number, d: number): void
    {
        const cells = this.cells;
        const from = Math.max(0, Math.floor(left));
        const to = Math.ceil(right);
        if(to <= from + 1)
        {
            const middle = (left + right) / 2 - from;
            cells[row + from] += d - d * middle;
            cells[row + from + 1] += d * middle;
            return;
        }
        const s = 1 / (right - left);
        const head = left - from;
        const a0 = 0.5 * s * (1 - head) * (1 - head);
        const tail = right - to + 1;
        const am = 0.5 * s * tail * tail;
        cells[row + from] += d * a0;
        if(to === from + 2)
        {
            cells[row + from + 1] += d * (1 - a0 - am);
            cells[row + to] += d * am;
            return;
        }
        const a1 = s * (1.5 - head);
        cells[row + from + 1] += d * (a1 - a0);
        for(let x = from + 2; x < to - 1; x++) { cells[row + x] += d * s; }
        cells[row + to - 1] += d * (1 - a1 - (to - from - 3) * s - am);
        cells[row + to] += d * am;
    }
}

export const rasterize = (polygons: number[][], width: number, height: number, rule: FillRule): Coverage | null =>
{
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for(const points of polygons)
    {
        for(let i = 0; i < points.length; i += 2)
        {
            minX = Math.min(minX, points[i]);
            maxX = Math.max(maxX, points[i]);
            minY = Math.min(minY, points[i + 1]);
            maxY = Math.max(maxY, points[i + 1]);
        }
    }
    const x = Math.max(0, Math.floor(minX));
    const y = Math.max(0, Math.floor(minY));
    const w = Math.min(width, Math.ceil(maxX)) - x;
    const h = Math.min(height, Math.ceil(maxY)) - y;
    if(!(w > 0 && h > 0)) { return null; }
    const accumulator = new Accumulator(w, h);
    for(const points of polygons)
    {
        for(let i = 0; i < points.length; i += 2)
        {
            const j = (i + 2) % points.length;
            accumulator.edge(points[i] - x, points[i + 1] - y, points[j] - x, points[j + 1] - y);
        }
    }
    const data = new Uint8Array(w * h);
    for(let row = 0; row < h; row++)
    {
        let sum = 0;
        for(let column = 0; column < w; column++)
        {
            sum += accumulator.cells[row * (w + 2) + column];
            const amount = Math.abs(sum);
            const folded = rule === "nonzero" ? Math.min(1, amount) : 1 - Math.abs((amount % 2) - 1);
            data[row * w + column] = Math.round(folded * 255);
        }
    }
    return { x, y, width: w, height: h, data };
};
