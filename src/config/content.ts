import { sanitizeHtml, toSafeHtml } from "../markup";
import { applyChapterMeta, chapterFormat, splitFrontmatter } from "./core/content-meta";
import { applyDecorations } from "./core/decorations";
import { applyInjections } from "./core/injections";
import {
    applyLocale, interpolateTemplate, resolveBookMetadata, resolveStrings, styleTokens,
} from "./core/merge";
import { normalizePrintConfig } from "./core/normalize";
import { validatePrintConfig } from "./core/validate";
import type {
    BookFileMap, BookHookContext, BookHookModuleLoader, BookHooks, PrintConfig, PrintConfigChapter, PrintConfigPart,
    ResolvedBook, ResolvedChapter, ResolvedPrintConfig, ResolveBookOptions,
} from "./core/types";

const HOOK_KEYS = ["beforeBuild", "transformChapter", "afterPdfPage", "beforeEpub"] as const;
const isPlainObject = (value: object | string | number | boolean | null | undefined): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

const normalizeFileKey = (key: string): string =>
{
    if(/^[a-z][a-z0-9+.-]*:/i.test(key)) { return key; }
    const parts: string[] = [];
    for(const part of key.replace(/\\/g, "/").split("/"))
    {
        if(!part || part === ".") { continue; }
        if(part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") { parts.pop(); continue; }
        parts.push(part);
    }
    return parts.join("/");
};

const urlPathnames = (ref: string): string[] =>
{
    if(!/^[a-z][a-z0-9+.-]*:\/\//i.test(ref)) { return []; }
    let path = "";
    try
    {
        const url = new URL(ref);
        path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    }
    catch
    {
        return [];
    }
    if(!path) { return []; }
    const name = path.split("/").pop() ?? "";
    return name && name !== path ? [path, name] : [path];
};

const keyMatches = (key: string, candidates: string[]): boolean =>
{
    const normalizedKey = normalizeFileKey(key);
    if(!normalizedKey) { return false; }
    if(candidates.includes(normalizedKey)) { return true; }
    return candidates.some((candidate) => candidate.endsWith(`/${normalizedKey}`));
};

const mapValue = (files: BookFileMap | undefined, ref: string): object | string | undefined =>
{
    if(!files) { return undefined; }
    if(Object.prototype.hasOwnProperty.call(files, ref)) { return files[ref]; }
    const candidates = [normalizeFileKey(ref), ...urlPathnames(ref).map(normalizeFileKey)];
    for(const key of Object.keys(files))
    {
        if(keyMatches(key, candidates)) { return files[key]; }
    }
    return undefined;
};

const valueBytes = async (value: object | string): Promise<Uint8Array> =>
{
    if(typeof value === "string") { return new TextEncoder().encode(value); }
    if(value instanceof Uint8Array) { return value; }
    if(value instanceof Blob) { return new Uint8Array(await value.arrayBuffer()); }
    throw new Error("Unsupported file value");
};

const valueText = async (value: object | string): Promise<string> =>
{
    if(typeof value === "string") { return value; }
    if(value instanceof Uint8Array) { return new TextDecoder().decode(value); }
    if(value instanceof Blob) { return await value.text(); }
    throw new Error("Unsupported file value");
};

const fetchBytes = async (ref: string): Promise<Uint8Array> =>
{
    const response = await fetch(ref);
    if(!response.ok) { throw new Error(`HTTP ${response.status}`); }
    return new Uint8Array(await response.arrayBuffer());
};

const dataUrlBytes = (ref: string): Uint8Array | null =>
{
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/i.exec(ref);
    if(!match) { return null; }
    try
    {
        const data = match[2] ? atob(match[3]) : decodeURIComponent(match[3]);
        const out = new Uint8Array(data.length);
        for(let index = 0; index < data.length; index++) { out[index] = data.charCodeAt(index); }
        return out;
    }
    catch
    {
        return null;
    }
};

const resolveText = async (ref: string, options: ResolveBookOptions): Promise<string> =>
{
    const fromMap = mapValue(options.files, ref);
    if(fromMap !== undefined) { return await valueText(fromMap); }
    if(options.loadText)
    {
        try { return await options.loadText(ref); }
        catch { return await readViaBytes(ref, options); }
    }
    return await readViaBytes(ref, options);
};

const readViaBytes = async (ref: string, options: ResolveBookOptions): Promise<string> =>
{
    const bytes = await resolveBytes(ref, options);
    return new TextDecoder().decode(bytes);
};

const resolveBytes = async (ref: string, options: ResolveBookOptions): Promise<Uint8Array> =>
{
    const inline = dataUrlBytes(ref);
    if(inline) { return inline; }
    const fromMap = mapValue(options.files, ref);
    if(fromMap !== undefined) { return await valueBytes(fromMap); }
    if(options.loadBytes) { return await options.loadBytes(ref); }
    if(/^https?:/i.test(ref)) { return await fetchBytes(ref); }
    throw new Error(`Book file not found: ${ref}`);
};

const resolveRelativeRef = (baseFile: string | undefined, ref: string): string =>
{
    if(/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(ref) || !baseFile) { return ref; }
    try
    {
        if(/^[a-z][a-z0-9+.-]*:/i.test(baseFile)) { return new URL(ref, baseFile).href; }
    }
    catch
    {
        return ref;
    }
    const slash = baseFile.replace(/\\/g, "/").lastIndexOf("/");
    const baseDir = slash >= 0 ? baseFile.replace(/\\/g, "/").slice(0, slash + 1) : "";
    return normalizeFileKey(`${baseDir}${ref}`);
};

const sniffMime = (bytes: Uint8Array): string | null =>
{
    if(bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) { return "image/png"; }
    if(bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) { return "image/jpeg"; }
    if(bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) { return "image/gif"; }
    if(bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[8] === 0x57 && bytes[11] === 0x50) { return "image/webp"; }
    return null;
};

const toBase64 = (bytes: Uint8Array): string =>
{
    let binary = "";
    for(let index = 0; index < bytes.length; index++) { binary += String.fromCharCode(bytes[index]); }
    return btoa(binary);
};

const imageDataUrl = (bytes: Uint8Array): string | null =>
{
    const mime = sniffMime(bytes);
    if(!mime) { return null; }
    return `data:${mime};base64,${toBase64(bytes)}`;
};

const imageTagSrc = (tag: string): string | null =>
{
    const match = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return match ? (match[1] ?? match[2] ?? "") : null;
};

const resolveImageSource = async (src: string, chapterFile: string | undefined, options: ResolveBookOptions): Promise<string | null> =>
{
    const candidates = [resolveRelativeRef(chapterFile, src), src];
    for(const candidate of candidates)
    {
        try
        {
            const bytes = await resolveBytes(candidate, options);
            const dataUrl = imageDataUrl(bytes);
            if(dataUrl) { return dataUrl; }
        }
        catch
        {
            continue;
        }
    }
    return null;
};

const inlineImages = async (html: string, chapterFile: string | undefined, options: ResolveBookOptions): Promise<string> =>
{
    const tags = html.match(/<img\b[^>]*>/gi) ?? [];
    let result = html;
    for(const tag of tags)
    {
        const src = imageTagSrc(tag);
        if(!src || /^(?:https?:|data:)/i.test(src)) { continue; }
        const resolved = await resolveImageSource(src, chapterFile, options);
        if(!resolved) { continue; }
        const replacement = tag.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, `src="${resolved}"`);
        result = result.replace(tag, replacement);
    }
    return result;
};

const decodeEntities = (value: string): string =>
{
    return value
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&amp;/g, "&");
};

const firstHeading = (html: string): string | undefined =>
{
    const match = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(html);
    if(!match) { return undefined; }
    const text = decodeEntities(match[1].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    return text || undefined;
};

const slugify = (value: string): string =>
{
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
};

const uniqueId = (base: string, used: Set<string>, fallback: string): string =>
{
    let candidate = base || fallback;
    let counter = 2;
    while(used.has(candidate))
    {
        candidate = `${base || fallback}-${counter}`;
        counter++;
    }
    used.add(candidate);
    return candidate;
};

const boolParam = (value: string | undefined, fallback: boolean): boolean =>
{
    if(value === undefined) { return fallback; }
    return !["false", "no", "0", "off"].includes(value.trim().toLowerCase());
};

const chapterSourceText = async (chapter: PrintConfigChapter, options: ResolveBookOptions): Promise<string> =>
{
    if(chapter.file) { return await resolveText(chapter.file, options); }
    if(chapter.html !== undefined) { return chapter.html; }
    if(chapter.markdown !== undefined) { return chapter.markdown; }
    return chapter.text ?? "";
};

const readChapter = async (
    chapter: PrintConfigChapter,
    part: PrintConfigPart,
    index: number,
    usedIds: Set<string>,
    options: ResolveBookOptions,
): Promise<ResolvedChapter> =>
{
    const sourceText = await chapterSourceText(chapter, options);
    const format = chapterFormat(chapter);
    const front = format === "markdown" ? splitFrontmatter(sourceText) : { params: {}, body: sourceText };
    const safe = toSafeHtml(front.body, format).html;
    const html = await inlineImages(safe, chapter.file, options);
    const title = chapter.title?.trim() || front.params.title?.trim() || firstHeading(html) || chapter.id?.trim() || `Chapter ${index + 1}`;
    const id = uniqueId(slugify(chapter.id ?? title), usedIds, `chapter-${index + 1}`);
    const numbered = chapter.numbered ?? boolParam(front.params.numbered, true);
    const heading = chapter.heading ?? boolParam(front.params.heading, true);
    const layoutRaw = chapter.layout ?? front.params.layout ?? "default";
    const layout = layoutRaw === "centered" || layoutRaw === "center" ? "centered" : "default";
    return {
        id, title, html, index, part, source: chapter.file ?? `inline-${index + 1}`, params: front.params,
        numbered, heading, layout, sourceConfig: chapter,
    };
};

const readChapterList = async (
    list: PrintConfigChapter[] | undefined,
    part: PrintConfigPart,
    startIndex: number,
    usedIds: Set<string>,
    options: ResolveBookOptions,
): Promise<ResolvedChapter[]> =>
{
    const chapters: ResolvedChapter[] = [];
    if(!Array.isArray(list)) { return chapters; }
    for(const entry of list)
    {
        chapters.push(await readChapter(entry, part, startIndex + chapters.length, usedIds, options));
    }
    return chapters;
};

const hookNames = (): readonly string[] => HOOK_KEYS;

const hookFunctionsFrom = (source: object): BookHooks =>
{
    const hooks: BookHooks = {};
    for(const key of hookNames())
    {
        const candidate = Reflect.get(source, key);
        if(typeof candidate === "function") { Reflect.set(hooks, key, candidate); }
    }
    return hooks;
};

const hookModuleToHooks = (moduleValue: object): BookHooks =>
{
    const fromModule = hookFunctionsFrom(moduleValue);
    const defaultExport = Reflect.get(moduleValue, "default");
    if(!isPlainObject(defaultExport)) { return fromModule; }
    const fromDefault = hookFunctionsFrom(defaultExport);
    return composeHookList([fromDefault, fromModule]);
};

const composeHookList = (hooks: BookHooks[]): BookHooks =>
{
    const composed: BookHooks = {};
    if(hooks.some((hook) => hook.beforeBuild))
    {
        composed.beforeBuild = async (context) =>
        {
            for(const hook of hooks) { await hook.beforeBuild?.(context); }
        };
    }
    if(hooks.some((hook) => hook.transformChapter))
    {
        composed.transformChapter = async (chapter, context) =>
        {
            let html = chapter.html;
            for(const hook of hooks)
            {
                const draft = { ...chapter, html };
                const candidate = await hook.transformChapter?.(draft, context);
                html = typeof candidate === "string" ? candidate : draft.html;
            }
            chapter.html = html;
            return html;
        };
    }
    if(hooks.some((hook) => hook.afterPdfPage))
    {
        composed.afterPdfPage = (info, context) =>
        {
            for(const hook of hooks) { hook.afterPdfPage?.(info, context); }
        };
    }
    if(hooks.some((hook) => hook.beforeEpub))
    {
        composed.beforeEpub = async (epubOptions, context) =>
        {
            for(const hook of hooks) { await hook.beforeEpub?.(epubOptions, context); }
        };
    }
    return composed;
};

const hookRefsOf = (configured: object | string | undefined): string[] =>
{
    if(typeof configured === "string") { return [configured]; }
    if(Array.isArray(configured)) { return configured.filter((item) => typeof item === "string"); }
    return [];
};

const loadHookReference = async (ref: string, loader: BookHookModuleLoader | undefined): Promise<BookHooks> =>
{
    if(!loader) { throw new Error(`Hook module needs a loadHooksModule callback: ${ref}`); }
    return hookModuleToHooks(await loader(ref));
};

const resolveHooks = async (
    config: ResolvedPrintConfig,
    options: ResolveBookOptions,
): Promise<BookHooks> =>
{
    const list: BookHooks[] = [];
    const configured = config.hooks;
    if(isPlainObject(configured)) { list.push(hookFunctionsFrom(configured)); }
    for(const ref of hookRefsOf(configured)) { list.push(await loadHookReference(ref, options.loadHooksModule)); }
    if(options.hooks) { list.push(hookFunctionsFrom(options.hooks)); }
    return composeHookList(list);
};

const interpolateCss = (css: string, context: BookHookContext): string =>
{
    return interpolateTemplate(css, context.metadata, context.strings, styleTokens(context.config));
};

const readCssList = async (files: string[] | undefined, options: ResolveBookOptions): Promise<string[]> =>
{
    const parts: string[] = [];
    if(!Array.isArray(files)) { return parts; }
    for(const file of files) { parts.push(await resolveText(file, options)); }
    return parts;
};
const collectCss = async (config: PrintConfig, context: BookHookContext, options: ResolveBookOptions): Promise<{
    styleCss: string;
    pdfCss: string;
    epubCss: string;
}> =>
{
    const styleParts: string[] = [];
    if(config.style?.css) { styleParts.push(config.style.css); }
    styleParts.push(...await readCssList(config.style?.cssFiles, options));
    const pdfParts: string[] = [];
    if(config.outputs?.pdf?.inlineCss) { pdfParts.push(config.outputs.pdf.inlineCss); }
    pdfParts.push(...await readCssList(config.outputs?.pdf?.cssFiles, options));
    const epubParts: string[] = [];
    const epubCss = config.outputs?.epub?.css;
    if(typeof epubCss === "string") { epubParts.push(epubCss); }
    epubParts.push(...await readCssList(config.outputs?.epub?.cssFiles, options));
    return {
        styleCss: interpolateCss(styleParts.join("\n"), context),
        pdfCss: interpolateCss(pdfParts.join("\n"), context),
        epubCss: interpolateCss(epubParts.join("\n"), context),
    };
};

const loadCover = async (config: PrintConfig, options: ResolveBookOptions): Promise<Uint8Array | undefined> =>
{
    if(config.features?.cover === false) { return undefined; }
    const cover = config.metadata?.cover;
    if(!cover) { return undefined; }
    try { return await resolveBytes(cover, options); }
    catch(error)
    {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not load cover image: ${message}`);
    }
};

export const resolveBook = async (options: ResolveBookOptions): Promise<ResolvedBook> =>
{
    const hint = options.config as Partial<ResolvedPrintConfig>;
    const baseConfig = options.config as PrintConfig;
    const locale = options.locale ?? hint.locale ?? baseConfig.metadata?.language ?? baseConfig.metadata?.languages?.[0] ?? "en";
    const config = applyLocale(normalizePrintConfig(baseConfig, locale), locale);
    const problems = validatePrintConfig(config);
    if(problems.length > 0) { throw new Error(`Invalid printconfig: ${problems.join("; ")}`); }
    const metadata = resolveBookMetadata(config, locale);
    const strings = resolveStrings(metadata, config.strings ?? {});
    const hooks = await resolveHooks(config, options);
    const usedIds = new Set<string>();
    const content = config.content ?? {};
    const front = await readChapterList(content.frontMatter, "front", 0, usedIds, options);
    const main = await readChapterList(content.chapters, "chapter", front.length, usedIds, options);
    const back = await readChapterList(content.backMatter, "back", front.length + main.length, usedIds, options);
    const chapterState = { chapters: [...front, ...main, ...back] };
    applyChapterMeta(chapterState.chapters, content.chapterMeta);
    await applyDecorations(chapterState.chapters, content, (html, source) => inlineImages(html, source, options));
    const context: BookHookContext = { config, metadata, strings, locale };
    await hooks.beforeBuild?.({ ...context, chapters: chapterState.chapters });
    for(const chapter of chapterState.chapters)
    {
        const transformed = await hooks.transformChapter?.(chapter, context);
        const html = typeof transformed === "string" ? transformed : chapter.html;
        chapter.html = sanitizeHtml(html);
    }
    await applyInjections({
        config,
        metadata,
        locale,
        chapters: chapterState.chapters,
        loadText: (ref) => resolveText(ref, options),
    });
    const css = await collectCss(config, context, options);
    const coverImage = await loadCover(config, options);
    return {
        config,
        locale,
        metadata,
        strings,
        chapters: chapterState.chapters,
        coverImage,
        styleCss: css.styleCss,
        pdfCss: css.pdfCss,
        epubCss: css.epubCss,
        hooks,
    };
};

