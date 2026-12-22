import { matches, parseDeclarations } from "../parse/css";
import { parseLength } from "../parse/values";
import type { XmlElement } from "../parse/xml";
import type { BuildContext, Style } from "./types";

const INHERITED = [
    "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
    "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "color", "font-family",
    "font-size", "font-weight", "font-style", "letter-spacing", "word-spacing", "text-anchor",
    "dominant-baseline", "visibility", "clip-rule", "paint-order",
];

const LOCAL = ["opacity", "display", "clip-path", "mask", "filter", "stop-color", "stop-opacity", "mix-blend-mode", "text-decoration"];

const PROPERTIES = new Set([...INHERITED, ...LOCAL, "marker", "marker-start", "marker-mid", "marker-end"]);

const declared = (element: XmlElement, context: BuildContext): Style =>
{
    const out: Style = new Map();
    for(const [name, value] of element.attrs)
    {
        if(PROPERTIES.has(name)) { out.set(name, value.trim()); }
    }
    for(const rule of context.rules)
    {
        if(!matches(element, rule.selector)) { continue; }
        for(const [name, value] of rule.declarations) { out.set(name, value); }
    }
    for(const [name, value] of parseDeclarations(element.attrs.get("style") ?? "")) { out.set(name, value); }
    return out;
};

const reportUnsupported = (own: Style, context: BuildContext): void =>
{
    const active = (name: string): boolean => own.has(name) && own.get(name) !== "none" && own.get(name) !== "normal";
    if(active("filter")) { context.issues.add("filter"); }
    if(active("mix-blend-mode")) { context.issues.add("blend mode"); }
    if(["marker", "marker-start", "marker-mid", "marker-end"].some(active)) { context.issues.add("marker"); }
    if(active("text-decoration")) { context.issues.add("text decoration"); }
};

export const computeStyle = (element: XmlElement, parent: Style, context: BuildContext): Style =>
{
    const style: Style = new Map();
    for(const name of INHERITED)
    {
        const value = parent.get(name);
        if(value !== undefined) { style.set(name, value); }
    }
    const own = declared(element, context);
    reportUnsupported(own, context);
    const parentSize = Number(parent.get("font-size") ?? 16);
    for(const [name, value] of own)
    {
        if(value === "inherit")
        {
            const inherited = parent.get(name) ?? style.get(name);
            style.set(name, inherited ?? "");
            continue;
        }
        style.set(name, value);
    }
    const size = own.get("font-size");
    if(size !== undefined && size !== "inherit") { style.set("font-size", String(parseLength(size, parentSize, parentSize, parentSize))); }
    return style;
};

export const numberStyle = (style: Style, name: string, fallback: number): number =>
{
    const value = parseFloat(style.get(name) ?? "");
    if(!Number.isFinite(value)) { return fallback; }
    return style.get(name)?.trim().endsWith("%") ? value / 100 : value;
};

export const unitStyle = (style: Style, name: string): number =>
{
    return Math.max(0, Math.min(1, numberStyle(style, name, 1)));
};
