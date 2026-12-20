import { escapeHtmlText, markdownToHtml, sanitizeHtml } from "../../markup";
import type { PrintConfigInjection, PrintConfigMetadata, ResolvedChapter, ResolvedPrintConfig } from "./types";

export interface InjectionState
{
    config: ResolvedPrintConfig;
    metadata: PrintConfigMetadata & { title: string };
    locale: string;
    chapters: ResolvedChapter[];
    loadText: (ref: string) => Promise<string>;
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

const fillSnippet = (text: string, values: Record<string, string>, escape: boolean): string =>
{
    return text.replace(PLACEHOLDER, (_match, key: string) =>
    {
        const value = values[key] ?? "";
        return escape ? escapeHtmlText(value) : value;
    });
};

const renderInjection = (raw: string, injection: PrintConfigInjection, values: Record<string, string>): string =>
{
    if(injection.format === "markdown") { return markdownToHtml(fillSnippet(raw, values, false)); }
    return sanitizeHtml(fillSnippet(raw, values, true));
};

const baseValues = (state: InjectionState, chapter?: ResolvedChapter): Record<string, string> =>
{
    return {
        title: state.metadata.title ?? "",
        subtitle: state.metadata.subtitle ?? "",
        author: state.metadata.author ?? "",
        language: state.locale,
        chapter: chapter?.title ?? "",
        part: "",
    };
};

const prepend = (chapter: ResolvedChapter, html: string): void =>
{
    chapter.html = `${html}\n${chapter.html}`;
};

const append = (chapter: ResolvedChapter, html: string): void =>
{
    chapter.html = `${chapter.html}\n${html}`;
};

const applyChapterSlot = (state: InjectionState, injection: PrintConfigInjection, raw: string, after: boolean): void =>
{
    for(const chapter of state.chapters)
    {
        if(chapter.part !== "chapter") { continue; }
        const html = renderInjection(raw, injection, baseValues(state, chapter));
        if(after) { append(chapter, html); continue; }
        prepend(chapter, html);
    }
};

const applyFrontSlot = (state: InjectionState, injection: PrintConfigInjection, raw: string, after: boolean): void =>
{
    const front = state.chapters.filter((chapter) => chapter.part === "front");
    if(front.length === 0) { return; }
    const target = after ? front[front.length - 1] : front[0];
    const html = renderInjection(raw, injection, baseValues(state, target));
    if(after) { append(target, html); return; }
    prepend(target, html);
};

const applyBodySlot = (state: InjectionState, injection: PrintConfigInjection, raw: string): void =>
{
    const target = state.chapters[state.chapters.length - 1];
    if(!target) { return; }
    append(target, renderInjection(raw, injection, baseValues(state, target)));
};

export const applyInjections = async (state: InjectionState): Promise<void> =>
{
    const injections = state.config.injections ?? [];
    for(const injection of injections)
    {
        const raw = await state.loadText(injection.file);
        if(injection.slot === "beforeChapter") { applyChapterSlot(state, injection, raw, false); continue; }
        if(injection.slot === "afterChapter") { applyChapterSlot(state, injection, raw, true); continue; }
        if(injection.slot === "beforeFrontMatter") { applyFrontSlot(state, injection, raw, false); continue; }
        if(injection.slot === "afterFrontMatter") { applyFrontSlot(state, injection, raw, true); continue; }
        if(injection.slot === "afterBody") { applyBodySlot(state, injection, raw); continue; }
    }
};
