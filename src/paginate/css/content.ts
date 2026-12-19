/* CSS `content` values (margin boxes) and `string-set` values (running headers).
 *
 * Supported in content: quoted strings, counter(page), counter(pages), string(name [, policy]),
 * attr(name), open-quote/close-quote. Supported in string-set: string literals, attr(name),
 * content()/content(text), functions are evaluated in order and concatenated.
 */
import { splitTopLevel } from "./parser";

export type StringPolicy = "first" | "start" | "last" | "first-except";

export type ContentPart =
    | { type: "text"; value: string }
    | { type: "counter"; name: string; style?: string }
    | { type: "string"; name: string; policy: StringPolicy }
    | { type: "attr"; name: string }
    | { type: "content"; which: string };

export interface ContentEnv
{
    page: number;
    pages: number;
    strings: (name: string, policy: StringPolicy) => string;
    element?: Element | null;
}

interface Token
{
    kind: "string" | "function" | "ident";
    value: string;
    args?: string;
}

const unescapeString = (raw: string): string =>
{
    let out = "";
    for(let i = 0; i < raw.length; i++)
    {
        const ch = raw[i];
        if(ch !== "\\") { out += ch; continue; }
        const next = raw[++i];
        if(next === undefined) { break; }
        if(next === "\n") { continue; }
        if(next === "n") { out += "\n"; continue; }
        if(next === "t") { out += "\t"; continue; }
        if(next === "r") { out += "\r"; continue; }
        out += next;
    }
    return out;
};

const tokenize = (value: string): Token[] =>
{
    const tokens: Token[] = [];
    let i = 0;
    const length = value.length;
    while(i < length)
    {
        const ch = value[i];
        if(/\s/.test(ch)) { i++; continue; }
        if(ch === '"' || ch === "'")
        {
            const quote = ch;
            let raw = "";
            i++;
            while(i < length)
            {
                const c = value[i];
                if(c === "\\" && i + 1 < length) { raw += c + value[i + 1]; i += 2; continue; }
                if(c === quote) { i++; break; }
                raw += c;
                i++;
            }
            tokens.push({ kind: "string", value: unescapeString(raw) });
            continue;
        }
        if(/[a-zA-Z_-]/.test(ch))
        {
            let start = i;
            while(i < length && /[a-zA-Z0-9_-]/.test(value[i])) { i++; }
            const name = value.slice(start, i);
            if(value[i] === "(")
            {
                let depth = 0;
                let quote = "";
                let j = i;
                let argsStart = i + 1;
                let argsEnd = length;
                for(; j < length; j++)
                {
                    const c = value[j];
                    if(quote)
                    {
                        if(c === "\\") { j++; continue; }
                        if(c === quote) { quote = ""; }
                        continue;
                    }
                    if(c === '"' || c === "'") { quote = c; continue; }
                    if(c === "(") { depth++; continue; }
                    if(c === ")")
                    {
                        depth--;
                        if(depth === 0) { argsEnd = j; break; }
                    }
                }
                const args = value.slice(argsStart, argsEnd).trim();
                i = j < length ? j + 1 : length;
                tokens.push({ kind: "function", value: name.toLowerCase(), args });
                continue;
            }
            tokens.push({ kind: "ident", value: name.toLowerCase() });
            continue;
        }
        // numbers or other punctuation: skip until a separator
        let start = i;
        while(i < length && !/\s/.test(value[i]) && value[i] !== '"' && value[i] !== "'") { i++; }
        tokens.push({ kind: "ident", value: value.slice(start, i).toLowerCase() });
    }
    return tokens;
};

const splitArgs = (args: string): string[] =>
{
    return splitTopLevel(args, ",").map((part) => part.trim()).filter(Boolean);
};

const cleanName = (raw: string): string => raw.trim().replace(/^["']|["']$/g, "");

const parsePolicy = (raw: string | undefined): StringPolicy =>
{
    switch((raw ?? "first").trim().toLowerCase())
    {
        case "start": return "start";
        case "last": return "last";
        case "first-except": return "first-except";
        case "first":
        default: return "first";
    }
};

/** Parses a CSS `content` value into parts. `none`/`normal` produce an empty list. */
export const parseContent = (value: string): ContentPart[] =>
{
    const text = value.trim();
    if(!text || text.toLowerCase() === "none" || text.toLowerCase() === "normal") { return []; }
    const parts: ContentPart[] = [];
    for(const token of tokenize(text))
    {
        if(token.kind === "string")
        {
            parts.push({ type: "text", value: token.value });
            continue;
        }
        if(token.kind === "function")
        {
            const args = splitArgs(token.args ?? "");
            if(token.value === "counter" && args.length > 0)
            {
                parts.push({ type: "counter", name: cleanName(args[0]), style: args[1] ? cleanName(args[1]) : undefined });
            }
            else if(token.value === "string" && args.length > 0)
            {
                parts.push({ type: "string", name: cleanName(args[0]), policy: parsePolicy(args[1]) });
            }
            else if(token.value === "attr" && args.length > 0)
            {
                parts.push({ type: "attr", name: cleanName(args[0]) });
            }
            else if(token.value === "content")
            {
                parts.push({ type: "content", which: args[0] ? cleanName(args[0]).toLowerCase() : "text" });
            }
            continue;
        }
        if(token.value === "open-quote") { parts.push({ type: "text", value: "\u201C" }); continue; }
        if(token.value === "close-quote") { parts.push({ type: "text", value: "\u201D" }); continue; }
    }
    return parts;
};

const ROMAN: [number, string][] = [
    [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
    [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];

const toRoman = (value: number): string =>
{
    if(value <= 0) { return String(value); }
    let n = Math.floor(value);
    let out = "";
    for(const [amount, symbol] of ROMAN)
    {
        while(n >= amount) { out += symbol; n -= amount; }
    }
    return out;
};

const toAlphabetic = (value: number, base: string): string =>
{
    if(value <= 0) { return String(value); }
    let n = Math.floor(value) - 1;
    let out = "";
    const first = base.charCodeAt(0);
    while(n >= 0)
    {
        out = String.fromCharCode(first + (n % 26)) + out;
        n = Math.floor(n / 26) - 1;
    }
    return out;
};

export const formatCounter = (value: number, style?: string): string =>
{
    switch((style ?? "decimal").toLowerCase())
    {
        case "lower-roman": return toRoman(value);
        case "upper-roman": return toRoman(value).toUpperCase();
        case "lower-alpha":
        case "lower-latin": return toAlphabetic(value, "a");
        case "upper-alpha":
        case "upper-latin": return toAlphabetic(value, "A");
        case "decimal":
        default: return String(value);
    }
};

export const evaluateContent = (parts: ContentPart[], env: ContentEnv): string =>
{
    let out = "";
    for(const part of parts)
    {
        switch(part.type)
        {
            case "text": out += part.value; break;
            case "counter":
                if(part.name === "page") { out += formatCounter(env.page, part.style); }
                else if(part.name === "pages") { out += formatCounter(env.pages, part.style); }
                break;
            case "string": out += env.strings(part.name, part.policy); break;
            case "attr": out += env.element?.getAttribute(part.name) ?? ""; break;
            case "content": out += elementText(env.element); break;
        }
    }
    return out;
};

const elementText = (element: Element | null | undefined): string =>
{
    return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
};

export interface StringSetAssignment
{
    name: string;
    parts: ContentPart[];
}

/** Parses `string-set: name content() [, other attr(x)]`. */
export const parseStringSet = (value: string): StringSetAssignment[] =>
{
    const text = value.trim();
    if(!text || text.toLowerCase() === "none") { return []; }
    const out: StringSetAssignment[] = [];
    for(const entry of splitTopLevel(text, ","))
    {
        const tokens = tokenize(entry.trim());
        if(tokens.length === 0) { continue; }
        const first = tokens[0];
        if(first.kind !== "ident") { continue; }
        const name = first.value;
        if(name === "none" || name === "initial" || name === "inherit") { continue; }
        const parts: ContentPart[] = [];
        for(const token of tokens.slice(1))
        {
            if(token.kind === "string")
            {
                parts.push({ type: "text", value: token.value });
                continue;
            }
            if(token.kind === "function")
            {
                const args = splitArgs(token.args ?? "");
                if(token.value === "content")
                {
                    parts.push({ type: "content", which: args[0] ? cleanName(args[0]).toLowerCase() : "text" });
                }
                else if(token.value === "attr" && args.length > 0)
                {
                    parts.push({ type: "attr", name: cleanName(args[0]) });
                }
                continue;
            }
            if(token.kind === "ident" && token.value !== "none")
            {
                // bare keywords in string-set are literals
                parts.push({ type: "text", value: token.value });
            }
        }
        if(parts.length > 0) { out.push({ name, parts }); }
    }
    return out;
};

/** Evaluates a parsed string-set value against the source element. */
export const evaluateStringSet = (parts: ContentPart[], element: Element): string =>
{
    let out = "";
    for(const part of parts)
    {
        if(part.type === "text") { out += part.value; }
        else if(part.type === "attr") { out += element.getAttribute(part.name) ?? ""; }
        else if(part.type === "content") { out += elementText(element); }
    }
    return out;
};
