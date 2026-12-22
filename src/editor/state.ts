import { buildBook } from "../config/index";
import { loadPrintConfig } from "../config/load";
import { cloneValue, parsePrintConfig } from "../config/core/merge";
import {
    buildCoverFiles, compileFrontScene, compileWrapScene, coverEditions, coverPlatforms, trimOf, wrapDetails,
} from "../config/core/cover/book";
import { targetTable } from "../config/core/cover/geometry";
import { createBrowserCoverRenderer } from "../config/core/cover/render";
import type {
    BookBuildResult, BookFileMap, BookFileValue, BookHooks, BookOutputFormat, CoverPreview, CoverPreviewItem,
    PrintConfig, ResolvedPrintConfig,
} from "../config/core/types";
import type { CoverConfig, LoadBytes, LoadText } from "../config/core/cover/types";
import type { EditorFilesInput, EditorFormat } from "./types";

export type EditorValue = object | string | number | boolean | null | undefined;
export type EditorFieldValue = string | number | boolean | undefined;

const isRecordValue = (value: EditorValue): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

const normalizeKey = (key: string): string =>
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

export const lookupEditorFile = (files: Record<string, BookFileValue>, ref: string): BookFileValue | undefined =>
{
    if(Object.prototype.hasOwnProperty.call(files, ref)) { return files[ref]; }
    const candidates = [normalizeKey(ref), ...urlPathnames(ref).map(normalizeKey)];
    for(const key of Object.keys(files))
    {
        const normalizedKey = normalizeKey(key);
        if(normalizedKey && candidates.includes(normalizedKey)) { return files[key]; }
        if(normalizedKey && candidates.some((candidate) => candidate.endsWith(`/${normalizedKey}`))) { return files[key]; }
    }
    return undefined;
};

export const fileText = async (value: BookFileValue): Promise<string> =>
{
    if(typeof value === "string") { return value; }
    if(value instanceof Uint8Array) { return new TextDecoder().decode(value); }
    return await value.text();
};

export const fileBytes = async (value: BookFileValue): Promise<Uint8Array> =>
{
    if(typeof value === "string") { return new TextEncoder().encode(value); }
    if(value instanceof Uint8Array) { return value; }
    return new Uint8Array(await value.arrayBuffer());
};

export const fileSize = (value: BookFileValue): number =>
{
    if(typeof value === "string") { return value.length; }
    if(value instanceof Uint8Array) { return value.byteLength; }
    return value.size;
};

export const normalizeEditorFiles = (input?: EditorFilesInput): Record<string, BookFileValue> =>
{
    const out: Record<string, BookFileValue> = {};
    if(!input) { return out; }
    if(Array.isArray(input))
    {
        for(const file of input) { out[file.name] = file; }
        return out;
    }
    if(typeof FileList !== "undefined" && input instanceof FileList)
    {
        for(const file of Array.from(input)) { out[file.name] = file; }
        return out;
    }
    return { ...(input as BookFileMap) };
};

export const isConfigFileName = (name: string): boolean => /\.(?:webprintconfig|printconfig)$/i.test(name);

export const configFileNames = (files: Record<string, BookFileValue>): string[] =>
{
    return Object.keys(files).filter(isConfigFileName).sort((a, b) => a.localeCompare(b));
};

export const cloneEditorConfig = (config: PrintConfig): PrintConfig =>
{
    return cloneValue(config as object) as PrintConfig;
};

export const getAtPath = (config: PrintConfig, path: string): EditorValue =>
{
    let current: EditorValue = config;
    for(const key of path.split("."))
    {
        if(!isRecordValue(current)) { return undefined; }
        current = Reflect.get(current, key);
    }
    return current;
};

export const setAtPath = (config: PrintConfig, path: string, value: EditorFieldValue): PrintConfig =>
{
    const next = cloneEditorConfig(config);
    const parts = path.split(".");
    let current: object = next;
    for(let index = 0; index < parts.length - 1; index++)
    {
        const key = parts[index];
        const existing = Reflect.get(current, key);
        if(!isRecordValue(existing))
        {
            const created: Record<string, object> = {};
            Reflect.set(current, key, created);
            current = created;
            continue;
        }
        current = existing;
    }
    const leaf = parts[parts.length - 1];
    if(value === undefined) { Reflect.deleteProperty(current, leaf); }
    else { Reflect.set(current, leaf, value); }
    return next;
};

const evaluateExpression = (source: string): object | undefined =>
{
    try
    {
        const value = new Function(`return (${source});`)();
        return isRecordValue(value) ? value : undefined;
    }
    catch
    {
        return undefined;
    }
};

const exportNames = (source: string): string[] =>
{
    const names: string[] = [];
    const pattern = /export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(source)) !== null) { names.push(match[1]); }
    return names;
};

const evaluateEsm = (source: string): object | undefined =>
{
    const defaultMatch = /^\s*export\s+default\s+([\s\S]+)$/.exec(source);
    if(defaultMatch) { return evaluateExpression(defaultMatch[1]); }
    const names = exportNames(source);
    if(names.length === 0) { return undefined; }
    const body = source.replace(/export\s+(?=(?:async\s+)?(?:function|const|let|var|class))/g, "");
    const value = new Function(`${body}\n;return { ${names.join(", ")} };`)();
    return isRecordValue(value) ? value : undefined;
};

const evaluateModule = (source: string): object | undefined =>
{
    const moduleBox: { exports: object } = { exports: {} };
    const body = new Function("module", "exports", `${source}\n;return module.exports;`);
    const exported = body(moduleBox, moduleBox.exports);
    if(isRecordValue(exported) && Object.keys(exported).length > 0) { return exported; }
    if(isRecordValue(moduleBox.exports) && Object.keys(moduleBox.exports).length > 0) { return moduleBox.exports; }
    return undefined;
};

const invalidJs = (error: object): Error =>
{
    const message = error instanceof Error ? error.message : String(error);
    return new Error(`Invalid hook JavaScript: ${message}`);
};

const parseEsmHooks = (source: string): object =>
{
    let esm: object | undefined = undefined;
    try { esm = evaluateEsm(source); }
    catch(error) { throw invalidJs(error as object); }
    if(esm) { return esm; }
    throw new Error("Hook JavaScript has no valid exports");
};

export const parseEditorJs = (source: string): object =>
{
    const trimmed = source.trim();
    if(!trimmed) { return {}; }
    const expression = evaluateExpression(trimmed);
    if(expression) { return expression; }
    if(/^\s*export\s+/.test(trimmed)) { return parseEsmHooks(trimmed); }
    let body: Function;
    try { body = new Function(trimmed); }
    catch(error) { throw invalidJs(error as object); }
    try
    {
        const value = body();
        if(isRecordValue(value)) { return value; }
    }
    catch
    {
        return evaluateModuleOrThrow(trimmed) ?? {};
    }
    const moduleValue = evaluateModuleOrThrow(trimmed);
    return moduleValue ?? {};
};

const evaluateModuleOrThrow = (source: string): object | undefined =>
{
    try { return evaluateModule(source); }
    catch(error) { throw invalidJs(error as object); }
};

export const evaluateHooksSource = (source: string): BookHooks =>
{
    return parseEditorJs(source) as BookHooks;
};

const deriveChapters = (files: Record<string, BookFileValue>): { file: string }[] =>
{
    const names = Object.keys(files)
        .filter((name) => /\.(?:md|markdown|html?|xhtml|txt)$/i.test(name))
        .sort((a, b) => a.localeCompare(b));
    return names.map((file) => ({ file }));
};

const deriveCover = (files: Record<string, BookFileValue>): string | undefined =>
{
    return Object.keys(files).find((name) => /^cover\.(?:png|jpe?g|gif|webp)$/i.test(name));
};

const ensureChapters = (config: PrintConfig, files: Record<string, BookFileValue>): void =>
{
    const existing = config.content?.chapters;
    if(existing && existing.length > 0) { return; }
    const chapters = deriveChapters(files);
    if(chapters.length === 0) { return; }
    config.content = { ...(config.content ?? {}), chapters };
};

const ensureTitle = (config: PrintConfig): void =>
{
    if(config.metadata?.title?.trim()) { return; }
    config.metadata = { ...(config.metadata ?? {}), title: "Untitled book" };
};

const ensureCover = (config: PrintConfig, files: Record<string, BookFileValue>): void =>
{
    if(config.metadata?.cover) { return; }
    const cover = deriveCover(files);
    if(!cover) { return; }
    config.metadata = { ...(config.metadata ?? {}), cover };
};

export const prepareEditorConfig = (config: PrintConfig, files: Record<string, BookFileValue>): PrintConfig =>
{
    const prepared = cloneEditorConfig(config);
    ensureChapters(prepared, files);
    ensureTitle(prepared);
    ensureCover(prepared, files);
    return prepared;
};

export interface EditorBuildInput
{
    config: PrintConfig;
    configName: string;
    files: Record<string, BookFileValue>;
    locale?: string;
    format: EditorFormat;
    hooksSource: string;
}

interface EditorLoaders
{
    loadText: LoadText;
    loadBytes: LoadBytes;
    loadHooksModule: (ref: string) => Promise<object>;
    loaded: ResolvedPrintConfig;
    hooks: BookHooks;
}

const loadEditorBook = async (input: EditorBuildInput): Promise<EditorLoaders> =>
{
    const files = input.files;
    const prepared = prepareEditorConfig(input.config, files);
    const loadText = async (ref: string): Promise<string> =>
    {
        const value = lookupEditorFile(files, ref);
        if(value === undefined) { throw new Error(`Book file not found: ${ref}`); }
        return await fileText(value);
    };
    const loadBytes = async (ref: string): Promise<Uint8Array> =>
    {
        const value = lookupEditorFile(files, ref);
        if(value === undefined) { throw new Error(`Book file not found: ${ref}`); }
        return await fileBytes(value);
    };
    const loadHooksModule = async (ref: string): Promise<object> =>
    {
        const value = lookupEditorFile(files, ref);
        if(value === undefined) { throw new Error(`Hook module not found: ${ref}`); }
        return parseEditorJs(await fileText(value));
    };
    const hooks = evaluateHooksSource(input.hooksSource);
    const loaded = await loadPrintConfig(prepared, {
        locale: input.locale,
        sourceName: input.configName || "book.printconfig",
        baseUrl: "https://editor.pq-webprint.local/",
        loadText,
    });
    return { loadText, loadBytes, loadHooksModule, loaded, hooks };
};

const coverBlockOf = (loaded: ResolvedPrintConfig): CoverConfig | undefined =>
{
    const cover = loaded.cover;
    if(!cover || typeof cover !== "object" || Array.isArray(cover)) { return undefined; }
    return cover;
};

const pdfPageCount = (bytes: Uint8Array | undefined): number =>
{
    if(!bytes || bytes.length === 0) { return 0; }
    const text = new TextDecoder("latin1").decode(bytes);
    let maximum = 0;
    const pattern = /\/Type\s*\/Pages[\s\S]{0,600}?\/Count\s+(\d+)/g;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(text)) !== null)
    {
        const count = Number(match[1]);
        if(Number.isFinite(count) && count > maximum) { maximum = count; }
    }
    return maximum;
};

const wrapPageCount = async (
    input: EditorBuildInput,
    context: EditorLoaders,
    cover: CoverConfig,
): Promise<number> =>
{
    const configured = Number(Reflect.get(cover, "pages") ?? 0);
    if(Number.isFinite(configured) && configured > 0) { return configured; }
    const built = await buildBook({
        config: context.loaded,
        locale: input.locale,
        files: input.files,
        outputs: ["pdf"],
        hooks: context.hooks,
        loadText: context.loadText,
        loadBytes: context.loadBytes,
        loadHooksModule: context.loadHooksModule,
    });
    const pages = pdfPageCount(built.pdf);
    if(pages > 0) { return pages; }
    throw new Error("Could not read the interior page count. Set cover.pages in the config.");
};

const wrapSelection = (cover: CoverConfig): { editions: string[]; platforms: string[] } =>
{
    const editions = coverEditions(cover).filter((item) => item !== "front");
    const platforms = coverPlatforms(cover);
    return {
        editions: editions.length > 0 ? editions : ["paperback"],
        platforms: platforms.length > 0 ? platforms : ["kdp"],
    };
};

const buildCoverPreview = async (input: EditorBuildInput, context: EditorLoaders): Promise<BookBuildResult> =>
{
    const cover = coverBlockOf(context.loaded);
    if(!cover) { throw new Error("This config has no cover block or cover sidecar."); }
    const metadata = context.loaded.metadata ?? {};
    const base = {
        config: context.loaded, locale: context.loaded.locale ?? input.locale ?? "en",
        metadata: { ...metadata, title: metadata.title ?? "Untitled" }, chapters: [], coverImage: undefined,
    };
    const loadOptions = {
        config: context.loaded, cover, locale: base.locale,
        loadBytes: context.loadBytes, loadText: context.loadText,
    };
    if(input.format === "cover")
    {
        const scene = await compileFrontScene(loadOptions);
        const preview: CoverPreview = {
            kind: "front",
            items: [{ name: "front", svg: scene.svg, width: scene.width, height: scene.height }],
        };
        return { ...base, coverPreview: preview };
    }
    const pages = await wrapPageCount(input, context, cover);
    const selection = wrapSelection(cover);
    const trim = trimOf(context.loaded, cover);
    const items: CoverPreviewItem[] = [];
    const warnings: string[] = [];
    for(const platform of selection.platforms)
    {
        for(const edition of selection.editions)
        {
            if(!targetTable(cover, platform, edition))
            {
                warnings.push(`No cover target for ${platform} ${edition}; skipping it.`);
                continue;
            }
            const details = wrapDetails({ platform, edition, pages, trim, cover, config: context.loaded, locale: base.locale });
            const scene = await compileWrapScene({ ...loadOptions, platform, edition, pages });
            const safety = scene.safety ?? { warnings: [], errors: [] };
            const itemWarnings = [...details.warnings, ...safety.warnings, ...safety.errors.map((error) => `ERROR: ${error}`)];
            items.push({
                name: `${edition} \u00b7 ${platform} \u00b7 ${details.paper} paper`,
                svg: scene.svg, width: scene.width, height: scene.height, warnings: itemWarnings,
            });
        }
    }
    const preview: CoverPreview = { kind: "wrap", items, pages, warnings };
    return { ...base, coverPreview: preview };
};

export const buildEditorBook = async (input: EditorBuildInput): Promise<BookBuildResult> =>
{
    const context = await loadEditorBook(input);
    if(input.format === "cover" || input.format === "wrap") { return await buildCoverPreview(input, context); }
    const outputs: BookOutputFormat[] = input.format === "epub" ? ["epub", "reader"] : [input.format];
    return await buildBook({
        config: context.loaded,
        locale: input.locale,
        files: input.files,
        outputs,
        hooks: context.hooks,
        loadText: context.loadText,
        loadBytes: context.loadBytes,
        loadHooksModule: context.loadHooksModule,
    });
};

export const downloadEditorCover = async (
    input: EditorBuildInput,
): Promise<{ bytes: Uint8Array; name: string; mimeType: string }[]> =>
{
    const context = await loadEditorBook(input);
    const cover = coverBlockOf(context.loaded);
    if(!cover) { throw new Error("This config has no cover block or cover sidecar."); }
    const selection = wrapSelection(cover);
    const pages = input.format === "wrap" ? await wrapPageCount(input, context, cover) : undefined;
    const result = await buildCoverFiles({
        config: context.loaded, cover, renderer: createBrowserCoverRenderer(),
        locale: input.locale, loadText: context.loadText, loadBytes: context.loadBytes,
        pages, editions: input.format === "cover" ? ["front"] : selection.editions,
        platforms: input.format === "cover" ? undefined : selection.platforms, lossless: false,
    });
    if(input.format !== "cover")
    {
        return result.wraps.flatMap((wrap) => wrap.files
            .filter((file) => file.name.endsWith(".pdf"))
            .map((file) => ({ bytes: file.bytes, name: file.name, mimeType: "application/pdf" })));
    }
    const jpg = result.front.find((file) => file.name === "cover.jpg") ?? result.front[0];
    return jpg ? [{ bytes: jpg.bytes, name: "cover.jpg", mimeType: "image/jpeg" }] : [];
};


export const parseEditorConfigString = (text: string, name = "editor"): PrintConfig =>
{
    return parsePrintConfig(text, name);
};
