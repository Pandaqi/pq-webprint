import { parseLength } from "../shared/units";
import type { PdfColor, PdfImageHandle } from "../pdf";
import type { ContentBox, PdfSettings, RenderState } from "./pdf-flow";
import type { ResolvedDecoration } from "./core/types";

type StyleValue = string | number | boolean | undefined;

interface DecorationTextLine
{
    segments: { text: string; x: number; width: number }[];
    width: number;
}

interface DecorationTextLayout
{
    font: string;
    size: number;
    lineHeight: number;
    color: PdfColor;
    lines: DecorationTextLine[];
    width: number;
    height: number;
}

const styleRaw = (decoration: ResolvedDecoration, key: string): StyleValue =>
{
    return Reflect.get(decoration.style, key) as StyleValue;
};

const styleText = (decoration: ResolvedDecoration, key: string): string | undefined =>
{
    const raw = styleRaw(decoration, key);
    if(typeof raw === "string") { return raw.trim(); }
    if(typeof raw === "number") { return String(raw); }
    return undefined;
};

const toPoints = (value: string, fallback: number): number =>
{
    const parsed = parseLength(value);
    return parsed === null ? fallback : parsed * 0.75;
};

const lengthValue = (raw: StyleValue, base: number, fallback: number, relative: number): number =>
{
    if(raw === undefined || typeof raw === "boolean") { return fallback; }
    if(typeof raw === "number") { return raw; }
    const text = raw.trim();
    if(!text) { return fallback; }
    if(/^[+-]?(?:\d+\.?\d*|\.\d+)\s*(?:em|rem)$/i.test(text)) { return parseFloat(text) * base; }
    if(text.endsWith("%")) { return parseFloat(text) / 100 * relative; }
    return toPoints(text, fallback);
};

const ratioValue = (raw: StyleValue, fallback: number): number =>
{
    if(typeof raw === "number" && Number.isFinite(raw)) { return raw; }
    const text = typeof raw === "string" ? raw.trim() : "";
    if(!text) { return fallback; }
    const parsed = parseFloat(text);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const standardFont = (family: string | undefined, fallback: string): string =>
{
    const lower = (family ?? "").toLowerCase();
    if(!lower) { return fallback; }
    if(/courier|mono|consol/.test(lower)) { return "Courier"; }
    if(/sans/.test(lower)) { return "Helvetica"; }
    if(/times|georgia|serif|garamond|palatino|book/.test(lower)) { return "Times-Roman"; }
    return fallback;
};

const textColor = (decoration: ResolvedDecoration, settings: PdfSettings): PdfColor =>
{
    return styleText(decoration, "textColor") ?? styleText(decoration, "color") ?? settings.textColor;
};

const textSize = (decoration: ResolvedDecoration, settings: PdfSettings): number =>
{
    const raw = styleRaw(decoration, "textFontSize") ?? styleRaw(decoration, "fontSize");
    return Math.max(4, lengthValue(raw, settings.bodySize, settings.bodySize, settings.bodySize));
};

const textLineHeight = (decoration: ResolvedDecoration, size: number): number =>
{
    const factor = ratioValue(styleRaw(decoration, "textLineHeight") ?? styleRaw(decoration, "lineHeight"), 1.25);
    return Math.max(4, size * factor);
};

const textAlign = (decoration: ResolvedDecoration): "left" | "center" | "right" =>
{
    const value = styleText(decoration, "textAlign");
    if(value === "left" || value === "right") { return value; }
    return "center";
};

const textFont = (decoration: ResolvedDecoration, settings: PdfSettings): string =>
{
    const family = styleText(decoration, "textFontFamily") ?? styleText(decoration, "fontFamily");
    return standardFont(family, settings.bodyFont);
};

const layoutText = (
    settings: PdfSettings,
    text: string,
    font: string,
    size: number,
    maxWidth: number,
): DecorationTextLine[] =>
{
    const lines: DecorationTextLine[] = [];
    let segments: { text: string; x: number; width: number }[] = [];
    let lineWidth = 0;
    const flush = (): void => { lines.push({ segments, width: lineWidth }); segments = []; lineWidth = 0; };
    for(const rawLine of text.split("\n"))
    {
        const tokens = rawLine.match(/\S+|\s+/g) ?? [];
        for(const token of tokens)
        {
            const pieceWidth = settings.doc.measureText(token, { font, size });
            if(/^\s+$/.test(token) && segments.length > 0) { segments.push({ text: token, x: lineWidth, width: pieceWidth }); lineWidth += pieceWidth; continue; }
            if(/^\s+$/.test(token)) { continue; }
            if(segments.length > 0 && lineWidth + pieceWidth > maxWidth + 0.01 && !/^\s+$/.test(segments[segments.length - 1].text))
            {
                flush();
            }
            if(segments.length === 0)
            {
                segments.push({ text: token, x: 0, width: pieceWidth });
                lineWidth = pieceWidth;
                continue;
            }
            const previous = segments[segments.length - 1];
            if(/^\s+$/.test(previous.text))
            {
                segments.push({ text: token, x: lineWidth, width: pieceWidth });
                lineWidth += pieceWidth;
                continue;
            }
            const spaceWidth = settings.doc.measureText(" ", { font, size });
            segments.push({ text: " ", x: lineWidth, width: spaceWidth });
            segments.push({ text: token, x: lineWidth + spaceWidth, width: pieceWidth });
            lineWidth += spaceWidth + pieceWidth;
        }
        flush();
    }
    return lines.length > 0 ? lines : [{ segments: [], width: 0 }];
};

const buildTextLayout = (
    decoration: ResolvedDecoration,
    settings: PdfSettings,
    maxWidth: number,
): DecorationTextLayout =>
{
    const font = textFont(decoration, settings);
    const size = textSize(decoration, settings);
    const lineHeight = textLineHeight(decoration, size);
    const lines = layoutText(settings, decoration.text, font, size, Math.max(20, maxWidth));
    const width = lines.reduce((widest, line) => Math.max(widest, line.width), 0);
    return { font, size, lineHeight, color: textColor(decoration, settings), lines, width, height: lines.length * lineHeight };
};

const ensureSpace = (state: RenderState, needed: number): void =>
{
    const settings = state.settings;
    const bottom = settings.page.height - settings.margin.bottom;
    if(state.y + needed <= bottom || state.y <= settings.margin.top + 0.5) { return; }
    state.doc.addPage({ width: settings.page.width, height: settings.page.height, unit: "pt" });
    settings.meta.push({ chapterTitle: state.chapterTitle, decorated: true });
    state.y = settings.margin.top;
};

const drawTextLayout = (
    state: RenderState,
    layout: DecorationTextLayout,
    box: ContentBox,
    topY: number,
    align: "left" | "center" | "right",
): void =>
{
    const page = state.doc.pages[state.doc.pages.length - 1];
    let y = topY;
    for(const line of layout.lines)
    {
        let offset = 0;
        if(align === "center") { offset = (box.width - line.width) / 2; }
        if(align === "right") { offset = box.width - line.width; }
        for(const segment of line.segments)
        {
            page.drawText(segment.text, { x: box.x + offset + segment.x, y, font: layout.font, size: layout.size, color: layout.color });
        }
        y += layout.lineHeight;
    }
};

const innerBox = (decoration: ResolvedDecoration, settings: PdfSettings, box: ContentBox): ContentBox =>
{
    const raw = styleRaw(decoration, "maxWidth") ?? styleRaw(decoration, "width");
    const width = Math.min(box.width, Math.max(20, lengthValue(raw, settings.bodySize, box.width, box.width)));
    return { x: box.x + (box.width - width) / 2, width };
};

interface ImageMetrics
{
    handle: PdfImageHandle;
    width: number;
    height: number;
}

const imageMetrics = (
    decoration: ResolvedDecoration,
    settings: PdfSettings,
    box: ContentBox,
): ImageMetrics | null =>
{
    if(!decoration.image) { return null; }
    const handle = settings.images.get(decoration.image) ?? null;
    if(!handle) { return null; }
    const maxHeight = settings.page.height - settings.margin.top - settings.margin.bottom;
    const rawMax = styleRaw(decoration, "imageMaxWidth");
    const maxWidth = Math.max(1, Math.min(box.width, lengthValue(rawMax, settings.bodySize, box.width, box.width)));
    const rawWidth = styleRaw(decoration, "imageWidth");
    let width = rawWidth === undefined ? handle.width * 0.75 : lengthValue(rawWidth, settings.bodySize, maxWidth, box.width);
    width = Math.max(1, Math.min(width, maxWidth, box.width));
    let height = width * handle.height / handle.width;
    const rawHeight = styleRaw(decoration, "imageHeight");
    if(rawHeight !== undefined)
    {
        height = Math.max(1, Math.min(maxHeight, lengthValue(rawHeight, settings.bodySize, height, settings.page.height)));
        width = rawWidth === undefined ? height * handle.width / handle.height : width;
    }
    return { handle, width, height };
};

const drawImage = (state: RenderState, image: ImageMetrics, box: ContentBox, y: number): void =>
{
    const pages = state.doc.pages;
    const page = pages[pages.length - 1];
    page.drawImage(image.handle, { x: box.x + (box.width - image.width) / 2, y, width: image.width, height: image.height });
};

const renderInline = (
    state: RenderState,
    decoration: ResolvedDecoration,
    box: ContentBox,
    image: ImageMetrics,
    settings: PdfSettings,
): void =>
{
    const gap = lengthValue(styleRaw(decoration, "gap"), settings.bodySize, settings.bodySize * 0.5, box.width);
    const available = Math.max(40, box.width - image.width - gap);
    const layout = buildTextLayout(decoration, settings, available);
    const totalWidth = image.width + gap + layout.width;
    const rowHeight = Math.max(image.height, layout.height);
    ensureSpace(state, rowHeight);
    const startX = box.x + (box.width - totalWidth) / 2;
    const topY = state.y;
    const imageY = topY + (rowHeight - image.height) / 2;
    const pages = state.doc.pages;
    pages[pages.length - 1].drawImage(image.handle, { x: startX, y: imageY, width: image.width, height: image.height });
    const textBox: ContentBox = { x: startX + image.width + gap, width: Math.max(1, layout.width) };
    drawTextLayout(state, layout, textBox, topY + (rowHeight - layout.height) / 2, "left");
    state.y = topY + rowHeight;
};

const renderStack = (
    state: RenderState,
    decoration: ResolvedDecoration,
    box: ContentBox,
    image: ImageMetrics | null,
    settings: PdfSettings,
): void =>
{
    const hasText = decoration.text.length > 0;
    if(image)
    {
        ensureSpace(state, image.height);
        drawImage(state, image, box, state.y);
        state.y += image.height;
    }
    if(image && hasText)
    {
        const gap = lengthValue(styleRaw(decoration, "gap"), settings.bodySize, settings.bodySize * 0.25, box.width);
        state.y += gap;
    }
    if(!hasText) { return; }
    const layout = buildTextLayout(decoration, settings, box.width);
    ensureSpace(state, layout.height);
    drawTextLayout(state, layout, box, state.y, textAlign(decoration));
    state.y += layout.height;
};

const defaultMargins = (decoration: ResolvedDecoration, settings: PdfSettings): { top: number; bottom: number } =>
{
    if(decoration.kind === "signoff") { return { top: settings.bodySize * 1.4, bottom: settings.bodySize * 0.5 }; }
    if(decoration.placement === "above") { return { top: settings.bodySize * 1.8, bottom: settings.bodySize * 0.25 }; }
    return { top: settings.bodySize * 0.35, bottom: settings.bodySize * 1.5 };
};

export const renderDecoration = (
    state: RenderState,
    decoration: ResolvedDecoration,
    box: ContentBox,
    renderHtml: (state: RenderState, html: string, box: ContentBox) => void,
): void =>
{
    const settings = state.settings;
    const defaults = defaultMargins(decoration, settings);
    const marginTop = lengthValue(styleRaw(decoration, "marginTop"), settings.bodySize, defaults.top, settings.page.height);
    const marginBottom = lengthValue(styleRaw(decoration, "marginBottom"), settings.bodySize, defaults.bottom, settings.page.height);
    state.y += marginTop;
    const contentBox = innerBox(decoration, settings, box);
    if(decoration.html)
    {
        renderHtml(state, decoration.html, contentBox);
        state.y += marginBottom;
        return;
    }
    const image = imageMetrics(decoration, settings, contentBox);
    if(decoration.layout === "inline" && image && decoration.text)
    {
        renderInline(state, decoration, contentBox, image, settings);
        state.y += marginBottom;
        return;
    }
    renderStack(state, decoration, contentBox, image, settings);
    state.y += marginBottom;
};
