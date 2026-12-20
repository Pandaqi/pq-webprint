import { buildFixedLayoutEpub, type FixedEpubPage, type FixedLayoutEpubOptions } from "./fixed";
import type { EpubImageInput } from "./reflowable";

export interface PagedEpubPageLike
{
    outerHTML: string;
}

export interface PagedEpubSource
{
    pages: PagedEpubPageLike[];
    width: number;
    height: number;
    stylesheet?: string;
}

export interface PagedEpubOptions
{
    title: string;
    author?: string;
    language?: string;
    identifier?: string;
    coverImage?: Uint8Array | EpubImageInput;
    metadata?: Record<string, string>;
    spread?: FixedLayoutEpubOptions["spread"];
    css?: string;
    pageLabels?: string[];
}

const PAGED_EPUB_CSS = `.webprint-fixed-page > .webprint-output { width: 100%; height: 100%; margin: 0; padding: 0; }
.webprint-fixed-page > .webprint-output > .webprint-page { margin: 0 !important; box-shadow: none !important; }
.webprint-fixed-page .webprint-paged-output { position: relative; overflow: hidden; }
`;

const pagedPageHtml = (page: PagedEpubPageLike, index: number, labels: string[] | undefined): FixedEpubPage =>
{
    return {
        html: `<div class="webprint-output webprint-paged-output">${page.outerHTML}</div>`,
        alt: labels?.[index] ?? `Page ${index + 1}`,
    };
};

export const buildPagedEpub = async (input: PagedEpubSource, options: PagedEpubOptions): Promise<Uint8Array> =>
{
    if(input.pages.length === 0) { throw new Error("Paged EPUB needs at least one page"); }
    const css = `${input.stylesheet ?? ""}\n${options.css ?? ""}\n${PAGED_EPUB_CSS}`;
    return await buildFixedLayoutEpub({
        title: options.title,
        author: options.author,
        language: options.language,
        identifier: options.identifier,
        pageWidth: input.width,
        pageHeight: input.height,
        pages: input.pages.map((page, index) => pagedPageHtml(page, index, options.pageLabels)),
        css,
        metadata: options.metadata,
        spread: options.spread,
        coverImage: options.coverImage,
    });
};
