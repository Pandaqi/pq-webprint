import { readZip } from "../shared/zip-read";
import { escapeHtmlAttribute, escapeHtmlText, sanitizeHtml } from "../markup";

export type EpubLayout = "reflowable" | "fixed";

export interface ParsedEpub
{
    title?: string;
    author?: string;
    language?: string;
    layout: EpubLayout;
    html: string;
    cover?: string;
    chapterCount: number;
    css?: string;
    pageWidth?: number;
    pageHeight?: number;
}

const splitTopLevel = (value: string, separator: string): string[] =>
{
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    let index = 0;
    while(index < value.length)
    {
        const char = value[index];
        if(char === "(" || char === "[") { depth++; }
        if((char === ")" || char === "]") && depth > 0) { depth--; }
        if(char === separator && depth === 0) { parts.push(value.slice(start, index)); start = index + 1; }
        index++;
    }
    parts.push(value.slice(start));
    return parts;
};

const scopeSelector = (selector: string): string =>
{
    let rest = selector.trim();
    let rooted = false;
    while(true)
    {
        const match = /^(?:html|body|:root)(?=$|[\s>+~.#\[])/i.exec(rest);
        if(!match) { break; }
        rooted = true;
        rest = rest.slice(match[0].length).trim();
        if(rest.startsWith(">")) { rest = rest.slice(1).trim(); }
    }
    if(!rest) { return ".pq-reader-content"; }
    if(rooted) { return /^[.#\[]/.test(rest) ? `.pq-reader-content${rest}` : `.pq-reader-content ${rest}`; }
    if(rest.startsWith(".pq-reader-content")) { return rest; }
    return `.pq-reader-content ${rest}`;
};

const formatCssBlock = (prelude: string, inner: string): string =>
{
    if(!prelude.startsWith("@"))
    {
        const selectors = splitTopLevel(prelude, ",").map(scopeSelector).filter(Boolean);
        return `${selectors.join(", ")} {${inner}}`;
    }
    if(/^@(?:media|supports|layer|container|scope)\b/i.test(prelude)) { return `${prelude} {\n${scopeEpubCss(inner)}\n}`; }
    return `${prelude} {${inner}}`;
};

const matchingBrace = (source: string, open: number): number =>
{
    let depth = 1;
    let cursor = open + 1;
    while(cursor < source.length && depth > 0)
    {
        const char = source[cursor];
        if(char === "{") { depth++; }
        if(char === "}") { depth--; }
        cursor++;
    }
    return cursor;
};

export const scopeEpubCss = (css: string): string =>
{
    const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
    let out = "";
    let index = 0;
    while(index < source.length)
    {
        const open = source.indexOf("{", index);
        if(open < 0) { out += source.slice(index).trim(); break; }
        const boundary = source.indexOf(";", index);
        if(boundary >= 0 && boundary < open)
        {
            const statement = source.slice(index, boundary + 1).trim();
            out += statement ? `${statement}\n` : "";
            index = boundary + 1;
            continue;
        }
        const prelude = source.slice(index, open).trim();
        const cursor = matchingBrace(source, open);
        const inner = source.slice(open + 1, cursor - 1);
        out += prelude ? `${formatCssBlock(prelude, inner)}\n` : "";
        index = cursor;
    }
    return out.trim();
};

interface ManifestItem
{
    id: string;
    href: string;
    mediaType: string;
    properties: string;
}

const decodeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

const decodeXml = (value: string): string =>
{
    return value
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&amp;/g, "&");
};

const parseAttributes = (source: string): Record<string, string> =>
{
    const attrs: Record<string, string> = {};
    const pattern = /([a-zA-Z_:][a-zA-Z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(source)) !== null)
    {
        attrs[match[1].toLowerCase()] = decodeXml(match[2] ?? match[3] ?? "");
    }
    return attrs;
};

const stripTags = (value: string): string => value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

const elementsOf = (xml: string, tag: string): Record<string, string>[] =>
{
    const found: Record<string, string>[] = [];
    const pattern = new RegExp(`<${tag}\\b([^>]*?)\\/?>`, "gi");
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(xml)) !== null) { found.push(parseAttributes(match[1])); }
    return found;
};

const elementText = (xml: string, tag: string): string | undefined =>
{
    const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(xml);
    if(!match) { return undefined; }
    const text = stripTags(decodeXml(match[1]));
    return text || undefined;
};

const dirnameOf = (path: string): string =>
{
    const slash = path.lastIndexOf("/");
    return slash < 0 ? "" : path.slice(0, slash);
};

const resolveZipPath = (baseDir: string, href: string): string =>
{
    const raw = href.split("#")[0].split("?")[0];
    const combined = raw.startsWith("/") ? raw.slice(1) : `${baseDir}/${raw}`.replace(/^\/+/, "");
    const parts: string[] = [];
    for(const part of combined.split("/"))
    {
        if(!part || part === ".") { continue; }
        if(part === "..") { parts.pop(); continue; }
        parts.push(part);
    }
    return parts.join("/");
};

const RASTER_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"]);

const sniffImageType = (bytes: Uint8Array): string | null =>
{
    if(bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) { return "image/png"; }
    if(bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) { return "image/jpeg"; }
    if(bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) { return "image/gif"; }
    if(bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) { return "image/webp"; }
    return null;
};

const toBase64 = (bytes: Uint8Array): string =>
{
    let binary = "";
    for(let index = 0; index < bytes.length; index++) { binary += String.fromCharCode(bytes[index]); }
    return btoa(binary);
};

const imageDataUrl = (bytes: Uint8Array, declaredType: string): string | null =>
{
    const sniffed = sniffImageType(bytes);
    const type = sniffed ?? declaredType.toLowerCase();
    if(!RASTER_TYPES.has(type)) { return null; }
    return `data:${type === "image/jpg" ? "image/jpeg" : type};base64,${toBase64(bytes)}`;
};

interface ImageResolver
{
    baseDir: string;
    manifest: Map<string, ManifestItem>;
    files: Map<string, Uint8Array>;
}

const resolveImage = (resolver: ImageResolver, rawPath: string): string | null =>
{
    if(!rawPath || /^(?:data:|https?:|blob:)/i.test(rawPath)) { return null; }
    const path = resolveZipPath(resolver.baseDir, rawPath);
    const bytes = resolver.files.get(path);
    if(!bytes) { return null; }
    const item = resolver.manifest.get(path);
    return imageDataUrl(bytes, item?.mediaType ?? "");
};

const imageTagReplacement = (original: string, attrs: Record<string, string>, resolver: ImageResolver): string =>
{
    const rawPath = attrs.src ?? attrs["xlink:href"] ?? attrs.href ?? "";
    const resolved = resolveImage(resolver, rawPath);
    if(!resolved) { return /^<image\b/i.test(original) ? "" : original; }
    const alt = escapeHtmlAttribute(attrs.alt ?? "");
    const title = attrs.title ? ` title="${escapeHtmlAttribute(attrs.title)}"` : "";
    return `<img src="${resolved}" alt="${alt}"${title}/>`;
};

const rewriteImages = (html: string, resolver: ImageResolver): string =>
{
    return html.replace(/<(?:img|image)\b[^>]*>/gi, (tag) =>
    {
        const attrs = parseAttributes(tag.slice(1, tag.endsWith("/>") ? -2 : -1).replace(/^(?:img|image)/i, ""));
        return imageTagReplacement(tag, attrs, resolver);
    });
};

const extractBody = (xhtml: string): string =>
{
    const match = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xhtml);
    return match ? match[1] : xhtml;
};

const hasHeading = (html: string): boolean => /<h[1-3][\s>]/i.test(html);

const navLabels = (navXml: string, navDir: string): Map<string, string> =>
{
    const labels = new Map<string, string>();
    const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(navXml)) !== null)
    {
        const attrs = parseAttributes(match[1]);
        const href = attrs.href ?? "";
        if(!href || href.includes("#")) { continue; }
        const path = resolveZipPath(navDir, href);
        if(!labels.has(path)) { labels.set(path, stripTags(decodeXml(match[2]))); }
    }
    return labels;
};

const coverData = (manifest: Map<string, ManifestItem>, opfDir: string, coverId: string | undefined, files: Map<string, Uint8Array>): string | undefined =>
{
    for(const item of manifest.values())
    {
        if(coverId && item.id !== coverId) { continue; }
        if(!coverId && !item.properties.split(/\s+/).includes("cover-image")) { continue; }
        const bytes = files.get(resolveZipPath(opfDir, item.href));
        if(!bytes) { continue; }
        const url = imageDataUrl(bytes, item.mediaType);
        if(url) { return url; }
    }
    return undefined;
};

export const parseEpub = async (bytes: Uint8Array): Promise<ParsedEpub> =>
{
    const files = await readZip(bytes);
    const containerBytes = files.get("META-INF/container.xml");
    if(!containerBytes) { throw new Error("EPUB is missing META-INF/container.xml"); }
    const container = decodeText(containerBytes);
    const rootfile = /<rootfile\b([^>]*)\/?>/i.exec(container);
    const opfPath = rootfile ? parseAttributes(rootfile[1])["full-path"] : undefined;
    if(!opfPath) { throw new Error("EPUB container has no rootfile"); }
    const opfBytes = files.get(opfPath);
    if(!opfBytes) { throw new Error(`EPUB package document not found: ${opfPath}`); }
    const opf = decodeText(opfBytes);
    const opfDir = dirnameOf(opfPath);
    const manifest = new Map<string, ManifestItem>();
    const manifestByPath = new Map<string, ManifestItem>();
    for(const raw of elementsOf(opf, "item"))
    {
        const item: ManifestItem = {
            id: raw.id ?? "",
            href: raw.href ?? "",
            mediaType: raw["media-type"] ?? "",
            properties: raw.properties ?? "",
        };
        if(!item.id || !item.href) { continue; }
        manifest.set(item.id, item);
        manifestByPath.set(resolveZipPath(opfDir, item.href), item);
    }
    const spine = elementsOf(opf, "itemref").filter((entry) => (entry.linear ?? "yes") !== "no");
    const title = elementText(opf, "dc:title");
    const author = elementText(opf, "dc:creator");
    const language = elementText(opf, "dc:language");
    const metaCover = /<meta\b[^>]*name=["']cover["'][^>]*content=["']([^"']+)["']/i.exec(opf);
    const cover = coverData(manifest, opfDir, metaCover?.[1], files);
    const layout: EpubLayout = /(?:rendition:layout[^>]*>\s*pre-paginated|rendition:layout-pre-paginated)/i.test(opf) ? "fixed" : "reflowable";
    const viewportMeta = elementsOf(opf, "meta").find((entry) => entry.name === "viewport");
    const viewportMatch = /width\s*=\s*(\d+(?:\.\d+)?)\D+height\s*=\s*(\d+(?:\.\d+)?)/i.exec(viewportMeta?.content ?? "");
    const pageWidth = viewportMatch ? Number(viewportMatch[1]) : undefined;
    const pageHeight = viewportMatch ? Number(viewportMatch[2]) : undefined;
    const cssParts: string[] = [];
    for(const item of manifest.values())
    {
        if(item.mediaType !== "text/css") { continue; }
        const cssBytes = files.get(resolveZipPath(opfDir, item.href));
        if(cssBytes) { cssParts.push(decodeText(cssBytes)); }
    }
    const css = cssParts.join("\n").trim() || undefined;
    const navItem = Array.from(manifest.values()).find((item) => item.properties.split(/\s+/).includes("nav"));
    const navBytes = navItem ? files.get(resolveZipPath(opfDir, navItem.href)) : undefined;
    const labels = navBytes && navItem ? navLabels(decodeText(navBytes), dirnameOf(resolveZipPath(opfDir, navItem.href))) : new Map<string, string>();
    const chapters: string[] = [];
    let chapterNumber = 0;
    for(const ref of spine)
    {
        const item = manifest.get(ref.idref ?? "");
        if(!item) { continue; }
        const isCoverPage = item.id === "cover-page" || /(?:^|\/)cover\.x?html?$/i.test(item.href);
        if(cover && isCoverPage) { continue; }
        const path = resolveZipPath(opfDir, item.href);
        const chapterBytes = files.get(path);
        if(!chapterBytes) { continue; }
        chapterNumber++;
        const rawBody = extractBody(decodeText(chapterBytes));
        const resolver: ImageResolver = { baseDir: dirnameOf(path), manifest: manifestByPath, files };
        const rewritten = rewriteImages(rawBody, resolver);
        const safe = sanitizeHtml(rewritten);
        const label = labels.get(path) ?? `Chapter ${chapterNumber}`;
        const heading = layout === "fixed" || hasHeading(safe) ? "" : `<h1>${escapeHtmlText(label)}</h1>`;
        chapters.push(`<section class="pq-reader-epub-chapter" data-epub-item="${escapeHtmlAttribute(item.id)}">${heading}${safe}</section>`);
    }
    if(chapters.length === 0) { throw new Error("EPUB spine has no readable chapters"); }
    return {
        title,
        author,
        language,
        layout,
        html: chapters.join("\n"),
        cover,
        chapterCount: chapters.length,
        css,
        pageWidth,
        pageHeight,
    };
};
