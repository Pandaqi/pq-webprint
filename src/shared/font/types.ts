export interface TrueTypeFontData
{
    data: Uint8Array;
    unitsPerEm: number;
    bbox: [number, number, number, number];
    ascent: number;
    descent: number;
    italicAngle: number;
    capHeight: number;
    stemV: number;
    numGlyphs: number;
    numberOfHMetrics: number;
    advanceOf(gid: number): number;
    glyphForCodePoint(codePoint: number): number;
    fontName: string;
    postScriptName: string;
}

export interface OutlineSink
{
    move(x: number, y: number): void;
    line(x: number, y: number): void;
    curve(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
    close(): void;
}
