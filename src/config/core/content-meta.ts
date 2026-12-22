import type { ContentFormat } from "../../markup";
import type { PrintConfigChapter, ResolvedChapter } from "./types";

const isRecord = (value: object | string | number | boolean | null | undefined): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

const unquote = (value: string): string =>
{
    const text = value.trim();
    if(text.length >= 2 && text[0] === text[text.length - 1] && (text[0] === "'" || text[0] === "\""))
    {
        return text.slice(1, -1);
    }
    return text;
};

const indentOf = (line: string): number => line.length - line.trimStart().length;

const isSkipped = (line: string): boolean => !line.trim() || line.trimStart().startsWith("#");

const collectBlock = (lines: string[], start: number, end: number, parentIndent: number): { block: string[]; next: number } =>
{
    const block: string[] = [];
    let index = start;
    while(index < end)
    {
        const line = lines[index];
        if(!line.trim()) { block.push(""); index++; continue; }
        if(indentOf(line) <= parentIndent) { break; }
        block.push(line);
        index++;
    }
    while(block.length > 0 && !block[block.length - 1].trim()) { block.pop(); }
    return { block, next: index };
};

const blockLines = (block: string[]): string[] =>
{
    const indents = block.filter((line) => line.trim()).map(indentOf);
    const minimum = indents.length > 0 ? Math.min(...indents) : 0;
    return block.map((line) => line.trim() ? line.slice(minimum) : "");
};

const looksLikeMapping = (block: string[]): boolean =>
{
    for(const line of block)
    {
        const stripped = line.trim();
        if(!stripped || stripped.startsWith("#") || stripped.startsWith("<")) { continue; }
        if(!/^[A-Za-z0-9_.-]+\s*:/.test(stripped)) { return false; }
    }
    return true;
};

const parseEmptyValue = (params: Record<string, string>, full: string, block: string[]): void =>
{
    if(block.length === 0) { return; }
    if(looksLikeMapping(block))
    {
        const minimum = Math.min(...block.filter((line) => line.trim()).map(indentOf));
        Object.assign(params, parseMapLines(block, 0, block.length, full, minimum));
        return;
    }
    params[full] = block.map((line) => line.trim()).filter(Boolean).join(" ");
};

const parseMapLines = (lines: string[], start: number, end: number, prefix: string, indent: number): Record<string, string> =>
{
    const params: Record<string, string> = {};
    let index = start;
    while(index < end)
    {
        const raw = lines[index];
        const stripped = raw.trim();
        const current = indentOf(raw);
        if(isSkipped(raw)) { index++; continue; }
        if(current < indent) { break; }
        if(current > indent || !stripped.includes(":")) { index++; continue; }
        const colon = stripped.indexOf(":");
        const key = stripped.slice(0, colon).trim();
        const value = stripped.slice(colon + 1).trim();
        index++;
        if(!key) { continue; }
        const full = prefix ? `${prefix}.${key}` : key;
        if(value === "|" || value === ">")
        {
            const collected = collectBlock(lines, index, end, current);
            index = collected.next;
            const cleaned = blockLines(collected.block);
            params[full] = value === "|" ? cleaned.join("\n") : cleaned.map((line) => line.trim()).filter(Boolean).join(" ");
            continue;
        }
        if(value === "")
        {
            const collected = collectBlock(lines, index, end, current);
            index = collected.next;
            parseEmptyValue(params, full, collected.block);
            continue;
        }
        params[full] = unquote(value);
    }
    return params;
};

export const splitFrontmatter = (raw: string): { params: Record<string, string>; body: string } =>
{
    const text = raw.replace(/^\uFEFF/, "");
    if(!text.startsWith("---")) { return { params: {}, body: raw }; }
    const lines = text.split(/\r?\n/);
    if(lines[0].trim() !== "---") { return { params: {}, body: raw }; }
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if(end < 0) { return { params: {}, body: raw }; }
    return { params: parseMapLines(lines, 1, end, "", 0), body: lines.slice(end + 1).join("\n") };
};

export const escapeHtml = (value: string): string =>
{
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
};

export const chapterMetaHtml = (rules: unknown, params: Record<string, string>): string =>
{
    if(!Array.isArray(rules)) { return ""; }
    const parts: string[] = [];
    for(const rule of rules)
    {
        if(!isRecord(rule as object)) { continue; }
        const param = String(Reflect.get(rule as object, "param") ?? "");
        const value = String(params[param] ?? "").trim();
        if(!param || !value) { continue; }
        const template = String(Reflect.get(rule as object, "template") ?? "%key%");
        const cssClass = String(Reflect.get(rule as object, "class") ?? "chapter-metadata");
        const include = Reflect.get(rule as object, "include");
        const image = Array.isArray(include) && include.includes("image") && /\.(?:png|jpe?g|webp|gif|svg)$/i.test(value);
        const content = image ? `<img src='${escapeHtml(value)}'>` : escapeHtml(template.replace(/%key%/g, value));
        parts.push(`<p class="${escapeHtml(cssClass)}">${content}</p>`);
    }
    return parts.join("");
};

const formatFromFile = (file: string | undefined): ContentFormat =>
{
    if(!file) { return "auto"; }
    if(/\.(?:md|markdown)(?:$|[?#])/i.test(file)) { return "markdown"; }
    if(/\.(?:html?|xhtml)(?:$|[?#])/i.test(file)) { return "html"; }
    if(/\.txt(?:$|[?#])/i.test(file)) { return "text"; }
    return "auto";
};

export const chapterFormat = (chapter: PrintConfigChapter): ContentFormat =>
{
    if(chapter.format) { return chapter.format; }
    if(chapter.file && !chapter.html && !chapter.markdown && !chapter.text) { return formatFromFile(chapter.file); }
    if(chapter.html !== undefined) { return "html"; }
    if(chapter.markdown !== undefined) { return "markdown"; }
    return "text";
};

export const applyChapterMeta = (chapters: ResolvedChapter[], rules: unknown): void =>
{
    for(const chapter of chapters)
    {
        const meta = chapterMetaHtml(rules, chapter.params ?? {});
        if(meta) { chapter.html = meta + chapter.html; }
    }
};
