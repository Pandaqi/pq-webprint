import type { ReaderOptions } from "../reader/types";
import { resolveBook } from "./content";
import { decorateChapterHtml } from "./core/decoration-html";
import { loadPrintConfig } from "./load";
import { buildEpubBook } from "./epub-book";
import { buildPdfBook } from "./pdf-book";
import type {
    BookBuildResult, BookOutputFormat, BookReaderOutput, BuildBookOptions, PrintConfig, ResolvedBook,
} from "./core/types";

export type * from "./core/types";
export { resolveBook } from "./content";
export { applyLocale, cloneValue, inferLocaleFromName, interpolateTemplate, mergePrintConfigs, mergeObjects, parsePrintConfig, resolveBookMetadata, resolveStrings } from "./core/merge";
export { normalizePrintConfig } from "./core/normalize";
export { validatePrintConfig } from "./core/validate";
export { loadPrintConfig, stringifyPrintConfig, type LoadPrintConfigOptions } from "./load";
export { parseChapterBlocks, parseDataUrl, parseInlineRuns } from "./pdf-blocks";
export { buildPdfBook } from "./pdf-book";
export { buildEpubBook } from "./epub-book";

const allFormats = (book: ResolvedBook): BookOutputFormat[] =>
{
    const outputs = book.config.outputs ?? {};
    const formats: BookOutputFormat[] = [];
    if(outputs.pdf?.enabled !== false) { formats.push("pdf"); }
    if(outputs.epub?.enabled !== false) { formats.push("epub"); }
    if(outputs.reader?.enabled !== false) { formats.push("reader"); }
    return formats;
};

const requestedFormats = (book: ResolvedBook, outputs: BuildBookOptions["outputs"]): BookOutputFormat[] =>
{
    if(!outputs || outputs === "all") { return allFormats(book); }
    return outputs;
};

const coverDataUrl = (bytes: Uint8Array | undefined): string | undefined =>
{
    if(!bytes || bytes.length === 0) { return undefined; }
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if(!isPng && !isJpeg) { return undefined; }
    let binary = "";
    for(let index = 0; index < bytes.length; index++) { binary += String.fromCharCode(bytes[index]); }
    return `data:${isPng ? "image/png" : "image/jpeg"};base64,${btoa(binary)}`;
};

export const buildReaderOutput = (book: ResolvedBook): BookReaderOutput =>
{
    const reader = book.config.outputs?.reader ?? {};
    const style = book.config.style ?? {};
    const features = book.config.features ?? {};
    const html = book.chapters.map((chapter) =>
    {
        const content = decorateChapterHtml(chapter.html, chapter.epitaph, chapter.signoff);
        return `<section class="webprint-chapter" data-chapter-id="${chapter.id}">\n${content}\n</section>`;
    }).join("\n");
    const options: Omit<ReaderOptions, "target" | "source"> = {
        title: book.metadata.title,
        author: book.metadata.author,
        theme: reader.theme,
        fontSize: reader.fontSize ?? style.fontSize,
        fontFamily: style.fontFamily,
        lineHeight: style.lineHeight,
        colors: style.colors,
        tocTitle: book.strings.tocTitle,
        controls: reader.controls,
        progress: reader.progress,
        mode: reader.mode,
        persistKey: reader.persistKey,
        height: reader.height,
        cover: features.cover === false || reader.enabled === false ? undefined : coverDataUrl(book.coverImage),
    };
    return {
        source: { html, title: book.metadata.title, author: book.metadata.author },
        options,
        coverImage: book.coverImage,
    };
};

export const buildBook = async (options: BuildBookOptions): Promise<BookBuildResult> =>
{
    const loadedConfig = typeof options.config === "string"
        ? await loadPrintConfig(options.config, { locale: options.locale, loadText: options.loadText })
        : options.config;
    const book = await resolveBook({
        config: loadedConfig as PrintConfig,
        locale: options.locale,
        files: options.files,
        loadText: options.loadText,
        loadBytes: options.loadBytes,
        hooks: options.hooks,
        loadHooksModule: options.loadHooksModule,
    });
    const formats = requestedFormats(book, options.outputs);
    const result: BookBuildResult = {
        config: book.config,
        locale: book.locale,
        metadata: book.metadata,
        chapters: book.chapters,
        coverImage: book.coverImage,
    };
    if(formats.includes("pdf")) { result.pdf = await buildPdfBook(book); }
    if(formats.includes("epub")) { result.epub = await buildEpubBook(book); }
    if(formats.includes("reader")) { result.reader = buildReaderOutput(book); }
    return result;
};
