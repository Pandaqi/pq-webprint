/* Turning style sources from the page (or explicit CSS/URLs) into plain CSS text for the engine. */
import type { StyleSource } from "../types";

export interface ResolvedStyleSheet
{
    css: string;
    baseUrl: string;
    source?: string;
}

/** Collects every readable stylesheet on the page in document order. */
export const collectStyles = (doc: Document = document): StyleSource[] =>
{
    const sources: StyleSource[] = [];
    const nodes = Array.from(doc.querySelectorAll("style, link[rel~='stylesheet']"));
    for(const node of nodes)
    {
        if(node.hasAttribute("data-webprint") || node.hasAttribute("data-webprint-style")) { continue; }

        const mediaAttr = node.getAttribute("media");
        const media = mediaAttr && mediaAttr.trim() && mediaAttr.trim().toLowerCase() !== "all" ? mediaAttr.trim() : undefined;

        if(node.tagName.toLowerCase() === "link")
        {
            const link = node as HTMLLinkElement;
            if(!link.href || link.disabled) { continue; }
            if((link.getAttribute("rel") ?? "").split(/\s+/).includes("alternate")) { continue; }
            sources.push({ url: link.href, media });
            continue;
        }

        const css = node.textContent ?? "";
        if(!css.trim()) { continue; }
        sources.push({ css, media, baseUrl: doc.baseURI });
    }
    return sources;
};

/** Rewrites relative url(...) references so they still resolve after the CSS is inlined elsewhere. */
export const absolutizeCssUrls = (css: string, baseUrl: string): string =>
{
    if(!baseUrl) { return css; }
    let out = "";
    let i = 0;
    const length = css.length;
    while(i < length)
    {
        const ch = css[i];
        if(ch === '"' || ch === "'")
        {
            const quote = ch;
            const start = i;
            i++;
            while(i < length)
            {
                if(css[i] === "\\") { i += 2; continue; }
                if(css[i] === quote) { i++; break; }
                i++;
            }
            out += css.slice(start, i);
            continue;
        }
        if(ch === "/" && css[i + 1] === "*")
        {
            const end = css.indexOf("*/", i + 2);
            const stop = end < 0 ? length : end + 2;
            out += css.slice(i, stop);
            i = stop;
            continue;
        }
        if((ch === "u" || ch === "U") && /^url\(/i.test(css.slice(i, i + 4)))
        {
            const open = i + 3;
            let j = open + 1;
            let quote = "";
            while(j < length)
            {
                const c = css[j];
                if(quote)
                {
                    if(c === "\\") { j += 2; continue; }
                    if(c === quote) { quote = ""; }
                    j++;
                    continue;
                }
                if(c === '"' || c === "'") { quote = c; j++; continue; }
                if(c === ")") { break; }
                j++;
            }
            const raw = css.slice(open + 1, j).trim();
            const unquoted = raw.replace(/^["']|["']$/g, "");
            if(!unquoted || /^(data:|https?:|blob:|#|\/\/)/i.test(unquoted))
            {
                out += css.slice(i, j + 1);
            }
            else
            {
                try
                {
                    const absolute = new URL(unquoted, baseUrl).href;
                    out += `url("${absolute.replace(/"/g, "\\\"")}")`;
                }
                catch
                {
                    out += css.slice(i, j + 1);
                }
            }
            i = j + 1;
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

/**
 * Resolves StyleSource entries (raw CSS strings, inline objects or stylesheet URLs) to CSS text.
 * `input === undefined` means "use every stylesheet currently on the page".
 */
export const loadStyleSheets = async (
    input: StyleSource | StyleSource[] | undefined,
    doc: Document | undefined = typeof document !== "undefined" ? document : undefined,
): Promise<ResolvedStyleSheet[]> =>
{
    const list: StyleSource[] = input === undefined
        ? (doc ? collectStyles(doc) : [])
        : Array.isArray(input) ? input : [input];

    const baseURI = doc?.baseURI ?? "http://localhost/";
    const fetchCache = new Map<string, Promise<string>>();
    const out: ResolvedStyleSheet[] = [];

    for(const item of list)
    {
        if(typeof item === "string")
        {
            if(item.trim()) { out.push({ css: item, baseUrl: baseURI }); }
            continue;
        }
        if(!item) { continue; }

        const media = item.media && item.media.trim() && item.media.trim().toLowerCase() !== "all" ? item.media.trim() : undefined;
        let css = "";
        let baseUrl = item.baseUrl ?? baseURI;
        let source: string | undefined;

        if(item.url)
        {
            try
            {
                const url = new URL(item.url, baseURI).href;
                let fetched = fetchCache.get(url);
                if(!fetched)
                {
                    fetched = fetchCssText(url);
                    fetchCache.set(url, fetched);
                }
                css = absolutizeCssUrls(await fetched, url);
                baseUrl = url;
                source = url;
            }
            catch(error)
            {
                console.warn(`[pq-webprint] Could not load stylesheet ${item.url}:`, error);
                continue;
            }
        }
        else if(item.css && item.css.trim())
        {
            css = absolutizeCssUrls(item.css, baseUrl);
        }
        else
        {
            continue;
        }

        if(!css.trim()) { continue; }
        if(media) { css = `@media ${media} {\n${css}\n}`; }
        out.push({ css, baseUrl, source });
    }
    return out;
};
