import { pdfPagePreset } from "../pdf/features/presets";
import type {
    PrintConfig, PrintConfigMetadata, ResolvedPrintConfig,
} from "./types";

const CHAPTER_KEYS = new Set(["chapters", "frontMatter", "backMatter"]);

const isPlainObject = (value: object | null | undefined): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

export const cloneValue = (value: object): object =>
{
    if(value === null || typeof value !== "object") { return value; }
    if(Array.isArray(value)) { return value.map((item) => cloneValue(item as object)); }
    if(!isPlainObject(value)) { return value; }
    const copy: Record<string, object> = {};
    for(const key of Object.keys(value)) { Reflect.set(copy, key, cloneValue(Reflect.get(value, key))); }
    return copy;
};

const cloneRecord = (value: object): Record<string, object> => cloneValue(value) as Record<string, object>;

const normalizeHookList = (value: object): string[] =>
{
    if(typeof value === "string") { return [value]; }
    if(!Array.isArray(value)) { return []; }
    return value.filter((item) => typeof item === "string") as string[];
};

const combineHooks = (previous: object, next: object): object | string =>
{
    if(isPlainObject(previous) && isPlainObject(next)) { return mergeObjects(previous, next, false); }
    if(isPlainObject(next)) { return cloneValue(next); }
    if(isPlainObject(previous)) { return cloneValue(previous); }
    const list = [...normalizeHookList(previous), ...normalizeHookList(next)];
    return list.length === 1 ? list[0] : list;
};

const overlayIndex = (index: number, item: object, result: object[]): number =>
{
    if(index >= result.length) { return -1; }
    const existing = result[index];
    if(!isPlainObject(existing)) { return -1; }
    const itemId = Reflect.get(item, "id");
    if(typeof itemId !== "string" || !itemId) { return index; }
    const existingId = Reflect.get(existing, "id");
    if(typeof existingId === "string" && existingId && existingId !== itemId) { return -1; }
    return index;
};

const mergeChapterArrays = (previous: object[], next: object[]): object[] =>
{
    const result = previous.map((item) => cloneValue(item));
    for(let index = 0; index < next.length; index++)
    {
        const item = next[index];
        if(!isPlainObject(item)) { result.push(cloneValue(item)); continue; }
        const id = Reflect.get(item, "id");
        const existingIndex = typeof id === "string" && id
            ? result.findIndex((entry) => isPlainObject(entry) && Reflect.get(entry, "id") === id)
            : -1;
        const target = existingIndex >= 0 ? existingIndex : overlayIndex(index, item, result);
        if(target >= 0)
        {
            result[target] = mergeObjects(result[target], item, false);
            continue;
        }
        result.push(cloneValue(item));
    }
    return result;
};

const mergeLocaleMaps = (previous: object, next: object): object =>
{
    const result = cloneRecord(previous);
    for(const locale of Object.keys(next))
    {
        const incoming = Reflect.get(next, locale);
        const existing = Reflect.get(result, locale);
        if(!isPlainObject(incoming)) { Reflect.set(result, locale, cloneValue(incoming)); continue; }
        if(!isPlainObject(existing)) { Reflect.set(result, locale, mergeObjects({}, incoming, true)); continue; }
        Reflect.set(result, locale, mergeObjects(existing, incoming, true));
    }
    return result;
};

export const mergeObjects = (base: object, override: object, chapterOverlay: boolean): object =>
{
    const result = cloneRecord(base);
    for(const key of Object.keys(override))
    {
        const next = Reflect.get(override, key);
        if(next === undefined) { continue; }
        const previous = Reflect.get(result, key);
        if(key === "hooks" && previous !== undefined)
        {
            Reflect.set(result, key, combineHooks(previous, next));
            continue;
        }
        if(chapterOverlay && CHAPTER_KEYS.has(key) && Array.isArray(previous) && Array.isArray(next))
        {
            Reflect.set(result, key, mergeChapterArrays(previous, next));
            continue;
        }
        if(key === "locales" && isPlainObject(previous) && isPlainObject(next))
        {
            Reflect.set(result, key, mergeLocaleMaps(previous, next));
            continue;
        }
        if(isPlainObject(previous) && isPlainObject(next))
        {
            Reflect.set(result, key, mergeObjects(previous, next, chapterOverlay));
            continue;
        }
        Reflect.set(result, key, cloneValue(next));
    }
    return result;
};

export const mergePrintConfigs = (...configs: PrintConfig[]): PrintConfig =>
{
    let merged: object = {};
    for(const config of configs) { merged = mergeObjects(merged, config, false); }
    return merged as PrintConfig;
};

export const parsePrintConfig = (text: string, sourceName = "printconfig"): PrintConfig =>
{
    const cleaned = text.replace(/^\uFEFF/, "");
    let parsed: object;
    try
    {
        parsed = JSON.parse(cleaned) as object;
    }
    catch(error)
    {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid printconfig JSON in ${sourceName}: ${message}`);
    }
    if(!isPlainObject(parsed)) { throw new Error(`Printconfig must be a JSON object: ${sourceName}`); }
    const version = Reflect.get(parsed, "version");
    if(version !== undefined && String(version) !== "1") { throw new Error(`Unsupported printconfig version: ${String(version)}`); }
    return parsed as PrintConfig;
};

export const validatePrintConfig = (config: PrintConfig): string[] =>
{
    const problems: string[] = [];
    const title = config.metadata?.title;
    if(typeof title !== "string" || !title.trim()) { problems.push("metadata.title is required"); }
    const chapters = config.content?.chapters;
    if(!Array.isArray(chapters) || chapters.length === 0)
    {
        problems.push("content.chapters needs at least one chapter");
        return problems;
    }
    chapters.forEach((chapter, index) =>
    {
        const hasInline = chapter.markdown !== undefined || chapter.html !== undefined || chapter.text !== undefined;
        if(!chapter.file && !hasInline) { problems.push(`content.chapters[${index}] needs a file or inline content`); }
    });
    const preset = config.outputs?.pdf?.page?.preset;
    if(preset)
    {
        try { pdfPagePreset(preset); }
        catch { problems.push(`outputs.pdf.page.preset is unknown: ${preset}`); }
    }
    const layout = config.outputs?.epub?.layout;
    if(layout !== undefined && layout !== "reflowable" && layout !== "fixed")
    {
        problems.push(`outputs.epub.layout must be reflowable or fixed`);
    }
    return problems;
};

const scalarText = (value: object | string | number | boolean | null | undefined): string | undefined =>
{
    if(typeof value === "string") { return value; }
    if(typeof value === "number" || typeof value === "boolean") { return String(value); }
    return undefined;
};

export const interpolateTemplate = (
    template: string,
    metadata: PrintConfigMetadata,
    strings: Record<string, string> = {},
    extra: Record<string, string | undefined> = {},
): string =>
{
    let current = template;
    for(let pass = 0; pass < 4; pass++)
    {
        let changed = false;
        const next = current.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) =>
        {
            const extraValue = extra[key];
            if(extraValue !== undefined) { changed = true; return extraValue; }
            const stringValue = strings[key];
            if(stringValue !== undefined) { changed = true; return stringValue; }
            const metadataValue = scalarText(Reflect.get(metadata as object, key));
            if(metadataValue !== undefined) { changed = true; return metadataValue; }
            changed = true;
            return "";
        });
        current = next;
        if(!changed) { break; }
    }
    return current;
};

export const resolveStrings = (metadata: PrintConfigMetadata, strings: Record<string, string> = {}): Record<string, string> =>
{
    const resolved: Record<string, string> = { ...strings };
    for(let pass = 0; pass < 4; pass++)
    {
        let changed = false;
        for(const [key, value] of Object.entries(resolved))
        {
            const next = interpolateTemplate(value, metadata, resolved);
            if(next !== value) { resolved[key] = next; changed = true; }
        }
        if(!changed) { break; }
    }
    return resolved;
};

export const resolveBookMetadata = (config: PrintConfig, locale: string): PrintConfigMetadata & { title: string } =>
{
    const metadata = config.metadata ?? {};
    const language = metadata.language ?? locale;
    const languages = metadata.languages && metadata.languages.length > 0 ? [...metadata.languages] : [language];
    return { ...metadata, title: metadata.title ?? "", language, languages };
};

export const applyLocale = (config: PrintConfig, locale: string): ResolvedPrintConfig =>
{
    const base = cloneRecord(config);
    const locales = Reflect.get(base, "locales");
    const localeBlock = isPlainObject(locales) ? Reflect.get(locales, locale) : undefined;
    const merged = isPlainObject(localeBlock) ? mergeObjects(base, localeBlock, true) : base;
    Reflect.deleteProperty(merged, "locales");
    const metadata = Reflect.get(merged, "metadata");
    const metadataObject = isPlainObject(metadata) ? metadata : {};
    const localeLanguage = isPlainObject(localeBlock) && isPlainObject(Reflect.get(localeBlock, "metadata"))
        ? Reflect.get(Reflect.get(localeBlock, "metadata") as object, "language")
        : undefined;
    const existingLanguage = Reflect.get(metadataObject, "language");
    const shouldSetLanguage = typeof localeLanguage !== "string" && (isPlainObject(localeBlock) || typeof existingLanguage !== "string");
    if(shouldSetLanguage) { Reflect.set(metadataObject, "language", locale); }
    Reflect.set(merged, "metadata", metadataObject);
    Reflect.set(merged, "locale", locale);
    return merged as ResolvedPrintConfig;
};

export const styleTokens = (config: PrintConfig): Record<string, string | undefined> =>
{
    const tokens: Record<string, string | undefined> = {};
    const colors = config.style?.colors;
    if(!colors) { return tokens; }
    for(const key of ["text", "background", "accent", "muted"])
    {
        const value = Reflect.get(colors, key);
        if(typeof value === "string")
        {
            tokens[`colors.${key}`] = value;
            tokens[`style.colors.${key}`] = value;
        }
    }
    if(config.style?.fontFamily) { tokens["style.fontFamily"] = config.style.fontFamily; }
    if(config.style?.fontSize !== undefined) { tokens["style.fontSize"] = String(config.style.fontSize); }
    if(config.style?.lineHeight !== undefined) { tokens["style.lineHeight"] = String(config.style.lineHeight); }
    return tokens;
};

export const inferLocaleFromName = (name: string): string | undefined =>
{
    const cleaned = name.split(/[?#]/)[0].split(/[\\/]/).pop() ?? "";
    const match = /\.([a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})?)\.(?:webprintconfig|printconfig)$/i.exec(cleaned);
    return match ? match[1].toLowerCase() : undefined;
};


