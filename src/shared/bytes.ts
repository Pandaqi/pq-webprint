const textEncoder = new TextEncoder();

export const encodeAscii = (text: string): Uint8Array =>
{
    const bytes = new Uint8Array(text.length);
    for(let i = 0; i < text.length; i++) { bytes[i] = text.charCodeAt(i) & 0xff; }
    return bytes;
};

export const encodeUtf8 = (text: string): Uint8Array => textEncoder.encode(text);

export const concatBytes = (chunks: Uint8Array[]): Uint8Array =>
{
    let total = 0;
    for(const chunk of chunks) { total += chunk.length; }
    const out = new Uint8Array(total);
    let offset = 0;
    for(const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out;
};

export const formatNumber = (value: number): string =>
{
    if(!Number.isFinite(value)) { return "0"; }
    const rounded = Math.round(value * 10000) / 10000;
    if(rounded === 0) { return "0"; }
    return rounded.toFixed(4).replace(/\.?0+$/, "");
};
