import { decodeJpeg } from "../../shared/codec/jpeg-decode";
import { decodePng } from "../../shared/codec/png-decode";
import { invert, multiply, type Matrix } from "../parse/values";
import type { GradientPaint, ImageItem, Paint } from "../scene/types";

export type Shader = (x: number, y: number, out: number[]) => void;

const EMPTY: Shader = (_x, _y, out) => { out[0] = out[1] = out[2] = out[3] = 0; };

const spreadT = (t: number, spread: string): number =>
{
    if(spread === "repeat") { return t - Math.floor(t); }
    if(spread === "reflect") { return 1 - Math.abs((((t % 2) + 2) % 2) - 1); }
    return Math.max(0, Math.min(1, t));
};

const radialT = (x: number, y: number, c: number[]): number | null =>
{
    const [fx, fy, fr, cx, cy, r] = c;
    const dx = cx - fx;
    const dy = cy - fy;
    const dr = r - fr;
    const px = x - fx;
    const py = y - fy;
    const a = dx * dx + dy * dy - dr * dr;
    const b = -2 * (px * dx + py * dy + fr * dr);
    const k = px * px + py * py - fr * fr;
    if(Math.abs(a) < 1e-9) { return b === 0 ? null : -k / b; }
    const root = b * b - 4 * a * k;
    if(root < 0) { return null; }
    const first = (-b + Math.sqrt(root)) / (2 * a);
    const second = (-b - Math.sqrt(root)) / (2 * a);
    return Math.max(first, second);
};

const gradientShader = (paint: GradientPaint, device: Matrix): Shader =>
{
    const inverse = invert(multiply(device, paint.matrix));
    if(!inverse) { return EMPTY; }
    const [x1, y1, x2, y2] = paint.coords;
    const length = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const stops = paint.stops;
    return (x, y, out) =>
    {
        const gx = inverse[0] * x + inverse[2] * y + inverse[4];
        const gy = inverse[1] * x + inverse[3] * y + inverse[5];
        const raw = paint.radial ? radialT(gx, gy, paint.coords) : ((gx - x1) * (x2 - x1) + (gy - y1) * (y2 - y1)) / length;
        const t = spreadT(raw ?? 1, paint.spread);
        let i = 0;
        while(i < stops.length - 1 && stops[i + 1].offset <= t) { i++; }
        const a = stops[i];
        const b = stops[Math.min(i + 1, stops.length - 1)];
        const span = b.offset - a.offset;
        const f = span > 0 ? Math.max(0, Math.min(1, (t - a.offset) / span)) : 0;
        out[0] = a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f;
        out[1] = a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f;
        out[2] = a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f;
        out[3] = (a.alpha + (b.alpha - a.alpha) * f) * paint.alpha;
    };
};

export const paintShader = (paint: Paint, device: Matrix): Shader =>
{
    if(paint.kind === "gradient") { return gradientShader(paint, device); }
    const [r, g, b] = paint.rgb;
    return (_x, _y, out) => { out[0] = r; out[1] = g; out[2] = b; out[3] = paint.alpha; };
};

export interface Bitmap
{
    width: number;
    height: number;
    rgba: Uint8Array;
}

export const decodeImage = (item: ImageItem): Bitmap =>
{
    return item.format === "png" ? decodePng(item.bytes) : decodeJpeg(item.bytes);
};

const halve = (source: Bitmap): Bitmap =>
{
    const width = Math.max(1, source.width >> 1);
    const height = Math.max(1, source.height >> 1);
    const rgba = new Uint8Array(width * height * 4);
    for(let y = 0; y < height; y++)
    {
        const rows = [Math.min(y * 2, source.height - 1), Math.min(y * 2 + 1, source.height - 1)];
        for(let x = 0; x < width; x++)
        {
            const columns = [Math.min(x * 2, source.width - 1), Math.min(x * 2 + 1, source.width - 1)];
            const sum = [0, 0, 0, 0];
            for(let k = 0; k < 4; k++)
            {
                const at = (rows[k >> 1] * source.width + columns[k & 1]) * 4;
                const alpha = source.rgba[at + 3];
                sum[0] += source.rgba[at] * alpha;
                sum[1] += source.rgba[at + 1] * alpha;
                sum[2] += source.rgba[at + 2] * alpha;
                sum[3] += alpha;
            }
            const to = (y * width + x) * 4;
            rgba[to + 3] = Math.round(sum[3] / 4);
            for(let c = 0; c < 3; c++) { rgba[to + c] = sum[3] > 0 ? Math.round(sum[c] / sum[3]) : 0; }
        }
    }
    return { width, height, rgba };
};

export const imageShader = (bitmap: Bitmap, device: Matrix): Shader =>
{
    const wide = Math.hypot(device[0], device[1]);
    const high = Math.hypot(device[2], device[3]);
    let source = bitmap;
    while(source.width > wide * 2 && source.height > high * 2 && source.width > 1 && source.height > 1) { source = halve(source); }
    const inverse = invert(device);
    if(!inverse) { return EMPTY; }
    const { width, height, rgba } = source;
    return (x, y, out) =>
    {
        const u = (inverse[0] * x + inverse[2] * y + inverse[4]) * width - 0.5;
        const v = (inverse[1] * x + inverse[3] * y + inverse[5]) * height - 0.5;
        const fx = u - Math.floor(u);
        const fy = v - Math.floor(v);
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for(let k = 0; k < 4; k++)
        {
            const sx = Math.max(0, Math.min(width - 1, Math.floor(u) + (k & 1)));
            const sy = Math.max(0, Math.min(height - 1, Math.floor(v) + (k >> 1)));
            const weight = ((k & 1) ? fx : 1 - fx) * ((k >> 1) ? fy : 1 - fy);
            const at = (sy * width + sx) * 4;
            const alpha = rgba[at + 3] * weight;
            r += rgba[at] * alpha;
            g += rgba[at + 1] * alpha;
            b += rgba[at + 2] * alpha;
            a += alpha;
        }
        out[0] = a > 0 ? r / a : 0;
        out[1] = a > 0 ? g / a : 0;
        out[2] = a > 0 ? b / a : 0;
        out[3] = a / 255;
    };
};
