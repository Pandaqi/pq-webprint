import { formatNumber } from "../../shared/bytes";
import { measureStandardText, standardCharWidth, escapePdfLiteralString } from "./standard-fonts";
import { measureTrueTypeText, encodeTrueTypeText } from "../../shared/font/ttf";
import type { PdfFontHandle, PdfFontInput, StandardFontName } from "./font-types";

export type PdfColor = [number, number, number] | string;

export interface PdfTextOptions
{
    x?: number;
    y?: number;
    font?: PdfFontInput;
    size?: number;
    color?: PdfColor;
    align?: "left" | "center" | "right";
    lineHeight?: number;
    maxWidth?: number;
}

export interface PdfTextLine
{
    text: string;
    x: number;
    baseline: number;
    width: number;
}

export interface PdfTextResult
{
    width: number;
    height: number;
    lines: PdfTextLine[];
    font: PdfFontHandle;
    size: number;
}

export interface PdfTextOp
{
    type: "text";
    font: PdfFontHandle;
    size: number;
    color: PdfColor;
    lines: PdfTextLine[];
}

export const parsePdfColor = (color: PdfColor): [number, number, number] =>
{
    if(Array.isArray(color))
    {
        return [
            clampByte(color[0]), clampByte(color[1]), clampByte(color[2]),
        ];
    }
    const text = color.trim().replace(/^#/, "");
    if(/^[0-9a-f]{3}$/i.test(text))
    {
        return [
            parseInt(text[0] + text[0], 16), parseInt(text[1] + text[1], 16), parseInt(text[2] + text[2], 16),
        ];
    }
    if(/^[0-9a-f]{6}$/i.test(text))
    {
        return [
            parseInt(text.slice(0, 2), 16), parseInt(text.slice(2, 4), 16), parseInt(text.slice(4, 6), 16),
        ];
    }
    return [0, 0, 0];
};

const clampByte = (value: number): number =>
{
    if(!Number.isFinite(value)) { return 0; }
    return Math.max(0, Math.min(255, value));
};

export const pdfColorOperators = (color: PdfColor, stroke = false): string =>
{
    const rgb = parsePdfColor(color);
    const op = stroke ? "RG" : "rg";
    return `${formatNumber(rgb[0] / 255)} ${formatNumber(rgb[1] / 255)} ${formatNumber(rgb[2] / 255)} ${op}`;
};

export const fontMeasureWidth = (font: PdfFontHandle, text: string, size: number): number =>
{
    if(font.kind === "truetype" && font.trueType) { return measureTrueTypeText(font.trueType, text, size); }
    return measureStandardText((font.standardName ?? "Helvetica") as StandardFontName, text, size);
};

export const fontCharWidth = (font: PdfFontHandle, char: string, size: number): number =>
{
    const point = char.codePointAt(0) ?? 0x3f;
    if(font.kind === "truetype" && font.trueType)
    {
        const gid = font.trueType.glyphForCodePoint(point);
        return font.trueType.advanceOf(gid) * size / font.trueType.unitsPerEm;
    }
    return standardCharWidth((font.standardName ?? "Helvetica") as StandardFontName, point) * size / 1000;
};

export const measureLinesWidth = (font: PdfFontHandle, lines: string[], size: number): number =>
{
    let max = 0;
    for(const line of lines) { max = Math.max(max, fontMeasureWidth(font, line, size)); }
    return max;
};

const breakLongWord = (word: string, maxWidth: number, font: PdfFontHandle, size: number): string[] =>
{
    const parts: string[] = [];
    let current = "";
    for(const char of word)
    {
        const candidate = current + char;
        if(current && fontMeasureWidth(font, candidate, size) > maxWidth)
        {
            parts.push(current);
            current = char;
            continue;
        }
        current = candidate;
    }
    if(current) { parts.push(current); }
    return parts;
};

const wrapParagraph = (text: string, font: PdfFontHandle, size: number, maxWidth?: number): string[] =>
{
    const paragraph = text.replace(/[ \t]+/g, " ").trim();
    if(!paragraph) { return [""]; }
    if(maxWidth === undefined || maxWidth <= 0) { return [paragraph]; }
    const spaceWidth = fontMeasureWidth(font, " ", size);
    const lines: string[] = [];
    let current = "";
    for(const word of paragraph.split(" "))
    {
        const pieces = fontMeasureWidth(font, word, size) > maxWidth
            ? breakLongWord(word, maxWidth, font, size)
            : [word];
        for(const piece of pieces)
        {
            const candidate = current ? `${current} ${piece}` : piece;
            if(current && fontMeasureWidth(font, candidate, size) > maxWidth + 0.001)
            {
                lines.push(current);
                current = piece;
                continue;
            }
            if(!current && spaceWidth > 0 && piece === "") { continue; }
            current = candidate;
        }
    }
    if(current || lines.length === 0) { lines.push(current); }
    return lines;
};

export const wrapPdfText = (text: string, font: PdfFontHandle, size: number, maxWidth?: number): string[] =>
{
    const out: string[] = [];
    for(const paragraph of text.split(/\r?\n/))
    {
        out.push(...wrapParagraph(paragraph, font, size, maxWidth));
    }
    return out.length > 0 ? out : [""];
};

const alignLineX = (x: number, lineWidth: number, maxWidth: number | undefined, align: "left" | "center" | "right"): number =>
{
    if(align === "right") { return x + (maxWidth ?? 0) - lineWidth; }
    if(align === "center") { return x + ((maxWidth ?? 0) - lineWidth) / 2; }
    return x;
};

export const layoutPdfText = (
    text: string,
    font: PdfFontHandle,
    options: PdfTextOptions = {},
): PdfTextResult =>
{
    const size = options.size ?? 12;
    const x = options.x ?? 0;
    const y = options.y ?? 0;
    const lineHeight = options.lineHeight ?? size * 1.2;
    const align = options.align ?? "left";
    const wrapped = wrapPdfText(text, font, size, options.maxWidth);
    const lines: PdfTextLine[] = wrapped.map((line, index) =>
    {
        const width = fontMeasureWidth(font, line, size);
        return {
            text: line,
            x: alignLineX(x, width, options.maxWidth, align),
            baseline: y + size * 0.8 + index * lineHeight,
            width,
        };
    });
    return {
        width: lines.reduce((max, line) => Math.max(max, line.width), 0),
        height: lines.length * lineHeight,
        lines,
        font,
        size,
    };
};

export const textOp = (
    text: string,
    font: PdfFontHandle,
    options: PdfTextOptions = {},
): PdfTextOp =>
{
    const layout = layoutPdfText(text, font, options);
    return {
        type: "text",
        font,
        size: layout.size,
        color: options.color ?? [0, 0, 0],
        lines: layout.lines,
    };
};

export const encodeTextToken = (font: PdfFontHandle, text: string): string =>
{
    if(font.kind === "truetype" && font.trueType)
    {
        return encodeTrueTypeText(font.trueType, text, font.usedGlyphs);
    }
    return escapePdfLiteralString(text);
};

export const renderTextOp = (op: PdfTextOp, pageHeight: number, fontResource: string): string =>
{
    const color = pdfColorOperators(op.color);
    const commands = [
        "q",
        color,
        "BT",
        `/${fontResource} ${formatNumber(op.size)} Tf`,
    ];
    for(const line of op.lines)
    {
        const pdfY = pageHeight - line.baseline;
        commands.push(`1 0 0 1 ${formatNumber(line.x)} ${formatNumber(pdfY)} Tm ${encodeTextToken(op.font, line.text)} Tj`);
    }
    commands.push("ET", "Q");
    return commands.join("\n");
};

export const measurePdfText = (
    text: string,
    font: PdfFontHandle,
    options: PdfTextOptions = {},
): number =>
{
    const size = options.size ?? 12;
    if(options.maxWidth !== undefined && options.maxWidth > 0)
    {
        const lines = wrapPdfText(text, font, size, options.maxWidth);
        return lines.reduce((max, line) => Math.max(max, fontMeasureWidth(font, line, size)), 0);
    }
    return Math.max(...text.split(/\r?\n/).map((line) => fontMeasureWidth(font, line, size)), 0);
};
