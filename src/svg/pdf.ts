import { PdfDocument, PdfPage } from "../pdf/core/document";
import type { PdfImageHandle } from "../pdf/core/types";
import { formatNumber } from "../shared/bytes";
import { readJpegInfo } from "../shared/codec/jpeg-decode";
import type { Segment } from "./parse/path-data";
import { multiply, type Matrix, type Rgb } from "./parse/values";
import { flatten } from "./raster/coverage";
import { strokePolygons } from "./raster/stroke";
import type { ClipPart, GradientPaint, GroupItem, ImageItem, Paint, Scene, SceneItem, ShapeItem, Stop, Stroke } from "./scene/types";

export interface PdfBox
{
    x: number;
    y: number;
    width: number;
    height: number;
}

interface Target
{
    page: PdfPage;
    document: PdfDocument;
    base: Matrix;
    images: Map<Uint8Array, PdfImageHandle>;
}

const gradientNeedsRaster = (paint: Paint | null | undefined): boolean =>
{
    if(paint?.kind !== "gradient") { return false; }
    return paint.spread !== "pad" || paint.stops.some((stop) => stop.alpha !== paint.stops[0].alpha);
};

export const needsRaster = (items: SceneItem[]): boolean =>
{
    return items.some((item) =>
    {
        if(item.kind === "shape") { return gradientNeedsRaster(item.fill) || gradientNeedsRaster(item.stroke?.paint); }
        return item.kind === "group" && (item.mask !== null || needsRaster(item.items));
    });
};

const numbers = (values: number[]): string => values.map(formatNumber).join(" ");

const pathOperators = (path: Segment[], m: Matrix | null): string =>
{
    const map = (x: number, y: number): number[] => m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y];
    return path.map((segment) =>
    {
        if(segment[0] === "Z") { return "h"; }
        const out: number[] = [];
        for(let i = 1; i < segment.length; i += 2) { out.push(...map(segment[i] as number, segment[i + 1] as number)); }
        return `${numbers(out)} ${segment[0].toLowerCase()}`;
    }).join("\n");
};

const colorOperator = (rgb: Rgb, stroke: boolean): string =>
{
    return `${numbers(rgb.map((value) => value / 255))} ${stroke ? "RG" : "rg"}`;
};

const interpolation = (from: Stop, to: Stop): string =>
{
    return `<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [${numbers(from.rgb.map((v) => v / 255))}] /C1 [${numbers(to.rgb.map((v) => v / 255))}] >>`;
};

const shadingDict = (paint: GradientPaint): string =>
{
    const stops = [...paint.stops];
    if(stops[0].offset > 0) { stops.unshift({ ...stops[0], offset: 0 }); }
    if(stops[stops.length - 1].offset < 1) { stops.push({ ...stops[stops.length - 1], offset: 1 }); }
    const parts = stops.slice(1).map((stop, i) => interpolation(stops[i], stop));
    let previous = 0;
    const bounds = stops.slice(1, -1).map((stop) =>
    {
        previous = Math.max(stop.offset, previous + 0.0001);
        return previous;
    });
    const encode = parts.map(() => "0 1").join(" ");
    const blend = parts.length === 1
        ? parts[0]
        : `<< /FunctionType 3 /Domain [0 1] /Functions [${parts.join(" ")}] /Bounds [${numbers(bounds)}] /Encode [${encode}] >>`;
    return `<< /ShadingType ${paint.radial ? 3 : 2} /ColorSpace /DeviceRGB /Coords [${numbers(paint.coords)}] /Function ${blend} /Extend [true true] >>`;
};

const opacityOf = (paint: Paint): number =>
{
    return paint.kind === "solid" ? paint.alpha : paint.alpha * paint.stops[0].alpha;
};

const strokeState = (stroke: Stroke): string =>
{
    const cap = ["butt", "round", "square"].indexOf(stroke.cap);
    const join = ["miter", "round", "bevel"].indexOf(stroke.join);
    return `${formatNumber(stroke.width)} w ${cap} J ${join} j ${formatNumber(stroke.miter)} M [${numbers(stroke.dash)}] ${formatNumber(stroke.dashOffset)} d`;
};

const scoped = (page: PdfPage, matrix: Matrix, draw: () => void): void =>
{
    page.raw("q");
    page.raw(`${numbers(matrix)} cm`);
    draw();
    page.raw("Q");
};

const paintGradient = (page: PdfPage, paint: GradientPaint, clip: string): void =>
{
    page.raw("q");
    page.raw(clip);
    page.setAlpha(opacityOf(paint));
    page.raw(`${numbers(paint.matrix)} cm`);
    page.drawShading(shadingDict(paint));
    page.raw("Q");
};

const fillShape = (page: PdfPage, item: ShapeItem, paint: Paint): void =>
{
    const star = item.rule === "evenodd" ? "*" : "";
    const path = pathOperators(item.path, null);
    if(paint.kind === "gradient") { paintGradient(page, paint, `${path}\nW${star} n`); return; }
    page.raw("q");
    page.setAlpha(paint.alpha);
    page.raw(`${colorOperator(paint.rgb, false)}\n${path}\nf${star}`);
    page.raw("Q");
};

const polygonPath = (points: number[]): string =>
{
    let text = "";
    for(let i = 0; i < points.length; i += 2)
    {
        text += `${numbers([points[i], points[i + 1]])} ${i === 0 ? "m" : "l"} `;
    }
    return `${text}h`;
};

const strokeShape = (page: PdfPage, item: ShapeItem, stroke: Stroke): void =>
{
    const paint = stroke.paint;
    if(paint.kind === "gradient")
    {
        const scale = Math.max(Math.hypot(item.matrix[0], item.matrix[1]), 1);
        const outline = strokePolygons(flatten(item.path, 0.1 / scale), stroke, scale * 2)
            .map(polygonPath);
        paintGradient(page, paint, `${outline.join("\n")}\nW n`);
        return;
    }
    page.raw("q");
    page.setAlpha(paint.alpha);
    page.raw(`${colorOperator(paint.rgb, true)}\n${strokeState(stroke)}\n${pathOperators(item.path, null)}\nS`);
    page.raw("Q");
};

const drawShape = (target: Target, item: ShapeItem): void =>
{
    const { page } = target;
    scoped(page, multiply(target.base, item.matrix), () =>
    {
        const paintFill = (): void => { if(item.fill) { fillShape(page, item, item.fill); } };
        const paintStroke = (): void => { if(item.stroke) { strokeShape(page, item, item.stroke); } };
        const order = item.strokeFirst ? [paintStroke, paintFill] : [paintFill, paintStroke];
        for(const step of order) { step(); }
    });
};

const grayOrRgb = (components: number): "DeviceGray" | "DeviceRGB" => components === 1 ? "DeviceGray" : "DeviceRGB";

const embed = (target: Target, item: ImageItem): PdfImageHandle =>
{
    const existing = target.images.get(item.bytes);
    if(existing) { return existing; }
    const components = item.format === "jpeg" ? readJpegInfo(item.bytes).components : 0;
    const handle = item.format === "png"
        ? target.document.addPng(item.bytes)
        : target.document.addImage({
            width: item.width, height: item.height, format: "jpeg", data: item.bytes,
            colorSpace: grayOrRgb(components),
        });
    target.images.set(item.bytes, handle);
    return handle;
};

const drawImageItem = (target: Target, item: ImageItem): void =>
{
    if(item.format === "jpeg" && readJpegInfo(item.bytes).components === 4) { throw new Error("CMYK JPEG pictures are not supported"); }
    const { page } = target;
    const matrix = multiply(multiply(target.base, item.matrix), [1, 0, 0, -1, 0, 1]);
    scoped(page, matrix, () =>
    {
        page.drawImage(embed(target, item), { x: 0, y: page.height - 1, width: 1, height: 1 });
    });
};

const clipOperators = (target: Target, parts: ClipPart[]): string =>
{
    if(parts.length === 0) { return "0 0 0 0 re\nW n"; }
    const paths = parts.map((part) => pathOperators(part.path, multiply(target.base, part.matrix))).join("\n");
    return `${paths}\nW${parts.length === 1 && parts[0].rule === "evenodd" ? "*" : ""} n`;
};

const drawGroup = (target: Target, group: GroupItem): void =>
{
    const { page, document } = target;
    page.raw("q");
    for(const parts of group.clips) { page.raw(clipOperators(target, parts)); }
    if(group.opacity >= 1)
    {
        drawItems(target, group.items);
        page.raw("Q");
        return;
    }
    const layer = new PdfPage(page.width, page.height, document);
    drawItems({ ...target, page: layer }, group.items);
    page.drawTemplate({ ...document.addTemplate(layer), group: true }, { opacity: group.opacity });
    page.raw("Q");
};

const drawItems = (target: Target, items: SceneItem[]): void =>
{
    for(const item of items)
    {
        if(item.kind === "shape") { drawShape(target, item); continue; }
        if(item.kind === "image") { drawImageItem(target, item); continue; }
        drawGroup(target, item);
    }
};

export const drawScene = (document: PdfDocument, page: PdfPage, scene: Scene, box: PdfBox): void =>
{
    const scale: Matrix = [box.width / scene.width, 0, 0, box.height / scene.height, box.x, box.y];
    const base = multiply([1, 0, 0, -1, 0, page.height], scale);
    drawItems({ page, document, base, images: new Map() }, scene.items);
};
