import { parseLength } from "../shared/units";
import { PdfDocument, readJpegSize } from "../pdf";
import { pdfPagePreset } from "../pdf/features/presets";
import type { PdfColor, PdfImageHandle, PdfPage } from "../pdf";
import { parseDataUrl, parseChapterBlocks, type PdfBlock, type PdfInlineRun } from "./pdf-blocks";
import { renderDecoration } from "./pdf-decoration-render";
import type {
    BookHooks, PrintConfigHeaderFooter, PrintConfigPdf, ResolvedBook, ResolvedChapter, ResolvedDecoration,
} from "./core/types";

export interface PageBox { width: number; height: number; }
export interface Margins { top: number; right: number; bottom: number; left: number; }
export interface ContentBox { x: number; width: number; }
export interface OutlineInfo { title: string; pageIndex: number; y: number; level: number; }
export interface PageMeta { chapterTitle?: string; decorated: boolean; }

export interface PdfSettings
{
    doc: PdfDocument;
    book: ResolvedBook;
    page: PageBox;
    margin: Margins;
    bodySize: number;
    lineHeight: number;
    paragraphSpacing: number;
    headingScale: number;
    bodyFont: string;
    boldFont: string;
    italicFont: string;
    headingFont: string;
    headingBoldFont: string;
    align: "left" | "center" | "right";
    textColor: PdfColor;
    headingColor: PdfColor;
    mutedColor: PdfColor;
    header?: PrintConfigHeaderFooter;
    footer?: PrintConfigHeaderFooter;
    outline: boolean;
    chapterBreak: boolean;
    images: Map<string, PdfImageHandle | null>;
    meta: PageMeta[];
    hooks?: BookHooks;
}

export interface RenderState
{
    doc: PdfDocument;
    settings: PdfSettings;
    y: number;
    chapterTitle?: string;
    headings: OutlineInfo[];
}

interface InlineSegment { text: string; x: number; font: string; width: number; }
interface InlineLine { segments: InlineSegment[]; width: number; }
interface InlineToken { kind: "newline" | "space" | "word"; text: string; font: string; }
const HEADING_RATIOS = [1.8, 1.45, 1.2, 1.08, 1, 0.92];
const atPageTop = (state: RenderState): boolean => state.y <= state.settings.margin.top + 0.5;
const toPt = (value: string | number | undefined, fallback: number): number =>
{
    if(value === undefined) { return fallback; }
    if(typeof value === "number") { return value; }
    const trimmed = value.trim();
    if(/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) { return parseFloat(trimmed); }
    const parsed = parseLength(trimmed);
    return parsed === null ? fallback : parsed * 0.75;
};
const expandBoxTokens = (tokens: number[]): Margins =>
{
    if(tokens.length === 1) { return { top: tokens[0], right: tokens[0], bottom: tokens[0], left: tokens[0] }; }
    if(tokens.length === 2) { return { top: tokens[0], right: tokens[1], bottom: tokens[0], left: tokens[1] }; }
    if(tokens.length === 3) { return { top: tokens[0], right: tokens[1], bottom: tokens[2], left: tokens[1] }; }
    return { top: tokens[0], right: tokens[1], bottom: tokens[2], left: tokens[3] };
};
const resolveMargins = (pdf: PrintConfigPdf, pageHeight: number): Margins =>
{
    const fallback = 54;
    const raw = pdf.page?.margin;
    let margins: Margins = { top: fallback, right: fallback, bottom: fallback, left: fallback };
    if(typeof raw === "number") { margins = { top: raw, right: raw, bottom: raw, left: raw }; }
    if(typeof raw === "string")
    {
        const tokens = raw.trim().split(/\s+/).slice(0, 4).map((token) => toPt(token, fallback));
        margins = expandBoxTokens(tokens.length > 0 ? tokens : [fallback]);
    }
    const overrides = pdf.page?.margins;
    if(!overrides) { return margins; }
    return {
        top: toPt(overrides.top, Math.min(margins.top, pageHeight / 3)),
        right: toPt(overrides.right, margins.right),
        bottom: toPt(overrides.bottom, margins.bottom),
        left: toPt(overrides.left, margins.left),
    };
};
const unitFactor = (unit: "pt" | "mm" | "in" | "px"): number =>
{
    if(unit === "mm") { return 72 / 25.4; }
    if(unit === "in") { return 72; }
    if(unit === "px") { return 0.75; }
    return 1;
};
const resolvePageBox = (pdf: PrintConfigPdf): PageBox =>
{
    const page = pdf.page ?? {};
    let width: number;
    let height: number;
    if(page.width !== undefined && page.height !== undefined)
    {
        const factor = unitFactor(page.unit ?? "pt");
        width = page.width * factor;
        height = page.height * factor;
    }
    else
    {
        const preset = pdfPagePreset(page.preset ?? "a4", page.orientation ?? "portrait");
        width = preset.width;
        height = preset.height;
    }
    const wantsLandscape = page.orientation === "landscape" && width < height;
    const wantsPortrait = page.orientation === "portrait" && width > height;
    return wantsLandscape || wantsPortrait ? { width: height, height: width } : { width, height };
};
const seriesFont = (base: string, style: "Bold" | "Italic"): string =>
{
    const lower = base.toLowerCase();
    if(lower.startsWith("times")) { return style === "Bold" ? "Times-Bold" : "Times-Italic"; }
    if(lower.startsWith("courier")) { return style === "Bold" ? "Courier-Bold" : "Courier-Oblique"; }
    return style === "Bold" ? "Helvetica-Bold" : "Helvetica-Oblique";
};
const standardFromCss = (family: string | undefined): string =>
{
    const lower = (family ?? "").toLowerCase();
    if(/courier|mono|consol/.test(lower)) { return "Courier"; }
    if(/sans/.test(lower)) { return "Helvetica"; }
    if(/times|georgia|serif|garamond|palatino|book/.test(lower)) { return "Times-Roman"; }
    return "Helvetica";
};
const alignOf = (value: string | undefined): "left" | "center" | "right" =>
{
    if(value === "center" || value === "right") { return value; }
    return "left";
};
const listMarker = (ordered: boolean, depth: number, count: number): string =>
{
    if(ordered) { return `${count}.`; }
    return depth === 0 ? "\u2022" : "\u25e6";
};
const footerConfigOf = (book: ResolvedBook): PrintConfigHeaderFooter | undefined =>
{
    const pdf = book.config.outputs?.pdf ?? {};
    const footer: PrintConfigHeaderFooter = { ...(pdf.footer ?? {}) };
    const parts = [footer.left, footer.center, footer.right];
    const hasPageToken = parts.some((part) => typeof part === "string" && part.includes("{{page"));
    const isEmpty = !footer.left && !footer.center && !footer.right;
    if(pdf.pageNumbers !== false && !hasPageToken && isEmpty) { footer.right = "{{page}}"; }
    return footer;
};
export const resolvePdfSettings = (book: ResolvedBook): PdfSettings =>
{
    const pdf = book.config.outputs?.pdf ?? {};
    const typography = pdf.typography ?? {};
    const style = book.config.style ?? {};
    const page = resolvePageBox(pdf);
    const margin = resolveMargins(pdf, page.height);
    const bodyFont = typography.font ?? standardFromCss(style.fontFamily);
    const boldFont = typography.boldFont ?? seriesFont(bodyFont, "Bold");
    const italicFont = typography.italicFont ?? seriesFont(bodyFont, "Italic");
    const headingFont = typography.headingFont ?? boldFont;
    const headingBoldFont = typography.headingBoldFont ?? headingFont;
    const bodySize = typography.fontSize ?? style.fontSize ?? 12;
    const lineHeight = typography.lineHeight ?? style.lineHeight ?? 1.45;
    const paragraphSpacing = typography.paragraphSpacing ?? style.paragraphSpacing ?? bodySize * 0.7;
    const headingScale = typography.headingScale ?? 1;
    const textColor = typography.textColor ?? style.colors?.text ?? "#111111";
    const headingColor = typography.headingColor ?? style.colors?.accent ?? "#000000";
    const mutedColor = typography.mutedColor ?? style.colors?.muted ?? "#666666";
    const outline = pdf.outline !== false && book.config.features?.outline !== false;
    return {
        doc: new PdfDocument(), book, page, margin, bodySize, lineHeight, paragraphSpacing, headingScale,
        bodyFont, boldFont, italicFont, headingFont, headingBoldFont, align: alignOf(typography.align),
        textColor, headingColor, mutedColor, header: pdf.header, footer: footerConfigOf(book), outline,
        chapterBreak: pdf.chapterPageBreaks !== false, images: new Map(), meta: [], hooks: book.hooks,
    };
};
const newPage = (state: RenderState): PdfPage =>
{
    const page = state.doc.addPage({ width: state.settings.page.width, height: state.settings.page.height, unit: "pt" });
    state.settings.meta.push({ chapterTitle: state.chapterTitle, decorated: true });
    state.y = state.settings.margin.top;
    return page;
};
const ensureSpace = (state: RenderState, needed: number): void =>
{
    const bottom = state.settings.page.height - state.settings.margin.bottom;
    if(state.y + needed <= bottom || atPageTop(state)) { return; }
    newPage(state);
};
const measure = (settings: PdfSettings, text: string, font: string, size: number): number =>
{
    return settings.doc.measureText(text, { font, size });
};
export const pdfMeasure = measure;
export const abbreviateText = (settings: PdfSettings, text: string, font: string, size: number, maxWidth: number): string =>
{
    if(measure(settings, text, font, size) <= maxWidth) { return text; }
    let cut = text;
    while(cut.length > 1 && measure(settings, `${cut}\u2026`, font, size) > maxWidth) { cut = cut.slice(0, -1); }
    return `${cut}\u2026`;
};
const tokensOfRuns = (runs: PdfInlineRun[], fontFor: (run: PdfInlineRun) => string): InlineToken[] =>
{
    const tokens: InlineToken[] = [];
    for(const run of runs)
    {
        const font = fontFor(run);
        for(const text of run.text.match(/\n|[^\S\n]+|[^\s]+/g) ?? [])
        {
            if(text === "\n") { tokens.push({ kind: "newline", text, font }); continue; }
            if(/^\s+$/.test(text)) { tokens.push({ kind: "space", text, font }); continue; }
            tokens.push({ kind: "word", text, font });
        }
    }
    return tokens;
};
const splitLongWord = (settings: PdfSettings, word: string, font: string, size: number, maxWidth: number): string[] =>
{
    const pieces: string[] = [];
    let current = "";
    for(const char of word)
    {
        const candidate = current + char;
        if(current && measure(settings, candidate, font, size) > maxWidth) { pieces.push(current); current = char; continue; }
        current = candidate;
    }
    if(current) { pieces.push(current); }
    return pieces;
};
const expandTokens = (settings: PdfSettings, tokens: InlineToken[], size: number, maxWidth: number): InlineToken[] =>
{
    const expanded: InlineToken[] = [];
    for(const token of tokens)
    {
        if(token.kind !== "word" || measure(settings, token.text, token.font, size) <= maxWidth) { expanded.push(token); continue; }
        for(const piece of splitLongWord(settings, token.text, token.font, size, maxWidth))
        {
            expanded.push({ kind: "word", text: piece, font: token.font });
        }
    }
    return expanded;
};
const layoutInline = (
    settings: PdfSettings,
    runs: PdfInlineRun[],
    size: number,
    maxWidth: number,
    fontFor: (run: PdfInlineRun) => string,
): InlineLine[] =>
{
    const lines: InlineLine[] = [];
    let segments: InlineSegment[] = [];
    let lineWidth = 0;
    let pendingSpace: string | null = null;
    const flush = (): void => { lines.push({ segments, width: lineWidth }); segments = []; lineWidth = 0; pendingSpace = null; };
    const tokens = expandTokens(settings, tokensOfRuns(runs, fontFor), size, maxWidth);
    for(const token of tokens)
    {
        if(token.kind === "newline") { flush(); continue; }
        if(token.kind === "space") { pendingSpace = segments.length > 0 ? token.font : null; continue; }
        const spaceFont = pendingSpace ?? token.font;
        const spaceWidth = segments.length > 0 ? measure(settings, " ", spaceFont, size) : 0;
        const pieceWidth = measure(settings, token.text, token.font, size);
        if(segments.length > 0 && lineWidth + spaceWidth + pieceWidth > maxWidth + 0.01) { flush(); }
        const gap = segments.length > 0 && pendingSpace ? measure(settings, " ", spaceFont, size) : 0;
        if(gap > 0) { segments.push({ text: " ", x: lineWidth, font: spaceFont, width: gap }); lineWidth += gap; }
        segments.push({ text: token.text, x: lineWidth, font: token.font, width: pieceWidth });
        lineWidth += pieceWidth;
        pendingSpace = null;
    }
    if(segments.length > 0 || lines.length === 0) { lines.push({ segments, width: lineWidth }); }
    return lines;
};
const drawLine = (
    state: RenderState,
    line: InlineLine,
    x: number,
    width: number,
    size: number,
    color: PdfColor,
    align: "left" | "center" | "right",
): void =>
{
    let offset = 0;
    if(align === "center") { offset = (width - line.width) / 2; }
    if(align === "right") { offset = width - line.width; }
    const page = state.doc.pages[state.doc.pages.length - 1];
    for(const segment of line.segments)
    {
        page.drawText(segment.text, { x: x + offset + segment.x, y: state.y, font: segment.font, size, color });
    }
};
const drawLines = (
    state: RenderState,
    lines: InlineLine[],
    box: ContentBox,
    size: number,
    lineHeightFactor: number,
    color: PdfColor,
    align: "left" | "center" | "right",
    spacingAfter: number,
): void =>
{
    const lineHeight = size * lineHeightFactor;
    for(const line of lines)
    {
        ensureSpace(state, lineHeight);
        drawLine(state, line, box.x, box.width, size, color, align);
        state.y += lineHeight;
    }
    state.y += spacingAfter;
};
const bodyFontFor = (settings: PdfSettings) => (run: PdfInlineRun): string =>
{
    if(run.code) { return "Courier"; }
    if(run.bold) { return settings.boldFont; }
    if(run.italic) { return settings.italicFont; }
    return settings.bodyFont;
};
const renderParagraph = (state: RenderState, runs: PdfInlineRun[], box: ContentBox, italic = false): void =>
{
    const settings = state.settings;
    const base = bodyFontFor(settings);
    const fontFor = (run: PdfInlineRun): string => italic && !run.bold && !run.code ? settings.italicFont : base(run);
    const lines = layoutInline(settings, runs, settings.bodySize, box.width, fontFor);
    drawLines(state, lines, box, settings.bodySize, settings.lineHeight, settings.textColor, settings.align, settings.paragraphSpacing);
};
const renderHeading = (state: RenderState, block: { level: number; runs: PdfInlineRun[]; text: string }, box: ContentBox): void =>
{
    const settings = state.settings;
    const ratio = HEADING_RATIOS[Math.min(6, Math.max(1, block.level)) - 1];
    const size = settings.bodySize * ratio * settings.headingScale;
    const spacingBefore = atPageTop(state) ? 0 : size * 0.45;
    const fontFor = (run: PdfInlineRun): string => run.bold ? settings.headingBoldFont : settings.headingFont;
    const lines = layoutInline(settings, block.runs, size, box.width, fontFor);
    state.y += spacingBefore;
    ensureSpace(state, lines.length * size * 1.2 + settings.bodySize * 1.6);
    const pageIndex = state.doc.pages.length - 1;
    const topY = state.y;
    drawLines(state, lines, box, size, 1.2, settings.headingColor, settings.align, size * 0.4);
    if(block.level < 2 || block.level > 3) { return; }
    const landedSamePage = state.doc.pages.length - 1 === pageIndex;
    state.headings.push({
        title: block.text, level: block.level - 1,
        pageIndex: landedSamePage ? pageIndex : state.doc.pages.length - 1,
        y: landedSamePage ? topY : settings.margin.top,
    });
};
const renderList = (state: RenderState, block: { ordered: boolean; items: { runs: PdfInlineRun[]; depth: number }[] }, box: ContentBox): void =>
{
    const settings = state.settings;
    const counters: number[] = [];
    for(const item of block.items)
    {
        const depth = Math.min(item.depth, 3);
        counters.length = depth + 1;
        counters[depth] = (counters[depth] ?? 0) + 1;
        const marker = listMarker(block.ordered, depth, counters[depth]);
        const x = box.x + depth * 16;
        const markerWidth = 18;
        const itemBox = { x: x + markerWidth, width: Math.max(40, box.width - depth * 16 - markerWidth) };
        const lines = layoutInline(settings, item.runs, settings.bodySize, itemBox.width, bodyFontFor(settings));
        ensureSpace(state, settings.bodySize * settings.lineHeight);
        const markerLine: InlineLine = { segments: [{ text: marker, x: 0, font: settings.bodyFont, width: 0 }], width: 0 };
        drawLine(state, markerLine, x, markerWidth, settings.bodySize, settings.textColor, "left");
        drawLines(state, lines, itemBox, settings.bodySize, settings.lineHeight, settings.textColor, settings.align, settings.bodySize * 0.25);
    }
    state.y += settings.paragraphSpacing * 0.5;
};
const renderCode = (state: RenderState, text: string, box: ContentBox): void =>
{
    const settings = state.settings;
    const size = settings.bodySize * 0.88;
    const codeBox = { x: box.x + 10, width: Math.max(40, box.width - 20) };
    const lines = layoutInline(settings, [{ text, code: true }], size, codeBox.width, () => "Courier");
    drawLines(state, lines, codeBox, size, 1.4, settings.textColor, "left", settings.paragraphSpacing * 0.8);
};
const renderRule = (state: RenderState, box: ContentBox): void =>
{
    const settings = state.settings;
    ensureSpace(state, 20);
    const page = state.doc.pages[state.doc.pages.length - 1];
    page.setStrokeColor(settings.mutedColor).setLineWidth(0.6);
    page.moveTo(box.x, state.y + 6).lineTo(box.x + box.width, state.y + 6).stroke();
    state.y += 20;
};
const renderImage = (state: RenderState, block: { src: string; alt?: string }, box: ContentBox): void =>
{
    const settings = state.settings;
    const handle = settings.images.get(block.src);
    if(!handle) { return; }
    const maxHeight = settings.page.height - settings.margin.top - settings.margin.bottom;
    let width = Math.min(box.width, handle.width * 0.75);
    let height = width * handle.height / handle.width;
    if(height > maxHeight) { height = maxHeight; width = height * handle.width / handle.height; }
    if(state.y + height > settings.page.height - settings.margin.bottom && !atPageTop(state)) { newPage(state); }
    const page = state.doc.pages[state.doc.pages.length - 1];
    page.drawImage(handle, { x: box.x + (box.width - width) / 2, y: state.y, width, height });
    state.y += height + settings.bodySize * 0.6;
};
const renderBlocks = (state: RenderState, blocks: PdfBlock[], box: ContentBox, depth = 0): void =>
{
    for(const block of blocks)
    {
        if(block.type === "heading") { renderHeading(state, block, box); continue; }
        if(block.type === "paragraph") { renderParagraph(state, block.runs, box, depth > 0); continue; }
        if(block.type === "list") { renderList(state, block, box); continue; }
        if(block.type === "code") { renderCode(state, block.text, box); continue; }
        if(block.type === "rule") { renderRule(state, box); continue; }
        if(block.type === "image") { renderImage(state, block, box); continue; }
        if(block.type === "decoration") { renderDecoration(state, block.decoration, box, (innerState, html, htmlBox) => renderBlocks(innerState, parseChapterBlocks(html), htmlBox)); continue; }
        if(block.type === "quote") { renderBlocks(state, block.blocks, { x: box.x + 16, width: Math.max(40, box.width - 16) }, depth + 1); }
    }
};
const chapterBlocks = (chapter: ResolvedChapter): PdfBlock[] =>
{
    const blocks = parseChapterBlocks(chapter.html);
    const first = blocks[0];
    const heading: PdfBlock[] = [];
    if(first && first.type === "heading") { heading.push(first); }
    else if(chapter.heading) { heading.push({ type: "heading", level: 1, runs: [{ text: chapter.title }], text: chapter.title }); }
    const body = first && first.type === "heading" ? blocks.slice(1) : blocks;
    const epitaph = decorationBlocks(chapter.epitaph);
    const signoff = decorationBlocks(chapter.signoff);
    if(chapter.epitaph?.placement === "above") { return [...epitaph, ...heading, ...body, ...signoff]; }
    return [...heading, ...epitaph, ...body, ...signoff];
};
const decorationBlocks = (decoration?: ResolvedDecoration): PdfBlock[] => decoration ? [{ type: "decoration", decoration }] : [];
export const embedImageBytes = async (doc: PdfDocument, bytes: Uint8Array): Promise<PdfImageHandle | null> =>
{
    const isPng = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if(isPng) { return await doc.addPngAsync(bytes); }
    const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if(!isJpeg) { return null; }
    const size = readJpegSize(bytes);
    return doc.addImage({ width: size.width, height: size.height, format: "jpeg", data: bytes });
};
const embedImage = async (doc: PdfDocument, src: string): Promise<PdfImageHandle | null> =>
{
    const parsed = parseDataUrl(src);
    if(!parsed) { return null; }
    return await embedImageBytes(doc, parsed.bytes);
};
const collectImageSources = (blocks: PdfBlock[], out: Set<string>): void =>
{
    for(const block of blocks)
    {
        if(block.type === "image") { out.add(block.src); }
        if(block.type === "decoration" && block.decoration.image) { out.add(block.decoration.image); }
        if(block.type === "decoration" && block.decoration.html) { collectImageSources(parseChapterBlocks(block.decoration.html), out); }
        if(block.type === "quote") { collectImageSources(block.blocks, out); }
    }
};
export const embedBookImages = async (doc: PdfDocument, chapters: ResolvedChapter[]): Promise<Map<string, PdfImageHandle | null>> =>
{
    const sources = new Set<string>();
    for(const chapter of chapters) { collectImageSources(chapterBlocks(chapter), sources); }
    const images = new Map<string, PdfImageHandle | null>();
    for(const src of sources)
    {
        try { images.set(src, await embedImage(doc, src)); }
        catch { images.set(src, null); }
    }
    return images;
};
export const renderChapters = async (
    doc: PdfDocument,
    settings: PdfSettings,
    chapters: ResolvedChapter[],
): Promise<{ state: RenderState; starts: number[] }> =>
{
    const margin = settings.margin;
    const state: RenderState = { doc, settings, y: margin.top, headings: [] };
    const starts: number[] = [];
    const box: ContentBox = { x: margin.left, width: settings.page.width - margin.left - margin.right };
    for(let index = 0; index < chapters.length; index++)
    {
        const chapter = chapters[index];
        state.chapterTitle = chapter.title;
        if(index === 0 || settings.chapterBreak || doc.pages.length === 0) { newPage(state); }
        else { state.y += settings.paragraphSpacing * 2; }
        starts.push(doc.pages.length - 1);
        renderBlocks(state, chapterBlocks(chapter), box);
    }
    return { state, starts };
};
