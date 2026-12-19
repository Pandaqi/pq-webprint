import { escapeXml, xmlDeclaration } from "../shared/xml";
import { buildZip, type ZipEntry } from "../shared/zip";

export interface EpubManifestItem
{
    id: string;
    href: string;
    mediaType: string;
    properties?: string;
}

export interface EpubSpineItem
{
    idref: string;
    properties?: string;
    linear?: boolean;
}

export interface EpubPackageOptions
{
    title: string;
    author?: string;
    language: string;
    identifier: string;
    modified?: string;
    manifest: EpubManifestItem[];
    spine: EpubSpineItem[];
    layout?: "reflowable" | "pre-paginated";
    viewport?: { width: number; height: number };
    spread?: string;
    coverId?: string;
    metadata?: Record<string, string>;
}

export interface NavEntry
{
    href: string;
    label: string;
    children?: NavEntry[];
}

export const defaultIdentifier = (title: string): string =>
{
    let hash = 2166136261;
    for(let i = 0; i < title.length; i++)
    {
        hash ^= title.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    const tail = hash.toString(16).padStart(8, "0");
    return `urn:uuid:00000000-0000-4000-8000-${tail.slice(0, 8)}0000`;
};

export const detectImageMedia = (data: Uint8Array): { ext: string; mediaType: string } =>
{
    if(data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47)
    {
        return { ext: "png", mediaType: "image/png" };
    }
    if(data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    {
        return { ext: "jpg", mediaType: "image/jpeg" };
    }
    throw new Error("EPUB images must be PNG or JPEG");
};

export const containerXml = (): string =>
{
    return `${xmlDeclaration()}\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n<rootfiles>\n<rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/>\n</rootfiles>\n</container>\n`;
};

const metadataLines = (options: EpubPackageOptions): string[] =>
{
    const lines = [
        `    <dc:identifier id="book-id">${escapeXml(options.identifier)}</dc:identifier>`,
        `    <dc:title>${escapeXml(options.title)}</dc:title>`,
        `    <dc:language>${escapeXml(options.language)}</dc:language>`,
    ];
    if(options.author) { lines.push(`    <dc:creator>${escapeXml(options.author)}</dc:creator>`); }
    lines.push(`    <meta property="dcterms:modified">${escapeXml(options.modified ?? "2020-01-01T00:00:00Z")}</meta>`);
    if(options.layout === "pre-paginated")
    {
        lines.push(`    <meta property="rendition:layout">pre-paginated</meta>`);
        lines.push(`    <meta property="rendition:spread">${escapeXml(options.spread ?? "auto")}</meta>`);
    }
    if(options.viewport)
    {
        lines.push(`    <meta name="viewport" content="width=${options.viewport.width}, height=${options.viewport.height}"/>`);
    }
    if(options.coverId) { lines.push(`    <meta name="cover" content="${escapeXml(options.coverId)}"/>`); }
    const extra = options.metadata ?? {};
    for(const [name, value] of Object.entries(extra))
    {
        if(/^[a-z]+$/.test(name)) { lines.push(`    <dc:${name}>${escapeXml(value)}</dc:${name}>`); continue; }
        lines.push(`    <meta name="${escapeXml(name)}" content="${escapeXml(value)}"/>`);
    }
    return lines;
};

const manifestLines = (items: EpubManifestItem[]): string[] =>
{
    return items.map((item) =>
    {
        const props = item.properties ? ` properties="${escapeXml(item.properties)}"` : "";
        return `    <item id="${escapeXml(item.id)}" href="${escapeXml(item.href)}" media-type="${escapeXml(item.mediaType)}"${props}/>`;
    });
};

const spineLines = (items: EpubSpineItem[]): string[] =>
{
    return items.map((item) =>
    {
        const props = item.properties ? ` properties="${escapeXml(item.properties)}"` : "";
        const linear = item.linear === false ? ` linear="no"` : "";
        return `    <itemref idref="${escapeXml(item.idref)}"${props}${linear}/>`;
    });
};

export const packageOpf = (options: EpubPackageOptions): string =>
{
    const metadata = metadataLines(options).join("\n");
    const manifest = manifestLines(options.manifest).join("\n");
    const spine = spineLines(options.spine).join("\n");
    const lang = escapeXml(options.language);
    return `${xmlDeclaration()}\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${lang}">\n  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n${metadata}\n  </metadata>\n  <manifest>\n${manifest}\n  </manifest>\n  <spine toc="ncx">\n${spine}\n  </spine>\n</package>\n`;
};

const navList = (entries: NavEntry[]): string =>
{
    const items = entries.map((entry) =>
    {
        const children = entry.children && entry.children.length > 0 ? `\n${navList(entry.children)}` : "";
        return `<li><a href="${escapeXml(entry.href)}">${escapeXml(entry.label)}</a>${children}</li>`;
    });
    return `<ol>\n${items.join("\n")}\n</ol>`;
};

export const navXhtml = (title: string, language: string, entries: NavEntry[]): string =>
{
    const lang = escapeXml(language);
    const body = `<nav epub:type="toc" id="toc">\n<h1>${escapeXml(title)}</h1>\n${navList(entries)}\n</nav>`;
    return `${xmlDeclaration()}\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">\n<head>\n<meta charset="utf-8"/>\n<title>${escapeXml(title)}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
};

interface NcxState
{
    order: number;
}

const navPoints = (entries: NavEntry[], state: NcxState): string =>
{
    const points: string[] = [];
    for(const entry of entries)
    {
        state.order++;
        const order = state.order;
        const children = entry.children && entry.children.length > 0 ? `\n${navPoints(entry.children, state)}` : "";
        points.push(`<navPoint id="navPoint-${order}" playOrder="${order}">\n<navLabel><text>${escapeXml(entry.label)}</text></navLabel>\n<content src="${escapeXml(entry.href)}"/>${children}\n</navPoint>`);
    }
    return points.join("\n");
};

export const tocNcx = (options: { identifier: string; title: string; author?: string; language: string; entries: NavEntry[] }): string =>
{
    const points = navPoints(options.entries, { order: 0 });
    const author = options.author ? `<docAuthor><text>${escapeXml(options.author)}</text></docAuthor>\n` : "";
    return `${xmlDeclaration()}\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${escapeXml(options.language)}">\n<head>\n<meta name="dtb:uid" content="${escapeXml(options.identifier)}"/>\n<meta name="dtb:depth" content="2"/>\n<meta name="dtb:totalPageCount" content="0"/>\n<meta name="dtb:maxPageNumber" content="0"/>\n</head>\n<docTitle><text>${escapeXml(options.title)}</text></docTitle>\n${author}<navMap>\n${points}\n</navMap>\n</ncx>\n`;
};

export const buildEpubZip = async (files: ZipEntry[]): Promise<Uint8Array> =>
{
    const hasMimetype = files.some((entry) => entry.name === "mimetype");
    const entries: ZipEntry[] = hasMimetype ? files : [{ name: "mimetype", data: "application/epub+zip", store: true }, ...files];
    return await buildZip(entries);
};
