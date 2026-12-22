export interface XmlElement
{
    name: string;
    attrs: Map<string, string>;
    children: (XmlElement | string)[];
    parent: XmlElement | null;
}

const MAX_DEPTH = 100;
const MAX_ELEMENTS = 50_000;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

const decodeEntities = (text: string): string =>
{
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body: string) =>
    {
        if(body[0] !== "#") { return NAMED[body] ?? match; }
        const code = body[1] === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
};

const expectOpen = (current: XmlElement, name: string): void =>
{
    if(current.parent === null || current.name !== name) { throw new Error(`Invalid SVG: unexpected </${name}>`); }
};

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;
const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const readAttributes = (source: string): Map<string, string> =>
{
    const attrs = new Map<string, string>();
    for(const match of source.matchAll(ATTRIBUTE))
    {
        attrs.set(match[1], decodeEntities(match[2] ?? match[3] ?? ""));
    }
    return attrs;
};

export const parseXml = (source: string): XmlElement =>
{
    const root: XmlElement = { name: "#root", attrs: new Map(), children: [], parent: null };
    let current = root;
    let depth = 0;
    let count = 0;
    let end = 0;
    for(const match of source.matchAll(TOKEN))
    {
        const [token, cdata, closing, rawName, rawAttrs, selfClosing, text] = match;
        if(match.index !== end) { throw new Error("Invalid SVG: malformed markup"); }
        end = match.index + token.length;
        if(cdata !== undefined) { current.children.push(cdata); continue; }
        if(text !== undefined) { current.children.push(decodeEntities(text)); continue; }
        if(rawName === undefined) { continue; }
        const name = rawName.replace(/^svg:/, "");
        if(closing)
        {
            expectOpen(current, name);
            current = current.parent as XmlElement;
            depth--;
            continue;
        }
        const element: XmlElement = { name, attrs: readAttributes(rawAttrs), children: [], parent: current };
        current.children.push(element);
        count++;
        if(count > MAX_ELEMENTS) { throw new Error("Invalid SVG: too many elements"); }
        if(selfClosing) { continue; }
        current = element;
        depth++;
        if(depth > MAX_DEPTH) { throw new Error("Invalid SVG: nested too deeply"); }
    }
    if(end !== source.length || current !== root) { throw new Error("Invalid SVG: unclosed or malformed markup"); }
    const svg = root.children.find((child): child is XmlElement => typeof child !== "string" && child.name === "svg");
    if(!svg) { throw new Error("Invalid SVG: no <svg> element"); }
    return svg;
};

export const elementsOf = (element: XmlElement): XmlElement[] =>
{
    return element.children.filter((child): child is XmlElement => typeof child !== "string");
};

export const textOf = (element: XmlElement): string =>
{
    return element.children.map((child) => typeof child === "string" ? child : textOf(child)).join("");
};
