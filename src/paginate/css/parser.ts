/* A compact CSS block parser.
 *
 * The engine only needs three things from a stylesheet: top-level rules (to find break/string/page
 * declarations), @page blocks (size, margins, margin boxes) and @media blocks (to unwrap print
 * rules for on-screen measurement). A full CSS AST library (css-tree, as Paged.js uses) is far more
 * code than that. This scanner keeps the raw text of every block and parses declarations on demand.
 */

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

/** Removes comments without touching strings. */
export const stripComments = (css: string): string =>
{
    let out = "";
    let i = 0;
    let quote = "";
    const length = css.length;
    while(i < length)
    {
        const ch = css[i];
        if(quote)
        {
            out += ch;
            if(ch === "\\" && i + 1 < length) { out += css[i + 1]; i += 2; continue; }
            if(ch === quote) { quote = ""; }
            i++;
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; out += ch; i++; continue; }
        if(ch === "/" && css[i + 1] === "*")
        {
            const end = css.indexOf("*/", i + 2);
            const stop = end < 0 ? length : end + 2;
            // keep line structure for readability of emitted CSS
            for(let j = i; j < stop; j++) { if(css[j] === "\n") { out += "\n"; } }
            if(stop > i && css[stop - 1] !== "\n" && out.length > 0 && out[out.length - 1] !== "\n") { out += " "; }
            i = stop;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
};

/** Finds the index of the closing brace matching the `{` at openIndex (or css.length if missing). */
export const findBlockEnd = (css: string, openIndex: number): number =>
{
    let depth = 0;
    let quote = "";
    let i = openIndex;
    const length = css.length;
    while(i < length)
    {
        const ch = css[i];
        if(quote)
        {
            if(ch === "\\") { i += 2; continue; }
            if(ch === quote) { quote = ""; }
            i++;
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; i++; continue; }
        if(ch === "/" && css[i + 1] === "*")
        {
            const end = css.indexOf("*/", i + 2);
            i = end < 0 ? length : end + 2;
            continue;
        }
        if(ch === "{") { depth++; }
        else if(ch === "}")
        {
            depth--;
            if(depth === 0) { return i; }
        }
        i++;
    }
    return length;
};

const scanPrelude = (css: string, start: number): { end: number; terminator: "{" | ";" | null } =>
{
    let i = start;
    let quote = "";
    let parens = 0;
    let brackets = 0;
    const length = css.length;
    while(i < length)
    {
        const ch = css[i];
        if(quote)
        {
            if(ch === "\\") { i += 2; continue; }
            if(ch === quote) { quote = ""; }
            i++;
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; i++; continue; }
        if(ch === "/" && css[i + 1] === "*")
        {
            const end = css.indexOf("*/", i + 2);
            i = end < 0 ? length : end + 2;
            continue;
        }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "[") { brackets++; i++; continue; }
        if(ch === "]") { brackets = Math.max(0, brackets - 1); i++; continue; }
        if(parens === 0 && brackets === 0)
        {
            if(ch === "{") { return { end: i, terminator: "{" }; }
            if(ch === ";") { return { end: i, terminator: ";" }; }
        }
        i++;
    }
    return { end: length, terminator: null };
};

export const parseStylesheet = (css: string): CssNode[] =>
{
    const nodes: CssNode[] = [];
    const length = css.length;
    let i = 0;
    while(i < length)
    {
        // skip whitespace, stray semicolons and comments
        while(i < length)
        {
            const ch = css[i];
            if(ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === ";") { i++; continue; }
            if(ch === "/" && css[i + 1] === "*")
            {
                const end = css.indexOf("*/", i + 2);
                i = end < 0 ? length : end + 2;
                continue;
            }
            break;
        }
        if(i >= length) { break; }
        const start = i;

        if(css[i] === "@")
        {
            let j = i + 1;
            while(j < length && /[a-zA-Z0-9_-]/.test(css[j])) { j++; }
            const name = css.slice(i + 1, j).toLowerCase();
            const scan = scanPrelude(css, j);
            const prelude = css.slice(j, scan.end).trim();
            if(scan.terminator === ";")
            {
                nodes.push({ type: "at", name, prelude, body: null, raw: css.slice(start, scan.end + 1) });
                i = scan.end + 1;
                continue;
            }
            if(scan.terminator === "{")
            {
                const blockEnd = findBlockEnd(css, scan.end);
                const body = css.slice(scan.end + 1, blockEnd);
                const endPos = blockEnd < length ? blockEnd + 1 : length;
                nodes.push({ type: "at", name, prelude, body, raw: css.slice(start, endPos) });
                i = endPos;
                continue;
            }
            i = Math.max(scan.end, i + 1);
            continue;
        }

        const scan = scanPrelude(css, i);
        if(scan.terminator !== "{")
        {
            i = Math.max(scan.end, i + 1);
            continue;
        }
        const blockEnd = findBlockEnd(css, scan.end);
        const body = css.slice(scan.end + 1, blockEnd);
        const endPos = blockEnd < length ? blockEnd + 1 : length;
        nodes.push({ type: "rule", prelude: css.slice(i, scan.end).trim(), body, raw: css.slice(start, endPos) });
        i = endPos;
    }
    return nodes;
};

/** Splits on a single-character separator, ignoring separators inside strings, parens and brackets. */
export const splitTopLevel = (value: string, separator: string): string[] =>
{
    const out: string[] = [];
    let start = 0;
    let quote = "";
    let parens = 0;
    let brackets = 0;
    for(let i = 0; i < value.length; i++)
    {
        const ch = value[i];
        if(quote)
        {
            if(ch === "\\") { i++; continue; }
            if(ch === quote) { quote = ""; }
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; continue; }
        if(ch === "(") { parens++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); continue; }
        if(ch === "[") { brackets++; continue; }
        if(ch === "]") { brackets = Math.max(0, brackets - 1); continue; }
        if(ch === separator && parens === 0 && brackets === 0)
        {
            out.push(value.slice(start, i));
            start = i + 1;
        }
    }
    out.push(value.slice(start));
    return out;
};

/** Splits a CSS value on whitespace, keeping function calls and strings intact. */
export const splitWhitespaceTopLevel = (value: string): string[] =>
{
    const out: string[] = [];
    let current = "";
    let quote = "";
    let parens = 0;
    for(let i = 0; i < value.length; i++)
    {
        const ch = value[i];
        if(quote)
        {
            current += ch;
            if(ch === "\\" && i + 1 < value.length) { current += value[++i]; continue; }
            if(ch === quote) { quote = ""; }
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
        if(ch === "(") { parens++; current += ch; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); current += ch; continue; }
        if(parens === 0 && /\s/.test(ch))
        {
            if(current) { out.push(current); current = ""; }
            continue;
        }
        current += ch;
    }
    if(current) { out.push(current); }
    return out;
};

const parseDeclarationChunk = (chunk: string, out: Declaration[]): void =>
{
    const colon = chunk.indexOf(":");
    if(colon < 0) { return; }
    const property = chunk.slice(0, colon).trim().toLowerCase();
    let value = chunk.slice(colon + 1).trim();
    value = value.replace(/\s*!\s*important\s*$/i, "").trim();
    if(!property || !value) { return; }
    out.push([property, value]);
};

/** Parses a declaration list (`prop: value; ...`). Nested blocks are ignored. */
export const parseDeclarations = (body: string): Declaration[] =>
{
    const text = stripComments(body);
    const out: Declaration[] = [];
    let start = 0;
    let quote = "";
    let parens = 0;
    let i = 0;
    while(i < text.length)
    {
        const ch = text[i];
        if(quote)
        {
            if(ch === "\\") { i += 2; continue; }
            if(ch === quote) { quote = ""; }
            i++;
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; i++; continue; }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "{" && parens === 0)
        {
            // nested block inside a declaration list: skip it
            const end = findBlockEnd(text, i);
            i = end < text.length ? end + 1 : text.length;
            continue;
        }
        if(ch === ";" && parens === 0)
        {
            parseDeclarationChunk(text.slice(start, i), out);
            start = i + 1;
        }
        i++;
    }
    parseDeclarationChunk(text.slice(start), out);
    return out;
};

export interface ParsedPageBody
{
    declarations: Declaration[];
    marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[];
}

/** Parses an @page block: its own descriptors plus nested margin at-rules. */
export const parsePageBody = (body: string): ParsedPageBody =>
{
    const text = stripComments(body);
    const declarations: Declaration[] = [];
    const marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[] = [];
    let i = 0;
    const length = text.length;
    while(i < length)
    {
        while(i < length && /[\s;]/.test(text[i])) { i++; }
        if(i >= length) { break; }

        if(text[i] === "@")
        {
            let j = i + 1;
            while(j < length && /[a-zA-Z0-9_-]/.test(text[j])) { j++; }
            const name = text.slice(i + 1, j).toLowerCase();
            const scan = scanPrelude(text, j);
            if(scan.terminator === "{")
            {
                const blockEnd = findBlockEnd(text, scan.end);
                const inner = text.slice(scan.end + 1, blockEnd);
                i = blockEnd < length ? blockEnd + 1 : length;
                if(MARGIN_BOX_SET.has(name))
                {
                    marginBoxes.push({ name: name as MarginBoxName, declarations: parseDeclarations(inner) });
                }
                continue;
            }
            i = Math.max(scan.end + 1, i + 1);
            continue;
        }

        // plain declaration until the next top-level semicolon
        const start = i;
        let quote = "";
        let parens = 0;
        while(i < length)
        {
            const ch = text[i];
            if(quote)
            {
                if(ch === "\\") { i += 2; continue; }
                if(ch === quote) { quote = ""; }
                i++;
                continue;
            }
            if(ch === '"' || ch === "'") { quote = ch; i++; continue; }
            if(ch === "(") { parens++; i++; continue; }
            if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
            if(ch === ";" && parens === 0) { break; }
            i++;
        }
        parseDeclarationChunk(text.slice(start, i), declarations);
        if(i < length && text[i] === ";") { i++; }
    }
    return { declarations, marginBoxes };
};
