import { scanParenEnd, scanQuoted } from "./scanner";
import { splitTopLevel } from "./parser";

export type StringPolicy = "first" | "start" | "last" | "first-except";

export type ContentPart =
    | { type: "text"; value: string }
    | { type: "counter"; name: string; style?: string }
    | { type: "string"; name: string; policy: StringPolicy }
    | { type: "attr"; name: string }
    | { type: "content"; which: string }
    | { type: "target-counter"; target: string; name: string; style?: string }
    | { type: "leader"; value: string };

export interface ContentElement
{
    getAttribute(name: string): string | null;
    textContent?: string | null;
}

export interface ContentEnv
{
    page: number;
    pages: number;
    strings: (name: string, policy: StringPolicy) => string;
    element?: ContentElement | null;
    counters?: Record<string, number>;
    targetCounters?: (target: string, name: string) => string | undefined;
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

const isIdentStart = (ch: string): boolean => /[a-zA-Z_-]/.test(ch);

const scanIdentEnd = (value: string, start: number): number =>
{
    let i = start;
    while(i < value.length && /[a-zA-Z0-9_-]/.test(value[i])) { i++; }
    return i;
};

const scanBareIdentEnd = (value: string, start: number): number =>
{
    let i = start;
    while(i < value.length && !/\s/.test(value[i]) && value[i] !== '"' && value[i] !== "'") { i++; }
    return i;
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
            const end = scanQuoted(value, i);
            const raw = value.slice(i + 1, end - 1);
            tokens.push({ kind: "string", value: unescapeString(raw) });
            i = end;
            continue;
        }
        if(!isIdentStart(ch))
        {
            const start = i;
            i = scanBareIdentEnd(value, i);
            tokens.push({ kind: "ident", value: value.slice(start, i).toLowerCase() });
            continue;
        }
        const start = i;
        i = scanIdentEnd(value, i);
        const name = value.slice(start, i);
        if(value[i] !== "(")
        {
            tokens.push({ kind: "ident", value: name.toLowerCase() });
            continue;
        }
        const end = scanParenEnd(value, i);
        const args = value.slice(i + 1, end - 1).trim();
        tokens.push({ kind: "function", value: name.toLowerCase(), args });
        i = end;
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

const functionPart = (token: Token): ContentPart | null =>
{
    const args = splitArgs(token.args ?? "");
    if(token.value === "counter" && args.length > 0)
    {
        return { type: "counter", name: cleanName(args[0]), style: args[1] ? cleanName(args[1]) : undefined };
    }
    if(token.value === "string" && args.length > 0)
    {
        return { type: "string", name: cleanName(args[0]), policy: parsePolicy(args[1]) };
    }
    if(token.value === "attr" && args.length > 0)
    {
        return { type: "attr", name: cleanName(args[0]) };
    }
    if(token.value === "content")
    {
        return { type: "content", which: args[0] ? cleanName(args[0]).toLowerCase() : "text" };
    }
    if(token.value === "target-counter" && args.length > 0)
    {
        return {
            type: "target-counter",
            target: cleanName(args[0]),
            name: cleanName(args[1] ?? "page"),
            style: args[2] ? cleanName(args[2]) : undefined,
        };
    }
    if(token.value === "leader")
    {
        return { type: "leader", value: args[0] ? cleanName(args[0]) : ". " };
    }
    return null;
};

const tokenPart = (token: Token): ContentPart | null =>
{
    if(token.kind === "string") { return { type: "text", value: token.value }; }
    if(token.kind === "function") { return functionPart(token); }
    if(token.value === "open-quote") { return { type: "text", value: "\u201C" }; }
    if(token.value === "close-quote") { return { type: "text", value: "\u201D" }; }
    return null;
};

export const parseContent = (value: string): ContentPart[] =>
{
    const text = value.trim();
    if(!text || text.toLowerCase() === "none" || text.toLowerCase() === "normal") { return []; }
    const parts: ContentPart[] = [];
    for(const token of tokenize(text))
    {
        const part = tokenPart(token);
        if(part) { parts.push(part); }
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

const evaluateCounter = (part: ContentPart & { type: "counter" }, env: ContentEnv): string =>
{
    if(part.name === "page") { return formatCounter(env.page, part.style); }
    if(part.name === "pages") { return formatCounter(env.pages, part.style); }
    const custom = env.counters?.[part.name];
    if(custom !== undefined) { return formatCounter(custom, part.style); }
    return "";
};

export const evaluateContent = (parts: ContentPart[], env: ContentEnv): string =>
{
    let out = "";
    for(const part of parts)
    {
        switch(part.type)
        {
            case "text": out += part.value; break;
            case "counter": out += evaluateCounter(part, env); break;
            case "string": out += env.strings(part.name, part.policy); break;
            case "attr": out += env.element?.getAttribute(part.name) ?? ""; break;
            case "content": out += elementText(env.element); break;
            case "target-counter": out += env.targetCounters?.(part.target, part.name) ?? ""; break;
            case "leader": out += part.value; break;
        }
    }
    return out;
};

const elementText = (element: ContentElement | null | undefined): string =>
{
    return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
};

export interface StringSetAssignment
{
    name: string;
    parts: ContentPart[];
}

const stringSetPart = (token: Token): ContentPart | null =>
{
    if(token.kind === "string") { return { type: "text", value: token.value }; }
    if(token.kind !== "function") { return token.value !== "none" ? { type: "text", value: token.value } : null; }
    const args = splitArgs(token.args ?? "");
    if(token.value === "content")
    {
        return { type: "content", which: args[0] ? cleanName(args[0]).toLowerCase() : "text" };
    }
    if(token.value === "attr" && args.length > 0)
    {
        return { type: "attr", name: cleanName(args[0]) };
    }
    return null;
};

const parseStringSetEntry = (entry: string): StringSetAssignment | null =>
{
    const tokens = tokenize(entry.trim());
    if(tokens.length === 0) { return null; }
    const first = tokens[0];
    if(first.kind !== "ident") { return null; }
    const name = first.value;
    if(name === "none" || name === "initial" || name === "inherit") { return null; }
    const parts: ContentPart[] = [];
    for(const token of tokens.slice(1))
    {
        const part = stringSetPart(token);
        if(part) { parts.push(part); }
    }
    if(parts.length === 0) { return null; }
    return { name, parts };
};

export const parseStringSet = (value: string): StringSetAssignment[] =>
{
    const text = value.trim();
    if(!text || text.toLowerCase() === "none") { return []; }
    const out: StringSetAssignment[] = [];
    for(const entry of splitTopLevel(text, ","))
    {
        const parsed = parseStringSetEntry(entry);
        if(parsed) { out.push(parsed); }
    }
    return out;
};

export const evaluateStringSet = (parts: ContentPart[], element: ContentElement): string =>
{
    let out = "";
    for(const part of parts)
    {
        if(part.type === "text") { out += part.value; }
        if(part.type === "attr") { out += element.getAttribute(part.name) ?? ""; }
        if(part.type === "content") { out += elementText(element); }
    }
    return out;
};
