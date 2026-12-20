import {
    applyLocale, cloneValue, inferLocaleFromName, mergePrintConfigs, parsePrintConfig, resolveBookMetadata, resolveStrings,
} from "./merge";
import type { PrintConfig, ResolvedPrintConfig } from "./types";

export interface LoadPrintConfigOptions
{
    locale?: string;
    baseUrl?: string;
    sourceName?: string;
    loadText?: (ref: string) => Promise<string>;
}

interface LoadContext
{
    loadText: (ref: string) => Promise<string>;
}

const isPlainObject = (value: object | null | undefined): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

const defaultBaseUrl = (): string =>
{
    if(typeof document !== "undefined" && document.baseURI) { return document.baseURI; }
    if(typeof location !== "undefined" && location.href) { return location.href; }
    return "http://localhost/";
};

const resolveUrlRef = (ref: string, baseUrl: string): string =>
{
    if(/^[a-z][a-z0-9+.-]*:/i.test(ref)) { return ref; }
    try { return new URL(ref, baseUrl).href; }
    catch { return ref; }
};

const fetchConfigText = async (ref: string): Promise<string> =>
{
    const response = await fetch(ref);
    if(!response.ok) { throw new Error(`Could not load printconfig ${ref}: HTTP ${response.status}`); }
    return await response.text();
};

const refsOf = (value: object | string | undefined): string[] =>
{
    if(typeof value === "string") { return [value]; }
    if(!Array.isArray(value)) { return []; }
    return value.filter((item) => typeof item === "string") as string[];
};

const rewriteChapterFile = (chapter: object, baseUrl: string): void =>
{
    const file = Reflect.get(chapter, "file");
    if(typeof file === "string") { Reflect.set(chapter, "file", resolveUrlRef(file, baseUrl)); }
};

const rewriteChapterList = (content: object, key: string, baseUrl: string): void =>
{
    const list = Reflect.get(content, key);
    if(!Array.isArray(list)) { return; }
    for(const chapter of list)
    {
        if(isPlainObject(chapter)) { rewriteChapterFile(chapter, baseUrl); }
    }
};

const rewriteCssFiles = (holder: object, baseUrl: string): void =>
{
    const files = Reflect.get(holder, "cssFiles");
    if(!Array.isArray(files)) { return; }
    Reflect.set(holder, "cssFiles", files.map((item) => typeof item === "string" ? resolveUrlRef(item, baseUrl) : item));
};

const rewriteHookRefs = (target: object, baseUrl: string): void =>
{
    const hooks = Reflect.get(target, "hooks");
    if(typeof hooks === "string") { Reflect.set(target, "hooks", resolveUrlRef(hooks, baseUrl)); return; }
    if(!Array.isArray(hooks)) { return; }
    Reflect.set(target, "hooks", hooks.map((item) => typeof item === "string" ? resolveUrlRef(item, baseUrl) : item));
};

const rewriteMetadataRefs = (copy: Record<string, object>, baseUrl: string): void =>
{
    const metadata = Reflect.get(copy, "metadata");
    if(!isPlainObject(metadata)) { return; }
    const cover = Reflect.get(metadata, "cover");
    if(typeof cover === "string") { Reflect.set(metadata, "cover", resolveUrlRef(cover, baseUrl)); }
};

const rewriteOutputRefs = (copy: Record<string, object>, baseUrl: string): void =>
{
    const outputs = Reflect.get(copy, "outputs");
    if(!isPlainObject(outputs)) { return; }
    const epub = Reflect.get(outputs, "epub");
    if(isPlainObject(epub)) { rewriteCssFiles(epub, baseUrl); }
};

const rewriteLocaleRefs = (copy: Record<string, object>, baseUrl: string): void =>
{
    const locales = Reflect.get(copy, "locales");
    if(!isPlainObject(locales)) { return; }
    for(const locale of Object.keys(locales))
    {
        const block = Reflect.get(locales, locale);
        if(isPlainObject(block)) { rewriteConfigRefs(block as PrintConfig, baseUrl); }
    }
};

const rewriteConfigRefs = (config: PrintConfig, baseUrl: string): PrintConfig =>
{
    const copy = cloneValue(config) as Record<string, object>;
    rewriteMetadataRefs(copy, baseUrl);
    const content = Reflect.get(copy, "content");
    if(isPlainObject(content))
    {
        rewriteChapterList(content, "chapters", baseUrl);
        rewriteChapterList(content, "frontMatter", baseUrl);
        rewriteChapterList(content, "backMatter", baseUrl);
    }
    const style = Reflect.get(copy, "style");
    if(isPlainObject(style)) { rewriteCssFiles(style, baseUrl); }
    rewriteOutputRefs(copy, baseUrl);
    rewriteHookRefs(copy, baseUrl);
    rewriteLocaleRefs(copy, baseUrl);
    return copy as PrintConfig;
};

const withoutInheritanceKeys = (config: PrintConfig): PrintConfig =>
{
    const copy = cloneValue(config) as Record<string, object>;
    Reflect.deleteProperty(copy, "include");
    Reflect.deleteProperty(copy, "extends");
    return copy as PrintConfig;
};

const loadReferenceList = async (
    refs: string[],
    baseRef: string,
    context: LoadContext,
    active: Set<string>,
): Promise<PrintConfig[]> =>
{
    const loaded: PrintConfig[] = [];
    for(const ref of refs)
    {
        const resolved = resolveUrlRef(ref, baseRef);
        loaded.push(await loadExternalConfig(resolved, context, active));
    }
    return loaded;
};

const loadParsedConfig = async (
    config: PrintConfig,
    baseRef: string,
    context: LoadContext,
    active: Set<string>,
): Promise<PrintConfig> =>
{
    const resolvedConfig = rewriteConfigRefs(config, baseRef);
    const includes = await loadReferenceList(refsOf(resolvedConfig.include), baseRef, context, active);
    const parents = await loadReferenceList(refsOf(resolvedConfig.extends), baseRef, context, active);
    const own = withoutInheritanceKeys(resolvedConfig);
    return mergePrintConfigs(...includes, ...parents, own);
};

const loadExternalConfig = async (ref: string, context: LoadContext, active: Set<string>): Promise<PrintConfig> =>
{
    if(active.has(ref))
    {
        throw new Error(`Printconfig include cycle: ${[...active, ref].join(" -> ")}`);
    }
    const text = await context.loadText(ref);
    const parsed = parsePrintConfig(text, ref);
    const nextActive = new Set(active);
    nextActive.add(ref);
    return await loadParsedConfig(parsed, ref, context, nextActive);
};

export const loadPrintConfig = async (
    source: string | PrintConfig,
    options: LoadPrintConfigOptions = {},
): Promise<ResolvedPrintConfig> =>
{
    const baseUrl = options.baseUrl ?? defaultBaseUrl();
    const context: LoadContext = { loadText: options.loadText ?? fetchConfigText };
    let config: PrintConfig;
    let sourceName = options.sourceName ?? "";
    if(typeof source !== "string")
    {
        config = await loadParsedConfig(source, baseUrl, context, new Set());
    }
    else if(source.trim().startsWith("{"))
    {
        const parsed = parsePrintConfig(source, sourceName || "inline");
        config = await loadParsedConfig(parsed, baseUrl, context, new Set());
    }
    else
    {
        const rootRef = resolveUrlRef(source, baseUrl);
        sourceName = sourceName || rootRef;
        config = await loadExternalConfig(rootRef, context, new Set());
    }
    const locale = options.locale ?? inferLocaleFromName(sourceName) ?? config.metadata?.language ?? config.metadata?.languages?.[0] ?? "en";
    const resolved = applyLocale(config, locale);
    resolved.strings = resolveStrings(resolveBookMetadata(resolved, locale), resolved.strings ?? {});
    return resolved;
};

export const stringifyPrintConfig = (config: PrintConfig, pretty = true): string =>
{
    return JSON.stringify(config, null, pretty ? 2 : 0);
};
