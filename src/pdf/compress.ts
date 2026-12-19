/* Zlib compression for PDF FlateDecode streams.
 *
 * Browsers, Bun and Node all ship CompressionStream("deflate"), which is native code and fast. The
 * fallback writes a valid zlib stream made of uncompressed deflate blocks, so an environment without
 * CompressionStream still produces a readable PDF instead of failing.
 */

const storedZlib = (data: Uint8Array): Uint8Array =>
{
    const MAX_BLOCK = 65535;
    const blockCount = Math.max(1, Math.ceil(data.length / MAX_BLOCK));
    const out = new Uint8Array(2 + data.length + blockCount * 5 + 4);
    let p = 0;

    // zlib header: deflate, 32K window, no dictionary; (0x78 * 256 + 0x01) % 31 === 0
    out[p++] = 0x78;
    out[p++] = 0x01;

    let offset = 0;
    for(let block = 0; block < blockCount; block++)
    {
        const length = Math.min(MAX_BLOCK, data.length - offset);
        const final = block === blockCount - 1 ? 1 : 0;
        out[p++] = final; // BFINAL + BTYPE 00 (stored)
        out[p++] = length & 0xff;
        out[p++] = (length >> 8) & 0xff;
        out[p++] = (~length) & 0xff;
        out[p++] = ((~length) >> 8) & 0xff;
        out.set(data.subarray(offset, offset + length), p);
        p += length;
        offset += length;
    }

    // Adler-32 checksum (big endian)
    let a = 1;
    let b = 0;
    for(let i = 0; i < data.length; i++)
    {
        a = (a + data[i]) % 65521;
        b = (b + a) % 65521;
    }
    const checksum = ((b << 16) | a) >>> 0;
    out[p++] = (checksum >>> 24) & 0xff;
    out[p++] = (checksum >>> 16) & 0xff;
    out[p++] = (checksum >>> 8) & 0xff;
    out[p++] = checksum & 0xff;

    return p === out.length ? out : out.subarray(0, p);
};

/** Compresses bytes into a zlib stream (what PDF /FlateDecode expects). */
export const deflateZlib = async (data: Uint8Array): Promise<Uint8Array> =>
{
    if(typeof CompressionStream !== "undefined")
    {
        try
        {
            const stream = new CompressionStream("deflate");
            const writer = stream.writable.getWriter();
            // TS 5.9 types BufferSource strictly: hand over a plain ArrayBuffer-backed view.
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
            // fall through to the stored-block writer
        }
    }
    return storedZlib(data);
};

export const storedZlibBytes = storedZlib;
