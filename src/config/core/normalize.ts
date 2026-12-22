import { cloneValue, mergeObjects } from "./merge";
import {
    isPlainRecord, localeEntryOf, mergedSourceOf, metadataBaseOf, normalizeHookValue, resolveConfigLocale, sourceChapters,
} from "./source";
import type {
    PrintConfig, PrintConfigOutputs, PrintConfigSource, PrintConfigStyle,
} from "./types";

type FieldValue = object | string | number | boolean | undefined;

const CONTENT_KEYS = ["chapters", "frontMatter", "backMatter"];

const readField = (target: object, key: string): FieldValue => Reflect.get(target, key) as FieldValue;

const stringArray = (value: FieldValue): string[] =>
{
    if(!Array.isArray(value)) { return []; }
    return value.filter((item) => typeof item === "string") as string[];
};

const appendUnique = (target: string[], values: string[]): void =>
{
    for(const value of values)
    {
        if(!target.includes(value)) { target.push(value); }
    }
};

const setFileList = (block: Record<string, object>, key: string, files: string[]): void =>
{
    if(files.length === 0) { Reflect.deleteProperty(block, key); return; }
    Reflect.set(block, key, files);
};

const mergeFileList = (block: Record<string, object>, key: string, extra: string[]): void =>
{
    const files = stringArray(readField(block, key));
    appendUnique(files, extra);
    setFileList(block, key, files);
};

const styleCssOf = (config: PrintConfig): PrintConfigStyle | undefined =>
{
    const style: Record<string, object> = isPlainRecord(config.style as object)
        ? cloneValue(config.style as object) as Record<string, object>
        : {};
    const css = readField(style, "css");
    if(typeof css !== "string" || css.trim().length === 0) { Reflect.deleteProperty(style, "css"); }
    const filesValue = readField(style, "cssFiles");
    if(Array.isArray(filesValue)) { setFileList(style, "cssFiles", stringArray(filesValue)); }
    if(typeof filesValue === "string" || filesValue === undefined) { Reflect.deleteProperty(style, "cssFiles"); }
    return Object.keys(style).length > 0 ? style as PrintConfigStyle : undefined;
};

const trimPage = (trim: string, page: Record<string, object>): void =>
{
    const lower = trim.toLowerCase();
    if(lower === "letter" || lower === "a4" || lower === "a5") { Reflect.set(page, "preset", lower); return; }
    const named: Record<string, [number, number]> = {
        "half-letter": [5.5, 8.5], "5.5x8.5in": [5.5, 8.5], "6x9in": [6, 9],
    };
    const known = Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : undefined;
    if(known)
    {
        Reflect.set(page, "width", known[0]);
        Reflect.set(page, "height", known[1]);
        Reflect.set(page, "unit", "in");
        return;
    }
    const match = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)in$/i.exec(lower);
    if(!match) { return; }
    Reflect.set(page, "width", parseFloat(match[1]));
    Reflect.set(page, "height", parseFloat(match[2]));
    Reflect.set(page, "unit", "in");
};

const numberOr = (value: FieldValue, fallback: number): number =>
{
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};

const marginsFromInches = (margins: Record<string, object>): Record<string, number> =>
{
    const outer = numberOr(readField(margins, "outer"), 0);
    const inner = numberOr(readField(margins, "inner"), outer);
    const side = Math.max(outer, inner) * 72;
    const hasOuter = outer > 0 || inner > 0;
    const top = numberOr(readField(margins, "top"), 0) * 72;
    const bottom = numberOr(readField(margins, "bottom"), 0) * 72;
    return {
        top: top > 0 ? top : 54,
        bottom: bottom > 0 ? bottom : 54,
        left: hasOuter ? side : 54,
        right: hasOuter ? side : 54,
    };
};

const normalizePdf = (value: object | undefined): Record<string, object> =>
{
    const pdf = isPlainRecord(value as object) ? cloneValue(value as object) as Record<string, object> : {};
    const pageValue = readField(pdf, "page");
    const page = isPlainRecord(pageValue as object) ? cloneValue(pageValue as object) as Record<string, object> : {};
    const trim = readField(pdf, "trim");
    const hasPageSize = !!readField(page, "preset") || readField(page, "width") !== undefined;
    if(typeof trim === "string" && !hasPageSize) { trimPage(trim, page); }
    const margins = readField(pdf, "margins");
    const hasPageMargins = !!readField(page, "margins") || readField(page, "margin") !== undefined;
    if(isPlainRecord(margins as object) && !hasPageMargins)
    {
        Reflect.set(page, "margins", marginsFromInches(margins as Record<string, object>));
    }
    if(Object.keys(page).length > 0) { Reflect.set(pdf, "page", page); }
    const toc = readField(pdf, "toc");
    if(isPlainRecord(toc as object)) { Reflect.set(pdf, "toc", Reflect.get(toc as object, "enabled") !== false); }
    const css = readField(pdf, "css");
    if(Array.isArray(css)) { mergeFileList(pdf, "cssFiles", stringArray(css)); }
    const inline = readField(pdf, "inlineCss");
    if(typeof css === "string" && css.trim().length > 0)
    {
        Reflect.set(pdf, "inlineCss", typeof inline === "string" && inline.trim().length > 0 ? `${inline}\n${css}` : css);
    }
    Reflect.deleteProperty(pdf, "css");
    const filesValue = readField(pdf, "cssFiles");
    if(Array.isArray(filesValue)) { setFileList(pdf, "cssFiles", stringArray(filesValue)); }
    return pdf;
};

const normalizeEpub = (value: object | undefined): Record<string, object> =>
{
    const epub = isPlainRecord(value as object) ? cloneValue(value as object) as Record<string, object> : {};
    const toc = readField(epub, "toc");
    if(isPlainRecord(toc as object)) { Reflect.set(epub, "toc", Reflect.get(toc as object, "enabled") !== false); }
    const css = readField(epub, "css");
    if(Array.isArray(css))
    {
        mergeFileList(epub, "cssFiles", stringArray(css));
        Reflect.deleteProperty(epub, "css");
    }
    const cssString = readField(epub, "css");
    const inlineCss = readField(epub, "inlineCss");
    const parts: string[] = [];
    if(typeof cssString === "string" && cssString.trim().length > 0) { parts.push(cssString); }
    if(typeof inlineCss === "string" && inlineCss.trim().length > 0) { parts.push(inlineCss); }
    if(parts.length > 0) { Reflect.set(epub, "css", parts.join("\n")); }
    Reflect.deleteProperty(epub, "inlineCss");
    const filesValue = readField(epub, "cssFiles");
    if(Array.isArray(filesValue)) { setFileList(epub, "cssFiles", stringArray(filesValue)); }
    return epub;
};

const normalizeOutputs = (config: PrintConfig): { outputs: PrintConfigOutputs; style: PrintConfigStyle | undefined } =>
{
    const existing: Record<string, object> = isPlainRecord(config.outputs as object)
        ? cloneValue(config.outputs as object) as Record<string, object>
        : {};
    for(const kind of ["pdf", "epub", "reader"])
    {
        const top = Reflect.get(config as object, kind);
        if(!isPlainRecord(top as object)) { continue; }
        const current = isPlainRecord(existing[kind] as object) ? existing[kind] as Record<string, object> : {};
        existing[kind] = mergeObjects(current, top as object, false);
    }
    existing.pdf = normalizePdf(existing.pdf);
    existing.epub = normalizeEpub(existing.epub);
    if(!isPlainRecord(existing.reader as object)) { existing.reader = {}; }
    return { outputs: existing as PrintConfigOutputs, style: styleCssOf(config) };
};

const checkVersion = (config: PrintConfig): void =>
{
    for(const key of ["version", "formatVersion"])
    {
        const value = readField(config as object, key);
        if(value !== undefined && String(value) !== "1")
        {
            throw new Error(`Unsupported printconfig version: ${String(value)}`);
        }
    }
};

const hasContent = (content: Record<string, object>): boolean =>
{
    return CONTENT_KEYS.some((key) => Array.isArray(content[key]) && (content[key] as object[]).length > 0);
};

const chapterList = (value: FieldValue): object[] | undefined =>
{
    if(!Array.isArray(value)) { return undefined; }
    const list: object[] = [];
    for(const item of value)
    {
        if(typeof item === "string") { list.push({ file: item }); continue; }
        if(isPlainRecord(item as object)) { list.push(cloneValue(item as object)); }
    }
    return list;
};

const normalizeContent = (rawContent: Record<string, object>): Record<string, object> =>
{
    const content: Record<string, object> = {};
    for(const key of CONTENT_KEYS)
    {
        const list = chapterList(readField(rawContent, key));
        if(list) { Reflect.set(content, key, list); }
    }
    const meta = readField(rawContent, "chapterMeta");
    if(Array.isArray(meta)) { Reflect.set(content, "chapterMeta", cloneValue(meta)); }
    for(const key of ["epitaph", "signoff"])
    {
        const value = readField(rawContent, key);
        if(typeof value === "object") { Reflect.set(content, key, cloneValue(value)); }
        if(typeof value === "string" || typeof value === "number" || typeof value === "boolean") { Reflect.set(content, key, value); }
    }
    return content;
};

const buildContent = (
    normalizedContent: Record<string, object>,
    source: PrintConfigSource | undefined,
): Record<string, object> | undefined =>
{
    if(hasContent(normalizedContent)) { return normalizedContent; }
    const derived = sourceChapters(source);
    if(derived.length === 0) { return Object.keys(normalizedContent).length > 0 ? normalizedContent : undefined; }
    return { ...normalizedContent, chapters: derived };
};

const applyLanguageContent = (content: Record<string, object> | undefined, block: object): Record<string, object> | undefined =>
{
    if(!isPlainRecord(block)) { return content; }
    const overlay = normalizeContent(cloneValue(block) as Record<string, object>);
    if(Object.keys(overlay).length === 0) { return content; }
    const base = content ?? {};
    return mergeObjects(base, overlay, true) as Record<string, object>;
};

const withLanguageContent = (
    config: PrintConfig,
    locale: string,
    content: Record<string, object> | undefined,
    skip: boolean,
): Record<string, object> | undefined =>
{
    if(skip) { return content; }
    const entry = localeEntryOf(config, locale);
    if(!entry || !entry.content) { return content; }
    return applyLanguageContent(content, entry.content as object);
};

const withSourceAdapter = (
    baseSource: object | undefined,
    source: PrintConfigSource | undefined,
    content: Record<string, object> | undefined,
): object | undefined =>
{
    const record = isPlainRecord(baseSource) ? cloneValue(baseSource) as Record<string, object> : undefined;
    const chosen = record ?? (source ? cloneValue(source as object) as Record<string, object> : undefined);
    if(!chosen) { return undefined; }
    if(readField(chosen, "adapter")) { return chosen; }
    Reflect.set(chosen, "adapter", content && hasContent(content) ? "content" : "markdown");
    return chosen;
};

const slugify = (text: string): string =>
{
    const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return slug || "book";
};

export const normalizePrintConfig = (config: PrintConfig, localeHint?: string): PrintConfig =>
{
    checkVersion(config);
    const base = cloneValue(config as object) as Record<string, object>;
    const locale = resolveConfigLocale(config, localeHint);
    const localeField = readField(config as object, "locale");
    const alreadyLocalized = typeof localeField === "string";
    const source = mergedSourceOf(config, locale);
    const metadata = metadataBaseOf(config, locale, source, alreadyLocalized);
    const { outputs, style } = normalizeOutputs(base as PrintConfig);
    const rawContent = isPlainRecord(base.content) ? cloneValue(base.content) as Record<string, object> : {};
    const builtContent = buildContent(normalizeContent(rawContent), source);
    const content = withLanguageContent(config, locale, builtContent, alreadyLocalized);
    const hooks = normalizeHookValue(base.hooks);
    const sourceOut = withSourceAdapter(base.source as object | undefined, source, content);
    const result: Record<string, object> = { ...base };
    const rawId = readField(base, "id");
    const explicitId = typeof rawId === "string" && rawId.trim().length > 0 ? rawId : undefined;
    Reflect.set(result, "id", slugify(explicitId ?? metadata.title ?? "book"));
    Reflect.set(result, "formatVersion", 1);
    for(const key of ["version", "pdf", "epub", "reader", "outputs", "style", "hooks"])
    {
        Reflect.deleteProperty(result, key);
    }
    Reflect.set(result, "metadata", metadata);
    Reflect.set(result, "outputs", outputs);
    if(style) { Reflect.set(result, "style", style); }
    if(content) { Reflect.set(result, "content", content); }
    if(sourceOut) { Reflect.set(result, "source", sourceOut); }
    if(hooks !== undefined) { Reflect.set(result, "hooks", hooks); }
    return result as PrintConfig;
};
