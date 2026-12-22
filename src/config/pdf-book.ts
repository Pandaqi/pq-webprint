import { PdfDocument, type PdfPage } from "../pdf";
import { interpolateTemplate, resolveReleaseDate } from "./core/merge";
import {
    abbreviateText, embedBookImages, embedImageBytes, pdfMeasure, renderChapters, resolvePdfSettings,
    type PdfSettings,
} from "./pdf-flow";
import type { BookHooks, PdfPageHookInfo, ResolvedBook, ResolvedChapter } from "./core/types";

const tocCapacity = (settings: PdfSettings, first: boolean): number =>
{
    const height = settings.page.height - settings.margin.top - settings.margin.bottom;
    const titleHeight = first ? settings.bodySize * 1.7 * 1.5 + settings.bodySize * 1.2 : 0;
    return Math.max(1, Math.floor((height - titleHeight) / (settings.bodySize * 1.85)));
};

export const planTocPages = (settings: PdfSettings, entries: number): number =>
{
    if(entries <= 0) { return 0; }
    const firstCap = tocCapacity(settings, true);
    if(entries <= firstCap) { return 1; }
    return 1 + Math.ceil((entries - firstCap) / tocCapacity(settings, false));
};

const drawTocTitle = (page: PdfPage, settings: PdfSettings, title: string, y: number): void =>
{
    page.drawText(title, { x: settings.margin.left, y, font: settings.headingFont, size: settings.bodySize * 1.7, color: settings.headingColor });
};

const drawTocRow = (
    page: PdfPage,
    settings: PdfSettings,
    entry: ResolvedChapter,
    startPage: number,
    y: number,
    rowHeight: number,
): void =>
{
    const width = settings.page.width - settings.margin.left - settings.margin.right;
    const pageNumber = String(startPage + 1);
    const numberWidth = pdfMeasure(settings, pageNumber, settings.bodyFont, settings.bodySize);
    const label = abbreviateText(settings, entry.title, settings.bodyFont, settings.bodySize, Math.max(40, width - numberWidth - 28));
    const labelWidth = pdfMeasure(settings, label, settings.bodyFont, settings.bodySize);
    page.drawText(label, { x: settings.margin.left, y, font: settings.bodyFont, size: settings.bodySize, color: settings.textColor });
    page.drawText(pageNumber, { x: settings.margin.left + width, y, font: settings.bodyFont, size: settings.bodySize, color: settings.textColor, align: "right" });
    const dotWidth = pdfMeasure(settings, ". ", settings.bodyFont, settings.bodySize);
    const dotCount = Math.max(0, Math.floor((width - labelWidth - numberWidth - 12) / dotWidth));
    if(dotCount > 0)
    {
        const dots = new Array(dotCount + 1).join(". ").trimEnd();
        page.drawText(dots, { x: settings.margin.left + labelWidth + 6, y, font: settings.bodyFont, size: settings.bodySize, color: settings.mutedColor });
    }
    page.addLinkAnnotation({ x: settings.margin.left, y, width, height: rowHeight, target: { pageIndex: startPage } });
};

const drawTocPages = (
    doc: PdfDocument,
    settings: PdfSettings,
    entries: ResolvedChapter[],
    starts: number[],
): void =>
{
    const book = settings.book;
    const margin = settings.margin;
    const rowHeight = settings.bodySize * 1.85;
    const title = interpolateTemplate(book.strings.tocTitle ?? "Contents", book.metadata, book.strings);
    let index = 0;
    let pageIndex = 0;
    while(index < entries.length)
    {
        const first = pageIndex === 0;
        const page = doc.addPage({ width: settings.page.width, height: settings.page.height, unit: "pt" });
        settings.meta.push({ decorated: true, chapterTitle: title });
        let y = margin.top;
        if(first)
        {
            drawTocTitle(page, settings, title, y);
            y += settings.bodySize * 1.7 * 1.5 + settings.bodySize * 1.2;
        }
        let capacity = tocCapacity(settings, first);
        while(index < entries.length && capacity > 0)
        {
            drawTocRow(page, settings, entries[index], starts[index], y, rowHeight);
            y += rowHeight;
            capacity--;
            index++;
        }
        pageIndex++;
    }
};

const addCover = async (doc: PdfDocument, settings: PdfSettings, bytes: Uint8Array): Promise<number> =>
{
    let handle = null;
    try { handle = await embedImageBytes(doc, bytes); }
    catch { handle = null; }
    if(!handle) { return 0; }
    const page = doc.addPage({ width: settings.page.width, height: settings.page.height, unit: "pt" });
    page.drawImage(handle, { x: 0, y: 0, width: settings.page.width, height: settings.page.height, fit: "contain" });
    settings.meta.push({ decorated: false });
    return 1;
};

const positionAlign = (position: "left" | "center" | "right"): "left" | "center" | "right" =>
{
    if(position === "center" || position === "right") { return position; }
    return "left";
};

const headerFooterPart = (
    page: PdfPage,
    text: string,
    position: "left" | "center" | "right",
    settings: PdfSettings,
    x: number,
    y: number,
): void =>
{
    const trimmed = text.trim();
    if(!trimmed) { return; }
    const align = positionAlign(position);
    const drawX = position === "center" ? settings.page.width / 2 : x;
    page.drawText(trimmed, { x: drawX, y, font: settings.bodyFont, size: settings.bodySize * 0.78, color: settings.mutedColor, align });
};

const drawChrome = (book: ResolvedBook, settings: PdfSettings): void =>
{
    const total = settings.doc.pages.length;
    const headerSize = settings.bodySize * 0.78;
    const headerY = Math.max(12, settings.margin.top * 0.42 - headerSize * 0.4);
    const footerY = settings.page.height - Math.max(18, settings.margin.bottom * 0.62);
    const extend = (value: string | undefined, pageIndex: number, chapterTitle: string | undefined): string => interpolateTemplate(
        value ?? "", book.metadata, book.strings, { page: String(pageIndex + 1), pages: String(total), chapter: chapterTitle ?? "" },
    );
    settings.doc.pages.forEach((page, pageIndex) =>
    {
        const meta = settings.meta[pageIndex];
        if(!meta || !meta.decorated) { return; }
        for(const position of ["left", "center", "right"] as const)
        {
            const x = position === "left" ? settings.margin.left : settings.page.width - settings.margin.right;
            headerFooterPart(page, extend(settings.header?.[position], pageIndex, meta.chapterTitle), position, settings, x, headerY);
            headerFooterPart(page, extend(settings.footer?.[position], pageIndex, meta.chapterTitle), position, settings, x, footerY);
        }
    });
};

const runPageHooks = (book: ResolvedBook, settings: PdfSettings, hooks: BookHooks | undefined): void =>
{
    if(!hooks?.afterPdfPage) { return; }
    const context = { config: book.config, metadata: book.metadata, strings: book.strings, locale: book.locale };
    const count = settings.doc.pages.length;
    for(let pageIndex = 0; pageIndex < count; pageIndex++)
    {
        const info: PdfPageHookInfo = {
            doc: settings.doc, page: settings.doc.pages[pageIndex], pageIndex, pageNumber: pageIndex + 1,
            chapterTitle: settings.meta[pageIndex]?.chapterTitle,
        };
        hooks.afterPdfPage(info, context);
    }
};

const setupMetadata = (doc: PdfDocument, book: ResolvedBook): void =>
{
    const meta = book.metadata;
    doc.metadata.title = meta.title;
    doc.metadata.author = meta.author;
    doc.metadata.subject = meta.description;
    doc.metadata.keywords = meta.keywords?.join(", ");
    doc.metadata.creator = "pq-webprint";
    doc.metadata.creationDate = resolveReleaseDate(meta, book.config.publish);
    const encryption = book.config.outputs?.pdf?.encryption;
    if(encryption) { doc.setEncryption(encryption); }
};

export const buildPdfBook = async (book: ResolvedBook): Promise<Uint8Array> =>
{
    const pdf = book.config.outputs?.pdf ?? {};
    const settings = resolvePdfSettings(book);
    const doc = settings.doc;
    setupMetadata(doc, book);

    const features = book.config.features ?? {};
    const coverEnabled = pdf.cover !== false && features.cover !== false && !!book.coverImage;
    const frontPages = coverEnabled && book.coverImage ? await addCover(doc, settings, book.coverImage) : 0;

    const tocSetting = pdf.toc;
    const tocEnabled = typeof tocSetting === "boolean" ? tocSetting : features.toc !== false;
    const entries = book.chapters;
    const drySettings = resolvePdfSettings(book);
    drySettings.images = await embedBookImages(drySettings.doc, entries);
    const dry = await renderChapters(drySettings.doc, drySettings, entries);
    const tocPageCount = tocEnabled ? planTocPages(settings, entries.length) : 0;
    const predictedStarts = dry.starts.map((start) => frontPages + tocPageCount + start);
    if(tocPageCount > 0) { drawTocPages(doc, settings, entries, predictedStarts); }

    settings.images = await embedBookImages(doc, entries);
    const rendered = await renderChapters(doc, settings, entries);
    drawChrome(book, settings);

    const outlineEnabled = settings.outline;
    if(outlineEnabled)
    {
        entries.forEach((chapter, index) =>
        {
            doc.addOutline({ title: chapter.title, pageIndex: rendered.starts[index], y: settings.margin.top, level: 0 });
            const nextStart = index + 1 < rendered.starts.length ? rendered.starts[index + 1] : documentPageCount(doc);
            const headingItems = rendered.state.headings.filter((heading) => heading.pageIndex >= rendered.starts[index] && heading.pageIndex < nextStart);
            for(const heading of headingItems)
            {
                doc.addOutline({ title: heading.title, pageIndex: heading.pageIndex, y: heading.y, level: Math.max(1, heading.level) });
            }
        });
    }
    runPageHooks(book, settings, book.hooks);
    return doc.toBytes();
};

const documentPageCount = (doc: PdfDocument): number => doc.pages.length;
