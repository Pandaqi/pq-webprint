class BitReader
{
    private readonly data: Uint8Array;
    private bytePos = 0;
    private bitBuffer = 0;
    private bitCount = 0;

    constructor(data: Uint8Array)
    {
        this.data = data;
    }

    readBits(count: number): number
    {
        while(this.bitCount < count)
        {
            if(this.bytePos >= this.data.length) { throw new Error("Unexpected end of compressed stream"); }
            this.bitBuffer |= this.data[this.bytePos++] << this.bitCount;
            this.bitCount += 8;
        }
        const mask = count === 32 ? 0xffffffff : (1 << count) - 1;
        const value = this.bitBuffer & mask;
        this.bitBuffer >>>= count;
        this.bitCount -= count;
        return value;
    }

    alignToByte(): void
    {
        const skip = this.bitCount & 7;
        if(skip > 0)
        {
            this.bitBuffer >>>= skip;
            this.bitCount -= skip;
        }
    }

    readAlignedByte(): number
    {
        this.alignToByte();
        if(this.bitCount >= 8)
        {
            const value = this.bitBuffer & 0xff;
            this.bitBuffer >>>= 8;
            this.bitCount -= 8;
            return value;
        }
        if(this.bytePos >= this.data.length) { throw new Error("Unexpected end of compressed stream"); }
        return this.data[this.bytePos++];
    }
}

class OutputBuffer
{
    private buffer = new Uint8Array(4096);
    length = 0;

    ensure(extra: number): void
    {
        const needed = this.length + extra;
        if(needed <= this.buffer.length) { return; }
        let size = this.buffer.length;
        while(size < needed) { size *= 2; }
        const next = new Uint8Array(size);
        next.set(this.buffer.subarray(0, this.length));
        this.buffer = next;
    }

    push(byte: number): void
    {
        this.ensure(1);
        this.buffer[this.length++] = byte;
    }

    copy(distance: number, count: number): void
    {
        if(distance <= 0 || distance > this.length) { throw new Error("Invalid deflate back-reference"); }
        this.ensure(count);
        for(let i = 0; i < count; i++)
        {
            this.buffer[this.length] = this.buffer[this.length - distance];
            this.length++;
        }
    }

    toBytes(): Uint8Array
    {
        return this.buffer.slice(0, this.length);
    }
}

interface HuffmanTable
{
    tables: Int16Array[];
    maxBits: number;
}

const buildHuffman = (lengths: Uint8Array | number[]): HuffmanTable =>
{
    let maxBits = 0;
    for(const length of lengths) { maxBits = Math.max(maxBits, length); }
    const counts = new Uint16Array(maxBits + 1);
    for(const length of lengths)
    {
        if(length > 0) { counts[length]++; }
    }
    const nextCode = new Uint16Array(maxBits + 1);
    let code = 0;
    for(let bits = 1; bits <= maxBits; bits++)
    {
        code = (code + counts[bits - 1]) << 1;
        nextCode[bits] = code;
    }
    const tables: Int16Array[] = [];
    for(let bits = 0; bits <= maxBits; bits++)
    {
        tables.push(new Int16Array(bits === 0 ? 1 : 1 << bits).fill(-1));
    }
    for(let symbol = 0; symbol < lengths.length; symbol++)
    {
        const length = lengths[symbol];
        if(length === 0) { continue; }
        tables[length][nextCode[length]++] = symbol;
    }
    return { tables, maxBits };
};

const decodeSymbol = (reader: BitReader, table: HuffmanTable): number =>
{
    let code = 0;
    for(let length = 1; length <= table.maxBits; length++)
    {
        code = (code << 1) | reader.readBits(1);
        const symbol = table.tables[length][code];
        if(symbol >= 0) { return symbol; }
    }
    throw new Error("Invalid Huffman code in deflate stream");
};

const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

const fixedTables = (): { literals: HuffmanTable; distances: HuffmanTable } =>
{
    const literalLengths = new Uint8Array(288);
    literalLengths.fill(8, 0, 144);
    literalLengths.fill(9, 144, 256);
    literalLengths.fill(7, 256, 280);
    literalLengths.fill(8, 280, 288);
    const distanceLengths = new Uint8Array(32).fill(5);
    return { literals: buildHuffman(literalLengths), distances: buildHuffman(distanceLengths) };
};

const dynamicTables = (reader: BitReader): { literals: HuffmanTable; distances: HuffmanTable } =>
{
    const literalCount = reader.readBits(5) + 257;
    const distanceCount = reader.readBits(5) + 1;
    const codeLengthCount = reader.readBits(4) + 4;
    const codeLengths = new Uint8Array(19);
    for(let i = 0; i < codeLengthCount; i++)
    {
        codeLengths[CODE_LENGTH_ORDER[i]] = reader.readBits(3);
    }
    const codeLengthTable = buildHuffman(codeLengths);
    const lengths = new Uint8Array(literalCount + distanceCount);
    let index = 0;
    while(index < lengths.length)
    {
        const symbol = decodeSymbol(reader, codeLengthTable);
        index = fillCodeLengths(reader, symbol, lengths, index);
    }
    return {
        literals: buildHuffman(lengths.subarray(0, literalCount)),
        distances: buildHuffman(lengths.subarray(literalCount)),
    };
};

const fillCodeLengths = (reader: BitReader, symbol: number, lengths: Uint8Array, index: number): number =>
{
    if(symbol < 16)
    {
        lengths[index] = symbol;
        return index + 1;
    }
    if(symbol === 16)
    {
        const previous = index > 0 ? lengths[index - 1] : 0;
        const repeat = reader.readBits(2) + 3;
        lengths.fill(previous, index, Math.min(lengths.length, index + repeat));
        return index + repeat;
    }
    if(symbol === 17)
    {
        const repeat = reader.readBits(3) + 3;
        return index + repeat;
    }
    const repeat = reader.readBits(7) + 11;
    return index + repeat;
};

const readStoredBlock = (reader: BitReader, output: OutputBuffer): void =>
{
    reader.alignToByte();
    const low = reader.readAlignedByte();
    const high = reader.readAlignedByte();
    const length = low | (high << 8);
    reader.readAlignedByte();
    reader.readAlignedByte();
    for(let i = 0; i < length; i++)
    {
        output.push(reader.readAlignedByte());
    }
};

const readCompressedBlock = (reader: BitReader, output: OutputBuffer, literals: HuffmanTable, distances: HuffmanTable): void =>
{
    while(true)
    {
        const symbol = decodeSymbol(reader, literals);
        if(symbol < 256)
        {
            output.push(symbol);
            continue;
        }
        if(symbol === 256) { return; }
        const lengthIndex = symbol - 257;
        if(lengthIndex < 0 || lengthIndex >= LENGTH_BASE.length) { throw new Error("Invalid deflate length code"); }
        const length = LENGTH_BASE[lengthIndex] + reader.readBits(LENGTH_EXTRA[lengthIndex]);
        const distSymbol = decodeSymbol(reader, distances);
        if(distSymbol < 0 || distSymbol >= DIST_BASE.length) { throw new Error("Invalid deflate distance code"); }
        const distance = DIST_BASE[distSymbol] + reader.readBits(DIST_EXTRA[distSymbol]);
        output.copy(distance, length);
    }
};

export const inflateRaw = (data: Uint8Array): Uint8Array =>
{
    const reader = new BitReader(data);
    const output = new OutputBuffer();
    let final = 0;
    while(final === 0)
    {
        final = reader.readBits(1);
        const type = reader.readBits(2);
        if(type === 0)
        {
            readStoredBlock(reader, output);
            continue;
        }
        if(type === 3) { throw new Error("Invalid deflate block type"); }
        const tables = type === 1 ? fixedTables() : dynamicTables(reader);
        readCompressedBlock(reader, output, tables.literals, tables.distances);
    }
    return output.toBytes();
};

export const inflateZlib = (data: Uint8Array): Uint8Array =>
{
    if(data.length < 6) { throw new Error("Invalid zlib stream"); }
    const cmf = data[0];
    const flg = data[1];
    if((cmf & 0x0f) !== 8 || ((cmf << 8) | flg) % 31 !== 0) { throw new Error("Invalid zlib header"); }
    let offset = 2;
    if((flg & 0x20) !== 0) { offset += 4; }
    return inflateRaw(data.subarray(offset));
};
