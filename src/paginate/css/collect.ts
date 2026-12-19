import { isQuoteChar, scanCommentEnd, scanParenEnd, scanQuoted } from "./scanner";
import type { ResolvedStyleSheet, StyleSource } from "./types";

export type { ResolvedStyleSheet } from "./types";

const mediaOf = (raw: string | null | undefined): string | undefined =>
{
    const media = raw?.trim() ?? "";
    if(!media || media.toLowerCase() === "all") { return undefined; }
    return media;
};

const linkStyleSource = (link: HTMLLinkElement, media: string | undefined): StyleSource | null =>
{
    if(!link.href || link.disabled) { return null; }
    if((link.getAttribute("rel") ?? "").split(/\s+/).includes("alternate")) { return null; }
    return { url: link.href, media };
};

const styleSourceForNode = (node: Element, doc: Document): StyleSource | null =>
{
    if(node.hasAttribute("data-webprint") || node.hasAttribute("data-webprint-style")) { return null; }
    const media = mediaOf(node.getAttribute("media"));
    if(node.tagName.toLowerCase() === "link") { return linkStyleSource(node as HTMLLinkElement, media); }
    const css = node.textContent ?? "";
    if(!css.trim()) { return null; }
    return { css, media, baseUrl: doc.baseURI };
};

export const collectStyles = (doc: Document = document): StyleSource[] =>
{
    const sources: StyleSource[] = [];
    const nodes = Array.from(doc.querySelectorAll("style, link[rel~='stylesheet']"));
    for(const node of nodes)
    {
        const source = styleSourceForNode(node, doc);
        if(source) { sources.push(source); }
    }
    return sources;
};

const rewriteUrlContent = (raw: string, baseUrl: string): string | null =>
{
    const unquoted = raw.replace(/^["']|["']$/g, "");
    if(!unquoted || /^(data:|https?:|blob:|#|\/\/)/i.test(unquoted)) { return null; }
    try
    {
        const absolute = new URL(unquoted, baseUrl).href;
        return `url("${absolute.replace(/"/g, "\\\"")}")`;
    }
    catch
    {
        return null;
    }
};

const readUrlToken = (css: string, start: number, baseUrl: string): { text: string; next: number } =>
{
    const close = scanParenEnd(css, start + 3);
    const hasClose = close > start + 4 && css[close - 1] === ")";
    const raw = css.slice(start + 4, hasClose ? close - 1 : close).trim();
    const replacement = rewriteUrlContent(raw, baseUrl);
    if(replacement === null) { return { text: css.slice(start, close), next: close }; }
    return { text: replacement, next: close };
};

export const absolutizeCssUrls = (css: string, baseUrl: string): string =>
{
    if(!baseUrl) { return css; }
    let out = "";
    let i = 0;
    const length = css.length;
    while(i < length)
    {
        const ch = css[i];
        if(isQuoteChar(ch))
        {
            const end = scanQuoted(css, i);
            out += css.slice(i, end);
            i = end;
            continue;
        }
        if(ch === "/" && css[i + 1] === "*")
        {
            const end = scanCommentEnd(css, i);
            out += css.slice(i, end);
            i = end;
            continue;
        }
        if((ch === "u" || ch === "U") && /^url\(/i.test(css.slice(i, i + 4)))
        {
            const token = readUrlToken(css, i, baseUrl);
            out += token.text;
            i = token.next;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
};

const fetchCssText = async (url: string): Promise<string> =>
{
    const response = await fetch(url);
    if(!response.ok) { throw new Error(`HTTP ${response.status}`); }
    return await response.text();
};

interface RemoteStyle
{
    css: string;
    baseUrl: string;
    source: string;
}

const loadRemoteStyle = async (
    rawUrl: string,
    baseURI: string,
    fetchCache: Map<string, Promise<string>>,
): Promise<RemoteStyle | null> =>
{
    try
    {
        const url = new URL(rawUrl, baseURI).href;
        let fetched = fetchCache.get(url);
        if(!fetched)
        {
            fetched = fetchCssText(url);
            fetchCache.set(url, fetched);
        }
        const text = await fetched;
        return { css: absolutizeCssUrls(text, url), baseUrl: url, source: url };
    }
    catch(error)
    {
        console.warn(`[pq-webprint] Could not load stylesheet ${rawUrl}:`, error);
        return null;
    }
};

const wrapMedia = (css: string, media: string | undefined): string =>
{
    if(!media) { return css; }
    return `@media ${media} {\n${css}\n}`;
};

const IMPORT_PATTERN = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|"([^"]*)"|'([^']*)')([^;]*)(?:;|$)/gi;

const decodeDataUrl = (url: string): string | null =>
{
    if(!url.toLowerCase().startsWith("data:")) { return null; }
    const comma = url.indexOf(",");
    if(comma < 0) { return ""; }
    const meta = url.slice(5, comma);
    const data = url.slice(comma + 1);
    if(/;base64/i.test(meta))
    {
        try { return atob(data); }
        catch { return ""; }
    }
    try { return decodeURIComponent(data); }
    catch { return data; }
};

const fetchImportText = async (url: string, fetchCache: Map<string, Promise<string>>): Promise<string | null> =>
{
    const inline = decodeDataUrl(url);
    if(inline !== null) { return inline; }
    try
    {
        let fetched = fetchCache.get(url);
        if(!fetched)
        {
            fetched = fetchCssText(url);
            fetchCache.set(url, fetched);
        }
        return await fetched;
    }
    catch(error)
    {
        console.warn(`[pq-webprint] Could not load @import ${url}:`, error);
        return null;
    }
};

const importPrefix = (media: string): string =>
{
    const trimmed = media.trim();
    if(!trimmed || trimmed.toLowerCase() === "all") { return ""; }
    return `@media ${trimmed} {`;
};

const resolveImportCss = async (
    rawUrl: string,
    media: string,
    baseUrl: string,
    fetchCache: Map<string, Promise<string>>,
    active: Set<string>,
): Promise<string> =>
{
    if(!rawUrl.trim()) { return ""; }
    let absolute = "";
    try { absolute = new URL(rawUrl, baseUrl).href; }
    catch { return ""; }
    if(active.has(absolute)) { return ""; }
    const text = await fetchImportText(absolute, fetchCache);
    if(text === null) { return ""; }
    const nextActive = new Set(active);
    nextActive.add(absolute);
    const resolved = await inlineCssImports(absolutizeCssUrls(text, absolute), absolute, fetchCache, nextActive);
    const prefix = importPrefix(media);
    if(!prefix) { return resolved; }
    return `${prefix}\n${resolved}\n}`;
};

const inlineCssImports = async (
    css: string,
    baseUrl: string,
    fetchCache: Map<string, Promise<string>>,
    active: Set<string>,
): Promise<string> =>
{
    const pattern = new RegExp(IMPORT_PATTERN.source, "gi");
    let out = "";
    let cursor = 0;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(css)) !== null)
    {
        out += css.slice(cursor, match.index);
        const url = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "").trim();
        const media = match[6] ?? "";
        out += await resolveImportCss(url, media, baseUrl, fetchCache, active);
        cursor = pattern.lastIndex;
    }
    out += css.slice(cursor);
    return out;
};

const resolveStringStyle = async (
    item: string,
    baseURI: string,
    fetchCache: Map<string, Promise<string>>,
): Promise<ResolvedStyleSheet | null> =>
{
    if(!item.trim()) { return null; }
    const css = await inlineCssImports(item, baseURI, fetchCache, new Set());
    return { css, baseUrl: baseURI };
};

const resolveStyleItem = async (
    item: StyleSource,
    baseURI: string,
    fetchCache: Map<string, Promise<string>>,
): Promise<ResolvedStyleSheet | null> =>
{
    if(typeof item === "string") { return await resolveStringStyle(item, baseURI, fetchCache); }
    if(!item) { return null; }
    const media = mediaOf(item.media);
    const baseUrl = item.baseUrl ?? baseURI;
    const remote = item.url ? await loadRemoteStyle(item.url, baseURI, fetchCache) : null;
    if(item.url && !remote) { return null; }
    if(remote)
    {
        const css = await inlineCssImports(remote.css, remote.baseUrl, fetchCache, new Set());
        return { css: wrapMedia(css, media), baseUrl: remote.baseUrl, source: remote.source };
    }
    if(!item.css || !item.css.trim()) { return null; }
    const absolute = absolutizeCssUrls(item.css, baseUrl);
    const css = await inlineCssImports(absolute, baseUrl, fetchCache, new Set());
    if(!css.trim()) { return null; }
    return { css: wrapMedia(css, media), baseUrl };
};

const inputList = (input: StyleSource | StyleSource[] | undefined, doc: Document | undefined): StyleSource[] =>
{
    if(input === undefined) { return doc ? collectStyles(doc) : []; }
    if(Array.isArray(input)) { return input; }
    return [input];
};

export const loadStyleSheets = async (
    input: StyleSource | StyleSource[] | undefined,
    doc: Document | undefined = typeof document !== "undefined" ? document : undefined,
): Promise<ResolvedStyleSheet[]> =>
{
    const list = inputList(input, doc);
    const baseURI = doc?.baseURI ?? "http://localhost/";
    const fetchCache = new Map<string, Promise<string>>();
    const out: ResolvedStyleSheet[] = [];
    for(const item of list)
    {
        const sheet = await resolveStyleItem(item, baseURI, fetchCache);
        if(sheet) { out.push(sheet); }
    }
    return out;
};
