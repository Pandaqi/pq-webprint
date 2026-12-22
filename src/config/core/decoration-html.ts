import type { ResolvedDecoration } from "./types";

const FIRST_HEADING = /<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i;

export const insertBeforeFirstHeading = (html: string, decoration: string): string =>
{
    if(!decoration) { return html; }
    const match = FIRST_HEADING.exec(html);
    if(!match) { return `${decoration}\n${html}`; }
    return `${html.slice(0, match.index)}${decoration}\n${html.slice(match.index)}`;
};

export const insertAfterFirstHeading = (html: string, decoration: string): string =>
{
    if(!decoration) { return html; }
    const match = FIRST_HEADING.exec(html);
    if(!match) { return `${decoration}\n${html}`; }
    const end = match.index + match[0].length;
    return `${html.slice(0, end)}\n${decoration}${html.slice(end)}`;
};

export const decorateChapterHtml = (html: string, epitaph?: ResolvedDecoration, signoff?: ResolvedDecoration): string =>
{
    let result = html;
    if(epitaph?.placement === "above") { result = insertBeforeFirstHeading(result, epitaph.markup); }
    if(epitaph && epitaph.placement !== "above") { result = insertAfterFirstHeading(result, epitaph.markup); }
    if(signoff) { result = `${result}\n${signoff.markup}`; }
    return result;
};
