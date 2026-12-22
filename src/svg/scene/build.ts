import { parseStyleSheet } from "../parse/css";
import type { Segment } from "../parse/path-data";
import { IDENTITY, multiply, parseLength, parseTransform, translate, type Matrix } from "../parse/values";
import { elementsOf, parseXml, textOf, type XmlElement } from "../parse/xml";
import { parseOutlineFont } from "../../shared/font/outline-font";
import { imageItem } from "./image";
import { hrefOf, referenced, resolvePaint, resolveStroke } from "./paint";
import { boundsOf, lengthOf, rectPath, shapePath, viewBoxMatrix, type Box } from "./shapes";
import { computeStyle, numberStyle, unitStyle } from "./style";
import { layoutText } from "./text";
import type { BuildContext, ClipPart, FillRule, Node, Scene, SceneItem, ShapeItem, Style, SvgOptions } from "./types";

const MAX_USES = 5000;
const IGNORED = new Set([
    "defs", "title", "desc", "metadata", "style", "script", "linearGradient", "radialGradient", "clipPath",
    "mask", "symbol", "marker", "filter", "pattern", "sodipodi:namedview",
]);

const paintShape = (path: Segment[], style: Style, matrix: Matrix, context: BuildContext): SceneItem | null =>
{
    if(path.length === 0 || style.get("visibility") === "hidden") { return null; }
    const box = boundsOf(path);
    const fill = resolvePaint(style.get("fill") ?? "black", style, unitStyle(style, "fill-opacity"), box, context);
    const stroke = resolveStroke(style, box, context);
    if(!fill && !stroke) { return null; }
    const rule: FillRule = style.get("fill-rule") === "evenodd" ? "evenodd" : "nonzero";
    const strokeFirst = (style.get("paint-order") ?? "").trim().startsWith("stroke");
    return { kind: "shape", path, matrix, fill, rule, stroke, strokeFirst };
};

const childNode = (element: XmlElement, parent: Node, context: BuildContext): Node | null =>
{
    const style = computeStyle(element, parent.style, context);
    if(style.get("display") === "none") { return null; }
    return { element, style, matrix: multiply(parent.matrix, parseTransform(element.attrs.get("transform"))) };
};

const clipParts = (node: Node, context: BuildContext, depth: number): ClipPart[] =>
{
    const { element, style, matrix } = node;
    const size = numberStyle(style, "font-size", 16);
    const rule: FillRule = style.get("clip-rule") === "evenodd" ? "evenodd" : "nonzero";
    if(element.name === "text") { return layoutText(element, style, context).map((run) => ({ path: run.path, matrix, rule })); }
    if(element.name === "use" && depth < 4)
    {
        const target = referenced(hrefOf(element), context);
        const moved = multiply(matrix, translate(lengthOf(element, "x", context.viewport[0], size), lengthOf(element, "y", context.viewport[1], size)));
        const child = target ? childNode(target, { element, style, matrix: moved }, context) : null;
        return child ? clipParts(child, context, depth + 1) : [];
    }
    const path = shapePath(element, context.viewport, size);
    return path && path.length > 0 ? [{ path, matrix, rule }] : [];
};

const clipOf = (node: Node, box: () => Box, context: BuildContext): ClipPart[] | null =>
{
    const value = node.style.get("clip-path");
    if(!value || value === "none") { return null; }
    const target = referenced(value, context);
    if(target?.name !== "clipPath") { context.issues.add("clip-path value"); return null; }
    let matrix = multiply(node.matrix, parseTransform(target.attrs.get("transform")));
    if(target.attrs.get("clipPathUnits") === "objectBoundingBox")
    {
        const bounds = box();
        matrix = multiply(matrix, [bounds.width, 0, 0, bounds.height, bounds.x, bounds.y]);
    }
    const holder: Node = { element: target, style: computeStyle(target, node.style, context), matrix };
    if(holder.style.get("clip-path")) { context.issues.add("nested clip-path"); }
    return elementsOf(target).flatMap((child) =>
    {
        const inner = childNode(child, holder, context);
        return inner ? clipParts(inner, context, 0) : [];
    });
};

const boxOfElement = (node: Node, context: BuildContext): Box =>
{
    const size = numberStyle(node.style, "font-size", 16);
    const direct = shapePath(node.element, context.viewport, size);
    if(direct) { return boundsOf(direct); }
    if(node.element.name === "image")
    {
        const [vw, vh] = context.viewport;
        const at = (name: string, percent: number): number => lengthOf(node.element, name, percent, size);
        return boundsOf(rectPath(at("x", vw), at("y", vh), at("width", vw), at("height", vh)));
    }
    context.issues.add("bounding-box units on a group");
    return { x: 0, y: 0, width: context.viewport[0], height: context.viewport[1] };
};

const maskOf = (node: Node, context: BuildContext, depth: number): SceneItem[] | null =>
{
    const value = node.style.get("mask");
    if(!value || value === "none") { return null; }
    const target = referenced(value, context);
    if(target?.name !== "mask" || depth > 2) { context.issues.add("mask value"); return null; }
    let matrix = node.matrix;
    if(target.attrs.get("maskContentUnits") === "objectBoundingBox")
    {
        const bounds = boxOfElement(node, context);
        matrix = multiply(matrix, [bounds.width, 0, 0, bounds.height, bounds.x, bounds.y]);
    }
    const holder: Node = { element: target, style: computeStyle(target, node.style, context), matrix };
    holder.style.delete("mask");
    return buildChildren(holder, context, depth + 1);
};

const fade = (shape: ShapeItem, opacity: number): void =>
{
    shape.fill = shape.fill ? { ...shape.fill, alpha: shape.fill.alpha * opacity } : null;
    const stroke = shape.stroke;
    shape.stroke = stroke ? { ...stroke, paint: { ...stroke.paint, alpha: stroke.paint.alpha * opacity } } : null;
};

const wrap = (node: Node, items: SceneItem[], context: BuildContext, depth: number): SceneItem[] =>
{
    if(items.length === 0) { return items; }
    const clip = clipOf(node, () => boxOfElement(node, context), context);
    const mask = maskOf(node, context, depth);
    let opacity = unitStyle(node.style, "opacity");
    const only = items.length === 1 ? items[0] : null;
    if(opacity < 1 && only?.kind === "shape" && !(only.fill && only.stroke))
    {
        fade(only, opacity);
        opacity = 1;
    }
    if(opacity >= 1 && !clip && !mask) { return items; }
    return [{ kind: "group", opacity, clips: clip ? [clip] : [], mask, items }];
};

const buildViewport = (node: Node, target: XmlElement, width: number, height: number, context: BuildContext, depth: number): SceneItem[] =>
{
    const viewBox = viewBoxMatrix(target.attrs.get("viewBox"), target.attrs.get("preserveAspectRatio"), width, height);
    const matrix = multiply(node.matrix, viewBox ?? IDENTITY);
    const outer = context.viewport;
    const box = target.attrs.get("viewBox")?.trim().split(/[\s,]+/).map(Number);
    context.viewport = viewBox && box ? [box[2], box[3]] : [width, height];
    const items = buildChildren({ element: target, style: node.style, matrix }, context, depth);
    context.viewport = outer;
    if(items.length === 0 || target.attrs.get("overflow") === "visible") { return items; }
    const clip = [{ path: rectPath(0, 0, width, height), matrix: node.matrix, rule: "nonzero" as const }];
    return [{ kind: "group", opacity: 1, clips: [clip], mask: null, items }];
};

const buildUse = (node: Node, context: BuildContext, depth: number): SceneItem[] =>
{
    const target = referenced(hrefOf(node.element), context);
    context.uses++;
    if(!target || context.uses > MAX_USES || depth > 12) { return []; }
    const [vw, vh] = context.viewport;
    const size = numberStyle(node.style, "font-size", 16);
    const moved = multiply(node.matrix, translate(lengthOf(node.element, "x", vw, size), lengthOf(node.element, "y", vh, size)));
    const holder: Node = { element: node.element, style: node.style, matrix: moved };
    if(target.name !== "symbol" && target.name !== "svg")
    {
        return buildElement(target, holder, context, depth + 1);
    }
    const width = lengthOf(node.element, "width", vw, size, lengthOf(target, "width", vw, size, vw));
    const height = lengthOf(node.element, "height", vh, size, lengthOf(target, "height", vh, size, vh));
    const style = computeStyle(target, node.style, context);
    return buildViewport({ element: target, style, matrix: moved }, target, width, height, context, depth + 1);
};

const buildContent = (node: Node, context: BuildContext, depth: number): SceneItem[] =>
{
    const { element, style, matrix } = node;
    const name = element.name;
    const size = numberStyle(style, "font-size", 16);
    if(name === "g" || name === "a") { return buildChildren(node, context, depth); }
    if(name === "switch")
    {
        const first = elementsOf(element)[0];
        return first ? buildElement(first, node, context, depth) : [];
    }
    if(name === "use") { return buildUse(node, context, depth); }
    if(name === "svg")
    {
        const [vw, vh] = context.viewport;
        const moved = multiply(matrix, translate(lengthOf(element, "x", vw, size), lengthOf(element, "y", vh, size)));
        const width = lengthOf(element, "width", vw, size, vw);
        const height = lengthOf(element, "height", vh, size, vh);
        return buildViewport({ element, style, matrix: moved }, element, width, height, context, depth + 1);
    }
    if(name === "image")
    {
        const item = style.get("visibility") === "hidden" ? null : imageItem(node, context);
        return item ? [item] : [];
    }
    if(name === "text")
    {
        return layoutText(element, style, context)
            .map((run) => paintShape(run.path, run.style, matrix, context))
            .filter((item) => item !== null);
    }
    const path = shapePath(element, context.viewport, size);
    if(path === null)
    {
        context.issues.add(name.includes(":") ? "" : `<${name}>`);
        return [];
    }
    const item = paintShape(path, style, matrix, context);
    return item ? [item] : [];
};

const buildElement = (element: XmlElement, parent: Node, context: BuildContext, depth: number): SceneItem[] =>
{
    if(IGNORED.has(element.name)) { return []; }
    const node = childNode(element, parent, context);
    if(!node) { return []; }
    return wrap(node, buildContent(node, context, depth), context, depth);
};

const buildChildren = (node: Node, context: BuildContext, depth: number): SceneItem[] =>
{
    const items: SceneItem[] = [];
    for(const child of elementsOf(node.element))
    {
        for(const item of buildElement(child, node, context, depth)) { items.push(item); }
    }
    return items;
};

const index = (element: XmlElement, context: BuildContext): void =>
{
    const id = element.attrs.get("id");
    if(id && !context.ids.has(id)) { context.ids.set(id, element); }
    if(element.name === "style")
    {
        for(const rule of parseStyleSheet(textOf(element), context.issues)) { context.rules.push(rule); }
    }
    for(const child of elementsOf(element)) { index(child, context); }
};

export const svgSize = (root: XmlElement): { width: number; height: number } =>
{
    const box = (root.attrs.get("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
    const boxWidth = box.length === 4 && box[2] > 0 ? box[2] : 0;
    const boxHeight = box.length === 4 && box[3] > 0 ? box[3] : 0;
    const read = (name: string, fallback: number): number =>
    {
        const value = root.attrs.get(name);
        return value === undefined || value.trim().endsWith("%") ? fallback : parseLength(value, 0, 16, fallback);
    };
    let width = read("width", 0);
    let height = read("height", 0);
    if(width <= 0 && height > 0 && boxHeight > 0) { width = height * boxWidth / boxHeight; }
    if(height <= 0 && width > 0 && boxWidth > 0) { height = width * boxHeight / boxWidth; }
    width = width > 0 ? width : boxWidth;
    height = height > 0 ? height : boxHeight;
    if(!(width > 0) || !(height > 0)) { throw new Error("Invalid SVG: it has no size (set width and height, or a viewBox)"); }
    return { width, height };
};

export const buildScene = (source: string, options: SvgOptions = {}): Scene =>
{
    const root = parseXml(source);
    const { width, height } = svgSize(root);
    const context: BuildContext = {
        ids: new Map(), rules: [], issues: new Set(), viewport: [width, height], uses: 0,
        fonts: (options.fonts ?? []).map(parseOutlineFont),
    };
    index(root, context);
    context.rules.sort((a, b) => a.specificity - b.specificity);
    const style = computeStyle(root, new Map(), context);
    const node: Node = { element: root, style, matrix: IDENTITY };
    const viewBox = viewBoxMatrix(root.attrs.get("viewBox"), root.attrs.get("preserveAspectRatio"), width, height);
    const box = (root.attrs.get("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
    context.viewport = viewBox ? [box[2], box[3]] : [width, height];
    const items = wrap(node, buildChildren({ ...node, matrix: viewBox ?? IDENTITY }, context, 0), context, 0);
    return { width, height, items, issues: [...context.issues].filter(Boolean).sort() };
};
