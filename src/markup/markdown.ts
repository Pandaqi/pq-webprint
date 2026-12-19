import { escapeHtmlAttribute, escapeHtmlText, sanitizeHtml, sanitizeUrl } from "./sanitize";
import { textToHtml } from "./text";

interface InlineState
{
    tokens: string[];
    footnotes: Set<string>;
}

const TOKEN_START = "\uE000";
const TOKEN_END = "\uE001";

const stash = (state: InlineState, html: string): string =>
{
    const index = state.tokens.length;
    state.tokens.push(html);
    return `${TOKEN_START}${index}${TOKEN_END}`;
};

const decodeBasicEntities = (value: string): string =>
{
    return value
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"");
};

const safeLink = (rawUrl: string): string | null =>
{
    const url = sanitizeUrl(rawUrl);
    if(url === null) { return null; }
    return escapeHtmlAttribute(url);
};

const formatEmphasis = (state: InlineState, text: string): string =>
{
    return text
        .replace(/\*\*([^*]+)\*\*/g, (_match, inner: string) => stash(state, `<strong>${inner}</strong>`))
        .replace(/__([^_]+)__/g, (_match, inner: string) => stash(state, `<strong>${inner}</strong>`))
        .replace(/\*([^*]+)\*/g, (_match, inner: string) => stash(state, `<em>${inner}</em>`))
        .replace(/_([^_]+)_/g, (_match, inner: string) => stash(state, `<em>${inner}</em>`))
        .replace(/~~([^~]+)~~/g, (_match, inner: string) => stash(state, `<del>${inner}</del>`));
};

const restoreTokens = (state: InlineState, text: string): string =>
{
    let out = text;
    for(let pass = 0; pass <= state.tokens.length; pass++)
    {
        const next = out.replace(/\uE000(\d+)\uE001/g, (_match, index: string) => state.tokens[Number(index)] ?? "");
        if(next === out) { break; }
        out = next;
    }
    return out;
};

const inlineMarkdown = (raw: string, state: InlineState, allowFootnotes = true): string =>
{
    let text = raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    text = text.replace(/`([^`]+)`/g, (_match, code: string) => stash(state, `<code>${code}</code>`));
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_match, alt: string, url: string, title?: string) =>
    {
        const safe = safeLink(url);
        if(safe === null) { return stash(state, alt); }
        const titlePart = title ? ` title="${escapeHtmlAttribute(decodeBasicEntities(title))}"` : "";
        return stash(state, `<img src="${safe}" alt="${escapeHtmlAttribute(decodeBasicEntities(alt))}"${titlePart}>`);
    });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_match, label: string, url: string, title?: string) =>
    {
        const safe = safeLink(url);
        if(safe === null) { return stash(state, label); }
        const titlePart = title ? ` title="${escapeHtmlAttribute(decodeBasicEntities(title))}"` : "";
        const inner = restoreTokens(state, formatEmphasis(state, label));
        return stash(state, `<a href="${safe}"${titlePart}>${inner}</a>`);
    });
    if(allowFootnotes)
    {
        text = text.replace(/\[\^([^\]]+)\]/g, (_match, id: string) =>
        {
            const safeId = escapeHtmlAttribute(id.replace(/[^a-zA-Z0-9_-]/g, "-"));
            state.footnotes.add(safeId);
            return stash(state, `<sup id="fnref-${safeId}" class="footnote-ref"><a href="#fn-${safeId}">${escapeHtmlText(id)}</a></sup>`);
        });
    }
    const emphasized = formatEmphasis(state, text);
    return restoreTokens(state, emphasized);
};

const headingTag = (line: string): { level: number; text: string } | null =>
{
    const match = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if(!match) { return null; }
    return { level: match[1].length, text: match[2] };
};

const isHorizontalRule = (line: string): boolean => /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);

const listMarker = (line: string): { indent: number; ordered: boolean; text: string } | null =>
{
    const match = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if(!match) { return null; }
    return { indent: match[1].replace(/\t/g, "    ").length, ordered: /\d/.test(match[2]), text: match[3] };
};

const blankListContinuation = (lines: string[], index: number, baseIndent: number, ordered: boolean): boolean =>
{
    if(index >= lines.length || lines[index].trim()) { return false; }
    const next = listMarker(lines[index + 1] ?? "");
    return next !== null && next.indent === baseIndent && next.ordered === ordered;
};

const readFence = (lines: string[], start: number, language: string): { html: string; next: number } =>
{
    const code: string[] = [];
    let index = start + 1;
    while(index < lines.length && !/^```\s*$/.test(lines[index])) { code.push(lines[index]); index++; }
    const next = index < lines.length ? index + 1 : index;
    const langAttr = language ? ` class="language-${escapeHtmlAttribute(language)}"` : "";
    return { html: `<pre><code${langAttr}>${escapeHtmlText(code.join("\n"))}</code></pre>`, next };
};

const parseList = (lines: string[], start: number, baseIndent: number, state: InlineState): { html: string; next: number } =>
{
    const first = listMarker(lines[start]);
    if(!first) { return { html: "", next: start }; }
    const ordered = first.ordered;
    const items: string[] = [];
    let index = start;
    while(index < lines.length)
    {
        const marker = listMarker(lines[index]);
        if(!marker) { break; }
        if(marker.indent !== baseIndent) { break; }
        if(marker.ordered !== ordered) { break; }
        let content = marker.text;
        index++;
        while(index < lines.length)
        {
            const nextMarker = listMarker(lines[index]);
            if(nextMarker && nextMarker.indent > baseIndent)
            {
                const nested = parseList(lines, index, nextMarker.indent, state);
                content += `\n${nested.html}`;
                index = nested.next;
                continue;
            }
            if(!lines[index].trim()) { break; }
            if(!/^\s+/.test(lines[index])) { break; }
            content += `\n${escapeHtmlText(lines[index].trim())}`;
            index++;
        }
        const parts = content.split("\n");
        const textPart = inlineMarkdown(parts[0], state);
        const nestedHtml = parts.slice(1).filter((part) => part.trim().length > 0).join("\n");
        items.push(`<li>${textPart}${nestedHtml ? `\n${nestedHtml}` : ""}</li>`);
        if(blankListContinuation(lines, index, baseIndent, ordered)) { index++; }
    }
    const tag = ordered ? "ol" : "ul";
    return { html: `<${tag}>\n${items.join("\n")}\n</${tag}>`, next: index };
};

const parseBlocks = (lines: string[], state: InlineState, footnotes: Map<string, string>): string =>
{
    const out: string[] = [];
    let index = 0;
    while(index < lines.length)
    {
        const line = lines[index];
        if(!line.trim()) { index++; continue; }
        const fence = /^```([a-zA-Z0-9_-]*)\s*$/.exec(line);
        if(fence)
        {
            const block = readFence(lines, index, fence[1]);
            out.push(block.html);
            index = block.next;
            continue;
        }
        const heading = headingTag(line);
        if(heading)
        {
            out.push(`<h${heading.level}>${inlineMarkdown(heading.text, state)}</h${heading.level}>`);
            index++;
            continue;
        }
        if(isHorizontalRule(line)) { out.push("<hr>"); index++; continue; }
        if(/^\s*>\s?/.test(line))
        {
            const quote: string[] = [];
            while(index < lines.length && /^\s*>\s?/.test(lines[index]))
            {
                quote.push(lines[index].replace(/^\s*>\s?/, ""));
                index++;
            }
            out.push(`<blockquote>\n${parseBlocks(quote, state, footnotes)}\n</blockquote>`);
            continue;
        }
        const marker = listMarker(line);
        if(marker)
        {
            const list = parseList(lines, index, marker.indent, state);
            out.push(list.html);
            index = list.next;
            continue;
        }
        const paragraph: string[] = [];
        while(index < lines.length && lines[index].trim())
        {
            const current = lines[index];
            if(headingTag(current) || isHorizontalRule(current) || listMarker(current) || /^\s*>\s?/.test(current) || /^```/.test(current)) { break; }
            paragraph.push(current.replace(/ {2,}$/, "<br>"));
            index++;
        }
        if(paragraph.length > 0)
        {
            out.push(`<p>${inlineMarkdown(paragraph.join("\n"), state)}</p>`);
            continue;
        }
        index++;
    }
    return out.join("\n");
};

const extractFootnotes = (lines: string[]): { lines: string[]; definitions: Map<string, string> } =>
{
    const definitions = new Map<string, string>();
    const remaining: string[] = [];
    for(const line of lines)
    {
        const match = /^\[\^([^\]]+)\]:\s*(.*)$/.exec(line);
        if(!match) { remaining.push(line); continue; }
        const id = match[1].replace(/[^a-zA-Z0-9_-]/g, "-");
        definitions.set(id, match[2]);
    }
    return { lines: remaining, definitions };
};

const appendFootnotes = (html: string, state: InlineState, definitions: Map<string, string>): string =>
{
    if(state.footnotes.size === 0) { return html; }
    const notes: string[] = [];
    for(const id of state.footnotes)
    {
        const text = definitions.get(id);
        if(text === undefined) { continue; }
        const local: InlineState = { tokens: state.tokens, footnotes: new Set() };
        notes.push(`<li id="fn-${id}">${inlineMarkdown(text, local)} <a href="#fnref-${id}" class="footnote-backref">\u21A9</a></li>`);
    }
    if(notes.length === 0) { return html; }
    return `${html}\n<section class="footnotes">\n<hr>\n<ol>\n${notes.join("\n")}\n</ol>\n</section>`;
};

export const markdownToHtml = (markdown: string): string =>
{
    const normalized = markdown.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
    const extracted = extractFootnotes(normalized.split("\n"));
    const state: InlineState = { tokens: [], footnotes: new Set() };
    const html = parseBlocks(extracted.lines, state, extracted.definitions);
    return appendFootnotes(html, state, extracted.definitions);
};

export interface ContentSourceObject
{
    text?: string;
    markdown?: string;
    html?: string;
}

export type ContentFormat = "auto" | "text" | "markdown" | "html";

export const detectContentFormat = (text: string): "text" | "markdown" | "html" =>
{
    if(/<\/?[a-zA-Z][^>]*>/.test(text)) { return "html"; }
    if(/^#{1,6}\s+\S|^```|^\s*[-*+]\s+\S|^\s*\d+\.\s+\S|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*/m.test(text)) { return "markdown"; }
    return "text";
};

const fromSourceObject = (source: ContentSourceObject): { html: string; format: "text" | "markdown" | "html" } =>
{
    if(source.html !== undefined) { return { html: sanitizeHtml(source.html), format: "html" }; }
    if(source.markdown !== undefined) { return { html: markdownToHtml(source.markdown), format: "markdown" }; }
    return { html: textToHtml(source.text ?? ""), format: "text" };
};

export const toSafeHtml = (source: string | ContentSourceObject, format: ContentFormat = "auto"): { html: string; format: "text" | "markdown" | "html" } =>
{
    if(typeof source !== "string") { return fromSourceObject(source); }
    const resolved = format === "auto" ? detectContentFormat(source) : format;
    if(resolved === "html") { return { html: sanitizeHtml(source), format: "html" }; }
    if(resolved === "markdown") { return { html: markdownToHtml(source), format: "markdown" }; }
    return { html: textToHtml(source), format: "text" };
};
