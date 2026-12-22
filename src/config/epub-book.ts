import { buildFixedLayoutEpub, buildReflowableEpub } from "../epub";
import { DECORATION_CSS } from "./core/decorations";
import type { FixedLayoutEpubOptions, ReflowableEpubOptions } from "../epub";
import { interpolateTemplate, resolveReleaseDate } from "./core/merge";
import type { ResolvedBook } from "./core/types";

const resolveIdentifier = (book: ResolvedBook): string =>
{
    return book.config.outputs?.epub?.identifier ?? book.config.id ?? book.metadata.identifier ?? book.metadata.title;
};

const resolveMetadata = (book: ResolvedBook): Record<string, string> =>
{
    const meta = book.metadata;
    const extra: Record<string, string> = {};
    if(meta.description) { extra.description = meta.description; }
    if(meta.publisher) { extra.publisher = meta.publisher; }
    if(meta.rights) { extra.rights = meta.rights; }
    if(meta.keywords && meta.keywords.length > 0) { extra.subject = meta.keywords.join(", "); }
    if(meta.subtitle) { extra["title-subtitle"] = meta.subtitle; }
    if(meta.edition) { extra.edition = meta.edition; }
    extra.date = resolveReleaseDate(meta, book.config.publish);
    for(const [key, value] of Object.entries(book.config.outputs?.epub?.metadata ?? {}))
    {
        extra[key] = interpolateTemplate(value, meta, book.strings);
    }
    return extra;
};

const cssValue = (value: string | undefined): string => (value ?? "").trim();

const sharedStyleCss = (book: ResolvedBook): string =>
{
    const style = book.config.style ?? {};
    const rules: string[] = [];
    const body: string[] = [];
    if(style.fontFamily) { body.push(`font-family: ${cssValue(style.fontFamily)};`); }
    if(style.fontSize !== undefined) { body.push(`font-size: ${style.fontSize}pt;`); }
    if(style.lineHeight !== undefined) { body.push(`line-height: ${style.lineHeight};`); }
    if(style.colors?.text) { body.push(`color: ${cssValue(style.colors.text)};`); }
    if(style.colors?.background) { body.push(`background-color: ${cssValue(style.colors.background)};`); }
    if(body.length > 0) { rules.push(`body { ${body.join(" ")} }`); }
    if(style.paragraphSpacing !== undefined) { rules.push(`p { margin: 0 0 ${style.paragraphSpacing}pt; }`); }
    if(style.colors?.accent) { rules.push(`h1, h2, h3, a { color: ${cssValue(style.colors.accent)}; }`); }
    if(style.colors?.muted) { rules.push(`blockquote, figcaption { color: ${cssValue(style.colors.muted)}; }`); }
    return rules.join("\n");
};

const resolveCss = (book: ResolvedBook): string | undefined =>
{
    const hasDecorations = book.chapters.some((chapter) => !!chapter.epitaph || !!chapter.signoff);
    const parts = [sharedStyleCss(book), book.styleCss, book.epubCss, hasDecorations ? DECORATION_CSS : ""]
        .filter((part) => !!part && part.trim().length > 0);
    return parts.length > 0 ? parts.join("\n") : undefined;
};

const tocEnabled = (toc: boolean | { enabled?: boolean } | undefined, fallback: boolean | undefined): boolean =>
{
    if(typeof toc === "boolean") { return toc; }
    if(toc) { return toc.enabled !== false; }
    return fallback ?? true;
};

const sharedOptions = (book: ResolvedBook): ReflowableEpubOptions =>
{
    const epub = book.config.outputs?.epub ?? {};
    const features = book.config.features ?? {};
    const coverEnabled = features.cover !== false && epub.cover !== false;
    return {
        title: book.metadata.title,
        author: book.metadata.author,
        language: book.metadata.language ?? book.locale,
        identifier: resolveIdentifier(book),
        chapters: book.chapters.map((chapter) => ({
            title: chapter.title, html: chapter.html,
            beforeHeadingHtml: chapter.epitaph?.placement === "above" ? chapter.epitaph.markup : undefined,
            afterHeadingHtml: chapter.epitaph && chapter.epitaph.placement === "below" ? chapter.epitaph.markup : undefined,
            afterBodyHtml: chapter.signoff?.markup,
        })),
        css: resolveCss(book),
        metadata: resolveMetadata(book),
        coverImage: coverEnabled ? book.coverImage : undefined,
        includeToc: tocEnabled(epub.toc, features.toc),
    };
};

export const buildEpubBook = async (book: ResolvedBook): Promise<Uint8Array> =>
{
    const epub = book.config.outputs?.epub ?? {};
    const context = { config: book.config, metadata: book.metadata, strings: book.strings, locale: book.locale };
    const base = sharedOptions(book);
    if(epub.layout === "fixed")
    {
        const options: FixedLayoutEpubOptions = {
            title: base.title, author: base.author, language: base.language, identifier: base.identifier,
            pageWidth: epub.pageWidth ?? 1200, pageHeight: epub.pageHeight ?? 1600,
            pages: book.chapters.map((chapter) => ({ html: chapter.html, alt: chapter.title })),
            css: base.css, metadata: base.metadata, spread: epub.spread, coverImage: base.coverImage,
            includeToc: base.includeToc,
        };
        await book.hooks.beforeEpub?.(options, context);
        return await buildFixedLayoutEpub(options);
    }
    const options: ReflowableEpubOptions = { ...base };
    await book.hooks.beforeEpub?.(options, context);
    return await buildReflowableEpub(options);
};
