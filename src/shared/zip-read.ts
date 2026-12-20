const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

interface CentralEntry
{
    name: string;
    method: number;
    compressedSize: number;
    localOffset: number;
}

interface ParsedCentral
{
    entry: CentralEntry;
    nextOffset: number;
}

const readU16 = (bytes: Uint8Array, offset: number): number =>
{
    return bytes[offset] | (bytes[offset + 1] << 8);
};

const readU32 = (bytes: Uint8Array, offset: number): number =>
{
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
};

const findEndRecord = (bytes: Uint8Array): number =>
{
    const minimum = Math.max(0, bytes.length - 65557);
    for(let offset = bytes.length - 22; offset >= minimum; offset--)
    {
        if(readU32(bytes, offset) === EOCD_SIGNATURE) { return offset; }
    }
    throw new Error("Invalid ZIP: end record not found");
};

const decodeName = (bytes: Uint8Array, offset: number, length: number): string =>
{
    return new TextDecoder().decode(bytes.subarray(offset, offset + length));
};

const parseCentralEntry = (bytes: Uint8Array, offset: number): ParsedCentral =>
{
    const method = readU16(bytes, offset + 10);
    const compressedSize = readU32(bytes, offset + 20);
    const nameLength = readU16(bytes, offset + 28);
    const extraLength = readU16(bytes, offset + 30);
    const commentLength = readU16(bytes, offset + 32);
    const localOffset = readU32(bytes, offset + 42);
    const name = decodeName(bytes, offset + 46, nameLength);
    return {
        entry: { name, method, compressedSize, localOffset },
        nextOffset: offset + 46 + nameLength + extraLength + commentLength,
    };
};

const readCentralEntries = (bytes: Uint8Array, start: number, count: number): CentralEntry[] =>
{
    const entries: CentralEntry[] = [];
    let offset = start;
    for(let index = 0; index < count; index++)
    {
        if(offset + 46 > bytes.length || readU32(bytes, offset) !== CENTRAL_SIGNATURE)
        {
            throw new Error("Invalid ZIP: broken central directory");
        }
        const parsed = parseCentralEntry(bytes, offset);
        entries.push(parsed.entry);
        offset = parsed.nextOffset;
    }
    return entries;
};

const inflateRaw = async (data: Uint8Array): Promise<Uint8Array> =>
{
    if(typeof DecompressionStream === "undefined")
    {
        throw new Error("ZIP deflate needs DecompressionStream support");
    }
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
};

const entryData = async (bytes: Uint8Array, entry: CentralEntry): Promise<Uint8Array> =>
{
    const offset = entry.localOffset;
    if(offset + 30 > bytes.length || readU32(bytes, offset) !== LOCAL_SIGNATURE)
    {
        throw new Error(`Invalid ZIP: bad local header for ${entry.name}`);
    }
    const nameLength = readU16(bytes, offset + 26);
    const extraLength = readU16(bytes, offset + 28);
    const start = offset + 30 + nameLength + extraLength;
    const stored = bytes.subarray(start, start + entry.compressedSize);
    if(entry.method === 0) { return stored.slice(); }
    if(entry.method === 8) { return await inflateRaw(stored); }
    throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.name}`);
};

export const readZip = async (bytes: Uint8Array): Promise<Map<string, Uint8Array>> =>
{
    const endOffset = findEndRecord(bytes);
    const count = readU16(bytes, endOffset + 10);
    const centralOffset = readU32(bytes, endOffset + 16);
    const central = readCentralEntries(bytes, centralOffset, count);
    const files = new Map<string, Uint8Array>();
    for(const entry of central)
    {
        files.set(entry.name, await entryData(bytes, entry));
    }
    return files;
};

export const isZipBytes = (bytes: Uint8Array): boolean =>
{
    return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
};

export const isPdfBytes = (bytes: Uint8Array): boolean =>
{
    if(bytes.length < 5) { return false; }
    const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
    return header === "%PDF-";
};
