import { IDENTITY, multiply, parseColor, parseLength, parseTransform, type Color, type Matrix } from "../parse/values";
import { elementsOf, type XmlElement } from "../parse/xml";
import { computeStyle, numberStyle, unitStyle } from "./style";
import type { Box } from "./shapes";
import type { BuildContext, Paint, Stop, Stroke, Style } from "./types";

export const hrefOf = (element: XmlElement): string =>
{
    return (element.attrs.get("href") ?? element.attrs.get("xlink:href") ?? "").trim();
};

export const referenced = (value: string, context: BuildContext): XmlElement | null =>
{
    const id = /^url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(value)?.[1] ?? (value.startsWith("#") ? value.slice(1) : "");
    return context.ids.get(id) ?? null;
};

const gradientChain = (element: XmlElement, context: BuildContext): XmlElement[] =>
{
    const chain = [element];
    let next = referenced(hrefOf(element), context);
    while(next && !chain.includes(next) && chain.length < 8)
    {
        chain.push(next);
        next = referenced(hrefOf(next), context);
    }
    return chain;
};

const colorOf = (value: string, style: Style): Color | null =>
{
    if(value === "currentColor" || value === "currentcolor") { return parseColor(style.get("color") ?? "black"); }
    return parseColor(value);
};

const readStops = (element: XmlElement, style: Style, context: BuildContext): Stop[] =>
{
    let last = 0;
    return elementsOf(element).filter((child) => child.name === "stop").map((child) =>
    {
        const own = computeStyle(child, style, context);
        const color = colorOf(own.get("stop-color") ?? "black", own) ?? { rgb: [0, 0, 0], alpha: 1 };
        const raw = child.attrs.get("offset") ?? "0";
        const offset = parseFloat(raw) / (raw.trim().endsWith("%") ? 100 : 1);
        last = Math.max(last, Math.min(1, Number.isFinite(offset) ? offset : 0));
        return { offset: last, rgb: color.rgb, alpha: color.alpha * unitStyle(own, "stop-opacity") };
    });
};

const gradient = (element: XmlElement, box: Box, style: Style, alpha: number, context: BuildContext): Paint | null =>
{
    const chain = gradientChain(element, context);
    const attr = (name: string): string | undefined => chain.find((node) => node.attrs.has(name))?.attrs.get(name);
    const source = chain.find((node) => elementsOf(node).some((child) => child.name === "stop"));
    const stops = source ? readStops(source, style, context) : [];
    if(stops.length === 0) { return null; }
    const last = stops[stops.length - 1];
    const flat: Paint = { kind: "solid", rgb: last.rgb, alpha: alpha * last.alpha };
    if(stops.length === 1) { return flat; }
    const boxUnits = attr("gradientUnits") !== "userSpaceOnUse";
    if(boxUnits && (box.width <= 0 || box.height <= 0)) { return flat; }
    const [vw, vh] = boxUnits ? [1, 1] : context.viewport;
    const read = (name: string, percentOf: number, fallback: string): number =>
    {
        return parseLength(attr(name) ?? fallback, percentOf, 16, 0);
    };
    const radial = element.name === "radialGradient";
    let coords = [read("x1", vw, "0%"), read("y1", vh, "0%"), read("x2", vw, "100%"), read("y2", vh, "0%")];
    if(radial)
    {
        const cx = read("cx", vw, "50%");
        const cy = read("cy", vh, "50%");
        const r = read("r", boxUnits ? 1 : Math.hypot(vw, vh) / Math.SQRT2, "50%");
        coords = [read("fx", vw, attr("cx") ?? "50%"), read("fy", vh, attr("cy") ?? "50%"), read("fr", vw, "0%"), cx, cy, r];
    }
    const degenerate = radial ? coords[5] <= 0 : coords[0] === coords[2] && coords[1] === coords[3];
    if(degenerate) { return flat; }
    const base: Matrix = boxUnits ? [box.width, 0, 0, box.height, box.x, box.y] : IDENTITY;
    return {
        kind: "gradient", radial, coords, stops, alpha,
        matrix: multiply(base, parseTransform(attr("gradientTransform"))),
        spread: attr("spreadMethod") ?? "pad",
    };
};

export const resolvePaint = (value: string, style: Style, alpha: number, box: Box, context: BuildContext): Paint | null =>
{
    const text = value.trim();
    if(text === "none" || text === "") { return null; }
    if(!text.startsWith("url("))
    {
        const color = colorOf(text, style);
        context.issues.add(color ? "" : `color "${text.slice(0, 40)}"`);
        return color ? { kind: "solid", rgb: color.rgb, alpha: alpha * color.alpha } : null;
    }
    const target = referenced(text, context);
    if(target?.name === "linearGradient" || target?.name === "radialGradient")
    {
        return gradient(target, box, style, alpha, context);
    }
    if(target) { context.issues.add(`paint server <${target.name}>`); }
    const fallback = text.slice(text.indexOf(")") + 1).trim();
    return fallback ? resolvePaint(fallback, style, alpha, box, context) : null;
};

export const resolveStroke = (style: Style, box: Box, context: BuildContext): Stroke | null =>
{
    const paint = resolvePaint(style.get("stroke") ?? "none", style, unitStyle(style, "stroke-opacity"), box, context);
    const diagonal = Math.hypot(...context.viewport) / Math.SQRT2;
    const size = numberStyle(style, "font-size", 16);
    const width = parseLength(style.get("stroke-width"), diagonal, size, 1);
    if(!paint || width <= 0) { return null; }
    let dash = (style.get("stroke-dasharray") ?? "none").split(/[\s,]+/).map((part) => parseLength(part, diagonal, size, NaN));
    if(dash.some((value) => !(value >= 0)) || !dash.some((value) => value > 0)) { dash = []; }
    if(dash.length % 2 === 1) { dash = [...dash, ...dash]; }
    const cap = style.get("stroke-linecap");
    const join = style.get("stroke-linejoin");
    return {
        paint, width, dash,
        dashOffset: parseLength(style.get("stroke-dashoffset"), diagonal, size, 0),
        cap: cap === "round" || cap === "square" ? cap : "butt",
        join: join === "round" || join === "bevel" ? join : "miter",
        miter: Math.max(1, numberStyle(style, "stroke-miterlimit", 4)),
    };
};
