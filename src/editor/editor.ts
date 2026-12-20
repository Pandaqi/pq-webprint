import type { BookBuildResult, BookFileValue, PrintConfig } from "../config/core/types";
import { createFilesPanel } from "./files-panel";
import { renderEditorForm } from "./form";
import { createLayout, make } from "./layout";
import { createPreviewController } from "./preview";
import {
    buildEditorBook, cloneEditorConfig, configFileNames, downloadEditorCover, fileText, lookupEditorFile,
    normalizeEditorFiles, parseEditorConfigString, setAtPath, type EditorFieldValue,
} from "./state";
import { EDITOR_CSS } from "./styles";
import type { EditorFilesInput, EditorFormat, EditorInstance, EditorOptions } from "./types";

const FORMATS: EditorFormat[] = ["pdf", "epub", "reader", "cover", "wrap"];

interface EditorState
{
    config: PrintConfig;
    configName: string;
    files: Record<string, BookFileValue>;
    format: EditorFormat;
    hooksSource: string;
    result?: BookBuildResult;
    error?: string;
    building: boolean;
    buildToken: number;
    buildTimer?: ReturnType<typeof setTimeout>;
    destroyed: boolean;
}

const downloadCoverFile = async (input: Parameters<typeof downloadEditorCover>[0]): Promise<void> =>
{
    const files = await downloadEditorCover(input);
    for(const file of files) { downloadBytes(file.bytes, file.name, file.mimeType); }
};

const resolveTarget = (target: HTMLElement | string): HTMLElement =>
{
    const node = typeof target === "string" ? document.querySelector(target) : target;
    if(!(node instanceof HTMLElement)) { throw new Error("pq-webprint editor target was not found"); }
    return node;
};

const formatLabel = (format: EditorFormat): string =>
{
    if(format === "pdf") { return "PDF"; }
    if(format === "epub") { return "EPUB"; }
    if(format === "cover") { return "Cover"; }
    if(format === "wrap") { return "Wrap"; }
    return "Reader";
};

const defaultConfig = (): PrintConfig =>
{
    return { version: 1, metadata: { title: "Untitled book" } };
};

const toError = (value: unknown): Error =>
{
    return value instanceof Error ? value : new Error(String(value));
};

const slugify = (value: string): string =>
{
    return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
};

const downloadBytes = (bytes: Uint8Array, fileName: string, mimeType: string): void =>
{
    const blob = new Blob([bytes as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const pickInitialConfigName = (files: Record<string, BookFileValue>, preferred?: string): string | undefined =>
{
    const names = configFileNames(files);
    if(preferred && names.includes(preferred)) { return preferred; }
    return names[0];
};

const resolveConfigInput = async (
    input: string | PrintConfig,
    files: Record<string, BookFileValue>,
    explicitName?: string,
): Promise<{ config: PrintConfig; configName: string }> =>
{
    if(typeof input !== "string") { return { config: cloneEditorConfig(input), configName: explicitName ?? "book.printconfig" }; }
    const trimmed = input.trim();
    const asFile = lookupEditorFile(files, trimmed);
    if(asFile !== undefined && /\.(?:webprintconfig|printconfig)$/i.test(trimmed))
    {
        const text = await fileText(asFile);
        return { config: parseEditorConfigString(text, trimmed), configName: explicitName ?? trimmed };
    }
    const name = explicitName ?? "book.printconfig";
    return { config: parseEditorConfigString(input, name), configName: name };
};

const initialConfig = async (
    options: EditorOptions,
    files: Record<string, BookFileValue>,
): Promise<{ config: PrintConfig; configName: string }> =>
{
    if(options.config !== undefined) { return await resolveConfigInput(options.config, files, options.configName); }
    const name = pickInitialConfigName(files, options.configName);
    if(!name) { return { config: defaultConfig(), configName: options.configName ?? "book.printconfig" }; }
    const value = lookupEditorFile(files, name);
    if(value === undefined) { return { config: defaultConfig(), configName: options.configName ?? "book.printconfig" }; }
    const text = await fileText(value);
    return { config: parseEditorConfigString(text, name), configName: name };
};

const outputSize = (result: BookBuildResult, format: EditorFormat): number | undefined =>
{
    if(format === "pdf") { return result.pdf?.length; }
    if(format === "epub") { return result.epub?.length; }
    if(format === "cover" || format === "wrap")
    {
        return result.coverPreview?.items.reduce((total, item) => total + item.svg.length, 0);
    }
    return result.reader ? JSON.stringify(result.reader.source).length : undefined;
};

const describeResult = (result: BookBuildResult, format: EditorFormat): string =>
{
    if(result.coverPreview)
    {
        const count = result.coverPreview.items.length;
        const kind = result.coverPreview.kind === "front" ? "cover" : "wrap";
        const pages = result.coverPreview.pages ? ` \u00b7 ${result.coverPreview.pages} pages` : "";
        return `${count} ${kind}${count === 1 ? "" : "s"}${pages}`;
    }
    const chapterCount = result.chapters.length;
    const chapterLabel = chapterCount === 1 ? "chapter" : "chapters";
    const chapters = `${chapterCount} ${chapterLabel}`;
    const bytes = outputSize(result, format);
    if(bytes === undefined) { return chapters; }
    const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
    return `${chapters} \u00b7 ${formatLabel(format)} ${size}`;
};

export const mountEditor = (options: EditorOptions): EditorInstance =>
{
    if(typeof document === "undefined") { throw new Error("pq-webprint editor needs a browser DOM."); }
    const target = resolveTarget(options.target);
    const host = make("div", "pq-webprint-editor-host");
    host.style.display = "block";
    target.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    const style = make("style");
    style.textContent = EDITOR_CSS;
    const layout = createLayout();
    shadow.append(style, layout.root);
    const preview = createPreviewController();
    layout.previewColumn.append(preview.element);

    const state: EditorState = {
        config: defaultConfig(), configName: options.configName ?? "book.printconfig",
        files: normalizeEditorFiles(options.files), format: options.format ?? "pdf", hooksSource: "",
        building: false, buildToken: 0, destroyed: false,
    };
    let ready: Promise<void> = Promise.resolve();

    const setStatus = (text: string, mode: "idle" | "busy" | "ok" | "error" = "idle"): void =>
    {
        layout.status.textContent = text;
        layout.status.dataset.state = mode;
    };

    const updateDownloadButton = (): void =>
    {
        const isReader = state.format === "reader";
        layout.downloadButton.hidden = isReader;
        layout.downloadButton.disabled = state.building;
        layout.downloadButton.textContent = `Download ${formatLabel(state.format)}`;
    };


    const renderForm = (): void =>
    {
        renderEditorForm(layout.formArea, state.config, state.format, handleFieldChange);
    };

    const applyFormatShell = (): void =>
    {
        for(const format of FORMATS)
        {
            layout.tabs[format].setAttribute("aria-selected", format === state.format ? "true" : "false");
        }
        layout.previewLabel.textContent = `${formatLabel(state.format)} preview`;
        updateDownloadButton();
    };

    const refreshFiles = (): void =>
    {
        filesPanel.render(state.files, state.configName);
    };

    const refreshConfigViews = (): void =>
    {
        refreshFiles();
        layout.jsonTextarea.value = JSON.stringify(state.config, null, 2);
        layout.jsonError.textContent = "";
        renderForm();
    };

    const applyFormat = (format: EditorFormat, shouldSchedule = true): void =>
    {
        state.format = format;
        applyFormatShell();
        renderForm();
        if(shouldSchedule) { scheduleBuild(); }
    };

    const handleFieldChange = (path: string, value: EditorFieldValue): void =>
    {
        state.config = setAtPath(state.config, path, value);
        layout.jsonTextarea.value = JSON.stringify(state.config, null, 2);
        layout.jsonError.textContent = "";
        scheduleBuild();
    };

    const handleJsonApply = (): void =>
    {
        try
        {
            state.config = parseEditorConfigString(layout.jsonTextarea.value, state.configName || "editor");
            refreshConfigViews();
            setStatus("Config applied", "ok");
            scheduleBuild();
        }
        catch(error)
        {
            const message = toError(error).message;
            layout.jsonError.textContent = message;
            setStatus("Config JSON is invalid", "error");
        }
    };

    const loadConfigFile = async (name: string): Promise<void> =>
    {
        try
        {
            const value = lookupEditorFile(state.files, name);
            if(value === undefined) { throw new Error(`Config file not found: ${name}`); }
            const parsed = parseEditorConfigString(await fileText(value), name);
            state.config = parsed;
            state.configName = name;
            refreshConfigViews();
            scheduleBuild();
        }
        catch(error)
        {
            const err = toError(error);
            setStatus("Config failed to load", "error");
            preview.showError(err.message);
            options.onError?.(err);
        }
    };

    const addFiles = (files: File[]): void =>
    {
        let configName: string | undefined = undefined;
        for(const file of files)
        {
            state.files[file.name] = file;
            if(!configName && /\.(?:webprintconfig|printconfig)$/i.test(file.name)) { configName = file.name; }
        }
        refreshFiles();
        if(configName) { void loadConfigFile(configName); return; }
        scheduleBuild();
    };

    const removeFile = (name: string): void =>
    {
        delete state.files[name];
        refreshFiles();
        scheduleBuild();
    };

    const filesPanel = createFilesPanel({
        onAddFiles: addFiles,
        onRemoveFile: removeFile,
        onSelectConfig: (name) => { void loadConfigFile(name); },
    });
    layout.filesSlot.append(filesPanel.element);

    const buildInput = (format: EditorFormat) =>
    {
        return {
            config: state.config, configName: state.configName, files: { ...state.files },
            locale: options.locale, format, hooksSource: state.hooksSource,
        };
    };

    const runBuild = async (format: EditorFormat): Promise<BookBuildResult | undefined> =>
    {
        const token = ++state.buildToken;
        state.building = true;
        updateDownloadButton();
        setStatus(`Building ${formatLabel(format)}\u2026`, "busy");
        preview.showBusy(`Building ${formatLabel(format)} preview\u2026`);
        try
        {
            const result = await buildEditorBook(buildInput(format));
            if(state.destroyed || token !== state.buildToken) { return result; }
            state.result = result;
            state.error = undefined;
            preview.show(format, result);
            setStatus("Preview updated", "ok");
            layout.previewMeta.textContent = describeResult(result, format);
            state.building = false;
            updateDownloadButton();
            options.onBuild?.(result, format);
            return result;
        }
        catch(error)
        {
            const err = toError(error);
            if(state.destroyed || token !== state.buildToken) { return undefined; }
            state.result = undefined;
            state.error = err.message;
            preview.showError(err.message);
            setStatus("Build failed", "error");
            layout.previewMeta.textContent = "";
            state.building = false;
            updateDownloadButton();
            options.onError?.(err);
            return undefined;
        }
    };

    const scheduleBuild = (delay = options.buildDelay ?? 300): void =>
    {
        if(state.buildTimer !== undefined) { clearTimeout(state.buildTimer); }
        state.buildTimer = setTimeout(() =>
        {
            state.buildTimer = undefined;
            void ready.then(() =>
            {
                if(!state.destroyed) { void runBuild(state.format); }
            });
        }, delay);
    };

    const download = async (format?: EditorFormat): Promise<void> =>
    {
        await ready;
        const targetFormat = format ?? state.format;
        if(targetFormat === "reader") { return; }
        if(state.buildTimer !== undefined) { clearTimeout(state.buildTimer); state.buildTimer = undefined; }
        if(targetFormat === "cover" || targetFormat === "wrap")
        {
            await downloadCoverFile(buildInput(targetFormat));
            return;
        }
        const result = await buildEditorBook(buildInput(targetFormat));
        const bytes = result[targetFormat];
        if(!bytes) { return; }
        const title = result.metadata.title ?? state.config.metadata?.title ?? "book";
        const mimeType = targetFormat === "epub" ? "application/epub+zip" : "application/pdf";
        downloadBytes(bytes, `${slugify(title) || "book"}.${targetFormat}`, mimeType);
    };

    const setFormat = (format: EditorFormat): void =>
    {
        if(state.format === format) { return; }
        applyFormat(format);
    };

    for(const format of FORMATS) { layout.tabs[format].addEventListener("click", () => setFormat(format)); }
    layout.downloadButton.addEventListener("click", () => { void download(); });
    layout.jsonApplyButton.addEventListener("click", handleJsonApply);
    layout.hooksTextarea.addEventListener("input", () =>
    {
        state.hooksSource = layout.hooksTextarea.value;
        scheduleBuild();
    });
    layout.jsonTextarea.addEventListener("keydown", (event) =>
    {
        if(event.key === "Enter" && (event.ctrlKey || event.metaKey))
        {
            event.preventDefault();
            handleJsonApply();
        }
    });

    const initialize = async (): Promise<void> =>
    {
        try
        {
            const loaded = await initialConfig(options, state.files);
            state.config = loaded.config;
            state.configName = loaded.configName;
        }
        catch(error)
        {
            const err = toError(error);
            state.error = err.message;
            setStatus("Config failed to load", "error");
            preview.showError(err.message);
            options.onError?.(err);
        }
        applyFormatShell();
        refreshConfigViews();
        if(options.autoBuild !== false && !state.error) { void runBuild(state.format); }
    };
    ready = initialize();

    const instance: EditorInstance = {
        root: layout.root,
        host,
        shadow,
        getFormat: () => state.format,
        setFormat,
        getConfig: () => cloneEditorConfig(state.config),
        setConfig: async (config, configName) =>
        {
            await ready;
            const loaded = await resolveConfigInput(config, state.files, configName ?? state.configName);
            state.config = loaded.config;
            state.configName = loaded.configName;
            refreshConfigViews();
            scheduleBuild();
        },
        setFiles: (input: EditorFilesInput) =>
        {
            state.files = normalizeEditorFiles(input);
            refreshFiles();
            scheduleBuild();
        },
        getFiles: () => ({ ...state.files }),
        getResult: () => state.result,
        build: async (format) =>
        {
            await ready;
            if(format && format !== state.format) { applyFormat(format, false); }
            if(state.buildTimer !== undefined) { clearTimeout(state.buildTimer); state.buildTimer = undefined; }
            return await runBuild(state.format);
        },
        download,
        destroy: () =>
        {
            state.destroyed = true;
            state.buildToken++;
            if(state.buildTimer !== undefined) { clearTimeout(state.buildTimer); state.buildTimer = undefined; }
            preview.destroy();
            host.remove();
        },
    };
    return instance;
};
