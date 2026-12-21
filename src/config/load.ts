import type { CoverConfig } from "./core/cover/types";
import {
    applyLocale, cloneValue, inferLocaleFromName, mergeObjects, mergePrintConfigs, parsePrintConfig, resolveBookMetadata, resolveStrings,
} from "./core/merge";
import { normalizePrintConfig } from "./core/normalize";
import type { PrintConfig, ResolvedPrintConfig } from "./core/types";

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

const isWindowsPath = (ref: string): boolean => /^[a-zA-Z]:[\\/]/.test(ref) || ref.startsWith("\\\\");

const windowsFileUrl = (ref: string): string =>
{
    const forward = ref.replace(/\\/g, "/");
    return forward.startsWith("//") ? `file:${encodeURI(forward)}` : `file:///${encodeURI(forward)}`;
};

const resolveUrlRef = (ref: string, baseUrl: string): string =>
{
    if(isWindowsPath(ref)) { return windowsFileUrl(ref); }
    if(/^[a-z][a-z0-9+.-]*:/i.test(ref)) { return ref; }
    try { return new URL(ref.replace(/\\/g, "/"), baseUrl).href; }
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
    for(const kind of ["pdf", "epub"])
    {
        const block = Reflect.get(outputs, kind);
        if(isPlainObject(block))
        {
            rewriteCssFiles(block, baseUrl);
            rewriteAssetMap(block, "fonts", baseUrl);
        }
    }
};

const dirRef = (ref: string): string => ref.endsWith("/") ? ref : `${ref}/`;

const rewriteChapterListRefs = (list: object, baseUrl: string): void =>
{
    if(!Array.isArray(list)) { return; }
    for(let index = 0; index < list.length; index++)
    {
        const item = list[index];
        if(typeof item === "string") { list[index] = resolveUrlRef(item, baseUrl); continue; }
        if(isPlainObject(item)) { rewriteChapterFile(item, baseUrl); }
    }
};

const rewriteSourcePartsRefs = (parts: object, baseUrl: string): void =>
{
    if(!Array.isArray(parts)) { return; }
    for(const part of parts)
    {
        if(!isPlainObject(part)) { continue; }
        rewriteChapterListRefs(Reflect.get(part, "chapters") as object, baseUrl);
    }
};

const rewriteSourceBlock = (source: object, baseUrl: string): void =>
{
    if(!isPlainObject(source)) { return; }
    const root = Reflect.get(source, "root");
    const rootRef = typeof root === "string" ? resolveUrlRef(root, baseUrl) : undefined;
    if(rootRef) { Reflect.set(source, "root", rootRef); }
    const chapterBase = rootRef ? dirRef(rootRef) : baseUrl;
    rewriteChapterListRefs(Reflect.get(source, "chapters") as object, chapterBase);
    rewriteSourcePartsRefs(Reflect.get(source, "parts") as object, chapterBase);
};

const rewriteLanguageSourceRefs = (languages: object, baseUrl: string): void =>
{
    for(const locale of Object.keys(languages))
    {
        const entry = Reflect.get(languages, locale);
        if(!isPlainObject(entry)) { continue; }
        const source = Reflect.get(entry, "source");
        if(isPlainObject(source)) { rewriteSourceBlock(source, baseUrl); }
        const content = Reflect.get(entry, "content");
        if(!isPlainObject(content)) { continue; }
        for(const key of ["chapters", "frontMatter", "backMatter"])
        {
            rewriteChapterListRefs(Reflect.get(content, key) as object, baseUrl);
        }
    }
};

const rewriteSourceRefs = (copy: Record<string, object>, baseUrl: string): void =>
{
    const source = Reflect.get(copy, "source");
    if(isPlainObject(source)) { rewriteSourceBlock(source, baseUrl); }
    const languages = Reflect.get(copy, "languages");
    if(isPlainObject(languages)) { rewriteLanguageSourceRefs(languages, baseUrl); }
};

const rewriteInjectionRefs = (copy: Record<string, object>, baseUrl: string): void =>
{
    const injections = Reflect.get(copy, "injections");
    if(!Array.isArray(injections)) { return; }
    for(const item of injections)
    {
        if(!isPlainObject(item)) { continue; }
        const file = Reflect.get(item, "file");
        if(typeof file === "string") { Reflect.set(item, "file", resolveUrlRef(file, baseUrl)); }
    }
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

const rewriteBlockCssRefs = (copy: Record<string, object>, baseUrl: string): void =>
{
    for(const kind of ["pdf", "epub"])
    {
        const block = Reflect.get(copy, kind);
        if(!isPlainObject(block)) { continue; }
        const css = Reflect.get(block, "css");
        if(Array.isArray(css)) { Reflect.set(block, "css", css.map((item) => typeof item === "string" ? resolveUrlRef(item, baseUrl) : item)); }
        rewriteCssFiles(block, baseUrl);
        rewriteAssetMap(block, "fonts", baseUrl);
    }
};

const rewritePathField = (target: object, key: string, baseUrl: string): void =>
{
    const value = Reflect.get(target, key);
    if(typeof value === "string") { Reflect.set(target, key, resolveUrlRef(value, baseUrl)); }
};

const rewriteAssetMap = (holder: object, key: string, baseUrl: string): void =>
{
    const map = Reflect.get(holder, key);
    if(!isPlainObject(map)) { return; }
    for(const name of Object.keys(map))
    {
        const value = Reflect.get(map, name);
        if(typeof value === "string") { Reflect.set(map, name, resolveUrlRef(value, baseUrl)); continue; }
        if(!isPlainObject(value)) { continue; }
        for(const refKey of ["path", "file", "src"])
        {
            const refValue = Reflect.get(value, refKey);
            if(typeof refValue === "string") { Reflect.set(value, refKey, resolveUrlRef(refValue, baseUrl)); }
        }
    }
};

const rewriteCoverRefs = (cover: object, baseUrl: string): void =>
{
    rewriteAssetMap(cover, "assets", baseUrl);
    rewriteAssetMap(cover, "fonts", baseUrl);
    for(const key of ["htmlFile", "html_file"]) { rewritePathField(cover, key, baseUrl); }
    for(const key of ["image", "sourceImage", "source_image"])
    {
        const value = Reflect.get(cover, key);
        if(typeof value === "string" && !value.startsWith("asset:")) { Reflect.set(cover, key, resolveUrlRef(value, baseUrl)); }
    }
    for(const key of ["front", "back", "spine"])
    {
        const panel = Reflect.get(cover, key);
        if(isPlainObject(panel)) { rewriteCoverRefs(panel, baseUrl); }
    }
};

const rewriteDescriptionRef = (store: object, baseUrl: string): void =>
{
    const description = Reflect.get(store, "description");
    if(!isPlainObject(description)) { return; }
    const file = Reflect.get(description, "file");
    if(typeof file === "string") { Reflect.set(description, "file", resolveUrlRef(file, baseUrl)); }
};

const rewriteStoreRefs = (holder: object, baseUrl: string): void =>
{
    const languages = Reflect.get(holder, "languages");
    if(!isPlainObject(languages)) { return; }
    for(const locale of Object.keys(languages))
    {
        const entry = Reflect.get(languages, locale);
        if(isPlainObject(entry) && isPlainObject(Reflect.get(entry, "store")))
        {
            rewriteDescriptionRef(Reflect.get(entry, "store") as object, baseUrl);
        }
    }
};

const rewriteSidecarRef = (record: Record<string, object>, key: string, baseUrl: string): void =>
{
    const value = Reflect.get(record, key);
    if(typeof value === "string") { Reflect.set(record, key, resolveUrlRef(value, baseUrl)); return; }
    if(!isPlainObject(value)) { return; }
    const file = Reflect.get(value, "file");
    if(typeof file === "string") { Reflect.set(value, "file", resolveUrlRef(file, baseUrl)); }
};

const isCoverLike = (copy: Record<string, object>): boolean =>
{
    return ["assets", "fonts", "front", "back", "spine", "background", "texts", "vars", "editions", "platforms", "targets"]
        .some((key) => Reflect.get(copy, key) !== undefined);
};

const rewriteConfigRefs = (config: PrintConfig, baseUrl: string): PrintConfig =>
{
    const copy = cloneValue(config) as Record<string, object>;
    rewriteMetadataRefs(copy, baseUrl);
    rewriteBlockCssRefs(copy, baseUrl);
    rewriteSourceRefs(copy, baseUrl);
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
    rewriteInjectionRefs(copy, baseUrl);
    rewriteLocaleRefs(copy, baseUrl);
    for(const key of ["cover", "wrap", "store"]) { rewriteSidecarRef(copy, key, baseUrl); }
    const coverValue = Reflect.get(copy, "cover");
    if(isPlainObject(coverValue)) { rewriteCoverRefs(coverValue, baseUrl); }
    const wrapValue = Reflect.get(copy, "wrap");
    if(isPlainObject(wrapValue)) { rewriteCoverRefs(wrapValue, baseUrl); }
    if(isCoverLike(copy)) { rewriteCoverRefs(copy, baseUrl); }
    const storeValue = Reflect.get(copy, "store");
    if(isPlainObject(storeValue)) { rewriteStoreRefs(storeValue, baseUrl); }
    rewriteStoreRefs(copy, baseUrl);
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

const cleanSidecar = (content: CoverConfig): CoverConfig =>
{
    const copy: CoverConfig = { ...content };
    Reflect.deleteProperty(copy, "formatVersion");
    Reflect.deleteProperty(copy, "version");
    Reflect.deleteProperty(copy, "id");
    Reflect.deleteProperty(copy, "$schema");
    return copy;
};

const resolveSidecar = async (
    value: object | string | undefined,
    baseRef: string,
    context: LoadContext,
    active: Set<string>,
): Promise<CoverConfig> =>
{
    if(value === undefined) { return {}; }
    if(typeof value === "string")
    {
        const loaded = await loadExternalConfig(resolveUrlRef(value, baseRef), context, active) as CoverConfig;
        return cleanSidecar(loaded);
    }
    if(!isPlainObject(value)) { return {}; }
    const file = Reflect.get(value, "file");
    const inline = cloneValue(value) as CoverConfig;
    Reflect.deleteProperty(inline, "file");
    let base: CoverConfig = {};
    if(typeof file === "string")
    {
        base = await loadExternalConfig(resolveUrlRef(file, baseRef), context, active) as CoverConfig;
    }
    const inlineResolved = Object.keys(inline).length > 0
        ? await loadParsedConfig(inline as PrintConfig, baseRef, context, active) as CoverConfig
        : {};
    return cleanSidecar(mergeObjects(base, inlineResolved, false) as CoverConfig);
};

const resolveSidecars = async (
    merged: PrintConfig,
    baseRef: string,
    context: LoadContext,
    active: Set<string>,
): Promise<PrintConfig> =>
{
    const record = merged as Record<string, object>;
    const hasCover = Reflect.get(record, "cover") !== undefined;
    const hasWrap = Reflect.get(record, "wrap") !== undefined;
    const hasStore = Reflect.get(record, "store") !== undefined;
    if(!hasCover && !hasWrap && !hasStore) { return merged; }
    const coverBlock = hasCover ? await resolveSidecar(Reflect.get(record, "cover"), baseRef, context, active) : {};
    const wrapBlock = hasWrap ? await resolveSidecar(Reflect.get(record, "wrap"), baseRef, context, active) : {};
    let result = merged;
    if(hasCover || hasWrap)
    {
        const own: Record<string, object> = cloneValue(merged as object) as Record<string, object>;
        Reflect.deleteProperty(own, "wrap");
        Reflect.set(own, "cover", mergeObjects(coverBlock, wrapBlock, false) as object);
        result = own as PrintConfig;
    }
    if(hasStore)
    {
        const storeBlock = await resolveSidecar(Reflect.get(record, "store"), baseRef, context, active);
        const own: Record<string, object> = cloneValue(result as object) as Record<string, object>;
        Reflect.deleteProperty(own, "store");
        result = mergeObjects(own, storeBlock, false) as PrintConfig;
    }
    return result;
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
    const merged = mergePrintConfigs(...includes, ...parents, own);
    return await resolveSidecars(merged, baseRef, context, active);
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
    const sourceRef = typeof source === "string" && !source.trim().startsWith("{") ? resolveUrlRef(source, baseUrl) : baseUrl;
    const normalized = normalizePrintConfig(config, locale);
    const localized = applyLocale(normalized, locale);
    const resolved = rewriteConfigRefs(localized, sourceRef) as ResolvedPrintConfig;
    resolved.locale = locale;
    resolved.strings = resolveStrings(resolveBookMetadata(resolved, locale), resolved.strings ?? {});
    return resolved;
};

export const stringifyPrintConfig = (config: PrintConfig, pretty = true): string =>
{
    return JSON.stringify(config, null, pretty ? 2 : 0);
};
