/* Small byte and number helpers shared by the PDF writer. No DOM, no dependencies. */

const textEncoder = new TextEncoder();

/** Encodes PDF syntax (ASCII plus 8-bit characters) to bytes. */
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

/** Compact PDF number: at most four decimals, no trailing zeros, never "-0" or exponent notation. */
export const formatNumber = (value: number): string =>
{
    if(!Number.isFinite(value)) { return "0"; }
    const rounded = Math.round(value * 10000) / 10000;
    if(rounded === 0) { return "0"; }
    return rounded.toFixed(4).replace(/\.?0+$/, "");
};

/** A PDF text string: literal for ASCII, UTF-16BE hex for anything else. */
export const pdfTextString = (value: string): string =>
{
    let ascii = true;
    for(let i = 0; i < value.length; i++)
    {
        const code = value.charCodeAt(i);
        if(code < 32 || code > 126) { ascii = false; break; }
    }

    if(ascii)
    {
        const escaped = value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
        return `(${escaped})`;
    }

    let hex = "FEFF";
    for(let i = 0; i < value.length; i++)
    {
        hex += value.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
    }
    return `<${hex}>`;
};
