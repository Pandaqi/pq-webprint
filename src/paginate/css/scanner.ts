export const isSpaceChar = (ch: string): boolean =>
{
    return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
};

export const isQuoteChar = (ch: string): boolean => ch === '"' || ch === "'";

export const scanQuoted = (text: string, start: number): number =>
{
    const quote = text[start];
    let i = start + 1;
    while(i < text.length)
    {
        const ch = text[i];
        if(ch === "\\") { i += 2; continue; }
        if(ch === quote) { return i + 1; }
        i++;
    }
    return text.length;
};

export const scanCommentEnd = (text: string, start: number): number =>
{
    const end = text.indexOf("*/", start + 2);
    return end < 0 ? text.length : end + 2;
};

export const skipTrivia = (text: string, start: number): number =>
{
    let i = start;
    while(i < text.length)
    {
        const ch = text[i];
        if(isSpaceChar(ch)) { i++; continue; }
        if(ch === "/" && text[i + 1] === "*") { i = scanCommentEnd(text, i); continue; }
        break;
    }
    return i;
};

export const scanParenEnd = (text: string, start: number): number =>
{
    let depth = 1;
    let i = start + 1;
    while(i < text.length)
    {
        const ch = text[i];
        if(isQuoteChar(ch)) { i = scanQuoted(text, i); continue; }
        if(ch === "/" && text[i + 1] === "*") { i = scanCommentEnd(text, i); continue; }
        if(ch === "(") { depth++; i++; continue; }
        if(ch !== ")") { i++; continue; }
        depth--;
        if(depth === 0) { return i + 1; }
        i++;
    }
    return text.length;
};
