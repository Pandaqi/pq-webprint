import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import * as pdf from "@pandaqi/pq-webprint/pdf";

const latin1 = (bytes: Uint8Array): string =>
{
    let out = "";
    for(const byte of bytes) { out += String.fromCharCode(byte); }
    return out;
};

const ascii = (text: string): Uint8Array => TextEncoder.prototype.encode.call(new TextEncoder(), text) as Uint8Array;

const concat = (parts: Uint8Array[]): Uint8Array =>
{
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for(const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
};

const u32 = (value: number): Uint8Array => new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);

const pngChunk = (type: string, data: Uint8Array): Uint8Array =>
{
    const typeBytes = ascii(type);
    return concat([u32(data.length), typeBytes, data, u32(0)]);
};

const makePng = (width: number, height: number, colorType: number, idatRaw: Uint8Array, extra: Uint8Array[] = [], bitDepth = 8): Uint8Array =>
{
    const ihdr = concat([u32(width), u32(height), new Uint8Array([bitDepth, colorType, 0, 0, 0])]);
    return concat([
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk("IHDR", ihdr),
        ...extra,
        pngChunk("IDAT", pdf.storedZlibBytes(idatRaw)),
        pngChunk("IEND", new Uint8Array()),
    ]);
};

test("PNG decoder handles truecolor and grayscale tRNS keys even when PLTE is present", () =>
{
    const plte = pngChunk("PLTE", new Uint8Array([1, 2, 3, 4, 5, 6]));
    const rgbRaw = new Uint8Array([0, 255, 0, 0, 0, 255, 0, 0]);
    const rgbPng = makePng(2, 1, 2, rgbRaw, [plte, pngChunk("tRNS", new Uint8Array([0, 255, 0, 0, 0, 0]))]);
    const rgb = pdf.decodePng(rgbPng);
    expect(Array.from(rgb.rgba)).toEqual([255, 0, 0, 0, 0, 255, 0, 255]);
    expect(rgb.hasAlpha).toBe(true);

    const grayRaw = new Uint8Array([0, 127, 64]);
    const grayPng = makePng(2, 1, 0, grayRaw, [plte, pngChunk("tRNS", new Uint8Array([0, 127]))]);
    const gray = pdf.decodePng(grayPng);
    expect(Array.from(gray.rgba)).toEqual([127, 127, 127, 0, 64, 64, 64, 255]);
});

test("PNG decoder handles palette alpha and 16-bit truecolor samples", () =>
{
    const palette = pngChunk("PLTE", new Uint8Array([255, 0, 0, 0, 255, 0]));
    const trns = pngChunk("tRNS", new Uint8Array([128]));
    const indices = new Uint8Array([0, 0, 1]);
    const indexed = pdf.decodePng(makePng(2, 1, 3, indices, [palette, trns]));
    expect(Array.from(indexed.rgba)).toEqual([255, 0, 0, 128, 0, 255, 0, 255]);

    const rgb16 = new Uint8Array([0, 0xff, 0xff, 0x80, 0x00, 0x00, 0x00, 0x34, 0x12, 0x00, 0x00, 0xff, 0xff]);
    const decoded16 = pdf.decodePng(makePng(2, 1, 2, rgb16, [], 16));
    expect(Array.from(decoded16.rgba)).toEqual([255, 128, 0, 255, 52, 0, 255, 255]);
});

test("PNG decoder unfilters all PNG row filters", () =>
{
    const raw = new Uint8Array([
        1, 10, 20,
        2, 5, 5,
        3, 10, 10,
        4, 1, 2,
    ]);
    const decoded = pdf.decodePng(makePng(2, 4, 0, raw));
    const firstChannels: number[] = [];
    for(let i = 0; i < decoded.rgba.length; i += 4) { firstChannels.push(decoded.rgba[i]); }
    expect(firstChannels).toEqual([10, 30, 15, 35, 17, 36, 18, 38]);
});

const buildMinimalTtf = (): Uint8Array =>
{
    const tables = new Map<string, Uint8Array>();
    const head = new Uint8Array(54);
    const headView = new DataView(head.buffer);
    headView.setUint32(0, 0x00010000);
    headView.setUint32(12, 0x5f0f3cf5);
    headView.setUint16(18, 1000);
    headView.setInt16(36, 0);
    headView.setInt16(38, -200);
    headView.setInt16(40, 1000);
    headView.setInt16(42, 800);
    tables.set("head", head);

    const hhea = new Uint8Array(36);
    const hheaView = new DataView(hhea.buffer);
    hheaView.setUint32(0, 0x00010000);
    hheaView.setInt16(4, 800);
    hheaView.setInt16(6, -200);
    hheaView.setUint16(10, 600);
    hheaView.setUint16(34, 2);
    tables.set("hhea", hhea);

    const maxp = new Uint8Array(32);
    new DataView(maxp.buffer).setUint32(0, 0x00010000);
    new DataView(maxp.buffer).setUint16(4, 2);
    tables.set("maxp", maxp);

    const hmtx = new Uint8Array(8);
    const hmtxView = new DataView(hmtx.buffer);
    hmtxView.setUint16(0, 500);
    hmtxView.setUint16(4, 600);
    hmtxView.setUint16(6, 50);
    tables.set("hmtx", hmtx);

    const cmap = new Uint8Array(44);
    const cmapView = new DataView(cmap.buffer);
    cmapView.setUint16(2, 1);
    cmapView.setUint16(4, 3);
    cmapView.setUint16(6, 1);
    cmapView.setUint32(8, 12);
    cmapView.setUint16(12, 4);
    cmapView.setUint16(14, 32);
    cmapView.setUint16(18, 4);
    cmapView.setUint16(20, 4);
    cmapView.setUint16(22, 1);
    cmapView.setUint16(26, 65);
    cmapView.setUint16(28, 0xffff);
    cmapView.setUint16(32, 65);
    cmapView.setUint16(34, 0xffff);
    cmapView.setUint16(36, 0xffc0);
    cmapView.setUint16(38, 1);
    tables.set("cmap", cmap);
    tables.set("name", new Uint8Array(6));
    const post = new Uint8Array(32);
    new DataView(post.buffer).setUint32(0, 0x00030000);
    tables.set("post", post);
    tables.set("loca", new Uint8Array(4));
    tables.set("glyf", new Uint8Array(0));

    const tags = [...tables.keys()].sort();
    const headerSize = 12 + tags.length * 16;
    const offsetMap = new Map<string, number>();
    let offset = headerSize;
    for(const tag of tags)
    {
        offsetMap.set(tag, offset);
        offset += (tables.get(tag) as Uint8Array).length + ((4 - ((offset + (tables.get(tag) as Uint8Array).length) % 4)) % 4);
    }
    const out = new Uint8Array(offset);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x00010000);
    view.setUint16(4, tags.length);
    view.setUint16(6, 128);
    view.setUint16(8, 3);
    view.setUint16(10, tags.length * 16 - 128);
    tags.forEach((tag, index) =>
    {
        const entry = 12 + index * 16;
        for(let i = 0; i < 4; i++) { out[entry + i] = tag.charCodeAt(i); }
        const data = tables.get(tag) as Uint8Array;
        view.setUint32(entry + 8, offsetMap.get(tag) as number);
        view.setUint32(12 + index * 16 + 4, 0);
        view.setUint32(entry + 12, data.length);
        out.set(data, offsetMap.get(tag) as number);
    });
    return out;
};

test("PDF embeds parsed TrueType fonts with ToUnicode and CIDToGIDMap", () =>
{
    const ttfBytes = buildMinimalTtf();
    const parsed = pdf.parseTrueTypeFont(ttfBytes);
    expect(parsed.unitsPerEm).toBe(1000);
    expect(parsed.ascent).toBe(800);
    expect(parsed.descent).toBe(-200);
    expect(parsed.numGlyphs).toBe(2);
    expect(parsed.glyphForCodePoint(65)).toBe(1);
    expect(parsed.advanceOf(1)).toBe(600);
    expect(parsed.fontName).toBe("PQFont");
    expect(() => pdf.parseTrueTypeFont(new Uint8Array([1, 2, 3]))).toThrow();

    const doc = new pdf.PdfDocument();
    const handle = doc.addFont(ttfBytes, { name: "TestFont", key: "test" });
    expect(doc.addFont(ttfBytes, { name: "Other", key: "test" })).toBe(handle);
    expect(handle.kind).toBe("truetype");
    expect(handle.baseName).toBe("TestFont");
    expect(handle.embeddedName).toBe("PQFont1");
    const page = doc.addPage({ width: 200, height: 200 });
    const width = doc.measureText("AA", { font: handle, size: 12 });
    expect(width).toBeCloseTo(14.4, 2);
    page.drawText("AA", { x: 10, y: 20, font: handle, size: 12 });
    const text = latin1(doc.toBytes());
    expect(text).toContain("/Subtype /Type0");
    expect(text).toContain("/Encoding /Identity-H");
    expect(text).toContain("/Subtype /CIDFontType2");
    expect(text).toContain("/CIDToGIDMap /Identity");
    expect(text).toContain("/BaseFont /PQFont1");
    expect(text).toContain("/FontFile2");
    expect(text).toContain("/Length1");
    expect(text).toContain("/ToUnicode");
    expect(text).toContain("/Registry (Adobe)");
    expect(text).toContain("/W [1 [600]]");
    expect(text).toContain("<00010001> Tj");
    expect(text).toContain("beginbfchar");
});

const PADDING = new Uint8Array([
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
    0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const md5 = (parts: Uint8Array[]): Uint8Array =>
{
    const hash = createHash("md5");
    for(const part of parts) { hash.update(part); }
    return new Uint8Array(hash.digest());
};

const padPassword = (password: string): Uint8Array =>
{
    const raw = ascii(password).slice(0, 32);
    const out = new Uint8Array(32);
    out.set(raw, 0);
    out.set(PADDING.subarray(0, 32 - raw.length), raw.length);
    return out;
};

const rc4 = (key: Uint8Array, data: Uint8Array): Uint8Array =>
{
    const state = new Uint8Array(256);
    for(let i = 0; i < 256; i++) { state[i] = i; }
    let j = 0;
    for(let i = 0; i < 256; i++)
    {
        j = (j + state[i] + key[i % key.length]) & 255;
        const swap = state[i]; state[i] = state[j]; state[j] = swap;
    }
    const out = new Uint8Array(data.length);
    let a = 0; j = 0;
    for(let k = 0; k < data.length; k++)
    {
        a = (a + 1) & 255;
        j = (j + state[a]) & 255;
        const swap = state[a]; state[a] = state[j]; state[j] = swap;
        out[k] = data[k] ^ state[(state[a] + state[j]) & 255];
    }
    return out;
};

const xorKey = (key: Uint8Array, value: number): Uint8Array => key.map((byte) => byte ^ value);

const ownerValue = (user: string, owner: string, revision: number, keyLength: number): Uint8Array =>
{
    let digest = md5([padPassword(owner)]);
    if(revision >= 3)
    {
        for(let i = 0; i < 50; i++) { digest = md5([digest]); }
    }
    const ownerKey = digest.slice(0, keyLength);
    let value = rc4(ownerKey, padPassword(user));
    if(revision < 3) { return value; }
    for(let i = 1; i <= 19; i++) { value = rc4(xorKey(ownerKey, i), value); }
    return value;
};

const hexBytes = (text: string): Uint8Array =>
{
    const out = new Uint8Array(text.length / 2);
    for(let i = 0; i < out.length; i++) { out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16); }
    return out;
};

const hexString = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("");

const extractStream = (text: string, objectNumber: number): Uint8Array =>
{
    const marker = `\n${objectNumber} 0 obj\n`;
    const start = text.indexOf(marker);
    expect(start).toBeGreaterThanOrEqual(0);
    const streamStart = text.indexOf("stream\n", start) + 7;
    const streamEnd = text.indexOf("\nendstream", streamStart);
    return Uint8Array.from(text.slice(streamStart, streamEnd), (char) => char.charCodeAt(0));
};

const objectKey = (fileKey: Uint8Array, objectNumber: number, keyLength: number): Uint8Array =>
{
    const suffix = new Uint8Array([objectNumber & 0xff, (objectNumber >> 8) & 0xff, (objectNumber >> 16) & 0xff, 0, 0]);
    return md5([fileKey, suffix]).slice(0, Math.min(keyLength + 5, 16));
};

const verifyEncryptedPdf = (doc: pdf.PdfDocument, user: string, owner: string, keyLength: number, revision: number, expectedP: number): void =>
{
    const bytes = doc.toBytes();
    const text = latin1(bytes);
    const encMatch = /\/O <([0-9A-F]+)> \/U <([0-9A-F]+)> \/P (-?\d+)/.exec(text);
    expect(encMatch).not.toBeNull();
    if(!encMatch) { return; }
    const o = hexBytes(encMatch[1]);
    const u = hexBytes(encMatch[2]);
    const p = Number(encMatch[3]);
    const idMatch = /\/ID \[<([0-9A-F]+)> <([0-9A-F]+)>\]/.exec(text);
    expect(idMatch).not.toBeNull();
    if(!idMatch) { return; }
    const fileId = hexBytes(idMatch[1]);
    const pBytes = new Uint8Array([p & 0xff, (p >>> 8) & 0xff, (p >>> 16) & 0xff, (p >>> 24) & 0xff]);
    expect(p).toBe(expectedP);
    expect(hexString(o)).toBe(hexString(ownerValue(user, owner, revision, keyLength)));

    let fileKey = md5([padPassword(user), o, pBytes, fileId]);
    if(revision >= 3)
    {
        const rounds: Uint8Array[] = [];
        for(let i = 0; i < 50; i++) { fileKey = md5([fileKey]); rounds.push(fileKey); }
        fileKey = fileKey.slice(0, keyLength);
    }
    else { fileKey = fileKey.slice(0, keyLength); }

    let expectedU: Uint8Array;
    if(revision === 2) { expectedU = rc4(fileKey, PADDING); }
    else
    {
        const first = rc4(fileKey, md5([PADDING, fileId]));
        const block = new Uint8Array(32);
        block.set(first, 0);
        expectedU = block;
        for(let i = 1; i <= 19; i++) { expectedU = rc4(xorKey(fileKey, i), expectedU); }
    }
    expect(hexString(u.slice(0, 32))).toBe(hexString(expectedU.slice(0, 32)));

    const infoTitle = /3 0 obj\n<<[^\n]*\/Title <([0-9A-F]+)>/.exec(text);
    expect(infoTitle).not.toBeNull();
    if(infoTitle)
    {
        const decrypted = rc4(objectKey(fileKey, 3, keyLength), hexBytes(infoTitle[1]));
        expect(latin1(decrypted)).toBe("Secret Title");
    }
    const pageObject = /(\d+) 0 obj\n<< \/Type \/Page \/Parent 2 0 R[^\n]*\/Contents (\d+) 0 R/.exec(text);
    expect(pageObject).not.toBeNull();
    if(pageObject)
    {
        const content = extractStream(text, Number(pageObject[2]));
        const decrypted = rc4(objectKey(fileKey, Number(pageObject[2]), keyLength), content);
        expect(latin1(decrypted)).toContain("Secret Body");
    }
    const formObject = /(\d+) 0 obj\n<< \/FT \/Tx \/T <([0-9A-F]+)>[^\n]*\/V <([0-9A-F]+)>[^\n]*\/DA <([0-9A-F]+)>/.exec(text);
    expect(formObject).not.toBeNull();
    if(formObject)
    {
        const id = Number(formObject[1]);
        const key = objectKey(fileKey, id, keyLength);
        expect(latin1(rc4(key, hexBytes(formObject[2])))).toBe("fullName");
        expect(latin1(rc4(key, hexBytes(formObject[3])))).toBe("Ada");
        expect(latin1(rc4(key, hexBytes(formObject[4])))).toBe("/Helv 12 Tf 0 g");
    }
};

test("RC4-40 encryption matches an independent PDF Standard Security implementation", () =>
{
    const doc = new pdf.PdfDocument({ title: "Secret Title", author: "Tester" });
    const page = doc.addPage({ width: 200, height: 200 });
    page.drawText("Secret Body", { x: 10, y: 50, size: 12 });
    page.addFormField({ type: "text", name: "fullName", x: 10, y: 10, width: 100, height: 20, value: "Ada" });
    doc.setEncryption({ userPassword: "user", ownerPassword: "owner", algorithm: "rc4-40", permissions: { print: false, copy: false } });
    const text = latin1(doc.toBytes());
    expect(text).toContain("/Filter /Standard /V 1 /R 2");
    verifyEncryptedPdf(doc, "user", "owner", 5, 2, (0xfffff0c0 | 0xf28) | 0);
});

test("RC4-128 encryption matches an independent implementation and encrypts strings", () =>
{
    const doc = new pdf.PdfDocument({ title: "Secret Title" });
    const page = doc.addPage({ width: 200, height: 200 });
    page.drawText("Secret Body", { x: 10, y: 50, size: 12 });
    page.addFormField({ type: "text", name: "fullName", x: 10, y: 10, width: 100, height: 20, value: "Ada" });
    page.addLinkAnnotation({ x: 1, y: 1, width: 10, height: 10, target: { url: "https://example.test/secret" } });
    doc.setEncryption({ userPassword: "user", ownerPassword: "owner", algorithm: "rc4-128", permissions: { print: false, copy: false } });
    const bytes = doc.toBytes();
    const text = latin1(bytes);
    expect(text).toContain("/Filter /Standard /V 2 /R 3 /Length 128");
    expect(text).toContain("/Encrypt");
    expect(text).not.toContain("(Secret Title)");
    expect(text).not.toContain("(Secret Body)");
    verifyEncryptedPdf(doc, "user", "owner", 16, 3, (0xfffff0c0 | 0xf28) | 0);
});

test("encryption can be disabled again and baseline unencrypted output stays stable", () =>
{
    const doc = new pdf.PdfDocument({ title: "Plain" });
    doc.addPage({ width: 72, height: 72 });
    const baseline = doc.toBytes();
    doc.setEncryption({ algorithm: "rc4-40", userPassword: "x" });
    expect(latin1(doc.toBytes())).toContain("/Encrypt");
    doc.setEncryption(undefined);
    expect(Array.from(doc.toBytes())).toEqual(Array.from(baseline));
});
