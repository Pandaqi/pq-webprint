import { escapeXml } from "../shared/xml";
import type { ZipEntry } from "../shared/zip";
import { markdownToHtml, sanitizeHtml, textToHtml } from "../markup";
import {
    buildEpubZip, containerXml, defaultIdentifier, detectImageMedia, navXhtml, packageOpf, tocNcx,
    type EpubManifestItem, type EpubSpineItem, type NavEntry,
} from "./packaging";
import { toXhtmlFragment, xhtmlPage } from "./xhtml";

export interface FixedEpubImage
{
    data: Uint8Array;
    mediaType?: string;
}

export interface FixedEpubPage
{
    image?: Uint8Array | FixedEpubImage;
    html?: string;
    markdown?: string;
    text?: string;
    alt?: string;
    spread?: "left" | "right" | "none";
}

export interface FixedLayoutEpubOptions
{
    title: string;
    author?: string;
    language?: string;
    identifier?: string;
    pageWidth: number;
    pageHeight: number;
    pages: FixedEpubPage[];
    css?: string;
    metadata?: Record<string, string>;
    spread?: "auto" | "none" | "landscape" | "portrait" | "both";
    coverImage?: Uint8Array | FixedEpubImage;
    includeToc?: boolean;
}

const imageBytes = (image: Uint8Array | FixedEpubImage): Uint8Array =>
{
    if(image instanceof Uint8Array) { return image; }
    return image.data;
};

const pageContentHtml = (page: FixedEpubPage): string =>
{
    if(page.html !== undefined) { return sanitizeHtml(page.html); }
    if(page.markdown !== undefined) { return markdownToHtml(page.markdown); }
    if(page.text !== undefined) { return textToHtml(page.text); }
    return "";
};

const spreadProperty = (page: FixedEpubPage, index: number, bookSpread: string | undefined): string | undefined =>
{
    if(page.spread === "none" || bookSpread === "none") { return undefined; }
    if(page.spread === "left" || page.spread === "right") { return `page-spread-${page.spread}`; }
    return index % 2 === 0 ? "page-spread-right" : "page-spread-left";
};

const fixedCss = (width: number, height: number, custom: string | undefined): string =>
{
    const base = `html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; }\n.webprint-fixed-page { width: 100%; height: 100%; box-sizing: border-box; overflow: hidden; }\n.webprint-fixed-page img, .cover img { display: block; width: 100%; height: 100%; object-fit: contain; }\n.cover { width: 100%; height: 100%; overflow: hidden; }\n`;
    return custom ? `${base}${custom}\n` : base;
};

export const buildFixedLayoutEpub = async (options: FixedLayoutEpubOptions): Promise<Uint8Array> =>
{
    if(!options.title.trim()) { throw new Error("Fixed-layout EPUB needs a title"); }
    if(options.pages.length === 0) { throw new Error("Fixed-layout EPUB needs at least one page"); }
    if(!(options.pageWidth > 0) || !(options.pageHeight > 0))
    {
        throw new Error("Fixed-layout EPUB needs positive pageWidth and pageHeight");
    }
    const language = options.language ?? "en";
    const identifier = options.identifier ?? defaultIdentifier(options.title);
    const manifest: EpubManifestItem[] = [
        { id: "style", href: "style.css", mediaType: "text/css" },
        { id: "nav", href: "nav.xhtml", mediaType: "application/xhtml+xml", properties: "nav" },
        { id: "ncx", href: "toc.ncx", mediaType: "application/x-dtbncx+xml" },
    ];
    const spine: EpubSpineItem[] = [];
    const navEntries: NavEntry[] = [];
    const files: ZipEntry[] = [
        { name: "META-INF/container.xml", data: containerXml() },
        { name: "EPUB/style.css", data: fixedCss(options.pageWidth, options.pageHeight, options.css) },
    ];
    const coverId = options.coverImage ? "cover-image" : undefined;
    let coverNav: NavEntry | undefined = undefined;
    if(options.coverImage)
    {
        const data = imageBytes(options.coverImage);
        const media = detectImageMedia(data);
        files.push({ name: `EPUB/images/cover.${media.ext}`, data });
        files.push({
            name: "EPUB/cover.xhtml",
            data: xhtmlPage({
                title: options.title,
                language,
                cssHref: "style.css",
                viewport: { width: options.pageWidth, height: options.pageHeight },
                body: `<div class="cover"><img src="images/cover.${media.ext}" alt="${escapeXml(options.title)}"/></div>`,
            }),
        });
        manifest.push({ id: "cover-image", href: `images/cover.${media.ext}`, mediaType: media.mediaType, properties: "cover-image" });
        manifest.push({ id: "cover-page", href: "cover.xhtml", mediaType: "application/xhtml+xml" });
        spine.push({ idref: "cover-page", properties: "page-spread-right" });
        coverNav = { href: "cover.xhtml", label: "Cover" };
    }
    if(coverNav && options.includeToc !== false) { navEntries.push(coverNav); }

    options.pages.forEach((page, index) =>
    {
        const number = index + 1;
        const title = page.alt?.trim() || `Page ${number}`;
        let body = "";
        if(page.image !== undefined)
        {
            const data = imageBytes(page.image);
            const media = detectImageMedia(data);
            const fileName = `page-${number}.${media.ext}`;
            files.push({ name: `EPUB/images/${fileName}`, data });
            manifest.push({ id: `page-image-${number}`, href: `images/${fileName}`, mediaType: media.mediaType });
            body = `<div class="webprint-fixed-page"><img src="images/${fileName}" alt="${escapeXml(page.alt ?? title)}"/></div>`;
            manifest.push({ id: `page-${number}`, href: `page-${number}.xhtml`, mediaType: "application/xhtml+xml" });
        }
        else
        {
            body = `<div class="webprint-fixed-page">${toXhtmlFragment(pageContentHtml(page))}</div>`;
            manifest.push({ id: `page-${number}`, href: `page-${number}.xhtml`, mediaType: "application/xhtml+xml" });
        }
        files.push({
            name: `EPUB/page-${number}.xhtml`,
            data: xhtmlPage({
                title: `${options.title} - ${title}`,
                body,
                language,
                cssHref: "style.css",
                viewport: { width: options.pageWidth, height: options.pageHeight },
            }),
        });
        const properties = spreadProperty(page, index, options.spread);
        spine.push({ idref: `page-${number}`, properties });
        if(options.includeToc !== false) { navEntries.push({ href: `page-${number}.xhtml`, label: title }); }
    });

    const opf = packageOpf({
        title: options.title,
        author: options.author,
        language,
        identifier,
        manifest,
        spine,
        layout: "pre-paginated",
        viewport: { width: options.pageWidth, height: options.pageHeight },
        spread: options.spread ?? "auto",
        coverId,
        metadata: options.metadata,
    });
    files.push({ name: "EPUB/nav.xhtml", data: navXhtml(options.title, language, navEntries) });
    files.push({
        name: "EPUB/toc.ncx",
        data: tocNcx({ identifier, title: options.title, author: options.author, language, entries: navEntries }),
    });
    files.push({ name: "EPUB/package.opf", data: opf });
    return await buildEpubZip(files);
};
