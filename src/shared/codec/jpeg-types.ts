export const ZIGZAG = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
    12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
    58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

export interface JpegComponent
{
    id: number;
    h: number;
    v: number;
    quant: number;
    blocksX: number;
    blocksY: number;
    rowBlocks: number;
    coefficients: Int32Array;
    dcTable: number;
    acTable: number;
    previous: number;
}

export interface JpegState
{
    width: number;
    height: number;
    progressive: boolean;
    components: JpegComponent[];
    quant: Int32Array[];
    dc: Map<number, number>[];
    ac: Map<number, number>[];
    restart: number;
    maxH: number;
    maxV: number;
    mcusX: number;
    mcusY: number;
    adobeTransform: number;
}
