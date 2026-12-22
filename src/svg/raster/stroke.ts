import type { Stroke } from "../scene/types";
import type { Polyline } from "./coverage";

type Point = [number, number];

const oriented = (points: Point[]): number[] =>
{
    let area = 0;
    for(let i = 0; i < points.length; i++)
    {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        area += x0 * y1 - x1 * y0;
    }
    if(area < 0) { points.reverse(); }
    return points.flat();
};

const disk = (center: Point, radius: number, detail: number): number[] =>
{
    const steps = Math.max(8, Math.min(96, Math.ceil(Math.sqrt(radius * detail) * 5)));
    const points: Point[] = [];
    for(let i = 0; i < steps; i++)
    {
        const a = i / steps * Math.PI * 2;
        points.push([center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius]);
    }
    return oriented(points);
};

const unit = (a: Point, b: Point): Point =>
{
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
};

const join = (before: Point, at: Point, after: Point, stroke: Stroke, detail: number): number[] | null =>
{
    const half = stroke.width / 2;
    const d1 = unit(before, at);
    const d2 = unit(at, after);
    const turn = d1[0] * d2[1] - d1[1] * d2[0];
    if(Math.abs(turn) < 1e-6 && d1[0] * d2[0] + d1[1] * d2[1] > 0) { return null; }
    if(stroke.join === "round") { return disk(at, half, detail); }
    const side = turn > 0 ? -1 : 1;
    const p1: Point = [at[0] - d1[1] * half * side, at[1] + d1[0] * half * side];
    const p2: Point = [at[0] - d2[1] * half * side, at[1] + d2[0] * half * side];
    const cosine = d1[0] * d2[0] + d1[1] * d2[1];
    const ratio = 1 / Math.sqrt(Math.max(1e-9, (1 + cosine) / 2));
    if(stroke.join === "bevel" || ratio > stroke.miter) { return oriented([at, p1, p2]); }
    const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / turn;
    return oriented([at, p1, [p1[0] + d1[0] * t, p1[1] + d1[1] * t], p2]);
};

const cap = (end: Point, toward: Point, stroke: Stroke, detail: number): number[] | null =>
{
    const half = stroke.width / 2;
    if(stroke.cap === "round") { return disk(end, half, detail); }
    if(stroke.cap === "butt") { return null; }
    const [dx, dy] = unit(toward, end);
    const nx = -dy * half;
    const ny = dx * half;
    return oriented([
        [end[0] + nx, end[1] + ny], [end[0] + nx + dx * half, end[1] + ny + dy * half],
        [end[0] - nx + dx * half, end[1] - ny + dy * half], [end[0] - nx, end[1] - ny],
    ]);
};

const pointsOf = (line: Polyline): Point[] =>
{
    const out: Point[] = [];
    const push = (x: number, y: number): void =>
    {
        const last = out[out.length - 1];
        if(last && Math.hypot(x - last[0], y - last[1]) < 1e-7) { return; }
        out.push([x, y]);
    };
    for(let i = 0; i < line.points.length; i += 2) { push(line.points[i], line.points[i + 1]); }
    if(line.closed && out.length > 1) { push(out[0][0], out[0][1]); }
    return out;
};

const dashed = (points: Point[], dash: number[], offset: number): Point[][] =>
{
    const total = dash.reduce((sum, value) => sum + value, 0);
    let remaining = ((offset % total) + total) % total;
    let index = 0;
    while(remaining >= dash[index])
    {
        remaining -= dash[index];
        index = (index + 1) % dash.length;
    }
    let left = dash[index] - remaining;
    const pieces: Point[][] = [];
    let piece: Point[] = index % 2 === 0 ? [points[0]] : [];
    for(let i = 1; i < points.length && pieces.length < 20_000; i++)
    {
        let from = points[i - 1];
        const to = points[i];
        let length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        while(length > left)
        {
            const t = left / length;
            const cut: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
            if(piece.length > 0) { pieces.push([...piece, cut]); }
            index = (index + 1) % dash.length;
            piece = index % 2 === 0 ? [cut] : [];
            length -= left;
            left = dash[index];
            from = cut;
        }
        left -= length;
        if(piece.length > 0) { piece.push(to); }
    }
    if(piece.length > 1) { pieces.push(piece); }
    return pieces;
};

const strokeRun = (points: Point[], closed: boolean, stroke: Stroke, detail: number, out: number[][]): void =>
{
    const half = stroke.width / 2;
    for(let i = 1; i < points.length; i++)
    {
        const a = points[i - 1];
        const b = points[i];
        const [dx, dy] = unit(a, b);
        const nx = -dy * half;
        const ny = dx * half;
        out.push(oriented([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]));
    }
    const last = points.length - 1;
    const joints = closed ? last : last - 1;
    for(let i = 0; i < joints; i++)
    {
        const shape = join(points[i], points[(i + 1) % last || last], points[(i + 2) % last || last], stroke, detail);
        if(shape) { out.push(shape); }
    }
    if(closed) { return; }
    for(const shape of [cap(points[0], points[1], stroke, detail), cap(points[last], points[last - 1], stroke, detail)])
    {
        if(shape) { out.push(shape); }
    }
};

export const strokePolygons = (lines: Polyline[], stroke: Stroke, detail: number): number[][] =>
{
    const out: number[][] = [];
    for(const line of lines)
    {
        const points = pointsOf(line);
        if(points.length < 2)
        {
            const dot = stroke.cap !== "butt" && (line.points.length > 2 || line.closed);
            out.push(...dot ? [disk(points[0], stroke.width / 2, detail)] : []);
            continue;
        }
        if(stroke.dash.length === 0)
        {
            strokeRun(points, line.closed, stroke, detail, out);
            continue;
        }
        for(const piece of dashed(points, stroke.dash, stroke.dashOffset))
        {
            const clean = pointsOf({ points: piece.flat(), closed: false });
            if(clean.length > 1) { strokeRun(clean, false, stroke, detail, out); }
        }
    }
    return out;
};
