import type { PdfDocument } from "../pdf/core/document";
import type { PdfPage } from "../pdf/core/page";
import type { PdfEncryptionOptions } from "../pdf/features/security";
import type { ReflowableEpubOptions } from "../epub/reflowable";
import type { FixedLayoutEpubOptions } from "../epub/fixed";
import type { ReaderColors, ReaderMode, ReaderOptions, ReaderProgressMode, ReaderTheme } from "../reader/types";

export type DeepPartial<T> = {
    [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export type PrintConfigAlign = "left" | "center" | "right";
export type PrintConfigPart = "front" | "chapter" | "back";

export interface PrintConfigMetadata
{
    title?: string;
    subtitle?: string;
    author?: string;
    language?: string;
    languages?: string[];
    description?: string;
    keywords?: string[];
    identifier?: string;
    publisher?: string;
    rights?: string;
    edition?: string;
    cover?: string;
}

export interface PrintConfigChapter
{
    id?: string;
    file?: string;
    title?: string;
    format?: "auto" | "markdown" | "text" | "html";
    markdown?: string;
    html?: string;
    text?: string;
}

export interface PrintConfigContent
{
    chapters?: PrintConfigChapter[];
    frontMatter?: PrintConfigChapter[];
    backMatter?: PrintConfigChapter[];
}

export interface PrintConfigColors
{
    text?: string;
    background?: string;
    accent?: string;
    muted?: string;
}

export interface PrintConfigStyle
{
    fontFamily?: string;
    fontSize?: number;
    lineHeight?: number;
    paragraphSpacing?: number;
    colors?: PrintConfigColors;
    css?: string;
    cssFiles?: string[];
}

export interface PrintConfigFeatures
{
    cover?: boolean;
    toc?: boolean;
    outline?: boolean;
}

export interface PrintConfigPage
{
    preset?: string;
    orientation?: "portrait" | "landscape";
    width?: number;
    height?: number;
    unit?: "pt" | "mm" | "in" | "px";
    margin?: string | number;
    margins?: { top?: string | number; right?: string | number; bottom?: string | number; left?: string | number };
}

export interface PrintConfigPdfTypography
{
    font?: string;
    boldFont?: string;
    italicFont?: string;
    headingFont?: string;
    headingBoldFont?: string;
    fontSize?: number;
    lineHeight?: number;
    paragraphSpacing?: number;
    headingScale?: number;
    align?: PrintConfigAlign;
    textColor?: string;
    headingColor?: string;
    mutedColor?: string;
}

export interface PrintConfigHeaderFooter
{
    left?: string;
    center?: string;
    right?: string;
}

export interface PrintConfigPdf
{
    enabled?: boolean;
    page?: PrintConfigPage;
    typography?: PrintConfigPdfTypography;
    header?: PrintConfigHeaderFooter;
    footer?: PrintConfigHeaderFooter;
    pageNumbers?: boolean;
    cover?: boolean;
    toc?: boolean;
    outline?: boolean;
    chapterPageBreaks?: boolean;
    encryption?: PdfEncryptionOptions;
}

export interface PrintConfigEpub
{
    enabled?: boolean;
    layout?: "reflowable" | "fixed";
    spread?: "auto" | "none" | "landscape" | "portrait" | "both";
    cover?: boolean;
    toc?: boolean;
    css?: string;
    cssFiles?: string[];
    identifier?: string;
    metadata?: Record<string, string>;
    pageWidth?: number;
    pageHeight?: number;
}

export interface PrintConfigReader
{
    enabled?: boolean;
    theme?: ReaderTheme;
    fontSize?: number;
    controls?: boolean;
    progress?: ReaderProgressMode;
    mode?: ReaderMode;
    height?: string;
    persistKey?: string;
}

export interface PrintConfigOutputs
{
    pdf?: PrintConfigPdf;
    epub?: PrintConfigEpub;
    reader?: PrintConfigReader;
}

export interface BookHookContext
{
    config: ResolvedPrintConfig;
    metadata: PrintConfigMetadata & { title: string };
    strings: Record<string, string>;
    locale: string;
}

export interface PdfPageHookInfo
{
    doc: PdfDocument;
    page: PdfPage;
    pageIndex: number;
    pageNumber: number;
    chapterTitle?: string;
}

export interface ResolvedChapter
{
    id: string;
    title: string;
    html: string;
    index: number;
    part: PrintConfigPart;
    source?: string;
}

export interface BookHooks
{
    beforeBuild?: (context: BookHookContext & { chapters: ResolvedChapter[] }) => void | Promise<void>;
    transformChapter?: (chapter: ResolvedChapter, context: BookHookContext) => string | void | Promise<string | void>;
    afterPdfPage?: (info: PdfPageHookInfo, context: BookHookContext) => void;
    beforeEpub?: (options: ReflowableEpubOptions | FixedLayoutEpubOptions, context: BookHookContext) => void | Promise<void>;
}

export type PrintConfigHookRef = BookHooks | string | string[];

export interface PrintConfig
{
    version?: number;
    id?: string;
    extends?: string | string[];
    include?: string | string[];
    metadata?: PrintConfigMetadata;
    strings?: Record<string, string>;
    locales?: Record<string, DeepPartial<PrintConfig>>;
    content?: PrintConfigContent;
    style?: PrintConfigStyle;
    features?: PrintConfigFeatures;
    outputs?: PrintConfigOutputs;
    hooks?: PrintConfigHookRef;
}

export interface ResolvedPrintConfig extends PrintConfig
{
    locale: string;
}

export interface ResolvedBook
{
    config: ResolvedPrintConfig;
    locale: string;
    metadata: PrintConfigMetadata & { title: string };
    strings: Record<string, string>;
    chapters: ResolvedChapter[];
    coverImage?: Uint8Array;
    styleCss: string;
    epubCss: string;
    hooks: BookHooks;
}

export type BookFileValue = string | Uint8Array | Blob;
export type BookFileMap = Record<string, BookFileValue>;
export type BookOutputFormat = "pdf" | "epub" | "reader";
export type BookHookModuleLoader = (ref: string) => Promise<object>;

export interface BuildBookOptions
{
    config: PrintConfig | ResolvedPrintConfig | string;
    locale?: string;
    files?: BookFileMap;
    loadText?: (ref: string) => Promise<string>;
    loadBytes?: (ref: string) => Promise<Uint8Array>;
    hooks?: BookHooks;
    loadHooksModule?: BookHookModuleLoader;
    outputs?: BookOutputFormat[] | "all";
}

export interface BookReaderOutput
{
    source: { html: string; title: string; author?: string };
    options: Omit<ReaderOptions, "target" | "source">;
    coverImage?: Uint8Array;
}

export interface BookBuildResult
{
    config: ResolvedPrintConfig;
    locale: string;
    metadata: PrintConfigMetadata & { title: string };
    chapters: ResolvedChapter[];
    coverImage?: Uint8Array;
    pdf?: Uint8Array;
    epub?: Uint8Array;
    reader?: BookReaderOutput;
}

export interface ResolveBookOptions
{
    config: PrintConfig | ResolvedPrintConfig;
    locale?: string;
    files?: BookFileMap;
    loadText?: (ref: string) => Promise<string>;
    loadBytes?: (ref: string) => Promise<Uint8Array>;
    hooks?: BookHooks;
    loadHooksModule?: BookHookModuleLoader;
}

export type SharedReaderColors = ReaderColors;
