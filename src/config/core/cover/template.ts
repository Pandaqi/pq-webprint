import type { CoverConfig, CoverValue } from "./types";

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
