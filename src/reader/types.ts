import type { ContentFormat, ContentSourceObject } from "../markup";

export type ReaderTheme = "auto" | "light" | "dark" | "sepia";
export type ReaderProgressMode = "scroll" | "pages" | "both" | "none";
export type ReaderFormat = ContentFormat;

export interface ReaderSourceObject extends ContentSourceObject
{
    title?: string;
    author?: string;
}

export type ReaderSource = string | Element | ReaderSourceObject;

export interface ReaderSection
{
    id: string;
    title: string;
    element: HTMLElement;
    index: number;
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
    controls?: boolean;
    progress?: ReaderProgressMode;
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
    destroy(): void;
    setSource(source: ReaderSource, format?: ReaderFormat): void;
    goTo(target: string | number): boolean;
    next(): void;
    previous(): void;
    getProgress(): number;
    setTheme(theme: ReaderTheme): void;
    getSections(): ReaderSection[];
}
