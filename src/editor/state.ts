import { buildBook } from "../config/index";
import { loadPrintConfig } from "../config/load";
import { cloneValue, parsePrintConfig } from "../config/core/merge";
import type {
    BookBuildResult, BookFileMap, BookFileValue, BookHooks, BookOutputFormat, PrintConfig,
} from "../config/core/types";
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

export const buildEditorBook = async (input: EditorBuildInput): Promise<BookBuildResult> =>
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
    const outputs: BookOutputFormat[] = input.format === "epub" ? ["epub", "reader"] : [input.format];
    return await buildBook({
        config: loaded,
        locale: input.locale,
        files,
        outputs,
        hooks,
        loadText,
        loadBytes,
        loadHooksModule,
    });
};

export const parseEditorConfigString = (text: string, name = "editor"): PrintConfig =>
{
    return parsePrintConfig(text, name);
};
