import type { Segment } from "../parse/path-data";
import { parseLength } from "../parse/values";
import type { XmlElement } from "../parse/xml";
import type { OutlineFont } from "../../shared/font/outline-font";
import { computeStyle, numberStyle } from "./style";
import type { BuildContext, Style } from "./types";

export interface TextRun
{
    path: Segment[];
    style: Style;
}

interface Placed
{
    font: OutlineFont;
    glyph: number;
    x: number;
    y: number;
    size: number;
    run: number;
}

interface Layout
{
    context: BuildContext;
    runs: Style[];
    chunks: { anchor: string; start: number; width: number; glyphs: Placed[] }[];
    x: number;
    y: number;
    space: boolean;
    previous: { font: OutlineFont; glyph: number } | null;
}

const ANCHORS: Record<string, number> = { middle: 0.5, end: 1 };
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

const pickFonts = (style: Style, fonts: OutlineFont[]): OutlineFont[] =>
{
    const wanted = (style.get("font-family") ?? "").split(",").map((name) => name.trim().replace(/^["']|["']$/g, "").toLowerCase());
    const weight = style.get("font-weight") ?? "400";
    const bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
    const italic = /italic|oblique/.test(style.get("font-style") ?? "");
    const score = (font: OutlineFont): number =>
    {
        const family = wanted.indexOf(font.family.toLowerCase());
        return (family < 0 ? 1000 : family * 10) + (font.bold === bold ? 0 : 2) + (font.italic === italic ? 0 : 1);
    };
    return [...fonts].sort((a, b) => score(a) - score(b));
};

const baselineShift = (style: Style, font: OutlineFont, size: number): number =>
{
    const baseline = style.get("dominant-baseline");
    const scale = size / font.unitsPerEm;
    if(baseline === "middle") { return font.xHeight / 2 * scale; }
    if(baseline === "central") { return (font.ascent + font.descent) / 2 * scale; }
    if(baseline === "hanging" || baseline === "text-before-edge") { return font.ascent * 0.8 * scale; }
    if(baseline === "text-after-edge") { return font.descent * scale; }
    return 0;
};

const openChunk = (layout: Layout, style: Style): void =>
{
    layout.chunks.push({ anchor: style.get("text-anchor") ?? "start", start: layout.x, width: 0, glyphs: [] });
    layout.previous = null;
};

const placeCharacter = (layout: Layout, fonts: OutlineFont[], style: Style, char: string, run: number): void =>
{
    const code = char.codePointAt(0) as number;
    const font = fonts.find((candidate) => candidate.glyphFor(code) !== 0) ?? fonts[0];
    if(font.glyphFor(code) === 0 && char !== " ") { layout.context.issues.add(`missing glyph "${char}"`); }
    const glyph = font.glyphFor(code);
    const size = numberStyle(style, "font-size", 16);
    const scale = size / font.unitsPerEm;
    const kern = layout.previous?.font === font ? font.kerning(layout.previous.glyph, glyph) * scale : 0;
    const chunk = layout.chunks[layout.chunks.length - 1];
    layout.x += kern;
    chunk.glyphs.push({ font, glyph, x: layout.x, y: layout.y + baselineShift(style, font, size), size, run });
    layout.x += font.advanceOf(glyph) * scale + parseLength(style.get("letter-spacing"), size, size, 0);
    layout.x += char === " " ? parseLength(style.get("word-spacing"), size, size, 0) : 0;
    chunk.width = layout.x - chunk.start;
    layout.previous = { font, glyph };
};

const addText = (layout: Layout, text: string, style: Style): void =>
{
    let value = text.replace(/[\n\t\r ]+/g, " ");
    if(layout.space && value.startsWith(" ")) { value = value.slice(1); }
    if(value === "") { return; }
    layout.space = value.endsWith(" ");
    if(RIGHT_TO_LEFT.test(value)) { layout.context.issues.add("right-to-left text"); }
    if(layout.context.fonts.length === 0) { layout.context.issues.add("text without a font"); return; }
    const fonts = pickFonts(style, layout.context.fonts);
    const run = layout.runs.push(style) - 1;
    for(const char of value) { placeCharacter(layout, fonts, style, char, run); }
};

const position = (layout: Layout, element: XmlElement, style: Style): boolean =>
{
    const [vw, vh] = layout.context.viewport;
    const size = numberStyle(style, "font-size", 16);
    const first = (name: string): string | undefined => element.attrs.get(name)?.trim().split(/[\s,]+/)[0];
    for(const name of ["x", "y", "dx", "dy"])
    {
        if((element.attrs.get(name) ?? "").trim().split(/[\s,]+/).length > 1) { layout.context.issues.add("per-character positioning"); }
    }
    const x = first("x");
    const y = first("y");
    layout.x = x === undefined ? layout.x : parseLength(x, vw, size, layout.x);
    layout.y = y === undefined ? layout.y : parseLength(y, vh, size, layout.y);
    layout.x += parseLength(first("dx"), vw, size, 0);
    layout.y += parseLength(first("dy"), vh, size, 0);
    if(element.attrs.has("rotate") || element.attrs.has("textLength")) { layout.context.issues.add("rotate or textLength on text"); }
    return x !== undefined || y !== undefined;
};

const walk = (layout: Layout, element: XmlElement, style: Style): void =>
{
    const moved = position(layout, element, style);
    if(moved || element.name === "text") { openChunk(layout, style); }
    for(const child of element.children)
    {
        if(typeof child === "string") { addText(layout, child, style); continue; }
        const own = computeStyle(child, style, layout.context);
        if(own.get("display") === "none") { continue; }
        if(child.name === "textPath") { layout.context.issues.add("textPath"); continue; }
        if(child.name === "tspan" || child.name === "a") { walk(layout, child, own); }
    }
};

const glyphPath = (placed: Placed, shift: number, path: Segment[]): void =>
{
    const scale = placed.size / placed.font.unitsPerEm;
    const x = (value: number): number => placed.x - shift + value * scale;
    const y = (value: number): number => placed.y - value * scale;
    placed.font.outline(placed.glyph, {
        move: (a, b) => path.push(["M", x(a), y(b)]),
        line: (a, b) => path.push(["L", x(a), y(b)]),
        curve: (a, b, c, d, e, f) => path.push(["C", x(a), y(b), x(c), y(d), x(e), y(f)]),
        close: () => path.push(["Z"]),
    });
};

export const layoutText = (element: XmlElement, style: Style, context: BuildContext): TextRun[] =>
{
    const layout: Layout = { context, runs: [], chunks: [], x: 0, y: 0, space: true, previous: null };
    walk(layout, element, style);
    const paths: Segment[][] = layout.runs.map(() => []);
    for(const chunk of layout.chunks)
    {
        const factor = ANCHORS[chunk.anchor] ?? 0;
        for(const placed of chunk.glyphs) { glyphPath(placed, chunk.width * factor, paths[placed.run]); }
    }
    return paths.map((path, i) => ({ path, style: layout.runs[i] })).filter((run) => run.path.length > 0);
};
