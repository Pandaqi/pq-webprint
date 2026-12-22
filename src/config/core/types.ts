import type { PdfDocument } from "../../pdf/core/document";
import type { PdfPage } from "../../pdf/core/page";
import type { PdfEncryptionOptions } from "../../pdf/features/security";
import type { ReflowableEpubOptions } from "../../epub/reflowable";
import type { FixedLayoutEpubOptions } from "../../epub/fixed";
import type { ReaderColors, ReaderMode, ReaderOptions, ReaderProgressMode, ReaderTheme } from "../../reader/types";
import type { CoverConfig } from "./cover/types";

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
    releaseDate?: string;
}

export type PrintConfigTitleLineStyle = "plain" | "bold" | "italic" | "smallCaps";

export interface PrintConfigTitlePageLine
{
    text: string;
    style?: PrintConfigTitleLineStyle;
}

export type PrintConfigDecorationValue = string | boolean | PrintConfigDecoration;

export interface PrintConfigDecoration
{
    enabled?: boolean;
    mode?: "explicit" | "all";
    placement?: string;
    layout?: "stack" | "inline";
    class?: string;
    param?: string;
    values?: Record<string, object | string | number> | (string | number | object)[];
    counter?: boolean | number | { start?: number; step?: number };
    chapterNumber?: boolean;
    indexBy?: string;
    text?: string;
    template?: string;
    image?: string;
    imageAlt?: string;
    alt?: string;
    html?: string;
    css?: string;
    style?: Record<string, string | number | boolean>;
}

export interface PrintConfigChapter
{
    id?: string;
    file?: string;
    title?: string;
    numbered?: boolean;
    heading?: boolean;
    layout?: "default" | "centered";
    format?: "auto" | "markdown" | "text" | "html";
    markdown?: string;
    html?: string;
    text?: string;
    part?: string;
    epitaph?: PrintConfigDecorationValue;
    signoff?: PrintConfigDecorationValue;
}

export interface ResolvedDecoration
{
    kind: "epitaph" | "signoff";
    placement: "above" | "below";
    layout: "stack" | "inline";
    className: string;
    style: Record<string, string | number | boolean>;
    html: string;
    text: string;
    image?: string;
    imageAlt?: string;
    markup: string;
}

export interface PrintConfigChapterMeta
{
    param: string;
    template: string;
    class?: string;
    include?: string[];
}

export interface PrintConfigContent
{
    chapters?: PrintConfigChapter[];
    frontMatter?: PrintConfigChapter[];
    backMatter?: PrintConfigChapter[];
    chapterMeta?: PrintConfigChapterMeta[];
    epitaph?: PrintConfigDecorationValue;
    signoff?: PrintConfigDecorationValue;
}

export interface PrintConfigSourcePart
{
    id?: string;
    title?: string;
    blurb?: string;
    poemFile?: string;
    icon?: string;
    chapters?: (string | PrintConfigChapter)[];
}

export interface PrintConfigSource
{
    adapter?: string;
    root?: string;
    title?: string;
    subtitle?: string;
    author?: string;
    series?: string;
    seriesNumber?: number;
    blurb?: string;
    partTitle?: string;
    bundle?: string;
    parts?: PrintConfigSourcePart[];
    chapters?: (string | PrintConfigChapter)[];
}

export interface PrintConfigLanguage
{
    slug?: string;
    dir?: string;
    title?: string;
    subtitle?: string;
    source?: PrintConfigSource;
    content?: PrintConfigContent;
    store?: Record<string, object | string | string[] | number>;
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
    theme?: string;
    trim?: string;
    page?: PrintConfigPage;
    typography?: PrintConfigPdfTypography;
    header?: PrintConfigHeaderFooter;
    footer?: PrintConfigHeaderFooter;
    pageNumbers?: boolean;
    cover?: boolean;
    toc?: boolean | { enabled?: boolean; pageNumbers?: boolean; icons?: boolean };
    outline?: boolean;
    chapterPageBreaks?: boolean;
    encryption?: PdfEncryptionOptions;
    css?: string | string[];
    cssFiles?: string[];
    inlineCss?: string;
    margins?: { outer?: number; inner?: number; top?: number; bottom?: number };
    frontMatter?: (string | Record<string, object>)[];
    titlePage?: { lines?: (string | PrintConfigTitlePageLine)[] };
    runningHeaders?: Record<string, object>;
    rectoStarts?: string[];
    dropCaps?: boolean;
    fonts?: Record<string, string>;
}

export interface PrintConfigEpub
{
    enabled?: boolean;
    theme?: string;
    layout?: "reflowable" | "fixed";
    spread?: "auto" | "none" | "landscape" | "portrait" | "both";
    cover?: boolean;
    toc?: boolean | { enabled?: boolean; depth?: number; visible?: boolean };
    css?: string | string[];
    cssFiles?: string[];
    inlineCss?: string;
    identifier?: string;
    metadata?: Record<string, string>;
    pageWidth?: number;
    pageHeight?: number;
    frontMatter?: (string | Record<string, object>)[];
    titlePage?: { lines?: (string | PrintConfigTitlePageLine)[] };
    embedFonts?: boolean;
    splitLevel?: number;
    dropCaps?: boolean;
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

export interface PrintConfigInjection
{
    slot: string;
    file: string;
    format?: "html" | "markdown";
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
    params?: Record<string, string>;
    numbered: boolean;
    heading: boolean;
    layout: "default" | "centered";
    epitaph?: ResolvedDecoration;
    signoff?: ResolvedDecoration;
    sourceConfig?: PrintConfigChapter;
}

export interface BookHooks
{
    beforeBuild?: (context: BookHookContext & { chapters: ResolvedChapter[] }) => void | Promise<void>;
    transformChapter?: (chapter: ResolvedChapter, context: BookHookContext) => string | void | Promise<string | void>;
    afterPdfPage?: (info: PdfPageHookInfo, context: BookHookContext) => void;
    beforeEpub?: (options: ReflowableEpubOptions | FixedLayoutEpubOptions, context: BookHookContext) => void | Promise<void>;
}

export type PrintConfigHookRef = BookHooks | string | string[] | { module?: string };

export interface PrintConfig
{
    version?: number;
    formatVersion?: number;
    id?: string;
    extends?: string | string[];
    include?: string | string[];
    author?: string;
    projectFile?: string;
    storeProfile?: string;
    metadata?: PrintConfigMetadata;
    source?: PrintConfigSource;
    content?: PrintConfigContent;
    languages?: Record<string, PrintConfigLanguage>;
    strings?: Record<string, string>;
    locales?: Record<string, DeepPartial<PrintConfig>>;
    style?: PrintConfigStyle;
    features?: PrintConfigFeatures;
    outputs?: PrintConfigOutputs;
    pdf?: PrintConfigPdf;
    epub?: PrintConfigEpub;
    reader?: PrintConfigReader;
    cover?: CoverConfig | string;
    wrap?: CoverConfig | string;
    store?: CoverConfig | string;
    injections?: PrintConfigInjection[];
    publish?: Record<string, object>;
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
    pdfCss: string;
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

export interface CoverPreviewItem
{
    name: string;
    svg: string;
    width: number;
    height: number;
    warnings?: string[];
}

export interface CoverPreview
{
    kind: "front" | "wrap";
    items: CoverPreviewItem[];
    pages?: number;
    warnings?: string[];
}

export interface BookBuildResult
{
    config: ResolvedPrintConfig;
    locale: string;
    metadata: PrintConfigMetadata & { title: string };
    chapters: ResolvedChapter[];
    coverImage?: Uint8Array;
    coverPreview?: CoverPreview;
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
