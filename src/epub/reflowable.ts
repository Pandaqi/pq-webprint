import { escapeXml } from "../shared/xml";
import type { ZipEntry } from "../shared/zip";
import { markdownToHtml, sanitizeHtml, textToHtml, toSafeHtml } from "../markup";
import {
    buildEpubZip, containerXml, defaultIdentifier, detectImageMedia, navXhtml, packageOpf, tocNcx,
    type EpubManifestItem, type EpubSpineItem, type NavEntry,
} from "./packaging";
import { toXhtmlFragment, xhtmlPage } from "./xhtml";

export interface ReflowableChapter
{
    title?: string;
    html?: string;
    markdown?: string;
    text?: string;
    content?: string;
    beforeHeadingHtml?: string;
    afterHeadingHtml?: string;
    afterBodyHtml?: string;
}

export interface EpubImageInput
{
    data: Uint8Array;
    mediaType?: string;
}

export interface ReflowableEpubOptions
{
    title: string;
    author?: string;
    language?: string;
    identifier?: string;
    chapters: ReflowableChapter[];
    css?: string;
    coverImage?: Uint8Array | EpubImageInput;
    metadata?: Record<string, string>;
    includeToc?: boolean;
}

const DEFAULT_CSS = `body { font-family: Georgia, serif; line-height: 1.55; margin: 0 auto; max-width: 38em; padding: 1em; }\nh1, h2, h3 { line-height: 1.2; }\nimg { max-width: 100%; height: auto; }\npre { white-space: pre-wrap; }\n`;

const chapterBodyHtml = (chapter: ReflowableChapter): string =>
{
    if(chapter.html !== undefined) { return sanitizeHtml(chapter.html); }
    if(chapter.markdown !== undefined) { return markdownToHtml(chapter.markdown); }
    if(chapter.content !== undefined) { return toSafeHtml(chapter.content, "auto").html; }
    return textToHtml(chapter.text ?? "");
};

const imageBytes = (image: Uint8Array | EpubImageInput): Uint8Array =>
{
    if(image instanceof Uint8Array) { return image; }
    return image.data;
};

const hasHeadingOne = (html: string): boolean => /<h1[\s>]/i.test(html);

const insertAroundOwnHeading = (fragment: string, before: string, after: string): string =>
{
    const match = /<h1\b[^>]*>[\s\S]*?<\/h1>/i.exec(fragment);
    if(!match) { return fragment; }
    const start = before ? `${before}\n` : "";
    const end = after ? `\n${after}` : "";
    const heading = `${start}${match[0]}${end}`;
    return `${fragment.slice(0, match.index)}${heading}${fragment.slice(match.index + match[0].length)}`;
};

const extractHeadings = (html: string, fallback: string): NavEntry[] =>
{
    const headings: NavEntry[] = [];
    const pattern = /<h([1-3])[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/gi;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(html)) !== null)
    {
        const label = match[3].replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, " ").trim() || fallback;
        headings.push({ href: `#${match[2]}`, label });
    }
    return headings;
};

const buildChapterFile = (
    chapter: ReflowableChapter,
    index: number,
    book: Required<Pick<ReflowableEpubOptions, "title">> & ReflowableEpubOptions,
    language: string,
): { file: ZipEntry; title: string; href: string; headings: NavEntry[] } =>
{
    const title = chapter.title ?? `Chapter ${index + 1}`;
    const rawFragment = toXhtmlFragment(chapterBodyHtml(chapter));
    const beforeHtml = chapter.beforeHeadingHtml ? toXhtmlFragment(chapter.beforeHeadingHtml) : "";
    const afterHtml = chapter.afterHeadingHtml ? toXhtmlFragment(chapter.afterHeadingHtml) : "";
    const ownHeading = hasHeadingOne(rawFragment);
    const fragment = ownHeading ? insertAroundOwnHeading(rawFragment, beforeHtml, afterHtml) : rawFragment;
    const heading = ownHeading ? "" : `<h1>${escapeXml(title)}</h1>\n`;
    const before = !ownHeading && beforeHtml ? `${beforeHtml}\n` : "";
    const afterHeading = !ownHeading && afterHtml ? `${afterHtml}\n` : "";
    const afterBody = chapter.afterBodyHtml ? `\n${toXhtmlFragment(chapter.afterBodyHtml)}` : "";
    const body = `<section epub:type="chapter">\n${before}${heading}${afterHeading}${fragment}${afterBody}\n</section>`;
    const href = `chapter-${index + 1}.xhtml`;
    const file: ZipEntry = {
        name: `EPUB/${href}`,
        data: xhtmlPage({ title: `${book.title} - ${title}`, body, language, cssHref: "style.css" }),
    };
    return { file, title, href, headings: extractHeadings(fragment, title) };
};

export const buildReflowableEpub = async (options: ReflowableEpubOptions): Promise<Uint8Array> =>
{
    if(!options.title.trim()) { throw new Error("Reflowable EPUB needs a title"); }
    if(options.chapters.length === 0) { throw new Error("Reflowable EPUB needs at least one chapter"); }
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
        { name: "EPUB/style.css", data: options.css ?? DEFAULT_CSS },
    ];
    let coverId: string | undefined = undefined;

    if(options.coverImage)
    {
        const data = imageBytes(options.coverImage);
        const media = detectImageMedia(data);
        coverId = "cover-image";
        files.push({ name: `EPUB/images/cover.${media.ext}`, data });
        files.push({
            name: "EPUB/cover.xhtml",
            data: xhtmlPage({
                title: options.title,
                language,
                cssHref: "style.css",
                body: `<div class="cover"><img src="images/cover.${media.ext}" alt="${escapeXml(options.title)}"/></div>`,
            }),
        });
        manifest.push({ id: coverId, href: `images/cover.${media.ext}`, mediaType: media.mediaType, properties: "cover-image" });
        manifest.push({ id: "cover-page", href: "cover.xhtml", mediaType: "application/xhtml+xml" });
        spine.push({ idref: "cover-page" });
    }

    options.chapters.forEach((chapter, index) =>
    {
        const built = buildChapterFile(chapter, index, options, language);
        files.push(built.file);
        manifest.push({ id: `chapter-${index + 1}`, href: built.href, mediaType: "application/xhtml+xml" });
        spine.push({ idref: `chapter-${index + 1}` });
        if(options.includeToc === false) { return; }
        const children = built.headings.map((heading) => ({ ...heading, href: `${built.href}${heading.href}` }));
        navEntries.push({ href: built.href, label: built.title, children: children.length > 0 ? children : undefined });
    });

    const nav = navXhtml(options.title, language, navEntries);
    const ncx = tocNcx({ identifier, title: options.title, author: options.author, language, entries: navEntries });
    const opf = packageOpf({
        title: options.title,
        author: options.author,
        language,
        identifier,
        manifest,
        spine,
        coverId,
        metadata: options.metadata,
    });
    files.push({ name: "EPUB/nav.xhtml", data: nav });
    files.push({ name: "EPUB/toc.ncx", data: ncx });
    files.push({ name: "EPUB/package.opf", data: opf });
    return await buildEpubZip(files);
};
