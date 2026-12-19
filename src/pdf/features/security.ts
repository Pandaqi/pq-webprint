import { encodeUtf8 } from "../../shared/bytes";

export interface PdfPermissions
{
    print?: boolean;
    modify?: boolean;
    copy?: boolean;
    annotate?: boolean;
    fillForms?: boolean;
    accessibility?: boolean;
    assemble?: boolean;
    highQualityPrint?: boolean;
}

export interface PdfEncryptionOptions
{
    userPassword?: string;
    ownerPassword?: string;
    algorithm?: "rc4-40" | "rc4-128";
    permissions?: PdfPermissions;
}

export interface PreparedEncryption
{
    version: number;
    revision: number;
    keyLengthBytes: number;
    o: Uint8Array;
    u: Uint8Array;
    p: number;
    fileId: Uint8Array;
    fileKey: Uint8Array;
    encryptObject(objectNumber: number, data: Uint8Array): Uint8Array;
}

const PADDING = new Uint8Array([
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
    0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
    0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
    0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const MD5_SHIFT = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_TABLE = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

const rotl = (value: number, count: number): number => (value << count) | (value >>> (32 - count));

const md5Mix = (index: number, b: number, c: number, d: number): [number, number] =>
{
    if(index < 16) { return [(b & c) | (~b & d), index]; }
    if(index < 32) { return [(d & b) | (~d & c), (5 * index + 1) % 16]; }
    if(index < 48) { return [b ^ c ^ d, (3 * index + 5) % 16]; }
    return [c ^ (b | ~d), (7 * index) % 16];
};

const md5Block = (state: Uint32Array, block: Uint8Array): void =>
{
    const words = new Uint32Array(16);
    for(let i = 0; i < 16; i++)
    {
        const offset = i * 4;
        words[i] = block[offset] | (block[offset + 1] << 8) | (block[offset + 2] << 16) | (block[offset + 3] << 24);
    }
    let a = state[0];
    let b = state[1];
    let c = state[2];
    let d = state[3];
    for(let i = 0; i < 64; i++)
    {
        const [f, g] = md5Mix(i, b, c, d);
        const nextD = d;
        d = c;
        c = b;
        const sum = (a + f + MD5_TABLE[i] + words[g]) >>> 0;
        b = (b + rotl(sum, MD5_SHIFT[i])) >>> 0;
        a = nextD;
    }
    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
};

export const md5 = (input: Uint8Array): Uint8Array =>
{
    const state = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
    const paddedLength = ((input.length + 8) >> 6) * 64 + 64;
    const padded = new Uint8Array(paddedLength);
    padded.set(input);
    padded[input.length] = 0x80;
    const bitLength = input.length * 8;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLength - 8, bitLength >>> 0, true);
    view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true);
    for(let offset = 0; offset < paddedLength; offset += 64)
    {
        md5Block(state, padded.subarray(offset, offset + 64));
    }
    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    for(let i = 0; i < 4; i++) { outView.setUint32(i * 4, state[i], true); }
    return out;
};

export const rc4 = (key: Uint8Array, data: Uint8Array): Uint8Array =>
{
    const s = new Uint8Array(256);
    for(let i = 0; i < 256; i++) { s[i] = i; }
    let j = 0;
    for(let i = 0; i < 256; i++)
    {
        j = (j + s[i] + key[i % key.length]) & 0xff;
        const swap = s[i];
        s[i] = s[j];
        s[j] = swap;
    }
    const out = new Uint8Array(data.length);
    let i = 0;
    j = 0;
    for(let k = 0; k < data.length; k++)
    {
        i = (i + 1) & 0xff;
        j = (j + s[i]) & 0xff;
        const swap = s[i];
        s[i] = s[j];
        s[j] = swap;
        out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
    }
    return out;
};

const concat = (chunks: Uint8Array[]): Uint8Array =>
{
    let total = 0;
    for(const chunk of chunks) { total += chunk.length; }
    const out = new Uint8Array(total);
    let offset = 0;
    for(const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out;
};

const padPassword = (password: string): Uint8Array =>
{
    const bytes = encodeUtf8(password);
    const out = new Uint8Array(32);
    const count = Math.min(32, bytes.length);
    out.set(bytes.subarray(0, count));
    if(count < 32) { out.set(PADDING.subarray(0, 32 - count), count); }
    return out;
};

const xorKey = (key: Uint8Array, value: number): Uint8Array =>
{
    const out = new Uint8Array(key.length);
    for(let i = 0; i < key.length; i++) { out[i] = key[i] ^ value; }
    return out;
};

const computeOwnerValue = (userPassword: string, ownerPassword: string, keyLength: number, revision: number): Uint8Array =>
{
    const source = padPassword(ownerPassword || userPassword);
    let digest = md5(source);
    if(revision >= 3)
    {
        for(let i = 0; i < 50; i++) { digest = md5(digest); }
    }
    const ownerKey = digest.subarray(0, keyLength);
    let data = rc4(ownerKey, padPassword(userPassword));
    if(revision >= 3)
    {
        for(let i = 1; i <= 19; i++) { data = rc4(xorKey(ownerKey, i), data); }
    }
    return data;
};

const computePermissions = (permissions: PdfPermissions | undefined): number =>
{
    const allowed = (flag: boolean | undefined): boolean => flag !== false;
    let value = 0xfffff0c0;
    if(allowed(permissions?.print)) { value |= 0x4; }
    if(allowed(permissions?.modify)) { value |= 0x8; }
    if(allowed(permissions?.copy)) { value |= 0x10; }
    if(allowed(permissions?.annotate)) { value |= 0x20; }
    if(allowed(permissions?.fillForms)) { value |= 0x100; }
    if(allowed(permissions?.accessibility)) { value |= 0x200; }
    if(allowed(permissions?.assemble)) { value |= 0x400; }
    if(allowed(permissions?.highQualityPrint)) { value |= 0x800; }
    return value | 0;
};

const pBytes = (p: number): Uint8Array =>
{
    const out = new Uint8Array(4);
    out[0] = p & 0xff;
    out[1] = (p >>> 8) & 0xff;
    out[2] = (p >>> 16) & 0xff;
    out[3] = (p >>> 24) & 0xff;
    return out;
};

export const prepareEncryption = (
    options: PdfEncryptionOptions,
    seed: Uint8Array,
): PreparedEncryption =>
{
    const keyLength = options.algorithm === "rc4-40" ? 5 : 16;
    const revision = keyLength === 5 ? 2 : 3;
    const version = keyLength === 5 ? 1 : 2;
    const p = computePermissions(options.permissions);
    const fileId = md5(seed);
    const o = computeOwnerValue(options.userPassword ?? "", options.ownerPassword ?? "", keyLength, revision);
    let digest = md5(concat([padPassword(options.userPassword ?? ""), o, pBytes(p), fileId]));
    if(revision >= 3)
    {
        for(let i = 0; i < 50; i++) { digest = md5(digest.subarray(0, keyLength)); }
    }
    const fileKey = digest.slice(0, keyLength);
    let u: Uint8Array;
    if(revision === 2)
    {
        u = rc4(fileKey, PADDING);
    }
    else
    {
        const hash = rc4(fileKey, md5(concat([PADDING, fileId])));
        let value: Uint8Array = new Uint8Array(32);
        value.set(hash);
        for(let i = 1; i <= 19; i++) { value = rc4(xorKey(fileKey, i), value); }
        u = value;
    }
    const encryptObject = (objectNumber: number, data: Uint8Array): Uint8Array =>
    {
        const idBytes = new Uint8Array([
            objectNumber & 0xff, (objectNumber >>> 8) & 0xff, (objectNumber >>> 16) & 0xff, 0, 0,
        ]);
        const objectKey = md5(concat([fileKey, idBytes])).slice(0, Math.min(keyLength + 5, 16));
        return rc4(objectKey, data);
    };
    return {
        version, revision, keyLengthBytes: keyLength, o, u, p, fileId, fileKey, encryptObject,
    };
};
