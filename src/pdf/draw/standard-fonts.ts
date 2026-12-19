import { STANDARD_FONT_NAMES, type StandardFontName } from "./font-types";

const ASCII_START = 32;
const ASCII_END = 126;

const HELVETICA = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

const TIMES_ROMAN = [
    250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
    921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
    556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
    333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
    500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];

const TIMES_BOLD = [
    250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
    930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
    611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500,
    333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
    556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520,
];

const TIMES_ITALIC = [
    250, 333, 420, 500, 500, 833, 778, 214, 333, 333, 500, 675, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 675, 675, 675, 500,
    920, 611, 611, 667, 722, 611, 611, 722, 722, 333, 444, 667, 556, 833, 667, 722,
    611, 722, 611, 500, 556, 722, 611, 833, 611, 556, 556, 389, 278, 389, 422, 500,
    333, 500, 500, 444, 500, 444, 278, 500, 500, 278, 278, 444, 278, 722, 500, 500,
    500, 500, 389, 389, 278, 500, 444, 667, 444, 444, 389, 400, 275, 400, 541,
];

const TIMES_BOLD_ITALIC = [
    250, 389, 555, 500, 500, 833, 778, 278, 333, 333, 500, 570, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
    832, 667, 667, 667, 722, 667, 667, 722, 778, 389, 500, 667, 611, 889, 722, 722,
    611, 722, 667, 556, 611, 722, 667, 889, 667, 611, 611, 333, 278, 333, 570, 500,
    333, 500, 500, 444, 500, 444, 333, 500, 556, 278, 278, 500, 278, 778, 556, 500,
    500, 500, 389, 389, 278, 556, 444, 667, 500, 444, 389, 348, 220, 348, 570,
];

const WIDTH_TABLES: Record<string, number[]> =
{
    "Helvetica": HELVETICA,
    "Helvetica-Bold": HELVETICA_BOLD,
    "Times-Roman": TIMES_ROMAN,
    "Times-Bold": TIMES_BOLD,
    "Times-Italic": TIMES_ITALIC,
    "Times-BoldItalic": TIMES_BOLD_ITALIC,
    "Helvetica-Oblique": HELVETICA,
    "Helvetica-BoldOblique": HELVETICA_BOLD,
    "Courier": [],
    "Courier-Bold": [],
    "Courier-Oblique": [],
    "Courier-BoldOblique": [],
    "Symbol": [],
    "ZapfDingbats": [],
};

const WIN_ANSI_SPECIAL: Record<string, number> = {
    "\u20ac": 0x80, "\u201a": 0x82, "\u0192": 0x83, "\u201e": 0x84, "\u2026": 0x85,
    "\u2020": 0x86, "\u2021": 0x87, "\u02c6": 0x88, "\u2030": 0x89, "\u0160": 0x8a,
    "\u2039": 0x8b, "\u0152": 0x8c, "\u017d": 0x8e, "\u2018": 0x91, "\u2019": 0x92,
    "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97,
    "\u02dc": 0x98, "\u2122": 0x99, "\u0161": 0x9a, "\u203a": 0x9b, "\u0153": 0x9c,
    "\u017e": 0x9e, "\u0178": 0x9f,
};

const SPECIAL_WIDTHS: Record<number, number> = {
    0x80: 556, 0x82: 222, 0x84: 333, 0x85: 1000, 0x91: 222, 0x92: 222,
    0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x99: 1000,
};

const normalizeFontKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const STANDARD_ALIASES: Record<string, StandardFontName> = (() =>
{
    const map: Record<string, StandardFontName> = {};
    for(const name of STANDARD_FONT_NAMES) { map[normalizeFontKey(name)] = name; }
    map["helveticaitalic"] = "Helvetica-Oblique";
    map["helveticabolditalic"] = "Helvetica-BoldOblique";
    map["times"] = "Times-Roman";
    map["timesnewroman"] = "Times-Roman";
    map["timesitalic"] = "Times-Italic";
    map["courier"] = "Courier";
    map["courieritalic"] = "Courier-Oblique";
    map["symbol"] = "Symbol";
    map["zapfdingbats"] = "ZapfDingbats";
    return map;
})();

export const resolveStandardFontName = (name: string): StandardFontName | null =>
{
    return STANDARD_ALIASES[normalizeFontKey(name)] ?? null;
};

export const isStandardFontName = (name: string): name is StandardFontName =>
{
    return resolveStandardFontName(name) !== null;
};

export const winAnsiByte = (codePoint: number): number =>
{
    if(codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d) { return 0x20; }
    if(codePoint >= 0x20 && codePoint <= 0x7e) { return codePoint; }
    if(codePoint >= 0xa0 && codePoint <= 0xff) { return codePoint; }
    const char = String.fromCodePoint(codePoint);
    return WIN_ANSI_SPECIAL[char] ?? 0x3f;
};

export const encodeWinAnsi = (text: string): Uint8Array =>
{
    const out: number[] = [];
    for(const char of text)
    {
        const point = char.codePointAt(0) ?? 0x3f;
        out.push(winAnsiByte(point));
    }
    return new Uint8Array(out);
};

const widthForByte = (font: StandardFontName, byte: number): number =>
{
    if(font.startsWith("Courier")) { return 600; }
    if(font === "Symbol" || font === "ZapfDingbats") { return 556; }
    if(byte >= ASCII_START && byte <= ASCII_END)
    {
        return WIDTH_TABLES[font][byte - ASCII_START] ?? 556;
    }
    if(byte >= 0xc0 && byte <= 0xff) { return font.startsWith("Times") ? 500 : 556; }
    return SPECIAL_WIDTHS[byte] ?? (font.startsWith("Times") ? 500 : 556);
};

export const standardCharWidth = (font: StandardFontName, codePoint: number): number =>
{
    return widthForByte(font, winAnsiByte(codePoint));
};

export const measureStandardText = (font: StandardFontName, text: string, size: number): number =>
{
    let units = 0;
    for(const char of text)
    {
        const point = char.codePointAt(0) ?? 0x3f;
        units += standardCharWidth(font, point);
    }
    return units * size / 1000;
};

const octal = (byte: number): string => `\\${byte.toString(8).padStart(3, "0")}`;

export const encodePdfLiteralBytes = (bytes: Uint8Array): string =>
{
    let out = "(";
    for(const byte of bytes)
    {
        if(byte === 0x28 || byte === 0x29 || byte === 0x5c) { out += `\\${String.fromCharCode(byte)}`; continue; }
        if(byte < 0x20 || byte > 0x7e) { out += octal(byte); continue; }
        out += String.fromCharCode(byte);
    }
    return `${out})`;
};

export const escapePdfLiteralString = (text: string): string =>
{
    return encodePdfLiteralBytes(encodeWinAnsi(text));
};

export const hexFromBytes = (bytes: Uint8Array): string =>
{
    let out = "";
    for(const byte of bytes) { out += byte.toString(16).padStart(2, "0"); }
    return out;
};
