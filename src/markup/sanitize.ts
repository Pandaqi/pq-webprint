export const escapeHtmlText = (value: string): string =>
{
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
};

export const escapeHtmlAttribute = (value: string): string =>
{
    return value
        .replace(/&(?!(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
};

const ALLOWED_TAGS = new Set([
    "a", "abbr", "article", "aside", "b", "blockquote", "br", "caption", "cite", "code", "dd", "del",
    "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4",
    "h5", "h6", "header", "hr", "i", "img", "ins", "kbd", "li", "main", "mark", "nav", "ol", "p", "pre",
    "q", "s", "section", "small", "span", "strong", "sub", "summary", "sup", "table", "tbody", "td",
    "tfoot", "th", "thead", "time", "tr", "u", "ul", "var", "wbr",
]);

const VOID_TAGS = new Set(["br", "hr", "img", "wbr"]);
const DANGEROUS_TAGS = new Set([
    "script", "style", "iframe", "object", "embed", "form", "noscript", "template", "svg", "math",
    "base", "meta", "link", "input", "button", "select", "textarea",
]);
const ALLOWED_ATTRS = new Set([
    "class", "id", "title", "lang", "dir", "role", "href", "src", "alt", "width", "height", "colspan",
    "rowspan", "start", "reversed", "type", "cite", "datetime", "open", "target", "rel", "loading",
]);
const URL_ATTRS = new Set(["href", "src", "cite"]);
const UNSAFE_CSS = /expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:|url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)/i;

const safeDataUrl = (value: string, compact: string, image: boolean): string | null =>
{
    if(image && /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(compact)) { return value; }
    return null;
};

const NAMED_ENTITIES: Record<string, string> =
{
    amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", colon: ":", tab: "\t", newline: "\n",
    nbsp: "\u00a0", ensp: " ", emsp: " ", thinsp: " ", semi: ";", sol: "/", num: "#",
    lpar: "(", rpar: ")", period: ".", excl: "!", quest: "?", commat: "@",
};

const decodeEntitiesOnce = (value: string): string =>
{
    const numeric = (codePoint: number): string =>
    {
        if(!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) { return ""; }
        return String.fromCodePoint(codePoint);
    };
    return value
        .replace(/&#x([0-9a-f]+);?/gi, (_match, hex: string) => numeric(parseInt(hex, 16)))
        .replace(/&#(\d+);?/g, (_match, dec: string) => numeric(parseInt(dec, 10)))
        .replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
};

const decodeEntities = (value: string): string =>
{
    let current = value;
    for(let i = 0; i < 8; i++)
    {
        const next = decodeEntitiesOnce(current);
        if(next === current) { return current; }
        current = next;
    }
    return current;
};

export const sanitizeUrl = (raw: string, image = false): string | null =>
{
    const value = decodeEntities(raw).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
    if(!value) { return ""; }
    if(value.startsWith("#") || value.startsWith("/") || value.startsWith("./") || value.startsWith("../")) { return value; }
    const compact = value.replace(/\s+/g, "").toLowerCase();
    if(compact.startsWith("javascript:") || compact.startsWith("vbscript:")) { return null; }
    if(compact.startsWith("data:")) { return safeDataUrl(value, compact, image); }
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
    if(!scheme) { return value; }
    const protocol = scheme[1].toLowerCase();
    if(protocol === "http" || protocol === "https") { return value; }
    if(!image && (protocol === "mailto" || protocol === "tel")) { return value; }
    return null;
};

const sanitizeStyle = (value: string): string | null =>
{
    if(UNSAFE_CSS.test(decodeEntities(value))) { return null; }
    return value;
};

const parseAttributes = (source: string): { name: string; value: string | null }[] =>
{
    const out: { name: string; value: string | null }[] = [];
    const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match: RegExpExecArray | null = null;
    while((match = pattern.exec(source)) !== null)
    {
        const rawValue = match[2] ?? match[3] ?? match[4] ?? null;
        out.push({ name: match[1].toLowerCase(), value: rawValue });
    }
    return out;
};

const attributeAllowed = (name: string, tag: string): boolean =>
{
    if(name.startsWith("on") || name === "srcdoc" || name === "formaction") { return false; }
    if(name.startsWith("aria-") || name.startsWith("data-")) { return true; }
    if(name === "style") { return true; }
    if(name === "target") { return tag === "a"; }
    if(name === "rel") { return tag === "a"; }
    if(name === "loading") { return tag === "img"; }
    return ALLOWED_ATTRS.has(name);
};

const styleAttribute = (value: string): string | null =>
{
    const safe = sanitizeStyle(value);
    if(safe === null) { return null; }
    return `style="${escapeHtmlAttribute(safe)}"`;
};

const urlAttribute = (tag: string, name: string, value: string): string | null =>
{
    const safe = sanitizeUrl(value, tag === "img");
    if(safe === null) { return null; }
    return `${name}="${escapeHtmlAttribute(safe)}"`;
};

const sanitizeAttribute = (tag: string, name: string, value: string | null): string | null =>
{
    if(!attributeAllowed(name, tag)) { return null; }
    if(value === null) { return name; }
    if(name === "style") { return styleAttribute(value); }
    if(URL_ATTRS.has(name)) { return urlAttribute(tag, name, value); }
    if(name === "target" && value !== "_blank") { return null; }
    return `${name}="${escapeHtmlAttribute(value)}"`;
};

const openTag = (tag: string, attrSource: string): string =>
{
    const attrs: string[] = [];
    for(const attr of parseAttributes(attrSource))
    {
        const safe = sanitizeAttribute(tag, attr.name, attr.value);
        if(safe) { attrs.push(safe); }
    }
    const suffix = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
    return `<${tag}${suffix}>`;
};

const stripDangerousBlocks = (html: string): string =>
{
    let text = html.replace(/<!--[\s\S]*?-->/g, "");
    let changed = true;
    while(changed)
    {
        const next = text.replace(
            /<(script|style|iframe|object|embed|form|noscript|template|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
            "",
        );
        changed = next !== text;
        text = next;
    }
    return text.replace(/<\/?(?:script|style|iframe|object|embed|form|noscript|template|svg|math|base|meta|link|input|button|select|textarea)\b[^>]*>/gi, "");
};

export const sanitizeHtml = (html: string): string =>
{
    const text = stripDangerousBlocks(html);
    let out = "";
    let last = 0;
    const tagPattern = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
    let match: RegExpExecArray | null = null;
    while((match = tagPattern.exec(text)) !== null)
    {
        out += text.slice(last, match.index);
        last = tagPattern.lastIndex;
        const tag = match[1].toLowerCase();
        if(DANGEROUS_TAGS.has(tag) || !ALLOWED_TAGS.has(tag)) { continue; }
        const closing = match[0].startsWith("</");
        if(closing) { out += VOID_TAGS.has(tag) ? "" : `</${tag}>`; continue; }
        out += openTag(tag, match[2]);
    }
    out += text.slice(last);
    return out;
};
