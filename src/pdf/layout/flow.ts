import { PdfDocument, PdfPage } from "../core/document";
import type { PdfFontHandle } from "../draw/font-types";
import { wrapPdfText, fontMeasureWidth, type PdfColor } from "../draw/text";
import { encodeWinAnsi } from "../draw/standard-fonts";
import type { LayoutDocument, LayoutPageSize } from "./types";

const POINTS_PER_MM = 72 / 25.4;
const NAMED_SIZES = { a4: [595.28, 841.89], a5: [419.53, 595.28], letter: [612, 792] };
const FOOTER_SIZE = 8;
const FOOTER_SPACE = 18;

export interface TextStyle
{
    size: number;
    bold?: boolean;
    color?: PdfColor;
}

export const pointsOfSize = (size: LayoutPageSize): [number, number] =>
{
    const [width, height] = typeof size === "string" ? NAMED_SIZES[size] ?? [0, 0] : [size.widthMm * POINTS_PER_MM, size.heightMm * POINTS_PER_MM];
    if(!(width > 0) || !(height > 0) || width > 14400 || height > 14400) { throw new Error("Invalid document page size"); }
    return [width, height];
};

export class Flow
{
    readonly document: PdfDocument;
    readonly margin: number;
    readonly accent: PdfColor;
    readonly missing = new Set<string>();
    private readonly regular: PdfFontHandle;
    private readonly strong: PdfFontHandle;
    private size: [number, number];
    page: PdfPage;
    y = 0;
    used = false;

    constructor(spec: LayoutDocument)
    {
        this.document = new PdfDocument({ title: spec.title, author: spec.author, subject: spec.subject, producer: spec.producer });
        this.margin = Math.max(0, spec.marginMm) * POINTS_PER_MM;
        this.accent = spec.accentColour ?? "#000000";
        const sans = (spec.fonts ?? []).filter((font) => font.role === "sans");
        const custom = (bold: boolean): PdfFontHandle | null =>
        {
            const file = sans.find((font) => font.bold === bold);
            return file ? this.document.addFont(file.bytes) : null;
        };
        this.regular = custom(false) ?? this.document.resolveFont("Helvetica");
        this.strong = custom(true) ?? (sans.length > 0 ? this.regular : this.document.resolveFont("Helvetica-Bold"));
        this.size = pointsOfSize(spec.pageSize);
        this.page = this.document.addPage({ width: this.size[0], height: this.size[1] });
        this.y = this.margin;
    }

    get width(): number { return this.page.width - this.margin * 2; }
    get bottom(): number { return this.page.height - this.margin - FOOTER_SPACE; }
    get room(): number { return this.bottom - this.y; }

    startPage(size?: [number, number]): void
    {
        this.size = size ?? this.size;
        if(!this.used)
        {
            this.document.pages.pop();
        }
        this.page = this.document.addPage({ width: this.size[0], height: this.size[1] });
        this.y = this.margin;
        this.used = false;
    }

    freshPage(): void
    {
        if(this.used) { this.startPage(); }
    }

    need(height: number): boolean
    {
        if(height <= this.room || !this.used) { return false; }
        this.startPage();
        return true;
    }

    font(bold: boolean | undefined): PdfFontHandle
    {
        return bold ? this.strong : this.regular;
    }

    wrap(text: string, style: TextStyle, width: number): string[]
    {
        return wrapPdfText(text, this.font(style.bold), style.size, Math.max(1, width));
    }

    measure(text: string, style: TextStyle): number
    {
        return fontMeasureWidth(this.font(style.bold), text, style.size);
    }

    private record(text: string, font: PdfFontHandle): void
    {
        for(const char of text)
        {
            const code = char.codePointAt(0) as number;
            const present = font.trueType ? font.trueType.glyphForCodePoint(code) !== 0 : code < 128 || encodeWinAnsi(char)[0] !== 63;
            if(!present && code > 32) { this.missing.add(char); }
        }
    }

    line(text: string, x: number, y: number, style: TextStyle): void
    {
        const font = this.font(style.bold);
        this.record(text, font);
        this.page.drawText(text, { x, y, font, size: style.size, color: style.color });
        this.used = true;
    }

    text(text: string, style: TextStyle, after: number): void
    {
        const step = style.size * 1.35;
        for(const line of this.wrap(text, style, this.width))
        {
            this.need(step);
            this.line(line, this.margin, this.y, style);
            this.y += step;
        }
        this.y += after;
    }

    rule(y: number, gray: number): void
    {
        this.page.save().setStrokeColor([gray, gray, gray]).setLineWidth(0.7)
            .moveTo(this.margin, y).lineTo(this.margin + this.width, y).stroke().restore();
        this.used = true;
    }

    footers(text: string | undefined): void
    {
        const total = this.document.pageCount;
        this.document.pages.forEach((page, index) =>
        {
            const label = [text, total > 1 ? `${index + 1} / ${total}` : ""].filter(Boolean).join("  ·  ");
            if(!label) { return; }
            const x = (page.width - this.measure(label, { size: FOOTER_SIZE })) / 2;
            page.drawText(label, { x, y: page.height - this.margin / 2 - FOOTER_SIZE, font: this.regular, size: FOOTER_SIZE, color: [110, 110, 110] });
        });
    }
}
