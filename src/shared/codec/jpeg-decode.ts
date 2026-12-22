import { decodeScan } from "./jpeg-scan";
import { ZIGZAG, type JpegComponent, type JpegState } from "./jpeg-types";

export interface DecodedJpeg
{
    width: number;
    height: number;
    rgba: Uint8Array;
}

export interface JpegInfo
{
    width: number;
    height: number;
    components: number;
}

const MAX_PIXELS = 50_000_000;

const u16 = (bytes: Uint8Array, offset: number): number => (bytes[offset] << 8) | bytes[offset + 1];

const isFrameMarker = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

export const readJpegInfo = (bytes: Uint8Array): JpegInfo =>
{
    if(bytes[0] !== 0xff || bytes[1] !== 0xd8) { throw new Error("Invalid JPEG signature"); }
    let offset = 2;
    while(offset + 9 < bytes.length)
    {
        const marker = bytes[offset + 1];
        if(bytes[offset] !== 0xff) { break; }
        if(isFrameMarker(marker))
        {
            return { height: u16(bytes, offset + 5), width: u16(bytes, offset + 7), components: bytes[offset + 9] };
        }
        offset += marker === 0xff ? 1 : 2 + u16(bytes, offset + 2);
    }
    throw new Error("Invalid JPEG: no frame header");
};

const buildHuffman = (counts: Uint8Array, values: Uint8Array): Map<number, number> =>
{
    const table = new Map<number, number>();
    let code = 0;
    let k = 0;
    for(let length = 1; length <= 16; length++)
    {
        for(let i = 0; i < counts[length - 1]; i++) { table.set((length << 16) | code++, values[k++]); }
        code <<= 1;
    }
    return table;
};

const readQuantTables = (state: JpegState, segment: Uint8Array): void =>
{
    let offset = 0;
    while(offset < segment.length)
    {
        const wide = segment[offset] >> 4;
        const id = segment[offset] & 15;
        offset++;
        const table = new Int32Array(64);
        for(let i = 0; i < 64; i++)
        {
            table[ZIGZAG[i]] = wide ? u16(segment, offset + i * 2) : segment[offset + i];
        }
        offset += wide ? 128 : 64;
        state.quant[id] = table;
    }
};

const readHuffmanTables = (state: JpegState, segment: Uint8Array): void =>
{
    let offset = 0;
    while(offset + 17 <= segment.length)
    {
        const ac = segment[offset] >> 4;
        const id = segment[offset] & 15;
        const counts = segment.subarray(offset + 1, offset + 17);
        const total = counts.reduce((sum, value) => sum + value, 0);
        const table = buildHuffman(counts, segment.subarray(offset + 17, offset + 17 + total));
        (ac ? state.ac : state.dc)[id] = table;
        offset += 17 + total;
    }
};

const readFrame = (state: JpegState, segment: Uint8Array, progressive: boolean): void =>
{
    if(segment[0] !== 8) { throw new Error("Unsupported JPEG precision"); }
    state.height = u16(segment, 1);
    state.width = u16(segment, 3);
    if(state.width * state.height > MAX_PIXELS || state.width < 1 || state.height < 1)
    {
        throw new Error("JPEG dimensions are out of range");
    }
    state.progressive = progressive;
    const count = segment[5];
    for(let i = 0; i < count; i++)
    {
        const base = 6 + i * 3;
        state.components.push({
            id: segment[base], h: segment[base + 1] >> 4, v: segment[base + 1] & 15, quant: segment[base + 2],
            blocksX: 0, blocksY: 0, rowBlocks: 0, coefficients: new Int32Array(), dcTable: 0, acTable: 0, previous: 0,
        });
    }
    state.maxH = Math.max(...state.components.map((c) => c.h));
    state.maxV = Math.max(...state.components.map((c) => c.v));
    state.mcusX = Math.ceil(state.width / (8 * state.maxH));
    state.mcusY = Math.ceil(state.height / (8 * state.maxV));
    for(const component of state.components)
    {
        component.blocksX = Math.ceil(Math.ceil(state.width * component.h / state.maxH) / 8);
        component.blocksY = Math.ceil(Math.ceil(state.height * component.v / state.maxV) / 8);
        component.rowBlocks = state.mcusX * component.h;
        component.coefficients = new Int32Array(component.rowBlocks * state.mcusY * component.v * 64);
    }
};

const COSINES = (() =>
{
    const table = new Float64Array(64);
    for(let x = 0; x < 8; x++)
    {
        for(let u = 0; u < 8; u++)
        {
            table[x * 8 + u] = (u === 0 ? Math.SQRT1_2 : 1) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2;
        }
    }
    return table;
})();

const inverseDct = (block: Float64Array, temp: Float64Array): void =>
{
    for(let y = 0; y < 8; y++)
    {
        for(let x = 0; x < 8; x++)
        {
            let sum = 0;
            for(let u = 0; u < 8; u++) { sum += COSINES[x * 8 + u] * block[y * 8 + u]; }
            temp[y * 8 + x] = sum;
        }
    }
    for(let x = 0; x < 8; x++)
    {
        for(let y = 0; y < 8; y++)
        {
            let sum = 0;
            for(let v = 0; v < 8; v++) { sum += COSINES[y * 8 + v] * temp[v * 8 + x]; }
            block[y * 8 + x] = sum;
        }
    }
};

const clampByte = (value: number): number => Math.max(0, Math.min(255, value));

interface Plane
{
    samples: Uint8ClampedArray;
    stride: number;
    component: JpegComponent;
}

const planeOf = (state: JpegState, component: JpegComponent): Plane =>
{
    const quant = state.quant[component.quant];
    const stride = component.rowBlocks * 8;
    const rows = state.mcusY * component.v;
    const samples = new Uint8ClampedArray(stride * rows * 8);
    const block = new Float64Array(64);
    const temp = new Float64Array(64);
    for(let index = 0; index < component.rowBlocks * rows; index++)
    {
        for(let i = 0; i < 64; i++) { block[i] = component.coefficients[index * 64 + i] * quant[i]; }
        inverseDct(block, temp);
        const originX = (index % component.rowBlocks) * 8;
        const originY = Math.floor(index / component.rowBlocks) * 8;
        for(let i = 0; i < 64; i++) { samples[(originY + (i >> 3)) * stride + originX + (i & 7)] = block[i] + 128; }
    }
    return { samples, stride, component };
};

const toRgba = (state: JpegState, planes: Plane[]): Uint8Array =>
{
    const rgba = new Uint8Array(state.width * state.height * 4);
    const values = new Float64Array(4);
    const gray = planes.length === 1;
    const rgb = state.adobeTransform === 0 && planes.length === 3;
    for(let y = 0; y < state.height; y++)
    {
        for(let x = 0; x < state.width; x++)
        {
            for(let p = 0; p < planes.length; p++)
            {
                const plane = planes[p];
                const sx = Math.floor(x * plane.component.h / state.maxH);
                const sy = Math.floor(y * plane.component.v / state.maxV);
                values[p] = plane.samples[sy * plane.stride + sx];
            }
            const at = (y * state.width + x) * 4;
            rgba[at + 3] = 255;
            if(gray || rgb)
            {
                rgba[at] = values[0];
                rgba[at + 1] = values[gray ? 0 : 1];
                rgba[at + 2] = values[gray ? 0 : 2];
                continue;
            }
            const cb = values[1] - 128;
            const cr = values[2] - 128;
            const ycc = planes.length === 3 || state.adobeTransform === 2;
            const r = ycc ? clampByte(values[0] + 1.402 * cr) : values[0];
            const g = ycc ? clampByte(values[0] - 0.344136 * cb - 0.714136 * cr) : values[1];
            const b = ycc ? clampByte(values[0] + 1.772 * cb) : values[2];
            if(planes.length === 3)
            {
                rgba[at] = r;
                rgba[at + 1] = g;
                rgba[at + 2] = b;
                continue;
            }
            const k = values[3] / 255;
            rgba[at] = (ycc ? 255 - r : r) * k;
            rgba[at + 1] = (ycc ? 255 - g : g) * k;
            rgba[at + 2] = (ycc ? 255 - b : b) * k;
        }
    }
    return rgba;
};

const readSegment = (state: JpegState, marker: number, segment: Uint8Array): void =>
{
    if(marker === 0xdb) { readQuantTables(state, segment); return; }
    if(marker === 0xc4) { readHuffmanTables(state, segment); return; }
    if(marker === 0xdd) { state.restart = u16(segment, 0); return; }
    if(marker === 0xee && segment.length >= 12) { state.adobeTransform = segment[11]; return; }
    if(marker === 0xc0 || marker === 0xc1 || marker === 0xc2) { readFrame(state, segment, marker === 0xc2); return; }
    if(isFrameMarker(marker)) { throw new Error("Unsupported JPEG coding (arithmetic or lossless)"); }
};

export const decodeJpeg = (bytes: Uint8Array): DecodedJpeg =>
{
    readJpegInfo(bytes);
    const state: JpegState = {
        width: 0, height: 0, progressive: false, components: [], quant: [], dc: [], ac: [],
        restart: 0, maxH: 1, maxV: 1, mcusX: 0, mcusY: 0, adobeTransform: -1,
    };
    let offset = 2;
    while(offset + 4 <= bytes.length)
    {
        const marker = bytes[offset + 1];
        if(bytes[offset] !== 0xff || marker === 0xff) { offset++; continue; }
        if(marker === 0xd9) { break; }
        const length = u16(bytes, offset + 2);
        const segment = bytes.subarray(offset + 4, offset + 2 + length);
        offset += 2 + length;
        if(marker === 0xda) { offset = decodeScan(state, segment, bytes, offset); continue; }
        readSegment(state, marker, segment);
    }
    if(state.components.length === 0) { throw new Error("Invalid JPEG: no image data"); }
    const planes = state.components.map((component) => planeOf(state, component));
    return { width: state.width, height: state.height, rgba: toRgba(state, planes) };
};
