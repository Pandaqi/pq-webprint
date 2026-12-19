export { concatBytes, encodeAscii, encodeUtf8, formatNumber } from "../shared/bytes";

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
