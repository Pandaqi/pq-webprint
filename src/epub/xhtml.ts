import { escapeXml, xmlDeclaration } from "../shared/xml";

const NAMED_ENTITIES: Record<string, string> =
{
    nbsp: "&#160;",
    mdash: "&#8212;",
    ndash: "&#8211;",
    hellip: "&#8230;",
    copy: "&#169;",
    reg: "&#174;",
    trade: "&#8482;",
    lsquo: "&#8216;",
    rsquo: "&#8217;",
    ldquo: "&#8220;",
    rdquo: "&#8221;",
    laquo: "&#171;",
    raquo: "&#187;",
    times: "&#215;",
    middot: "&#183;",
};

const escapeStrayAngles = (html: string): string =>
{
    const tagPattern = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*?)?\/?>/g;
    let out = "";
    let last = 0;
    let match: RegExpExecArray | null = null;
    while((match = tagPattern.exec(html)) !== null)
    {
        out += html.slice(last, match.index).replace(/</g, "&lt;");
        out += match[0];
        last = tagPattern.lastIndex;
    }
    return out + html.slice(last).replace(/</g, "&lt;");
};

export const toXhtmlFragment = (html: string): string =>
{
    let out = html.replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (match, name: string) =>
    {
        const known = NAMED_ENTITIES[name];
        if(known) { return known; }
        if(name === "amp" || name === "lt" || name === "gt" || name === "quot" || name === "apos") { return match; }
        return `&amp;${name};`;
    });
    out = out.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;");
    out = escapeStrayAngles(out);
    out = out.replace(/<(br|hr|img|wbr)(\b[^>]*?)\s*\/?>/gi, "<$1$2/>");
    return out;
};

export interface XhtmlPageOptions
{
    title: string;
    body: string;
    language?: string;
    cssHref?: string;
    viewport?: { width: number; height: number };
}

export const xhtmlPage = (options: XhtmlPageOptions): string =>
{
    const lang = escapeXml(options.language ?? "en");
    const head: string[] = [
        `<meta charset="utf-8"/>`,
        `<title>${escapeXml(options.title)}</title>`,
    ];
    if(options.viewport)
    {
        head.push(`<meta name="viewport" content="width=${options.viewport.width}, height=${options.viewport.height}"/>`);
    }
    if(options.cssHref)
    {
        head.push(`<link rel="stylesheet" type="text/css" href="${escapeXml(options.cssHref)}"/>`);
    }
    return `${xmlDeclaration()}\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">\n<head>\n${head.join("\n")}\n</head>\n<body>\n${options.body}\n</body>\n</html>\n`;
};
