import { ZIGZAG, type JpegComponent, type JpegState } from "./jpeg-types";

class BitReader
{
    private readonly bytes: Uint8Array;
    position: number;
    private buffer = 0;
    private count = 0;

    constructor(bytes: Uint8Array, position: number)
    {
        this.bytes = bytes;
        this.position = position;
    }

    bit(): number
    {
        if(this.count === 0) { this.fill(); }
        this.count--;
        return (this.buffer >> this.count) & 1;
    }

    private fill(): void
    {
        const byte = this.bytes[this.position] ?? 0;
        const marker = byte === 0xff && this.bytes[this.position + 1] !== 0;
        const done = marker || this.position >= this.bytes.length;
        this.buffer = done ? 0 : byte;
        const stuffed = byte === 0xff ? 2 : 1;
        this.position += done ? 0 : stuffed;
        this.count = 8;
    }

    bits(length: number): number
    {
        let value = 0;
        for(let i = 0; i < length; i++) { value = (value << 1) | this.bit(); }
        return value;
    }

    signed(length: number): number
    {
        const value = this.bits(length);
        return length > 0 && value < (1 << (length - 1)) ? value - (1 << length) + 1 : value;
    }

    symbol(table: Map<number, number>): number
    {
        let code = 0;
        for(let length = 1; length <= 16; length++)
        {
            code = (code << 1) | this.bit();
            const found = table.get((length << 16) | code);
            if(found !== undefined) { return found; }
        }
        throw new Error("Invalid JPEG Huffman code");
    }

    restart(): void
    {
        this.count = 0;
        while(this.position + 1 < this.bytes.length && !(this.bytes[this.position] === 0xff && this.bytes[this.position + 1] >= 0xd0 && this.bytes[this.position + 1] <= 0xd7))
        {
            this.position++;
        }
        this.position += 2;
    }
}

interface Scan
{
    start: number;
    end: number;
    high: number;
    low: number;
    run: number;
}

interface Block
{
    reader: BitReader;
    state: JpegState;
    scan: Scan;
    component: JpegComponent;
    offset: number;
}

const decodeDc = ({ reader, state, scan, component, offset }: Block): void =>
{
    if(scan.high > 0)
    {
        component.coefficients[offset] |= reader.bit() << scan.low;
        return;
    }
    component.previous += reader.signed(reader.symbol(state.dc[component.dcTable]));
    component.coefficients[offset] = component.previous * (1 << scan.low);
};

const decodeAcFirst = ({ reader, state, scan, component, offset }: Block): void =>
{
    if(scan.run > 0) { scan.run--; return; }
    let k = Math.max(1, scan.start);
    while(k <= scan.end)
    {
        const symbol = reader.symbol(state.ac[component.acTable]);
        const run = symbol >> 4;
        const size = symbol & 15;
        if(size === 0 && run < 15)
        {
            scan.run = (1 << run) - 1 + reader.bits(run);
            return;
        }
        k += run;
        component.coefficients[offset + ZIGZAG[k & 63]] = reader.signed(size) * (1 << scan.low);
        k++;
    }
};

const refine = ({ reader, scan, component }: Block, at: number): void =>
{
    const value = component.coefficients[at];
    if(reader.bit() === 0) { return; }
    component.coefficients[at] += (value > 0 ? 1 : -1) * (1 << scan.low);
};

const refineRun = (block: Block, from: number, zeros: number): number =>
{
    const { component, offset, scan } = block;
    let k = from;
    let left = zeros;
    while(k <= scan.end)
    {
        const at = offset + ZIGZAG[k];
        const empty = component.coefficients[at] === 0;
        if(empty && left === 0) { break; }
        if(empty) { left--; }
        else { refine(block, at); }
        k++;
    }
    return k;
};

const readSign = (reader: BitReader): number => reader.bit() ? 1 : -1;

const decodeAcRefine = (block: Block): void =>
{
    const { reader, state, scan, component, offset } = block;
    let k = scan.start;
    while(scan.run === 0 && k <= scan.end)
    {
        const symbol = reader.symbol(state.ac[component.acTable]);
        const run = symbol >> 4;
        const size = symbol & 15;
        if(size === 0 && run < 15)
        {
            scan.run = (1 << run) + reader.bits(run);
            break;
        }
        const value = size === 0 ? 0 : readSign(reader) * (1 << scan.low);
        k = refineRun(block, k, run);
        if(value !== 0 && k <= scan.end) { component.coefficients[offset + ZIGZAG[k]] = value; }
        k++;
    }
    if(scan.run === 0) { return; }
    refineRun(block, k, 64);
    scan.run--;
};

const decodeBlock = (block: Block): void =>
{
    const { state, scan } = block;
    if(!state.progressive)
    {
        decodeDc(block);
        decodeAcFirst(block);
        return;
    }
    if(scan.start === 0) { decodeDc(block); return; }
    if(scan.high === 0) { decodeAcFirst(block); return; }
    decodeAcRefine(block);
};

const scanComponents = (state: JpegState, header: Uint8Array): JpegComponent[] =>
{
    const found: JpegComponent[] = [];
    for(let i = 0; i < header[0]; i++)
    {
        const component = state.components.find((c) => c.id === header[1 + i * 2]);
        if(!component) { throw new Error("Invalid JPEG scan"); }
        component.dcTable = header[2 + i * 2] >> 4;
        component.acTable = header[2 + i * 2] & 15;
        component.previous = 0;
        found.push(component);
    }
    return found;
};

const decodeMcu = (state: JpegState, reader: BitReader, scan: Scan, components: JpegComponent[], index: number): void =>
{
    const single = components.length === 1;
    for(const component of components)
    {
        const width = single ? 1 : component.h;
        const height = single ? 1 : component.v;
        const column = single ? index % component.blocksX : (index % state.mcusX) * component.h;
        const row = single ? Math.floor(index / component.blocksX) : Math.floor(index / state.mcusX) * component.v;
        for(let i = 0; i < width * height; i++)
        {
            const x = column + (i % width);
            const y = row + Math.floor(i / width);
            decodeBlock({ reader, state, scan, component, offset: (y * component.rowBlocks + x) * 64 });
        }
    }
};

export const decodeScan = (state: JpegState, header: Uint8Array, bytes: Uint8Array, position: number): number =>
{
    const components = scanComponents(state, header);
    const tail = 1 + header[0] * 2;
    const scan: Scan = { start: header[tail], end: header[tail + 1], high: header[tail + 2] >> 4, low: header[tail + 2] & 15, run: 0 };
    if(!state.progressive) { scan.end = 63; }
    const reader = new BitReader(bytes, position);
    const total = components.length === 1 ? components[0].blocksX * components[0].blocksY : state.mcusX * state.mcusY;
    for(let index = 0; index < total; index++)
    {
        const restarting = state.restart > 0 && index > 0 && index % state.restart === 0;
        if(restarting)
        {
            reader.restart();
            scan.run = 0;
            for(const component of components) { component.previous = 0; }
        }
        decodeMcu(state, reader, scan, components, index);
    }
    let end = reader.position;
    while(end + 1 < bytes.length && !(bytes[end] === 0xff && bytes[end + 1] !== 0 && !(bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7)))
    {
        end++;
    }
    return end;
};
