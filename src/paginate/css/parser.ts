import { isQuoteChar, isSpaceChar, scanCommentEnd, scanParenEnd, scanQuoted, skipTrivia } from "./scanner";

export interface CssRuleNode
{
    type: "rule";
    prelude: string;
    body: string;
    raw: string;
}

export interface CssAtRuleNode
{
    type: "at";
    name: string;
    prelude: string;
    body: string | null;
    raw: string;
}

export type CssNode = CssRuleNode | CssAtRuleNode;
export type Declaration = [property: string, value: string];

export const MARGIN_BOX_NAMES = [
    "top-left-corner", "top-left", "top-center", "top-right", "top-right-corner",
    "right-top", "right-middle", "right-bottom",
    "bottom-right-corner", "bottom-right", "bottom-center", "bottom-left", "bottom-left-corner",
    "left-bottom", "left-middle", "left-top",
] as const;

export type MarginBoxName = typeof MARGIN_BOX_NAMES[number];

const MARGIN_BOX_SET = new Set<string>(MARGIN_BOX_NAMES);

const copyCommentNewlines = (raw: string): string =>
{
    let out = "";
    for(const ch of raw)
    {
        if(ch === "\n") { out += "\n"; }
    }
    return out;
};

export const stripComments = (css: string): string =>
{
    let out = "";
    let i = 0;
    while(i < css.length)
    {
        const ch = css[i];
        if(isQuoteChar(ch))
        {
            const end = scanQuoted(css, i);
            out += css.slice(i, end);
            i = end;
            continue;
        }
        if(ch !== "/" || css[i + 1] !== "*")
        {
            out += ch;
            i++;
            continue;
        }
        const end = scanCommentEnd(css, i);
        const comment = css.slice(i, end);
        out += copyCommentNewlines(comment);
        const hasNewline = comment.endsWith("\n");
        const needsSpace = !hasNewline && out.length > 0 && !out.endsWith("\n");
        out += needsSpace ? " " : "";
        i = end;
    }
    return out;
};

export const findBlockEnd = (css: string, openIndex: number): number =>
{
    let depth = 0;
    let i = openIndex;
    while(i < css.length)
    {
        const ch = css[i];
        if(isQuoteChar(ch)) { i = scanQuoted(css, i); continue; }
        if(ch === "/" && css[i + 1] === "*") { i = scanCommentEnd(css, i); continue; }
        if(ch === "{") { depth++; i++; continue; }
        if(ch !== "}") { i++; continue; }
        depth--;
        if(depth === 0) { return i; }
        i++;
    }
    return css.length;
};

const scanPrelude = (css: string, start: number): { end: number; terminator: "{" | ";" | null } =>
{
    let i = start;
    let parens = 0;
    let brackets = 0;
    while(i < css.length)
    {
        const ch = css[i];
        if(isQuoteChar(ch)) { i = scanQuoted(css, i); continue; }
        if(ch === "/" && css[i + 1] === "*") { i = scanCommentEnd(css, i); continue; }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "[") { brackets++; i++; continue; }
        if(ch === "]") { brackets = Math.max(0, brackets - 1); i++; continue; }
        if(parens === 0 && brackets === 0 && ch === "{") { return { end: i, terminator: "{" }; }
        if(parens === 0 && brackets === 0 && ch === ";") { return { end: i, terminator: ";" }; }
        i++;
    }
    return { end: css.length, terminator: null };
};

const readAtRule = (css: string, start: number): { node: CssAtRuleNode; next: number } | null =>
{
    if(css[start] !== "@") { return null; }
    let j = start + 1;
    while(j < css.length && /[a-zA-Z0-9_-]/.test(css[j])) { j++; }
    if(j === start + 1) { return null; }
    const name = css.slice(start + 1, j).toLowerCase();
    const scan = scanPrelude(css, j);
    const prelude = css.slice(j, scan.end).trim();
    if(scan.terminator === ";")
    {
        return {
            node: { type: "at", name, prelude, body: null, raw: css.slice(start, scan.end + 1) },
            next: scan.end + 1,
        };
    }
    if(scan.terminator !== "{") { return null; }
    const blockEnd = findBlockEnd(css, scan.end);
    const body = css.slice(scan.end + 1, blockEnd);
    const next = blockEnd < css.length ? blockEnd + 1 : css.length;
    return {
        node: { type: "at", name, prelude, body, raw: css.slice(start, next) },
        next,
    };
};

const readRule = (css: string, start: number): { node: CssRuleNode; next: number } | null =>
{
    const scan = scanPrelude(css, start);
    if(scan.terminator !== "{") { return null; }
    const blockEnd = findBlockEnd(css, scan.end);
    const body = css.slice(scan.end + 1, blockEnd);
    const next = blockEnd < css.length ? blockEnd + 1 : css.length;
    return {
        node: { type: "rule", prelude: css.slice(start, scan.end).trim(), body, raw: css.slice(start, next) },
        next,
    };
};

export const parseStylesheet = (css: string): CssNode[] =>
{
    const nodes: CssNode[] = [];
    let i = 0;
    while(i < css.length)
    {
        i = skipTrivia(css, i);
        i = skipSemicolons(css, i);
        if(i >= css.length) { break; }
        const at = readAtRule(css, i);
        if(at)
        {
            nodes.push(at.node);
            i = at.next;
            continue;
        }
        const rule = readRule(css, i);
        if(rule)
        {
            nodes.push(rule.node);
            i = rule.next;
            continue;
        }
        i++;
    }
    return nodes;
};

const skipSemicolons = (css: string, start: number): number =>
{
    let i = start;
    while(i < css.length && css[i] === ";") { i++; }
    return i;
};

export const splitTopLevel = (value: string, separator: string): string[] =>
{
    const out: string[] = [];
    let start = 0;
    let parens = 0;
    let brackets = 0;
    let i = 0;
    while(i < value.length)
    {
        const ch = value[i];
        if(isQuoteChar(ch)) { i = scanQuoted(value, i); continue; }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "[") { brackets++; i++; continue; }
        if(ch === "]") { brackets = Math.max(0, brackets - 1); i++; continue; }
        if(ch === separator && parens === 0 && brackets === 0)
        {
            out.push(value.slice(start, i));
            start = i + 1;
        }
        i++;
    }
    out.push(value.slice(start));
    return out;
};

const flushWord = (out: string[], current: string): string =>
{
    if(current) { out.push(current); }
    return "";
};

export const splitWhitespaceTopLevel = (value: string): string[] =>
{
    const out: string[] = [];
    let current = "";
    let i = 0;
    while(i < value.length)
    {
        const ch = value[i];
        if(isQuoteChar(ch))
        {
            const end = scanQuoted(value, i);
            current += value.slice(i, end);
            i = end;
            continue;
        }
        if(ch === "(")
        {
            const end = scanParenEnd(value, i);
            current += value.slice(i, end);
            i = end;
            continue;
        }
        if(isSpaceChar(ch))
        {
            current = flushWord(out, current);
            i++;
            continue;
        }
        current += ch;
        i++;
    }
    if(current) { out.push(current); }
    return out;
};

const parseDeclarationChunk = (chunk: string, out: Declaration[]): void =>
{
    const colon = chunk.indexOf(":");
    if(colon < 0) { return; }
    const property = chunk.slice(0, colon).trim().toLowerCase();
    const value = chunk.slice(colon + 1).replace(/\s*!\s*important\s*$/i, "").trim();
    if(!property || !value) { return; }
    out.push([property, value]);
};

const scanDeclarationEnd = (text: string, start: number): number =>
{
    let i = start;
    let parens = 0;
    while(i < text.length)
    {
        const ch = text[i];
        if(isQuoteChar(ch)) { i = scanQuoted(text, i); continue; }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "{" && parens === 0)
        {
            const end = findBlockEnd(text, i);
            i = end < text.length ? end + 1 : text.length;
            continue;
        }
        if(ch === ";" && parens === 0) { return i; }
        i++;
    }
    return text.length;
};

export const parseDeclarations = (body: string): Declaration[] =>
{
    const text = stripComments(body);
    const out: Declaration[] = [];
    let start = 0;
    let i = 0;
    while(i < text.length)
    {
        i = scanDeclarationEnd(text, i);
        parseDeclarationChunk(text.slice(start, i), out);
        start = i + 1;
        i = start;
    }
    return out;
};

export interface ParsedPageBody
{
    declarations: Declaration[];
    marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[];
    footnoteArea: Declaration[];
}

interface MarginBoxBlock
{
    box: { name: MarginBoxName; declarations: Declaration[] } | null;
    footnoteArea: Declaration[] | null;
    next: number;
}

const readMarginBox = (text: string, start: number): MarginBoxBlock | null =>
{
    let j = start + 1;
    while(j < text.length && /[a-zA-Z0-9_-]/.test(text[j])) { j++; }
    const name = text.slice(start + 1, j).toLowerCase();
    const scan = scanPrelude(text, j);
    if(scan.terminator !== "{") { return null; }
    const blockEnd = findBlockEnd(text, scan.end);
    const inner = text.slice(scan.end + 1, blockEnd);
    const next = blockEnd < text.length ? blockEnd + 1 : text.length;
    if(name === "footnote") { return { box: null, footnoteArea: parseDeclarations(inner), next }; }
    if(!MARGIN_BOX_SET.has(name)) { return { box: null, footnoteArea: null, next }; }
    const marginName = MARGIN_BOX_NAMES.find((entry) => entry === name);
    if(!marginName) { return { box: null, footnoteArea: null, next }; }
    return { box: { name: marginName, declarations: parseDeclarations(inner) }, footnoteArea: null, next };
};

const consumeMarginBoxBlock = (
    text: string,
    start: number,
    marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[],
    footnoteArea: Declaration[],
): number =>
{
    const block = readMarginBox(text, start);
    if(block?.box) { marginBoxes.push(block.box); }
    if(block?.footnoteArea) { footnoteArea.push(...block.footnoteArea); }
    return block ? block.next : start + 1;
};

export const parsePageBody = (body: string): ParsedPageBody =>
{
    const text = stripComments(body);
    const declarations: Declaration[] = [];
    const marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[] = [];
    const footnoteArea: Declaration[] = [];
    let i = 0;
    while(i < text.length)
    {
        i = skipPageTrivia(text, i);
        if(i >= text.length) { break; }
        if(text[i] === "@")
        {
            i = consumeMarginBoxBlock(text, i, marginBoxes, footnoteArea);
            continue;
        }
        const end = scanDeclarationEnd(text, i);
        parseDeclarationChunk(text.slice(i, end), declarations);
        i = end + 1;
    }
    return { declarations, marginBoxes, footnoteArea };
};

const skipPageTrivia = (text: string, start: number): number =>
{
    let i = skipTrivia(text, start);
    while(i < text.length && text[i] === ";") { i = skipTrivia(text, i + 1); }
    return i;
};
