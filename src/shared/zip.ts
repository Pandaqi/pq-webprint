import { concatBytes, encodeUtf8 } from "./bytes";

export interface ZipEntry
{
    name: string;
    data: Uint8Array | string;
    store?: boolean;
    compress?: boolean;
}

export interface ZipOptions
{
    mtime?: Date;
    compress?: boolean;
}

interface PreparedEntry
{
    name: Uint8Array;
    data: Uint8Array;
    stored: Uint8Array;
    method: number;
    crc: number;
}

const CRC_TABLE = (() =>
{
    const table = new Uint32Array(256);
    for(let i = 0; i < 256; i++)
    {
        let c = i;
        for(let k = 0; k < 8; k++)
        {
            c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

export const crc32 = (data: Uint8Array): number =>
{
    let crc = 0xffffffff;
    for(let i = 0; i < data.length; i++)
    {
        crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
};

const dosTime = (date: Date): { time: number; date: number } =>
{
    const year = Math.max(1980, date.getUTCFullYear());
    const day = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
    const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
    return { time, date: day };
};

const u16 = (view: DataView, offset: number, value: number): void => { view.setUint16(offset, value & 0xffff, true); };
const u32 = (view: DataView, offset: number, value: number): void => { view.setUint32(offset, value >>> 0, true); };

const entryData = (data: Uint8Array | string): Uint8Array =>
{
    return typeof data === "string" ? encodeUtf8(data) : data;
};

const deflateRaw = async (data: Uint8Array): Promise<Uint8Array | null> =>
{
    if(typeof CompressionStream === "undefined") { return null; }
    try
    {
        const stream = new CompressionStream("deflate-raw");
        const writer = stream.writable.getWriter();
        const copy = new Uint8Array(data.length);
        copy.set(data);
        const write = writer.write(copy);
        const close = writer.close();
        const buffer = await new Response(stream.readable).arrayBuffer();
        await write;
        await close;
        return new Uint8Array(buffer);
    }
    catch
    {
        return null;
    }
};

const prepareEntry = async (entry: ZipEntry, compress: boolean): Promise<PreparedEntry> =>
{
    const input = entryData(entry.data);
    const name = encodeUtf8(entry.name);
    const raw = entry.store ? null : await deflateRaw(input);
    const useDeflate = !entry.store && (entry.compress ?? compress) && raw !== null && raw.length < input.length;
    const stored = useDeflate ? (raw as Uint8Array) : input;
    return {
        name,
        data: input,
        stored,
        method: useDeflate ? 8 : 0,
        crc: crc32(input),
    };
};

const localHeader = (entry: PreparedEntry, time: number, date: number, offset: number): Uint8Array =>
{
    const header = new Uint8Array(30 + entry.name.length);
    const view = new DataView(header.buffer);
    u32(view, 0, 0x04034b50);
    u16(view, 4, 20);
    u16(view, 6, 0x0800);
    u16(view, 8, entry.method);
    u16(view, 10, time);
    u16(view, 12, date);
    u32(view, 14, entry.crc);
    u32(view, 18, entry.stored.length);
    u32(view, 22, entry.data.length);
    u16(view, 26, entry.name.length);
    u16(view, 28, 0);
    header.set(entry.name, 30);
    if(offset < 0) { return header; }
    return header;
};

const centralHeader = (entry: PreparedEntry, time: number, date: number, offset: number): Uint8Array =>
{
    const header = new Uint8Array(46 + entry.name.length);
    const view = new DataView(header.buffer);
    u32(view, 0, 0x02014b50);
    u16(view, 4, 20);
    u16(view, 6, 20);
    u16(view, 8, 0x0800);
    u16(view, 10, entry.method);
    u16(view, 12, time);
    u16(view, 14, date);
    u32(view, 16, entry.crc);
    u32(view, 20, entry.stored.length);
    u32(view, 24, entry.data.length);
    u16(view, 28, entry.name.length);
    u16(view, 30, 0);
    u16(view, 32, 0);
    u16(view, 34, 0);
    u16(view, 36, 0);
    u32(view, 38, 0);
    u32(view, 42, offset);
    header.set(entry.name, 46);
    return header;
};

const endRecord = (count: number, size: number, offset: number): Uint8Array =>
{
    const record = new Uint8Array(22);
    const view = new DataView(record.buffer);
    u32(view, 0, 0x06054b50);
    u16(view, 4, 0);
    u16(view, 6, 0);
    u16(view, 8, count);
    u16(view, 10, count);
    u32(view, 12, size);
    u32(view, 16, offset);
    u16(view, 20, 0);
    return record;
};

const writePreparedZip = (prepared: PreparedEntry[], mtime: Date): Uint8Array =>
{
    const stamp = dosTime(mtime);
    const chunks: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;

    for(const entry of prepared)
    {
        const header = localHeader(entry, stamp.time, stamp.date, offset);
        chunks.push(header, entry.stored);
        central.push(centralHeader(entry, stamp.time, stamp.date, offset));
        offset += header.length + entry.stored.length;
    }

    const centralBytes = concatBytes(central);
    chunks.push(centralBytes);
    chunks.push(endRecord(prepared.length, centralBytes.length, offset));
    return concatBytes(chunks);
};

const DEFAULT_ZIP_TIME = new Date(Date.UTC(2020, 0, 1, 0, 0, 0));

export const buildStoredZip = (entries: ZipEntry[], options: ZipOptions = {}): Uint8Array =>
{
    const mtime = options.mtime ?? DEFAULT_ZIP_TIME;
    const prepared = entries.map((entry) =>
    {
        const input = entryData(entry.data);
        return { name: encodeUtf8(entry.name), data: input, stored: input, method: 0, crc: crc32(input) };
    });
    return writePreparedZip(prepared, mtime);
};

export const buildZip = async (entries: ZipEntry[], options: ZipOptions = {}): Promise<Uint8Array> =>
{
    const mtime = options.mtime ?? DEFAULT_ZIP_TIME;
    const compress = options.compress ?? true;
    const prepared: PreparedEntry[] = [];
    for(const entry of entries)
    {
        prepared.push(await prepareEntry(entry, compress));
    }
    return writePreparedZip(prepared, mtime);
};
