import type { TrueTypeFontData } from "../../shared/font/types";

export type { TrueTypeFontData };

export const STANDARD_FONT_NAMES = [
    "Helvetica",
    "Helvetica-Bold",
    "Helvetica-Oblique",
    "Helvetica-BoldOblique",
    "Times-Roman",
    "Times-Bold",
    "Times-Italic",
    "Times-BoldItalic",
    "Courier",
    "Courier-Bold",
    "Courier-Oblique",
    "Courier-BoldOblique",
    "Symbol",
    "ZapfDingbats",
] as const;

export type StandardFontName = typeof STANDARD_FONT_NAMES[number];

export interface PdfFontHandle
{
    readonly id: number;
    readonly kind: "standard" | "truetype";
    readonly baseName: string;
    readonly standardName?: StandardFontName;
    readonly trueType?: TrueTypeFontData;
    readonly usedGlyphs: Map<number, number>;
    readonly embeddedName?: string;
}

export type PdfFontInput = StandardFontName | string | PdfFontHandle;
