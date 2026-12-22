import type { ResolvedDecoration } from "./core/types";

export interface PdfInlineRun
{
    text: string;
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
}

export interface PdfListItem
{
    runs: PdfInlineRun[];
    depth: number;
}

export type PdfBlock =
    | { type: "heading"; level: number; runs: PdfInlineRun[]; text: string }
    | { type: "paragraph"; runs: PdfInlineRun[] }
    | { type: "list"; ordered: boolean; items: PdfListItem[] }
    | { type: "quote"; blocks: PdfBlock[] }
    | { type: "code"; text: string }
    | { type: "rule" }
    | { type: "image"; src: string; alt?: string }
    | { type: "decoration"; decoration: ResolvedDecoration }
    | { type: "pagebreak" };

export interface ParsedDataUrl
{
    mime: string;
    bytes: Uint8Array;
}

const decodeEntities = (value: string): string =>
{
    return value
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&");
};

export const parseDataUrl = (src: string): ParsedDataUrl | null =>
{
    const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(src);
    if(!match) { return null; }
    try
    {
        const raw = match[2] ? atob(match[3]) : decodeURIComponent(match[3]);
        const bytes = new Uint8Array(raw.length);
        for(let index = 0; index < raw.length; index++) { bytes[index] = raw.charCodeAt(index); }
        return { mime: (match[1] ?? "application/octet-stream").toLowerCase(), bytes };
    }
    catch
    {
        return null;
    }
};

const pushRun = (runs: PdfInlineRun[], text: string, style: { bold: boolean; italic: boolean; code: boolean }): void =>
{
    if(!text) { return; }
    const previous = runs[runs.length - 1];
    const same = previous && !!previous.bold === style.bold && !!previous.italic === style.italic && !!previous.code === style.code;
    if(same) { previous.text += text; return; }
    runs.push({ text, bold: style.bold || undefined, italic: style.italic || undefined, code: style.code || undefined });
};

export const parseInlineRuns = (html: string): PdfInlineRun[] =>
{
    const runs: PdfInlineRun[] = [];
    let bold = 0;
    let italic = 0;
    let code = 0;
    const pattern = /<[^>]*>|[^<]+/g;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(html)) !== null)
    {
        const token = match[0];
        if(!token.startsWith("<"))
        {
            pushRun(runs, decodeEntities(token), { bold: bold > 0, italic: italic > 0, code: code > 0 });
            continue;
        }
        const closing = token.startsWith("</");
        const nameMatch = /^<\/?\s*([a-zA-Z0-9]+)/.exec(token);
        const name = (nameMatch?.[1] ?? "").toLowerCase();
        const delta = closing ? -1 : 1;
        if(name === "strong" || name === "b") { bold = Math.max(0, bold + delta); }
        if(name === "em" || name === "i") { italic = Math.max(0, italic + delta); }
        if(name === "code" || name === "kbd" || name === "samp") { code = Math.max(0, code + delta); }
        if(name === "br" && !closing) { pushRun(runs, "\n", { bold: bold > 0, italic: italic > 0, code: code > 0 }); }
    }
    return runs;
};

export const runsText = (runs: PdfInlineRun[]): string =>
{
    return runs.map((run) => run.text).join("").replace(/\s+/g, " ").trim();
};

interface NestedListRange
{
    start: number;
    end: number;
    tag: string;
    inner: string;
}

const popNestedRange = (
    stack: { start: number; innerStart: number; tag: string }[],
    ranges: NestedListRange[],
    closeIndex: number,
    closeLength: number,
    html: string,
): void =>
{
    const open = stack.pop();
    if(!open || stack.length > 0) { return; }
    ranges.push({ start: open.start, end: closeIndex + closeLength, tag: open.tag, inner: html.slice(open.innerStart, closeIndex) });
};

const splitNestedLists = (html: string): { text: string; lists: { tag: string; inner: string }[] } =>
{
    const ranges: NestedListRange[] = [];
    const stack: { start: number; innerStart: number; tag: string }[] = [];
    const pattern = /<(\/?)(ul|ol)\b[^>]*>/gi;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(html)) !== null)
    {
        if(match[1] === "/") { popNestedRange(stack, ranges, match.index, match[0].length, html); continue; }
        stack.push({ start: match.index, innerStart: match.index + match[0].length, tag: match[2].toLowerCase() });
    }
    let text = html;
    for(let index = ranges.length - 1; index >= 0; index--)
    {
        text = `${text.slice(0, ranges[index].start)} ${text.slice(ranges[index].end)}`;
    }
    return { text, lists: ranges.map((range) => ({ tag: range.tag, inner: range.inner })) };
};

const scanListItems = (inner: string, depth: number, items: PdfListItem[]): void =>
{
    const pattern = /<(\/?)(ul|ol|li)\b[^>]*>/gi;
    let match: RegExpExecArray | null = null;
    let listDepth = 0;
    let itemStart = -1;
    while((match = pattern.exec(inner)) !== null)
    {
        const closing = match[1] === "/";
        const tag = match[2].toLowerCase();
        if(tag !== "li") { listDepth += closing ? -1 : 1; continue; }
        if(listDepth !== 0) { continue; }
        if(!closing) { itemStart = match.index + match[0].length; continue; }
        if(itemStart < 0) { continue; }
        const itemHtml = inner.slice(itemStart, match.index);
        itemStart = -1;
        const split = splitNestedLists(itemHtml);
        const runs = parseInlineRuns(split.text);
        if(runsText(runs)) { items.push({ runs, depth }); }
        for(const nested of split.lists) { scanListItems(nested.inner, depth + 1, items); }
    }
};

const findListEnd = (html: string, start: number): { innerEnd: number; end: number } =>
{
    const pattern = /<(\/?)(ul|ol)\b[^>]*>/gi;
    pattern.lastIndex = start;
    let match: RegExpExecArray | null = null;
    let depth = 0;
    let innerEnd = html.length;
    while((match = pattern.exec(html)) !== null)
    {
        if(match[1] !== "/") { depth++; continue; }
        depth--;
        if(depth === 0) { innerEnd = match.index; return { innerEnd, end: match.index + match[0].length }; }
    }
    return { innerEnd, end: html.length };
};

const attrValue = (tag: string, name: string): string | undefined =>
{
    const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
    const match = pattern.exec(tag);
    if(!match) { return undefined; }
    return decodeEntities(match[1] ?? match[2] ?? "");
};

const pushGapText = (blocks: PdfBlock[], gap: string): void =>
{
    if(!/<[a-z!/]/i.test(gap) && !gap.trim()) { return; }
    const stripped = gap.replace(/<[^>]*>/g, " ");
    const text = decodeEntities(stripped).replace(/\s+/g, " ").trim();
    if(!text) { return; }
    blocks.push({ type: "paragraph", runs: [{ text }] });
};

const pushHeadingBlock = (blocks: PdfBlock[], tag: string, inner: string): void =>
{
    const runs = parseInlineRuns(inner);
    const text = runsText(runs);
    if(!text) { return; }
    blocks.push({ type: "heading", level: Number(tag.slice(1)), runs, text });
};

const pushParagraphBlock = (blocks: PdfBlock[], inner: string): void =>
{
    const runs = parseInlineRuns(inner);
    if(!runsText(runs)) { return; }
    blocks.push({ type: "paragraph", runs });
};

const pushTextSegment = (blocks: PdfBlock[], segment: string): void =>
{
    if(!segment.replace(/<[^>]*>/g, "").trim()) { return; }
    pushParagraphBlock(blocks, segment);
};

const pushListBlock = (blocks: PdfBlock[], html: string, start: number, ordered: boolean): number =>
{
    const listEnd = findListEnd(html, start);
    const openEnd = html.indexOf(">", start);
    const inner = html.slice(openEnd + 1, listEnd.innerEnd);
    const items: PdfListItem[] = [];
    scanListItems(inner, 0, items);
    if(items.length > 0) { blocks.push({ type: "list", ordered, items }); }
    return listEnd.end;
};

const pushImageBlock = (blocks: PdfBlock[], tagText: string): void =>
{
    const src = attrValue(tagText, "src");
    if(!src) { return; }
    blocks.push({ type: "image", src, alt: attrValue(tagText, "alt") });
};

const pushParagraphContent = (blocks: PdfBlock[], inner: string): void =>
{
    const pattern = /<img\b[^>]*>/gi;
    let cursor = 0;
    let match: RegExpExecArray | null = null;
    let found = false;
    while((match = pattern.exec(inner)) !== null)
    {
        found = true;
        pushTextSegment(blocks, inner.slice(cursor, match.index));
        pushImageBlock(blocks, match[0]);
        cursor = match.index + match[0].length;
    }
    if(!found) { pushParagraphBlock(blocks, inner); return; }
    pushTextSegment(blocks, inner.slice(cursor));
};

const pushContainerBlock = (blocks: PdfBlock[], tag: string, inner: string): void =>
{
    if(tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6")
    {
        pushHeadingBlock(blocks, tag, inner);
        return;
    }
    if(tag === "p") { pushParagraphContent(blocks, inner); return; }
    if(tag === "pre")
    {
        const text = decodeEntities(inner.replace(/<[^>]*>/g, "").replace(/\r\n?/g, "\n"));
        blocks.push({ type: "code", text: text.replace(/\n+$/, "") });
        return;
    }
    if(tag === "blockquote") { blocks.push({ type: "quote", blocks: parseChapterBlocks(inner) }); }
};

export const parseChapterBlocks = (html: string): PdfBlock[] =>
{
    const blocks: PdfBlock[] = [];
    const openPattern = /<(h[1-6]|p|pre|blockquote|hr|img|ul|ol)\b/gi;
    let cursor = 0;
    let match: RegExpExecArray | null = null;
    while((match = openPattern.exec(html)) !== null)
    {
        const tag = match[1].toLowerCase();
        const start = match.index;
        if(start < cursor) { continue; }
        pushGapText(blocks, html.slice(cursor, start));
        if(tag === "ul" || tag === "ol")
        {
            cursor = pushListBlock(blocks, html, start, tag === "ol");
            openPattern.lastIndex = cursor;
            continue;
        }
        const openEnd = html.indexOf(">", start);
        const tagText = html.slice(start, openEnd + 1);
        if(tag === "hr") { blocks.push({ type: "rule" }); cursor = openEnd + 1; openPattern.lastIndex = cursor; continue; }
        if(tag === "img")
        {
            pushImageBlock(blocks, tagText);
            cursor = openEnd + 1;
            openPattern.lastIndex = cursor;
            continue;
        }
        const closePattern = new RegExp(`<\\/${tag}\\s*>`, "gi");
        closePattern.lastIndex = openEnd + 1;
        const closeMatch = closePattern.exec(html);
        const innerEnd = closeMatch ? closeMatch.index : html.length;
        pushContainerBlock(blocks, tag, html.slice(openEnd + 1, innerEnd));
        cursor = closeMatch ? closeMatch.index + closeMatch[0].length : html.length;
        openPattern.lastIndex = cursor;
    }
    pushGapText(blocks, html.slice(cursor));
    return blocks;
};
