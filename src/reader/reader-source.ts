import { isReaderUrlSource } from "../shared/reader-helpers";
import { isPdfBytes, isZipBytes } from "../shared/zip-read";
import { sanitizeHtml, toSafeHtml, type ContentSourceObject } from "../markup";
import { parseEpub, type EpubLayout } from "./epub-source";
import type {
    ReaderBinarySource, ReaderFormat, ReaderKind, ReaderProgressMode, ReaderSection, ReaderSource, ReaderSourceObject, ReaderTheme,
} from "./types";

export interface LoadedReaderSource
{
    kind: Exclude<ReaderKind, "pdf">;
    html: string;
    title?: string;
    author?: string;
    cover?: string;
    layout?: EpubLayout;
    css?: string;
    pageWidth?: number;
    pageHeight?: number;
}

export interface LoadedPdfSource
{
    kind: "pdf";
    url: string;
    title?: string;
    author?: string;
    revoke?: () => void;
}

export type LoadedSource = LoadedReaderSource | LoadedPdfSource;

const uniqueId = (raw: string, used: Set<string>): string =>
{
    let candidate = raw;
    let counter = 2;
    while(used.has(candidate))
    {
        candidate = `${raw}-${counter}`;
        counter++;
    }
    used.add(candidate);
    return candidate;
};

export const assignHeadingIds = (article: HTMLElement): ReaderSection[] =>
{
    const headings = Array.from(article.querySelectorAll<HTMLElement>("h1, h2, h3"));
    const used = new Set<string>();
    const sections: ReaderSection[] = [];
    headings.forEach((heading, index) =>
    {
        const existing = heading.id.trim();
        const id = uniqueId(existing || `reader-section-${index + 1}`, used);
        heading.id = id;
        const title = (heading.textContent ?? "").replace(/\s+/g, " ").trim() || `Section ${index + 1}`;
        sections.push({ id, title, element: heading, index });
    });
    if(sections.length > 0) { return sections; }
    const fallbackId = uniqueId("reader-start", used);
    article.id = fallbackId;
    return [{ id: fallbackId, title: "Start", element: article, index: 0 }];
};

export const parseTheme = (value: string | null): ReaderTheme =>
{
    if(value === "light" || value === "dark" || value === "sepia") { return value; }
    return "auto";
};

export const parseProgressMode = (value: string | null): ReaderProgressMode =>
{
    if(value === "pages" || value === "both" || value === "none") { return value; }
    return "scroll";
};

export const readPersistedState = (key: string | undefined): { sectionId: string; progress: number } | null =>
{
    if(!key) { return null; }
    try
    {
        const raw = localStorage.getItem(key);
        if(!raw) { return null; }
        const data = JSON.parse(raw) as { sectionId?: string; progress?: number };
        return { sectionId: data.sectionId ?? "", progress: typeof data.progress === "number" ? data.progress : 0 };
    }
    catch
    {
        return null;
    }
};

const textSource = (source: ReaderSourceObject, format: ReaderFormat): LoadedReaderSource =>
{
    const safe = toSafeHtml(source as ContentSourceObject, format);
    return { kind: "text", html: safe.html, title: source.title, author: source.author };
};

const elementSource = (source: Element): LoadedReaderSource =>
{
    const title = source.querySelector("h1, h2")?.textContent?.trim() || undefined;
    return { kind: "text", html: sanitizeHtml(source.innerHTML), title };
};

const isUrlString = (value: string): boolean => isReaderUrlSource(value);

const bytesFromBinary = async (source: ReaderBinarySource): Promise<Uint8Array> =>
{
    if(source instanceof Uint8Array) { return source; }
    if(source instanceof ArrayBuffer) { return new Uint8Array(source); }
    if(typeof source === "string") { throw new Error("URL sources must be fetched before reading bytes"); }
    return new Uint8Array(await source.arrayBuffer());
};

const pdfFromBinary = (source: ReaderBinarySource): LoadedPdfSource =>
{
    if(typeof source === "string") { return { kind: "pdf", url: source }; }
    const blob = source instanceof Blob ? new Blob([source as BlobPart], { type: "application/pdf" }) : new Blob([source as BlobPart], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    return { kind: "pdf", url, revoke: () => URL.revokeObjectURL(url) };
};

const fetchBytes = async (url: string): Promise<Uint8Array> =>
{
    const response = await fetch(url);
    if(!response.ok) { throw new Error(`HTTP ${response.status}`); }
    return new Uint8Array(await response.arrayBuffer());
};

const epubLoaded = async (bytes: Uint8Array, title?: string, author?: string): Promise<LoadedReaderSource> =>
{
    const parsed = await parseEpub(bytes);
    return {
        kind: "epub",
        html: sanitizeHtml(parsed.html),
        title: title ?? parsed.title,
        author: author ?? parsed.author,
        cover: parsed.cover,
        layout: parsed.layout,
        css: parsed.css,
        pageWidth: parsed.pageWidth,
        pageHeight: parsed.pageHeight,
    };
};

const loadEpubBinary = async (source: ReaderBinarySource, title?: string, author?: string): Promise<LoadedReaderSource> =>
{
    const bytes = typeof source === "string" ? await fetchBytes(source) : await bytesFromBinary(source);
    return await epubLoaded(bytes, title, author);
};

const loadPdfBinary = (source: ReaderBinarySource, title?: string, author?: string): LoadedPdfSource =>
{
    const loaded = pdfFromBinary(source);
    loaded.title = title;
    loaded.author = author;
    return loaded;
};

const loadObject = (source: ReaderSourceObject, format: ReaderFormat): LoadedSource | Promise<LoadedSource> =>
{
    if(source.pdf !== undefined) { return loadPdfBinary(source.pdf, source.title, source.author); }
    if(source.epub !== undefined) { return loadEpubBinary(source.epub, source.title, source.author); }
    return textSource(source, format);
};

const loadString = (source: string, format: ReaderFormat): LoadedSource | Promise<LoadedSource> =>
{
    if(!isUrlString(source)) { return { kind: "text", html: toSafeHtml(source, format).html }; }
    if(/\.pdf(?:$|[?#])/i.test(source)) { return { kind: "pdf", url: source }; }
    if(/\.epub(?:$|[?#])/i.test(source))
    {
        return fetchBytes(source).then((bytes) => epubLoaded(bytes));
    }
    return fetch(source).then((response) =>
    {
        if(!response.ok) { throw new Error(`HTTP ${response.status}`); }
        return response.text();
    }).then((text) =>
    {
        const inferred: ReaderFormat = format === "auto" && /\.(?:md|markdown)(?:$|[?#])/i.test(source) ? "markdown" : format;
        return { kind: "text", html: toSafeHtml(text, inferred).html } as LoadedReaderSource;
    });
};

const isPdfBlob = (source: Blob): boolean =>
{
    const type = source.type.toLowerCase();
    if(type.includes("pdf")) { return true; }
    if(typeof File === "undefined" || !(source instanceof File)) { return false; }
    return source.name.toLowerCase().endsWith(".pdf");
};

const loadBinary = (source: Uint8Array | ArrayBuffer | Blob): LoadedSource | Promise<LoadedSource> =>
{
    if(source instanceof Blob && isPdfBlob(source)) { return loadPdfBinary(source); }
    if(source instanceof Blob) { return loadEpubBinary(source); }
    const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
    if(isPdfBytes(bytes)) { return pdfFromBinary(bytes); }
    if(isZipBytes(bytes)) { return epubLoaded(bytes); }
    throw new Error("Unrecognized binary reader source");
};

export const loadReaderSource = (source: ReaderSource, format: ReaderFormat): LoadedSource | Promise<LoadedSource> =>
{
    if(source instanceof HTMLElement) { return elementSource(source); }
    if(typeof source === "string") { return loadString(source, format); }
    if(source instanceof Blob || source instanceof Uint8Array || source instanceof ArrayBuffer) { return loadBinary(source); }
    return loadObject(source as ReaderSourceObject, format);
};

export const persistReaderTheme = (key: string | undefined, theme: ReaderTheme): void =>
{
    if(!key) { return; }
    try { localStorage.setItem(`${key}:theme`, theme); }
    catch { return; }
};

export const persistReaderState = (key: string | undefined, sectionId: string, progress: number): void =>
{
    if(!key) { return; }
    try { localStorage.setItem(key, JSON.stringify({ sectionId, progress })); }
    catch { return; }
};

export const readerSourceTitleFromUrl = (url: string): string | undefined =>
{
    const clean = url.split(/[?#]/)[0];
    const name = clean.slice(clean.lastIndexOf("/") + 1).replace(/\.[a-z0-9]+$/i, "");
    if(!name) { return undefined; }
    try { return decodeURIComponent(name); }
    catch { return name; }
};
