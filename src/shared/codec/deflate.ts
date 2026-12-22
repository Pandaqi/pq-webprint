const WINDOW = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const HASH_SIZE = 65536;
const MAX_CHAIN = 64;
const BLOCK_SYMBOLS = 65536;
const MAX_CODE_BITS = 15;

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const indexFor = (table: number[], value: number): number =>
{
    let index = table.length - 1;
    while(table[index] > value) { index--; }
    return index;
};

class BitWriter
{
    private bytes = new Uint8Array(1024);
    private length = 0;
    private buffer = 0;
    private bits = 0;

    push(byte: number): void
    {
        if(this.length === this.bytes.length)
        {
            const grown = new Uint8Array(this.bytes.length * 2);
            grown.set(this.bytes);
            this.bytes = grown;
        }
        this.bytes[this.length++] = byte;
    }

    write(value: number, count: number): void
    {
        this.buffer |= value << this.bits;
        this.bits += count;
        while(this.bits >= 8)
        {
            this.push(this.buffer & 0xff);
            this.buffer >>>= 8;
            this.bits -= 8;
        }
    }

    finish(trailer: number[]): Uint8Array
    {
        if(this.bits > 0) { this.push(this.buffer & 0xff); }
        this.bits = 0;
        for(const byte of trailer) { this.push(byte); }
        return this.bytes.slice(0, this.length);
    }
}

const codeLengths = (frequencies: number[], limit: number): number[] =>
{
    const lengths = new Array<number>(frequencies.length).fill(0);
    const leaves = frequencies.map((weight, symbol) => ({ weight, symbol })).filter((leaf) => leaf.weight > 0);
    if(leaves.length <= 1)
    {
        lengths[leaves[0]?.symbol ?? 0] = 1;
        return lengths;
    }
    leaves.sort((a, b) => a.weight - b.weight || a.symbol - b.symbol);
    const total = leaves.length * 2 - 1;
    const weights = new Array<number>(total);
    const parents = new Int32Array(total);
    for(let i = 0; i < leaves.length; i++) { weights[i] = leaves[i].weight; }
    let leaf = 0;
    let inner = leaves.length;
    let next = leaves.length;
    const take = (): number =>
    {
        const useLeaf = leaf < leaves.length && (inner >= next || weights[leaf] <= weights[inner]);
        return useLeaf ? leaf++ : inner++;
    };
    while(next < total)
    {
        const a = take();
        const b = take();
        weights[next] = weights[a] + weights[b];
        parents[a] = next;
        parents[b] = next;
        next++;
    }
    const depth = new Int32Array(total);
    for(let i = total - 2; i >= 0; i--) { depth[i] = depth[parents[i]] + 1; }
    for(let i = 0; i < leaves.length; i++) { lengths[leaves[i].symbol] = depth[i]; }
    if(lengths.every((value) => value <= limit)) { return lengths; }
    return codeLengths(frequencies.map((weight) => weight > 0 ? (weight >> 1) + 1 : 0), limit);
};

const canonicalCodes = (lengths: number[]): number[] =>
{
    const counts = new Array<number>(MAX_CODE_BITS + 1).fill(0);
    for(const length of lengths) { counts[length]++; }
    counts[0] = 0;
    const nextCode = new Array<number>(MAX_CODE_BITS + 1).fill(0);
    for(let bits = 1; bits <= MAX_CODE_BITS; bits++) { nextCode[bits] = (nextCode[bits - 1] + counts[bits - 1]) << 1; }
    return lengths.map((length) =>
    {
        if(length === 0) { return 0; }
        let code = nextCode[length]++;
        let reversed = 0;
        for(let i = 0; i < length; i++)
        {
            reversed = (reversed << 1) | (code & 1);
            code >>= 1;
        }
        return reversed;
    });
};

const runLengths = (lengths: number[]): [number, number, number][] =>
{
    const out: [number, number, number][] = [];
    let i = 0;
    while(i < lengths.length)
    {
        const value = lengths[i];
        let run = 1;
        while(i + run < lengths.length && lengths[i + run] === value) { run++; }
        i += run;
        if(value !== 0)
        {
            out.push([value, 0, 0]);
            run--;
        }
        while(run >= 3)
        {
            const size = Math.min(run, value === 0 ? 138 : 6);
            const long = size > 10;
            const zeroEntry: [number, number, number] = long ? [18, size - 11, 7] : [17, size - 3, 3];
            out.push(value === 0 ? zeroEntry : [16, size - 3, 2]);
            run -= size;
        }
        for(; run > 0; run--) { out.push([value, 0, 0]); }
    }
    return out;
};

const writeBlock = (writer: BitWriter, symbols: Int32Array, count: number, final: boolean): void =>
{
    const literalFrequencies = new Array<number>(286).fill(0);
    const distanceFrequencies = new Array<number>(30).fill(0);
    literalFrequencies[256] = 1;
    for(let i = 0; i < count; i++)
    {
        const symbol = symbols[i];
        if(symbol < 256)
        {
            literalFrequencies[symbol]++;
            continue;
        }
        literalFrequencies[257 + indexFor(LENGTH_BASE, symbol >>> 16)]++;
        distanceFrequencies[indexFor(DIST_BASE, (symbol & 0xffff) + 1)]++;
    }
    const literalLengths = codeLengths(literalFrequencies, MAX_CODE_BITS);
    const distanceLengths = codeLengths(distanceFrequencies, MAX_CODE_BITS);
    const literalCodes = canonicalCodes(literalLengths);
    const distanceCodes = canonicalCodes(distanceLengths);
    const runs = runLengths([...literalLengths, ...distanceLengths]);
    const runFrequencies = new Array<number>(19).fill(0);
    for(const [symbol] of runs) { runFrequencies[symbol]++; }
    const runCodeLengths = codeLengths(runFrequencies, 7);
    const runCodes = canonicalCodes(runCodeLengths);
    writer.write(final ? 1 : 0, 1);
    writer.write(2, 2);
    writer.write(286 - 257, 5);
    writer.write(30 - 1, 5);
    writer.write(19 - 4, 4);
    for(const symbol of CODE_LENGTH_ORDER) { writer.write(runCodeLengths[symbol], 3); }
    for(const [symbol, extra, extraBits] of runs)
    {
        writer.write(runCodes[symbol], runCodeLengths[symbol]);
        writer.write(extra, extraBits);
    }
    for(let i = 0; i < count; i++)
    {
        const symbol = symbols[i];
        if(symbol < 256)
        {
            writer.write(literalCodes[symbol], literalLengths[symbol]);
            continue;
        }
        const length = symbol >>> 16;
        const distance = (symbol & 0xffff) + 1;
        const li = indexFor(LENGTH_BASE, length);
        const di = indexFor(DIST_BASE, distance);
        writer.write(literalCodes[257 + li], literalLengths[257 + li]);
        writer.write(length - LENGTH_BASE[li], LENGTH_EXTRA[li]);
        writer.write(distanceCodes[di], distanceLengths[di]);
        writer.write(distance - DIST_BASE[di], DIST_EXTRA[di]);
    }
    writer.write(literalCodes[256], literalLengths[256]);
};

class Matcher
{
    private readonly data: Uint8Array;
    private readonly head = new Int32Array(HASH_SIZE).fill(-1);
    private readonly previous = new Int32Array(WINDOW).fill(-1);
    distance = 0;

    constructor(data: Uint8Array)
    {
        this.data = data;
    }

    insert(position: number): number
    {
        if(position + MIN_MATCH > this.data.length) { return -1; }
        const d = this.data;
        const hash = ((d[position] << 10) ^ (d[position + 1] << 5) ^ d[position + 2]) & (HASH_SIZE - 1);
        const candidate = this.head[hash];
        this.previous[position & (WINDOW - 1)] = candidate;
        this.head[hash] = position;
        return candidate;
    }

    longest(position: number, first: number): number
    {
        const d = this.data;
        const limit = Math.min(MAX_MATCH, d.length - position);
        let candidate = first;
        let best = 0;
        for(let chain = 0; chain < MAX_CHAIN && candidate >= 0 && position - candidate < WINDOW; chain++)
        {
            let length = 0;
            while(length < limit && d[candidate + length] === d[position + length]) { length++; }
            const better = length > best;
            this.distance = better ? position - candidate : this.distance;
            best = better ? length : best;
            if(best === limit) { break; }
            const older = this.previous[candidate & (WINDOW - 1)];
            candidate = older < candidate ? older : -1;
        }
        return best;
    }
}

const adler32 = (data: Uint8Array): number =>
{
    let a = 1;
    let b = 0;
    let i = 0;
    while(i < data.length)
    {
        const end = Math.min(data.length, i + 3800);
        for(; i < end; i++)
        {
            a += data[i];
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    return ((b << 16) | a) >>> 0;
};

export const zlibCompress = (data: Uint8Array): Uint8Array =>
{
    const writer = new BitWriter();
    writer.push(0x78);
    writer.push(0x9c);
    const symbols = new Int32Array(BLOCK_SYMBOLS);
    const matcher = new Matcher(data);
    let count = 0;
    let position = 0;
    while(position < data.length)
    {
        if(count === BLOCK_SYMBOLS)
        {
            writeBlock(writer, symbols, count, false);
            count = 0;
        }
        const candidate = matcher.insert(position);
        const length = candidate >= 0 ? matcher.longest(position, candidate) : 0;
        if(length < MIN_MATCH)
        {
            symbols[count++] = data[position++];
            continue;
        }
        symbols[count++] = (length << 16) | (matcher.distance - 1);
        for(let i = 1; i < length; i++) { matcher.insert(position + i); }
        position += length;
    }
    writeBlock(writer, symbols, count, true);
    const sum = adler32(data);
    return writer.finish([(sum >>> 24) & 0xff, (sum >>> 16) & 0xff, (sum >>> 8) & 0xff, sum & 0xff]);
};
