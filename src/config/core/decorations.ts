import { escapeHtml } from "./content-meta";
import type {
    PrintConfigChapter, PrintConfigContent, PrintConfigDecoration, ResolvedChapter, ResolvedDecoration,
} from "./types";

type FieldValue = object | string | number | boolean | null | undefined;
type AnyRecord = Record<string, FieldValue>;
type InlineDecorations = (html: string, source?: string) => Promise<string>;

interface DecorationSpec
{
    present?: boolean;
    disabled?: boolean;
    enabled?: boolean;
    mode?: string;
    placement?: string;
    layout?: string;
    className?: string;
    param?: string;
    values?: FieldValue;
    counter?: FieldValue;
    chapterNumber?: boolean;
    text?: string;
    template?: string;
    image?: string;
    imageAlt?: string;
    html?: string;
    style?: Record<string, FieldValue>;
}

const FIELD_NAMES: Record<string, string> = {
    text: "text", template: "template", image: "image", imagealt: "imageAlt", alt: "imageAlt",
    html: "html", layout: "layout", placement: "placement", class: "className", param: "param",
    values: "values", counter: "counter", chapternumber: "chapterNumber",
    enabled: "enabled", mode: "mode",
};
const FALSE_VALUES = ["false", "off", "none", "no", "0"];
const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|svg|avif)(?:[?#].*)?$/i;
const MARKDOWN_IMAGE = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+[^)]*)?\)$/;
const TOKEN = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;
export const DECORATION_CSS = ".chapter-epitaph, .chapter-signoff { margin: 0.35em 0 1.5em; text-align: center; text-indent: 0; line-height: 1.25; break-inside: avoid; }\n"
    + ".chapter-signoff { margin-top: 1.4em; margin-bottom: 0.5em; }\n"
    + ".chapter-epitaph p, .chapter-signoff p { margin: 0; text-indent: 0; text-align: inherit; }\n"
    + ".chapter-epitaph img, .chapter-signoff img { display: block; max-width: 100%; height: auto; margin: 0 auto; }\n"
    + ".chapter-epitaph-inline, .chapter-signoff-inline { display: flex; align-items: center; justify-content: center; gap: 0.5em; }\n"
    + ".chapter-epitaph-before-heading { margin: 1.2em 0 0.3em; }\n"
    + ".chapter-epitaph-before-heading + h1, .chapter-epitaph-before-heading + h2 { margin-top: 0.25em; }";
const WRAPPER_STYLES: Record<string, string> = {
    marginTop: "margin-top", marginBottom: "margin-bottom", marginLeft: "margin-left",
    marginRight: "margin-right", padding: "padding", paddingTop: "padding-top",
    paddingBottom: "padding-bottom", paddingLeft: "padding-left", paddingRight: "padding-right",
    maxWidth: "max-width", width: "width", minHeight: "min-height", textAlign: "text-align",
    fontFamily: "font-family", fontSize: "font-size", lineHeight: "line-height", color: "color",
    background: "background", backgroundColor: "background-color", letterSpacing: "letter-spacing",
    borderRadius: "border-radius", border: "border", borderTop: "border-top", borderBottom: "border-bottom",
    opacity: "opacity", whiteSpace: "white-space", gap: "gap",
};
const IMAGE_STYLES: Record<string, string> = {
    imageWidth: "width", imageMaxWidth: "max-width", imageHeight: "height",
    imageBorderRadius: "border-radius", imageMargin: "margin", imageOpacity: "opacity",
};
const TEXT_STYLES: Record<string, string> = {
    textFontFamily: "font-family", textFontSize: "font-size", textColor: "color",
    textLetterSpacing: "letter-spacing", textFontWeight: "font-weight", textFontStyle: "font-style",
    textTransform: "text-transform", textLineHeight: "line-height",
};

const isRecord = (value: FieldValue): value is AnyRecord =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

const read = (record: AnyRecord, key: string): FieldValue => Reflect.get(record, key) as FieldValue;

const unquote = (value: string): string =>
{
    const text = value.trim();
    if(text.length >= 2 && text[0] === text[text.length - 1] && (text[0] === "'" || text[0] === "\""))
    {
        return text.slice(1, -1);
    }
    return text;
};

const scalarString = (value: FieldValue): string | undefined =>
{
    if(typeof value === "string") { return value; }
    if(typeof value === "number" || typeof value === "boolean") { return String(value); }
    return undefined;
};

const boolValue = (value: FieldValue): boolean =>
{
    if(typeof value === "boolean") { return value; }
    const text = (scalarString(value) ?? "").trim().toLowerCase();
    return !FALSE_VALUES.includes(text);
};

const stringContent = (value: string): DecorationSpec =>
{
    const text = value.trim();
    if(!text) { return {}; }
    if(FALSE_VALUES.includes(text.toLowerCase())) { return { disabled: true, enabled: false }; }
    if(text.startsWith("<")) { return { html: text }; }
    const markdown = MARKDOWN_IMAGE.exec(text);
    if(markdown) { return { image: markdown[2], imageAlt: markdown[1] }; }
    if(IMAGE_EXT.test(text)) { return { image: text }; }
    return { text };
};

const assignStringField = (spec: DecorationSpec, field: string, value: string): void =>
{
    const text = unquote(value);
    if(field === "text") { spec.text = text; return; }
    if(field === "template") { spec.template = text; return; }
    if(field === "image") { spec.image = text; return; }
    if(field === "imageAlt") { spec.imageAlt = text; return; }
    if(field === "html") { spec.html = text; return; }
    if(field === "layout") { spec.layout = text; return; }
    if(field === "placement") { spec.placement = text; return; }
    if(field === "className") { spec.className = text; return; }
    if(field === "param") { spec.param = text; return; }
    if(field === "mode") { spec.mode = text; return; }
};

const assignField = (spec: DecorationSpec, field: string, raw: FieldValue): void =>
{
    if(field === "enabled")
    {
        spec.enabled = boolValue(raw);
        spec.disabled = spec.disabled || !spec.enabled;
        return;
    }
    if(field === "chapterNumber") { spec.chapterNumber = boolValue(raw); return; }
    if(field === "counter") { spec.counter = raw; return; }
    if(field === "values") { spec.values = raw; return; }
    const text = scalarString(raw);
    if(text !== undefined) { assignStringField(spec, field, text); }
};

const normalizeDict = (record: AnyRecord): DecorationSpec =>
{
    const spec: DecorationSpec = { present: true, style: {} };
    for(const [rawKey, value] of Object.entries(record))
    {
        const key = rawKey.trim().toLowerCase();
        if(key === "style" && isRecord(value)) { spec.style = { ...value }; continue; }
        if(key === "style") { continue; }
        const field = FIELD_NAMES[key];
        if(field) { assignField(spec, field, value); }
    }
    const enabled = read(record, "enabled");
    if(enabled === false) { spec.enabled = false; spec.disabled = true; }
    return spec;
};

const mergeParsed = (spec: DecorationSpec, parsed: DecorationSpec): void =>
{
    if(parsed.text !== undefined) { spec.text = parsed.text; }
    if(parsed.image !== undefined) { spec.image = parsed.image; }
    if(parsed.imageAlt !== undefined) { spec.imageAlt = parsed.imageAlt; }
    if(parsed.html !== undefined) { spec.html = parsed.html; }
    if(parsed.enabled === false) { spec.enabled = false; }
    if(parsed.disabled) { spec.disabled = true; }
};

const mergeEntryValue = (spec: DecorationSpec, entryValue: PrintConfigDecoration | string | boolean): void =>
{
    spec.present = true;
    if(entryValue === false) { spec.disabled = true; return; }
    if(typeof entryValue === "string") { mergeParsed(spec, stringContent(entryValue)); return; }
    if(!isRecord(entryValue)) { return; }
    const parsed = normalizeDict(entryValue);
    mergeParsed(spec, parsed);
    spec.style = { ...parsed.style };
};

const applyStyleParam = (spec: DecorationSpec, rawSuffix: string, rawValue: string): void =>
{
    const parts = rawSuffix.slice(6).split(/[._-]+/).filter(Boolean);
    if(parts.length === 0) { return; }
    const camel = parts[0][0].toLowerCase() + parts[0].slice(1)
        + parts.slice(1).map((part) => part[0].toUpperCase() + part.slice(1)).join("");
    spec.style = { ...(spec.style ?? {}), [camel]: unquote(rawValue) };
};

const chapterSpecFor = (entry: PrintConfigChapter, params: Record<string, string>, kind: "epitaph" | "signoff"): DecorationSpec =>
{
    const spec: DecorationSpec = { style: {} };
    const entryValue = kind === "epitaph" ? entry.epitaph : entry.signoff;
    if(entryValue !== undefined) { mergeEntryValue(spec, entryValue); }
    for(const [rawKey, rawValue] of Object.entries(params))
    {
        const rawText = rawKey.trim();
        const key = rawText.toLowerCase();
        if(key === kind)
        {
            spec.present = true;
            mergeParsed(spec, stringContent(rawValue));
            continue;
        }
        if(!key.startsWith(`${kind}-`) && !key.startsWith(`${kind}.`) && !key.startsWith(`${kind}_`)) { continue; }
        spec.present = true;
        const rawSuffix = rawText.slice(kind.length + 1);
        const suffix = key.slice(kind.length + 1);
        if(/^style[._-]/.test(rawSuffix.toLowerCase())) { applyStyleParam(spec, rawSuffix, rawValue); continue; }
        const field = FIELD_NAMES[suffix.replace(/[_-]/g, "")];
        if(!field) { continue; }
        if(field === "enabled") { assignField(spec, field, rawValue); continue; }
        if(field !== "values" && field !== "counter" && field !== "chapterNumber") { assignStringField(spec, field, rawValue); }
    }
    return spec;
};

const lookupValue = (source: FieldValue, context: Record<string, string>): FieldValue =>
{
    if(Array.isArray(source))
    {
        const position = Number(context.index) - 1;
        const valid = Number.isInteger(position) && position >= 0 && position < source.length;
        return valid ? source[position] as FieldValue : undefined;
    }
    if(!isRecord(source)) { return undefined; }
    const candidates = [context.number, context.id, context.title, context.index].filter(Boolean);
    for(const candidate of candidates)
    {
        if(Object.prototype.hasOwnProperty.call(source, candidate)) { return read(source, candidate); }
    }
    for(const [key, value] of Object.entries(source))
    {
        if(candidates.some((candidate) => candidate.toLowerCase() === key.toLowerCase())) { return value; }
    }
    return undefined;
};

const dottedKey = (key: string): string =>
{
    if(key.startsWith("param.")) { return key.slice(6); }
    if(key.startsWith("params.")) { return key.slice(7); }
    return "";
};

const tokenLookup = (context: Record<string, string>, params: Record<string, string>, key: string): string =>
{
    if(Object.prototype.hasOwnProperty.call(context, key)) { return context[key]; }
    const dotted = dottedKey(key);
    if(dotted) { return params[dotted] ?? ""; }
    return params[key] ?? "";
};

const replaceTokens = (value: string, context: Record<string, string>, params: Record<string, string>, escape: boolean): string =>
{
    const lookup = (key: string): string =>
    {
        const raw = tokenLookup(context, params, key);
        return escape ? escapeHtml(raw) : raw;
    };
    const replaced = value.replace(TOKEN, (_match, key: string) => lookup(key));
    return replaced.replace(/%key%/g, lookup("value"));
};

const joinValue = (value: FieldValue): string =>
{
    if(value === null || value === undefined) { return ""; }
    if(isRecord(value)) { return scalarString(read(value, "value")) ?? ""; }
    return scalarString(value) ?? "";
};

const counterFromString = (value: string): [number, number] | null =>
{
    const text = value.trim();
    if(!text) { return null; }
    if(FALSE_VALUES.includes(text.toLowerCase())) { return null; }
    if(["true", "on", "yes"].includes(text.toLowerCase())) { return [1, 1]; }
    const parts = text.split(/[,;:\s]+/).filter(Boolean).map((part) => Number(part));
    if(parts.length === 0 || !Number.isFinite(parts[0])) { return null; }
    const step = parts.length > 1 && Number.isFinite(parts[1]) ? parts[1] : 1;
    return [Math.trunc(parts[0]), Math.trunc(step)];
};

const counterSettings = (value: FieldValue): [number, number] | null =>
{
    if(typeof value === "string") { return counterFromString(value); }
    if(value === true) { return [1, 1]; }
    if(typeof value === "number") { return [Math.trunc(value), 1]; }
    if(!isRecord(value)) { return null; }
    const start = Number(scalarString(read(value, "start")) ?? "1");
    const step = Number(scalarString(read(value, "step")) ?? "1");
    if(!Number.isFinite(start) || !Number.isFinite(step)) { return [1, 1]; }
    return [Math.trunc(start), Math.trunc(step)];
};

const valuesFromString = (value: string): FieldValue =>
{
    const text = value.trim();
    if(!text) { return undefined; }
    try
    {
        const parsed: unknown = JSON.parse(text);
        if(parsed !== null && typeof parsed === "object") { return parsed as FieldValue; }
    }
    catch
    {
        return text.includes(",") ? text.split(",").map((part) => unquote(part)) : [unquote(text)];
    }
    return [unquote(text)];
};

const applyValueRecord = (spec: DecorationSpec, record: AnyRecord): string =>
{
    if(isRecord(read(record, "style"))) { spec.style = { ...(spec.style ?? {}), ...(read(record, "style") as AnyRecord) }; }
    for(const key of ["text", "image", "html", "layout", "placement", "class", "alt", "imageAlt"])
    {
        const value = scalarString(read(record, key));
        if(value === undefined) { continue; }
        if(key === "alt" || key === "imageAlt") { spec.imageAlt = value; continue; }
        if(key === "class") { spec.className = value; continue; }
        assignStringField(spec, key, value);
    }
    return scalarString(read(record, "value")) ?? "";
};

const placementOf = (kind: "epitaph" | "signoff", raw: string | undefined): "above" | "below" =>
{
    if(kind === "signoff") { return "below"; }
    const value = (raw ?? "below").trim().toLowerCase();
    if(["above", "before", "before-heading", "above-heading"].includes(value)) { return "above"; }
    return "below";
};

const cssValue = (value: FieldValue): string =>
{
    if(typeof value === "number") { return `${value}pt`; }
    return scalarString(value)?.trim() ?? "";
};

const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

const styleDeclarations = (style: Record<string, FieldValue>, mapping: Record<string, string>, fallback: boolean): string =>
{
    const parts: string[] = [];
    for(const [key, raw] of Object.entries(style))
    {
        if(typeof raw === "object" || typeof raw === "boolean") { continue; }
        let property = mapping[key];
        if(!property && !fallback) { continue; }
        if(!property && (key in IMAGE_STYLES || key in TEXT_STYLES)) { continue; }
        if(!property) { property = kebab(key); }
        const value = cssValue(raw);
        if(value) { parts.push(`${property}: ${value}`); }
    }
    return parts.join("; ");
};

const buildInner = (decoration: ResolvedDecoration, imageStyle: string, textStyle: string): string =>
{
    const pieces: string[] = [];
    if(decoration.image)
    {
        const style = imageStyle ? ` style="${escapeHtml(imageStyle)}"` : "";
        pieces.push(`<img src="${escapeHtml(decoration.image)}" alt="${escapeHtml(decoration.imageAlt ?? "")}"${style} />`);
    }
    if(decoration.text)
    {
        const style = textStyle ? ` style="${escapeHtml(textStyle)}"` : "";
        const text = escapeHtml(decoration.text).replace(/\n/g, "<br />");
        pieces.push(`<span class="chapter-${decoration.kind}-text"${style}>${text}</span>`);
    }
    return pieces.join("");
};

const decorationMarkup = (decoration: ResolvedDecoration): string =>
{
    const kind = decoration.kind;
    const classes = [`chapter-${kind}`];
    if(kind === "epitaph" && decoration.placement === "above") { classes.push("chapter-epitaph-before-heading"); }
    if(decoration.layout === "inline") { classes.push(`chapter-${kind}-inline`); }
    if(decoration.className) { classes.push(...decoration.className.split(/\s+/).filter(Boolean)); }
    const wrapperStyle = styleDeclarations(decoration.style, WRAPPER_STYLES, true);
    const imageStyle = styleDeclarations(decoration.style, IMAGE_STYLES, false);
    const textStyle = styleDeclarations(decoration.style, TEXT_STYLES, false);
    const inner = decoration.html || buildInner(decoration, imageStyle, textStyle);
    const wrapper = wrapperStyle ? ` style="${escapeHtml(wrapperStyle)}"` : "";
    return `<div class="${escapeHtml(classes.join(" "))}"${wrapper}>${inner}</div>`;
};

const resolveOne = (
    kind: "epitaph" | "signoff",
    content: PrintConfigContent,
    chapter: ResolvedChapter,
    entry: PrintConfigChapter,
    counters: Record<string, number | undefined>,
): ResolvedDecoration | null =>
{
    const rawConfig = kind === "epitaph" ? content.epitaph : content.signoff;
    const configSpec = isRecord(rawConfig) ? normalizeDict(rawConfig) : {};
    const entrySpec = chapterSpecFor(entry, chapter.params ?? {}, kind);
    if(configSpec.enabled === false || configSpec.disabled || entrySpec.disabled) { return null; }
    const mode = String(configSpec.mode ?? "explicit").trim().toLowerCase();
    if(mode !== "all" && !entrySpec.present) { return null; }
    const merged: DecorationSpec = {
        ...configSpec, ...entrySpec,
        style: { ...(configSpec.style ?? {}), ...(entrySpec.style ?? {}) },
    };
    const params = chapter.params ?? {};
    const sequence = String(chapter.index + 1);
    const context: Record<string, string> = {
        index: sequence, number: sequence, chapter: sequence, title: chapter.title, id: chapter.id,
        value: "", count: "",
    };
    for(const [key, value] of Object.entries(params))
    {
        if(!(key in context)) { context[key] = value; }
    }
    let rawValue: FieldValue = undefined;
    if(merged.param) { rawValue = (params[merged.param] ?? "").trim(); }
    else if(merged.values !== undefined)
    {
        const source = typeof merged.values === "string" ? valuesFromString(merged.values) : merged.values;
        rawValue = lookupValue(source, context);
    }
    let valueText = joinValue(rawValue).trim();
    if(isRecord(rawValue)) { valueText = applyValueRecord(merged, rawValue).trim(); }
    if(merged.param && !valueText) { return null; }
    if(!valueText && merged.chapterNumber) { valueText = context.number; }
    context.value = valueText;
    const counter = counterSettings(merged.counter);
    let counterValue: number | null = null;
    if(counter)
    {
        const previous = counters[kind];
        counterValue = previous === undefined ? counter[0] : previous + counter[1];
        context.count = String(counterValue);
    }
    let textValue = merged.text ?? merged.template;
    if(!merged.html && !merged.image && textValue === undefined) { textValue = counterValue !== null ? "{{count}}" : valueText || undefined; }
    const rawHtml = merged.html ?? "";
    let resolvedHtml = rawHtml ? replaceTokens(rawHtml, context, params, true) : "";
    if(resolvedHtml.trim() && !resolvedHtml.trim().startsWith("<")) { resolvedHtml = `<p>${resolvedHtml}</p>`; }
    const resolvedText = textValue !== undefined ? replaceTokens(textValue, context, params, false) : "";
    const rawImage = merged.image ?? "";
    const resolvedImage = rawImage ? replaceTokens(rawImage, context, params, false) : "";
    const imageAlt = replaceTokens(merged.imageAlt ?? "", context, params, false);
    if(!resolvedHtml.trim() && !resolvedText.trim() && !resolvedImage.trim()) { return null; }
    if(counterValue !== null) { counters[kind] = counterValue; }
    const layoutValue = (merged.layout ?? "stack").trim().toLowerCase();
    const decoration: ResolvedDecoration = {
        kind,
        placement: placementOf(kind, merged.placement),
        layout: layoutValue === "inline" ? "inline" : "stack",
        className: (merged.className ?? "").trim(),
        style: { ...(merged.style ?? {}) } as Record<string, string | number | boolean>,
        html: resolvedHtml.trim(),
        text: resolvedText.trim(),
        image: resolvedImage.trim() || undefined,
        imageAlt,
        markup: "",
    };
    decoration.markup = decorationMarkup(decoration);
    return decoration;
};

const inlineDecoration = async (decoration: ResolvedDecoration | null, source: string | undefined, inline: InlineDecorations): Promise<void> =>
{
    if(!decoration) { return; }
    if(decoration.html)
    {
        decoration.html = await inline(decoration.html, source);
        decoration.markup = await inline(decoration.markup, source);
        return;
    }
    if(!decoration.markup.includes("<img")) { return; }
    decoration.markup = await inline(decoration.markup, source);
    const match = /<img\b[^>]*\bsrc="(data:[^"]+)"/i.exec(decoration.markup);
    if(match) { decoration.image = match[1]; }
};

export const applyDecorations = async (
    chapters: ResolvedChapter[],
    content: PrintConfigContent,
    inline: InlineDecorations,
): Promise<void> =>
{
    const counters: Record<string, number | undefined> = { epitaph: undefined, signoff: undefined };
    for(const chapter of chapters)
    {
        const entry = chapter.sourceConfig ?? {};
        chapter.epitaph = resolveOne("epitaph", content, chapter, entry, counters) ?? undefined;
        chapter.signoff = resolveOne("signoff", content, chapter, entry, counters) ?? undefined;
        await inlineDecoration(chapter.epitaph ?? null, chapter.source, inline);
        await inlineDecoration(chapter.signoff ?? null, chapter.source, inline);
    }
};

