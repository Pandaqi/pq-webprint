import type { CoverConfig, CoverSafety, CoverTextBox, CoverValue, WrapDetails } from "./types";

export const asRecord = (value: CoverValue | undefined): CoverConfig | undefined =>
{
    return value !== undefined && typeof value === "object" && !Array.isArray(value) ? value as CoverConfig : undefined;
};

export const readField = (target: object, key: string): CoverValue | undefined =>
{
    return Reflect.get(target, key) as CoverValue | undefined;
};

export const pickField = (target: object, keys: string[], fallback?: CoverValue): CoverValue | undefined =>
{
    for(const key of keys)
    {
        const value = readField(target, key);
        if(value !== undefined) { return value; }
    }
    return fallback;
};

const numericValue = (value: CoverValue | undefined): number | undefined =>
{
    if(typeof value === "number" && Number.isFinite(value)) { return value; }
    if(typeof value !== "string" || value.trim().length === 0) { return undefined; }
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : undefined;
};

export const numField = (target: object, keys: string[], fallback: number): number =>
{
    return numericValue(pickField(target, keys)) ?? fallback;
};

export const strField = (target: object, keys: string[], fallback: string): string =>
{
    const value = pickField(target, keys);
    return typeof value === "string" ? value : fallback;
};

export const boolField = (target: object, keys: string[], fallback: boolean): boolean =>
{
    const value = pickField(target, keys);
    return typeof value === "boolean" ? value : fallback;
};

const lookupPath = (context: CoverConfig, path: string): CoverValue | undefined =>
{
    let current: CoverValue | undefined = context;
    for(const part of path.split("."))
    {
        if(current === undefined || current === null || typeof current !== "object" || Array.isArray(current)) { return undefined; }
        current = readField(current, part);
    }
    return current;
};

const formatValue = (value: CoverValue | undefined): string =>
{
    if(value === undefined || value === null) { return ""; }
    if(Array.isArray(value)) { return value.map((item) => formatValue(item)).join(", "); }
    if(typeof value === "object") { return ""; }
    return String(value);
};

const addFilter = (value: string, arg: string): string =>
{
    const delta = Number(arg);
    const numeric = Number(value);
    if(!Number.isFinite(delta) || !Number.isFinite(numeric)) { return value; }
    const sum = numeric + delta;
    return Number.isInteger(sum) ? String(sum) : String(Number(sum.toFixed(6)));
};

const binaryFilter = (value: string, arg: string): string =>
{
    const numeric = Number(value);
    if(!Number.isFinite(numeric)) { return value; }
    const truncated = Math.trunc(numeric);
    const text = (truncated < 0 ? truncated >>> 0 : truncated).toString(2);
    const width = Math.trunc(Number(arg));
    return Number.isFinite(width) && width > 0 ? text.padStart(width, "0") : text;
};

const replaceFilter = (value: string, arg: string): string =>
{
    const split = arg.indexOf("=");
    if(split < 0) { return value; }
    return value.split(arg.slice(0, split)).join(arg.slice(split + 1));
};

const applyFilter = (value: string, filter: string): string =>
{
    const colon = filter.indexOf(":");
    const name = (colon >= 0 ? filter.slice(0, colon) : filter).trim();
    const arg = colon >= 0 ? filter.slice(colon + 1) : "";
    if(name === "upper") { return value.toUpperCase(); }
    if(name === "lower") { return value.toLowerCase(); }
    if(name === "trim") { return value.trim(); }
    if(name === "title") { return value.replace(/\b\w/g, (letter) => letter.toUpperCase()); }
    if(name === "default") { return value.length > 0 ? value : arg; }
    if(name === "add") { return addFilter(value, arg); }
    if(name === "binary") { return binaryFilter(value, arg); }
    if(name === "pad")
    {
        const width = Math.trunc(Number(arg));
        return Number.isFinite(width) && width > 0 ? value.padStart(width, "0") : value;
    }
    if(name === "replace") { return replaceFilter(value, arg); }
    return value;
};

export const renderTemplate = (text: string, context: CoverConfig): string =>
{
    return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, expression: string) =>
    {
        const parts = expression.split("|");
        let value = formatValue(lookupPath(context, parts[0].trim()));
        for(const filter of parts.slice(1)) { value = applyFilter(value, filter); }
        return value;
    });
};

export const buildCoverContext = (input: {
    metadata?: CoverConfig;
    source?: CoverConfig;
    cover?: CoverConfig;
    locale?: string;
    vars?: CoverConfig;
}): CoverConfig =>
{
    const metadata = input.metadata ?? {};
    const source = input.source ?? {};
    const cover = input.cover ?? {};
    const texts = asRecord(readField(cover, "texts")) ?? {};
    const vars = { ...(asRecord(readField(cover, "vars")) ?? {}), ...(input.vars ?? {}) };
    const rawBlurb = readField(cover, "blurb");
    const description = readField(metadata, "description") ?? readField(source, "blurb") ?? "";
    const fallbackBlurb = typeof rawBlurb === "string" && rawBlurb.length > 0 ? rawBlurb : description;
    const base: CoverConfig = {
        ...metadata,
        title: readField(metadata, "title") ?? readField(source, "title") ?? "",
        author: readField(metadata, "author") ?? readField(source, "author") ?? readField(cover, "author") ?? "",
        subtitle: readField(metadata, "subtitle") ?? readField(source, "subtitle") ?? "",
        description,
        blurb: fallbackBlurb,
        series: readField(source, "series") ?? readField(cover, "series") ?? "",
        number: readField(source, "seriesNumber") ?? readField(cover, "number") ?? 0,
        locale: input.locale ?? "",
        metadata,
        source,
        texts,
        vars,
        year: readField(metadata, "year") ?? "",
    };
    for(const key of Object.keys(vars)) { base[key] = vars[key]; }
    return base;
};

const TEMPLATE_LAYER_KEYS = new Set([
    "x", "y", "dx", "dy", "anchorX", "anchorY", "anchor_x", "anchor_y", "w", "h", "wPx", "hPx",
    "width", "height", "scale", "rotate", "rotation", "opacity", "size", "fontSize", "font_size",
    "lineHeight", "line_height", "lineHeightLowercase", "line_height_lowercase", "strokeWidth", "stroke_width",
    "smallCaps", "small_caps", "when", "if", "image", "src", "asset", "space", "align", "fill", "color",
    "stroke", "font", "blendMode", "composite", "flipX", "flipY", "wrap", "fit",
]);

const preserveKey = (key: string): boolean => key === "text" || key === "html";

export const resolveLayerFields = (value: CoverValue | undefined, context: CoverConfig): CoverValue | undefined =>
{
    if(Array.isArray(value))
    {
        return value.map((item) => resolveLayerFields(item as CoverValue, context) as CoverValue);
    }
    if(value === undefined || typeof value !== "object") { return value; }
    const output: CoverConfig = {};
    for(const key of Object.keys(value))
    {
        const item = readField(value, key);
        if(item === undefined) { continue; }
        if(typeof item === "string" && TEMPLATE_LAYER_KEYS.has(key)) { output[key] = renderTemplate(item, context); continue; }
        if(preserveKey(key) || typeof item !== "object") { output[key] = item; continue; }
        output[key] = resolveLayerFields(item, context) as CoverValue;
    }
    return output;
};

export const smallCapsSegments = (word: string, scale: number): { text: string; scale: number }[] =>
{
    const first = word.slice(0, 1);
    const rest = word.slice(1);
    const capital = first.length > 0 && first !== first.toLowerCase();
    return [{ text: first.toUpperCase(), scale: capital ? scale : 1 }, { text: rest.toUpperCase(), scale: 1 }];
};

const charAdvance = (ch: string): number =>
{
    if(ch === " ") { return 0.28; }
    if("ilI!|.,;:'`".includes(ch)) { return 0.28; }
    if("fjrt()-[]/\\\"".includes(ch)) { return 0.37; }
    if("mwMW".includes(ch)) { return 0.86; }
    if(ch !== ch.toLowerCase()) { return 0.67; }
    if(/[0-9]/.test(ch)) { return 0.57; }
    if(ch !== ch.toUpperCase()) { return 0.52; }
    return 0.40;
};

export const estimateLineWidth = (text: string, size: number, smallCapsScale?: number): number =>
{
    let total = 0;
    if(smallCapsScale === undefined)
    {
        for(const ch of text) { total += charAdvance(ch) * size; }
        return total * 1.04;
    }
    const words = text.split(" ");
    for(let wordIndex = 0; wordIndex < words.length; wordIndex++)
    {
        if(wordIndex > 0) { total += 0.28 * size; }
        const word = words[wordIndex];
        if(word.length === 0) { continue; }
        for(let index = 0; index < word.length; index++)
        {
            const ch = word[index];
            const scale = index === 0 && ch !== ch.toLowerCase() ? smallCapsScale : 1;
            total += charAdvance(ch.toUpperCase()) * size * scale;
        }
    }
    return total * 1.04;
};

export const estimateMetricLineWidth = (text: string, size: number, smallCapsScale: number | undefined, advances: number[] | undefined): number =>
{
    if(!advances) { return estimateLineWidth(text, size, smallCapsScale); }
    const widthOf = (ch: string, factor: number): number =>
    {
        const codepoint = ch.codePointAt(0) ?? 0;
        const value = codepoint < advances.length ? advances[codepoint] : 0;
        return value > 0 ? value * size * factor : charAdvance(ch) * size * factor;
    };
    let total = 0;
    if(smallCapsScale === undefined)
    {
        for(const ch of text) { total += widthOf(ch, 1); }
        return total;
    }
    const words = text.split(" ");
    for(let wordIndex = 0; wordIndex < words.length; wordIndex++)
    {
        if(wordIndex > 0) { total += widthOf(" ", 1); }
        const word = words[wordIndex];
        for(let index = 0; index < word.length; index++)
        {
            const ch = word[index];
            const scale = index === 0 && ch !== ch.toLowerCase() ? smallCapsScale : 1;
            total += widthOf(ch.toUpperCase(), scale);
        }
    }
    return total;
};

const wrapRawLine = (rawLine: string, size: number, width: number,
    state: { lines: number; widest: number }): void =>
{
    const words = rawLine.trim().split(/\s+/).filter((word) => word.length > 0);
    if(words.length === 0) { state.lines += 1; return; }
    let current = "";
    for(const word of words)
    {
        const candidate = current.length === 0 ? word : `${current} ${word}`;
        if(current.length > 0 && estimateLineWidth(candidate, size) > width)
        {
            state.lines += 1;
            state.widest = Math.max(state.widest, estimateLineWidth(current, size));
            current = word;
        }
        else { current = candidate; }
    }
    if(current.length > 0)
    {
        state.lines += 1;
        state.widest = Math.max(state.widest, estimateLineWidth(current, size));
    }
};

export const estimateWrappedLines = (text: string, size: number, width: number): { lines: number; widest: number } =>
{
    const state = { lines: 0, widest: 0 };
    for(const paragraph of text.split(/\n{2,}/))
    {
        for(const rawLine of paragraph.split("\n")) { wrapRawLine(rawLine, size, width, state); }
    }
    return { lines: Math.max(1, state.lines), widest: Math.min(width, state.widest) };
};

const normalizedLabel = (text: string): string =>
{
    const label = String(text ?? "").trim().split(/\s+/).filter((part) => part.length > 0).join(" ");
    return label.length <= 32 ? label : `${label.slice(0, 29)}...`;
};

export const safeAreas = (details: WrapDetails): Record<string, { x0: number; y0: number; x1: number; y1: number }> =>
{
    const panelW = details.panelWidthIn;
    const spine = details.spineIn;
    const width = details.widthIn;
    const height = details.heightIn;
    const bleedX = details.bleedXIn;
    const bleedY = details.bleedYIn;
    const safe = details.safeIn;
    const spineMargin = details.spineMarginIn;
    const hinge = details.hingeIn;
    const wrap = details.wrapIn;
    const frontX = panelW + spine;
    if(details.edition === "hardcover" && wrap > 0)
    {
        const y0 = wrap + safe;
        const y1 = height - wrap - safe;
        return {
            back: { x0: wrap + safe, y0, x1: panelW - hinge, y1 },
            spine: { x0: panelW + spineMargin, y0, x1: frontX - spineMargin, y1 },
            front: { x0: frontX + hinge, y0, x1: width - wrap - safe, y1 },
        };
    }
    const y0 = bleedY + safe;
    const y1 = height - bleedY - safe;
    return {
        back: { x0: bleedX + safe, y0, x1: panelW - safe, y1 },
        spine: { x0: panelW + spineMargin, y0, x1: frontX - spineMargin, y1 },
        front: { x0: frontX + safe, y0, x1: width - bleedX - safe, y1 },
    };
};

export const safeAreaIssues = (details: WrapDetails, boxes: CoverTextBox[]): CoverSafety =>
{
    const areas = safeAreas(details);
    const safe = details.safeIn;
    const spineMargin = details.spineMarginIn;
    const warnings: string[] = [];
    const errors: string[] = [];
    const target = details.strict ? errors : warnings;
    for(const box of boxes)
    {
        const area = areas[box.panel];
        if(!area) { continue; }
        const label = normalizedLabel(box.text);
        const entries: [string, number][] = [
            ["left", area.x0 - box.x0], ["right", box.x1 - area.x1],
            ["top", area.y0 - box.y0], ["bottom", box.y1 - area.y1],
        ];
        for(const [side, over] of entries)
        {
            if(over <= 0.002) { continue; }
            if(box.panel === "spine" && (side === "left" || side === "right"))
            {
                target.push(`spine text "${label}" enters the ${side} spine margin by ${over.toFixed(3)} in (minimum ${spineMargin.toFixed(3)} in); reduce the font size or add autoSize`);
            }
            else
            {
                target.push(`${box.panel} text "${label}" crosses the ${side} safe margin by ${over.toFixed(3)} in (minimum ${safe.toFixed(3)} in); reduce the font size or add autoSize`);
            }
        }
    }
    return { warnings, errors };
};
