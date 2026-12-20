import { readFile } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildBook, loadPrintConfig } from "./index";
import type { BookBuildResult, BuildBookOptions, PrintConfig, ResolvedPrintConfig } from "./core/types";

export interface NodeConfigOptions
{
    baseDir?: string;
    locale?: string;
    baseUrl?: string;
    loadText?: (ref: string) => Promise<string>;
}

export interface NodeBuildOptions extends Omit<BuildBookOptions, "config" | "loadText" | "loadBytes" | "loadHooksModule">
{
    baseDir?: string;
    loadText?: (ref: string) => Promise<string>;
    loadBytes?: (ref: string) => Promise<Uint8Array>;
    loadHooksModule?: (ref: string) => Promise<object>;
}

const isHttpUrl = (ref: string): boolean => /^https?:\/\//i.test(ref);

const baseDirectory = (baseDir: string | undefined): string =>
{
    return resolve(baseDir ?? (typeof process !== "undefined" ? process.cwd() : "."));
};

const toFilePath = (ref: string, baseDir: string): string =>
{
    if(ref.startsWith("file://") || ref.startsWith("file:")) { return fileURLToPath(ref); }
    if(isAbsolute(ref)) { return ref; }
    return resolve(baseDir, ref);
};

const baseUrlOf = (baseDir: string): string =>
{
    const directory = resolve(baseDir);
    return pathToFileURL(directory.endsWith(sep) ? directory : `${directory}${sep}`).href;
};

const fetchText = async (ref: string): Promise<string> =>
{
    const response = await fetch(ref);
    if(!response.ok) { throw new Error(`Could not load ${ref}: HTTP ${response.status}`); }
    return await response.text();
};

const fetchBytes = async (ref: string): Promise<Uint8Array> =>
{
    const response = await fetch(ref);
    if(!response.ok) { throw new Error(`Could not load ${ref}: HTTP ${response.status}`); }
    return new Uint8Array(await response.arrayBuffer());
};

const createTextLoader = (baseDir: string, custom?: (ref: string) => Promise<string>) => async (ref: string): Promise<string> =>
{
    if(custom) { return await custom(ref); }
    if(isHttpUrl(ref)) { return await fetchText(ref); }
    return await readFile(toFilePath(ref, baseDir), "utf8");
};

const createBytesLoader = (baseDir: string, custom?: (ref: string) => Promise<Uint8Array>) => async (ref: string): Promise<Uint8Array> =>
{
    if(custom) { return await custom(ref); }
    if(isHttpUrl(ref)) { return await fetchBytes(ref); }
    return new Uint8Array(await readFile(toFilePath(ref, baseDir)));
};

const createHookLoader = (baseDir: string, custom?: (ref: string) => Promise<object>) => async (ref: string): Promise<object> =>
{
    if(custom) { return await custom(ref); }
    const url = isHttpUrl(ref) || ref.startsWith("file:") ? ref : pathToFileURL(toFilePath(ref, baseDir)).href;
    return await import(url) as object;
};

const resolveSource = (source: string | PrintConfig, baseDir: string, keepRelative: boolean): string | PrintConfig =>
{
    if(typeof source !== "string" || keepRelative) { return source; }
    if(isHttpUrl(source) || source.startsWith("file:")) { return source; }
    return toFilePath(source, baseDir);
};

export const loadPrintConfigFromFiles = async (
    source: string | PrintConfig,
    options: NodeConfigOptions = {},
): Promise<ResolvedPrintConfig> =>
{
    const baseDir = baseDirectory(options.baseDir);
    const loadText = createTextLoader(baseDir, options.loadText);
    const resolvedSource = resolveSource(source, baseDir, options.baseUrl !== undefined);
    return await loadPrintConfig(resolvedSource, {
        locale: options.locale,
        baseUrl: options.baseUrl ?? baseUrlOf(baseDir),
        sourceName: typeof resolvedSource === "string" ? toFilePath(resolvedSource, baseDir) : "inline",
        loadText,
    });
};

export const buildBookFromFiles = async (
    source: string | PrintConfig,
    options: NodeBuildOptions = {},
): Promise<BookBuildResult> =>
{
    const baseDir = baseDirectory(options.baseDir);
    const loadTextFromFiles = createTextLoader(baseDir, options.loadText);
    const resolvedSource = resolveSource(source, baseDir, false);
    const config = await loadPrintConfig(resolvedSource, {
        locale: options.locale,
        baseUrl: baseUrlOf(baseDir),
        sourceName: typeof resolvedSource === "string" ? toFilePath(resolvedSource, baseDir) : "inline",
        loadText: loadTextFromFiles,
    });
    const loadText = createTextLoader(baseDir, options.loadText);
    const loadBytes = createBytesLoader(baseDir, options.loadBytes);
    const loadHooksModule = createHookLoader(baseDir, options.loadHooksModule);
    return await buildBook({
        config,
        locale: options.locale,
        files: options.files,
        hooks: options.hooks,
        outputs: options.outputs,
        loadText,
        loadBytes,
        loadHooksModule,
    });
};
