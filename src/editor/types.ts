import type { BookBuildResult, BookFileMap, BookFileValue, PrintConfig } from "../config/core/types";

export type EditorFormat = "pdf" | "epub" | "reader" | "cover" | "wrap";

export type EditorFilesInput = BookFileMap | File[] | FileList;

export interface EditorOptions
{
    target: HTMLElement | string;
    config?: string | PrintConfig;
    configName?: string;
    files?: EditorFilesInput;
    locale?: string;
    format?: EditorFormat;
    autoBuild?: boolean;
    buildDelay?: number;
    onBuild?: (result: BookBuildResult, format: EditorFormat) => void;
    onError?: (error: Error) => void;
}

export interface EditorInstance
{
    root: HTMLElement;
    host: HTMLElement;
    shadow: ShadowRoot;
    getFormat(): EditorFormat;
    setFormat(format: EditorFormat): void;
    getConfig(): PrintConfig;
    setConfig(config: string | PrintConfig, configName?: string): Promise<void>;
    setFiles(files: EditorFilesInput): void;
    getFiles(): Record<string, BookFileValue>;
    getResult(): BookBuildResult | undefined;
    build(format?: EditorFormat): Promise<BookBuildResult | undefined>;
    download(format?: EditorFormat): Promise<void>;
    destroy(): void;
}
