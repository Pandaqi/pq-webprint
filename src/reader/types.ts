import type { ContentFormat, ContentSourceObject } from "../markup";

export type ReaderTheme = "auto" | "light" | "dark" | "sepia";
export type ReaderProgressMode = "scroll" | "pages" | "both" | "none";
export type ReaderFormat = ContentFormat;
export type ReaderMode = "scroll" | "paged";
export type ReaderKind = "text" | "epub" | "pdf";
export type ReaderBinarySource = string | Uint8Array | ArrayBuffer | Blob;

export interface ReaderSourceObject extends ContentSourceObject
{
    title?: string;
    author?: string;
    epub?: ReaderBinarySource;
    pdf?: ReaderBinarySource;
}

export type ReaderSource = string | Element | Uint8Array | ArrayBuffer | Blob | ReaderSourceObject;

export interface ReaderSection
{
    id: string;
    title: string;
    element: HTMLElement;
    index: number;
}

export interface ReaderColors
{
    text?: string;
    background?: string;
    accent?: string;
    muted?: string;
}

export interface ReaderOptions
{
    target: HTMLElement | string;
    source: ReaderSource;
    format?: ReaderFormat;
    title?: string;
    author?: string;
    cover?: string;
    theme?: ReaderTheme;
    fontSize?: number;
    fontFamily?: string;
    lineHeight?: number;
    colors?: ReaderColors;
    tocTitle?: string;
    controls?: boolean;
    progress?: ReaderProgressMode;
    mode?: ReaderMode;
    persistKey?: string;
    height?: string;
    onProgress?: (progress: number) => void;
    onSection?: (section: ReaderSection) => void;
}

export interface ReaderInstance
{
    root: HTMLElement;
    host: HTMLElement;
    shadow: ShadowRoot;
    kind: ReaderKind;
    destroy(): void;
    setSource(source: ReaderSource, format?: ReaderFormat): void;
    goTo(target: string | number): boolean;
    next(): void;
    previous(): void;
    getProgress(): number;
    setTheme(theme: ReaderTheme): void;
    getSections(): ReaderSection[];
}
