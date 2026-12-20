import type { ContentFormat } from "../../markup";
import type { PrintConfigChapter, ResolvedChapter } from "./types";

const isRecord = (value: object | string | number | boolean | null | undefined): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

export const splitFrontmatter = (raw: string): { params: Record<string, string>; body: string } =>
{
    const text = raw.replace(/^\uFEFF/, "");
    if(!text.startsWith("---")) { return { params: {}, body: raw }; }
    const lines = text.split(/\r?\n/);
    if(lines[0].trim() !== "---") { return { params: {}, body: raw }; }
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if(end < 0) { return { params: {}, body: raw }; }
    const params: Record<string, string> = {};
    for(let index = 1; index < end; index++)
    {
        const line = lines[index];
        if(!line || /^\s/.test(line) || !line.includes(":")) { continue; }
        const colon = line.indexOf(":");
        const key = line.slice(0, colon).trim();
        let value = line.slice(colon + 1).trim();
        if(value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === "'" || value[0] === '"'))
        {
            value = value.slice(1, -1);
        }
        if(key) { params[key] = value; }
    }
    return { params, body: lines.slice(end + 1).join("\n") };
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
