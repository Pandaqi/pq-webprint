import { multiply, type Matrix, type Rgb } from "../parse/values";
import type { ClipPart, GroupItem, ImageItem, Scene, SceneItem, ShapeItem } from "../scene/types";
import { flatten, rasterize, transformPoints, type Coverage } from "./coverage";
import { decodeImage, imageShader, paintShader, type Shader } from "./shader";
import { strokePolygons } from "./stroke";

export interface Surface
{
    width: number;
    height: number;
    data: Uint8ClampedArray;
}

interface Target
{
    surface: Surface;
    clip: Uint8Array | null;
    scale: Matrix;
    depth: number;
}

const MAX_GROUP_DEPTH = 8;

const createSurface = (width: number, height: number): Surface =>
{
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
};

const fill = (target: Target, coverage: Coverage | null, shader: Shader): void =>
{
    if(!coverage) { return; }
    const { surface, clip } = target;
    const color = [0, 0, 0, 0];
    for(let row = 0; row < coverage.height; row++)
    {
        const y = coverage.y + row;
        for(let column = 0; column < coverage.width; column++)
        {
            const amount = coverage.data[row * coverage.width + column];
            if(amount === 0) { continue; }
            const x = coverage.x + column;
            const pixel = y * surface.width + x;
            const masked = clip ? amount * clip[pixel] / 255 : amount;
            if(masked === 0) { continue; }
            shader(x + 0.5, y + 0.5, color);
            const alpha = color[3] * masked / 255;
            const keep = 1 - alpha;
            const at = pixel * 4;
            const data = surface.data;
            data[at] = color[0] * alpha + data[at] * keep;
            data[at + 1] = color[1] * alpha + data[at + 1] * keep;
            data[at + 2] = color[2] * alpha + data[at + 2] * keep;
            data[at + 3] = 255 * alpha + data[at + 3] * keep;
        }
    }
};

const scaleOf = (matrix: Matrix): number =>
{
    return Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]), 1e-6);
};

const drawShape = (target: Target, item: ShapeItem): void =>
{
    const device = multiply(target.scale, item.matrix);
    const detail = scaleOf(device);
    const lines = flatten(item.path, 0.2 / detail);
    const { width, height } = target.surface;
    const paintFill = (): void =>
    {
        if(!item.fill) { return; }
        const polygons = lines.map((line) => transformPoints(line.points, device));
        fill(target, rasterize(polygons, width, height, item.rule), paintShader(item.fill, device));
    };
    const paintStroke = (): void =>
    {
        if(!item.stroke) { return; }
        const polygons = strokePolygons(lines, item.stroke, detail).map((points) => transformPoints(points, device));
        fill(target, rasterize(polygons, width, height, "nonzero"), paintShader(item.stroke.paint, device));
    };
    const order = item.strokeFirst ? [paintStroke, paintFill] : [paintFill, paintStroke];
    for(const step of order) { step(); }
};

const drawImage = (target: Target, item: ImageItem): void =>
{
    const device = multiply(target.scale, item.matrix);
    const corners = transformPoints([0, 0, 1, 0, 1, 1, 0, 1], device);
    const coverage = rasterize([corners], target.surface.width, target.surface.height, "nonzero");
    if(coverage) { fill(target, coverage, imageShader(decodeImage(item), device)); }
};

const clipMask = (target: Target, parts: ClipPart[], parent: Uint8Array | null): Uint8Array =>
{
    const { width, height } = target.surface;
    const mask = new Uint8Array(width * height);
    for(const part of parts)
    {
        const device = multiply(target.scale, part.matrix);
        const polygons = flatten(part.path, 0.2 / scaleOf(device)).map((line) => transformPoints(line.points, device));
        const coverage = rasterize(polygons, width, height, part.rule);
        if(!coverage) { continue; }
        for(let row = 0; row < coverage.height; row++)
        {
            const base = (coverage.y + row) * width + coverage.x;
            for(let column = 0; column < coverage.width; column++)
            {
                mask[base + column] = Math.max(mask[base + column], coverage.data[row * coverage.width + column]);
            }
        }
    }
    if(!parent) { return mask; }
    for(let i = 0; i < mask.length; i++) { mask[i] = mask[i] * parent[i] / 255; }
    return mask;
};

const luminanceMask = (target: Target, items: SceneItem[], parent: Uint8Array | null): Uint8Array =>
{
    const layer = createSurface(target.surface.width, target.surface.height);
    drawItems({ ...target, surface: layer, clip: null, depth: target.depth + 1 }, items);
    const mask = new Uint8Array(layer.width * layer.height);
    for(let i = 0; i < mask.length; i++)
    {
        const value = 0.2126 * layer.data[i * 4] + 0.7152 * layer.data[i * 4 + 1] + 0.0722 * layer.data[i * 4 + 2];
        mask[i] = parent ? value * parent[i] / 255 : value;
    }
    return mask;
};

const composite = (below: Surface, above: Surface, opacity: number): void =>
{
    for(let at = 0; at < below.data.length; at += 4)
    {
        const alpha = above.data[at + 3] * opacity;
        if(alpha === 0) { continue; }
        const keep = 1 - alpha / 255;
        for(let c = 0; c < 4; c++) { below.data[at + c] = above.data[at + c] * opacity + below.data[at + c] * keep; }
    }
};

const drawGroup = (target: Target, group: GroupItem): void =>
{
    if(target.depth > MAX_GROUP_DEPTH) { throw new Error("SVG groups with effects are nested too deeply"); }
    let clip = target.clip;
    for(const parts of group.clips) { clip = clipMask(target, parts, clip); }
    if(group.mask) { clip = luminanceMask(target, group.mask, clip); }
    const inner = { ...target, clip, depth: target.depth + 1 };
    if(group.opacity >= 1) { drawItems(inner, group.items); return; }
    const layer = createSurface(target.surface.width, target.surface.height);
    drawItems({ ...inner, surface: layer }, group.items);
    composite(target.surface, layer, group.opacity);
};

const drawItems = (target: Target, items: SceneItem[]): void =>
{
    for(const item of items)
    {
        if(item.kind === "shape") { drawShape(target, item); continue; }
        if(item.kind === "image") { drawImage(target, item); continue; }
        drawGroup(target, item);
    }
};

export const renderScene = (scene: Scene, width: number, height: number, background: Rgb | null): Uint8Array =>
{
    const surface = createSurface(width, height);
    const scale: Matrix = [width / scene.width, 0, 0, height / scene.height, 0, 0];
    const target: Target = { surface, clip: null, scale, depth: 0 };
    if(background)
    {
        const page = rasterize([transformPoints([0, 0, scene.width, 0, scene.width, scene.height, 0, scene.height], scale)], width, height, "nonzero");
        fill(target, page, paintShader({ kind: "solid", rgb: background, alpha: 1 }, scale));
    }
    drawItems(target, scene.items);
    const rgba = new Uint8Array(surface.data.length);
    for(let at = 0; at < rgba.length; at += 4)
    {
        const alpha = surface.data[at + 3];
        rgba[at + 3] = alpha;
        if(alpha === 0) { continue; }
        for(let c = 0; c < 3; c++) { rgba[at + c] = Math.min(255, Math.round(surface.data[at + c] * 255 / alpha)); }
    }
    return rgba;
};
