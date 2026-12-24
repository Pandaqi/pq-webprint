import { CanvasPdfBuilder } from "./pdf/builder";
import type { PdfMetadata } from "./pdf/core/types";
import type { PagedDocument } from "./paginate/types";

export interface PagedPdfOptions
{
    scale?: number;
    quality?: number;
    metadata?: PdfMetadata;
    onProgress?: (page: number, total: number) => void;
}

const CSS_PX_PER_INCH = 96;
const DEFAULT_SCALE = 2;
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const URL_TOKEN = /url\((["']?)([^"')]+)\1\)/g;

const isInlineUrl = (url: string): boolean => /^(data:|blob:|#)/i.test(url);

const absoluteUrl = (raw: string, baseUrl: string): string | null =>
{
    try { return new URL(raw, baseUrl).href; }
    catch { return null; }
};

const blobToDataUrl = (blob: Blob): Promise<string> =>
{
    return new Promise((resolve, reject) =>
    {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read a file for the PDF"));
        reader.readAsDataURL(blob);
    });
};

const fetchDataUrl = async (url: string): Promise<string | null> =>
{
    try
    {
        const response = await fetch(url);
        if(!response.ok) { return null; }
        return await blobToDataUrl(await response.blob());
    }
    catch(error)
    {
        console.warn(`[pq-webprint] Could not inline an asset for the PDF: ${url}`, error);
        return null;
    }
};

const dataUrlFor = (url: string, cache: Map<string, Promise<string | null>>): Promise<string | null> =>
{
    const known = cache.get(url);
    if(known) { return known; }
    const pending = fetchDataUrl(url);
    cache.set(url, pending);
    return pending;
};

const collectCssUrls = (css: string, baseUrl: string): string[] =>
{
    const urls: string[] = [];
    const pattern = new RegExp(URL_TOKEN.source, "g");
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(css)) !== null)
    {
        const raw = match[2];
        if(isInlineUrl(raw)) { continue; }
        const absolute = absoluteUrl(raw, baseUrl);
        if(absolute && !urls.includes(absolute)) { urls.push(absolute); }
    }
    return urls;
};

const replaceCssUrl = (full: string, raw: string, baseUrl: string, dataUrls: Map<string, string>): string =>
{
    if(isInlineUrl(raw)) { return full; }
    const absolute = absoluteUrl(raw, baseUrl);
    if(!absolute) { return full; }
    return dataUrls.get(absolute) ?? full;
};

const inlineCssAssets = async (
    css: string,
    baseUrl: string,
    cache: Map<string, Promise<string | null>>,
): Promise<string> =>
{
    const dataUrls = new Map<string, string>();
    for(const url of collectCssUrls(css, baseUrl))
    {
        const dataUrl = await dataUrlFor(url, cache);
        if(dataUrl) { dataUrls.set(url, dataUrl); }
    }
    const pattern = new RegExp(URL_TOKEN.source, "g");
    return css.replace(pattern, (full, _quote, raw) => replaceCssUrl(full, raw, baseUrl, dataUrls));
};

const inlinePageImages = async (
    page: HTMLElement,
    baseUrl: string,
    cache: Map<string, Promise<string | null>>,
): Promise<void> =>
{
    for(const image of Array.from(page.querySelectorAll("img")))
    {
        image.removeAttribute("srcset");
        const src = image.getAttribute("src") ?? "";
        if(!src || isInlineUrl(src)) { continue; }
        const absolute = absoluteUrl(src, baseUrl);
        const dataUrl = absolute ? await dataUrlFor(absolute, cache) : null;
        if(dataUrl) { image.setAttribute("src", dataUrl); }
    }
};

const bodyStyleOf = (doc: Document): string =>
{
    const body = doc.body;
    if(!body) { return ""; }
    const style = getComputedStyle(body);
    return `background:#ffffff;color:${style.color};font-family:${style.fontFamily};font-size:${style.fontSize};line-height:${style.lineHeight};`;
};

const buildPageSvg = (
    job: PagedDocument,
    page: HTMLElement,
    css: string,
    bodyStyle: string,
): string =>
{
    const doc = page.ownerDocument;
    const wrapper = doc.createElement("div");
    wrapper.setAttribute("xmlns", XHTML_NS);
    wrapper.setAttribute("style", `width:${job.width}px;height:${job.height}px;overflow:hidden;box-sizing:border-box;${bodyStyle}`);
    const root = doc.createElement("div");
    root.className = job.root.className;
    root.setAttribute("style", "margin:0;padding:0");
    const pages = doc.createElement("div");
    pages.className = "webprint-pages";
    pages.setAttribute("style", "margin:0;padding:0;display:block");
    const style = doc.createElement("style");
    style.textContent = css;
    pages.appendChild(style);
    pages.appendChild(page);
    root.appendChild(pages);
    wrapper.appendChild(root);
    const markup = new XMLSerializer().serializeToString(wrapper);
    const size = `width="${job.width}" height="${job.height}" viewBox="0 0 ${job.width} ${job.height}"`;
    return `<svg xmlns="http://www.w3.org/2000/svg" ${size}><foreignObject x="0" y="0" width="${job.width}" height="${job.height}">${markup}</foreignObject></svg>`;
};

const loadSvgImage = (svg: string): Promise<HTMLImageElement> =>
{
    return new Promise((resolve, reject) =>
    {
        const image = new Image();
        image.decoding = "sync";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Could not render a paged page for the PDF"));
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
};

export const pagedToPdf = async (job: PagedDocument, options: PagedPdfOptions = {}): Promise<Blob> =>
{
    if(typeof document === "undefined") { throw new Error("pagedToPdf() needs a browser document"); }
    const baseUrl = document.baseURI;
    const assetCache = new Map<string, Promise<string | null>>();
    const css = await inlineCssAssets(job.stylesheet, baseUrl, assetCache);
    const bodyStyle = bodyStyleOf(document);
    const scale = options.scale ?? DEFAULT_SCALE;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(job.width * scale));
    canvas.height = Math.max(1, Math.round(job.height * scale));
    const context = canvas.getContext("2d");
    if(!context) { throw new Error("pagedToPdf() could not create a 2D canvas context"); }
    const builder = new CanvasPdfBuilder({
        pageWidth: job.width * 72 / CSS_PX_PER_INCH,
        pageHeight: job.height * 72 / CSS_PX_PER_INCH,
        unit: "pt",
        quality: options.quality,
        metadata: options.metadata,
    });
    for(let index = 0; index < job.pages.length; index++)
    {
        const page = job.pages[index].cloneNode(true) as HTMLElement;
        await inlinePageImages(page, baseUrl, assetCache);
        const svg = buildPageSvg(job, page, css, bodyStyle);
        const image = await loadSvgImage(svg);
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        await builder.addCanvas(canvas);
        options.onProgress?.(index + 1, job.pages.length);
    }
    return await builder.toBlob();
};
