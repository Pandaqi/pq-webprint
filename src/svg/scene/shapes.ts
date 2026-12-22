import { arcToCurves, parsePath, type Segment } from "../parse/path-data";
import { numbersIn, parseLength, type Matrix } from "../parse/values";
import type { XmlElement } from "../parse/xml";

export interface Box
{
    x: number;
    y: number;
    width: number;
    height: number;
}

export const lengthOf = (element: XmlElement, name: string, percentOf: number, fontSize: number, fallback = 0): number =>
{
    return parseLength(element.attrs.get(name), percentOf, fontSize, fallback);
};

export const rectPath = (x: number, y: number, width: number, height: number, rx = 0, ry = 0): Segment[] =>
{
    const a = Math.min(rx, width / 2);
    const b = Math.min(ry, height / 2);
    if(a <= 0 || b <= 0)
    {
        return [["M", x, y], ["L", x + width, y], ["L", x + width, y + height], ["L", x, y + height], ["Z"]];
    }
    const corner = (fx: number, fy: number, tx: number, ty: number): Segment[] => arcToCurves(fx, fy, a, b, 0, false, true, tx, ty);
    return [
        ["M", x + a, y], ["L", x + width - a, y], ...corner(x + width - a, y, x + width, y + b),
        ["L", x + width, y + height - b], ...corner(x + width, y + height - b, x + width - a, y + height),
        ["L", x + a, y + height], ...corner(x + a, y + height, x, y + height - b),
        ["L", x, y + b], ...corner(x, y + b, x + a, y), ["Z"],
    ];
};

const ellipsePath = (cx: number, cy: number, rx: number, ry: number): Segment[] =>
{
    if(rx <= 0 || ry <= 0) { return []; }
    return [
        ["M", cx + rx, cy],
        ...arcToCurves(cx + rx, cy, rx, ry, 0, false, true, cx - rx, cy),
        ...arcToCurves(cx - rx, cy, rx, ry, 0, false, true, cx + rx, cy),
        ["Z"],
    ];
};

const polyPath = (element: XmlElement, closed: boolean): Segment[] =>
{
    const values = numbersIn(element.attrs.get("points") ?? "");
    const path: Segment[] = [];
    for(let i = 0; i + 1 < values.length; i += 2)
    {
        path.push([i === 0 ? "M" : "L", values[i], values[i + 1]]);
    }
    if(closed && path.length > 0) { path.push(["Z"]); }
    return path;
};

export const shapePath = (element: XmlElement, viewport: [number, number], size: number): Segment[] | null =>
{
    const [vw, vh] = viewport;
    const x = (name: string, fallback = 0): number => lengthOf(element, name, vw, size, fallback);
    const y = (name: string, fallback = 0): number => lengthOf(element, name, vh, size, fallback);
    const diagonal = Math.hypot(vw, vh) / Math.SQRT2;
    if(element.name === "path") { return parsePath(element.attrs.get("d") ?? ""); }
    if(element.name === "rect")
    {
        const width = x("width");
        const height = y("height");
        const empty = width <= 0 || height <= 0;
        const rx = x("rx", -1);
        const ry = y("ry", -1);
        const radiusX = rx < 0 ? Math.max(ry, 0) : rx;
        const radiusY = ry < 0 ? Math.max(rx, 0) : ry;
        return empty ? [] : rectPath(x("x"), y("y"), width, height, radiusX, radiusY);
    }
    if(element.name === "circle")
    {
        const r = lengthOf(element, "r", diagonal, size);
        return ellipsePath(x("cx"), y("cy"), r, r);
    }
    if(element.name === "ellipse") { return ellipsePath(x("cx"), y("cy"), x("rx"), y("ry")); }
    if(element.name === "line") { return [["M", x("x1"), y("y1")], ["L", x("x2"), y("y2")]]; }
    if(element.name === "polyline") { return polyPath(element, false); }
    if(element.name === "polygon") { return polyPath(element, true); }
    return null;
};

export const boundsOf = (path: Segment[]): Box =>
{
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for(const segment of path)
    {
        for(let i = 1; i + 1 < segment.length; i += 2)
        {
            minX = Math.min(minX, segment[i] as number);
            maxX = Math.max(maxX, segment[i] as number);
            minY = Math.min(minY, segment[i + 1] as number);
            maxY = Math.max(maxY, segment[i + 1] as number);
        }
    }
    if(minX > maxX) { return { x: 0, y: 0, width: 0, height: 0 }; }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};

export const viewBoxMatrix = (viewBox: string | undefined, preserve: string | undefined, width: number, height: number): Matrix | null =>
{
    const [x, y, w, h] = numbersIn(viewBox ?? "");
    if(h === undefined || w <= 0 || h <= 0) { return null; }
    const [align = "xMidYMid", mode = "meet"] = (preserve ?? "").trim().split(/\s+/).filter((part) => part !== "defer" && part !== "");
    let sx = width / w;
    let sy = height / h;
    if(align !== "none") { sx = sy = mode === "slice" ? Math.max(sx, sy) : Math.min(sx, sy); }
    const shift = (spare: number, axis: string): number =>
    {
        if(align.includes(`${axis}Min`)) { return 0; }
        return align.includes(`${axis}Max`) ? spare : spare / 2;
    };
    const tx = align === "none" ? 0 : shift(width - w * sx, "x");
    const ty = align === "none" ? 0 : shift(height - h * sy, "Y");
    return [sx, 0, 0, sy, tx - x * sx, ty - y * sy];
};
