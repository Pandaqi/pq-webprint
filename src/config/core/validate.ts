import { pdfPagePreset } from "../../pdf/features/presets";
import { isIsoReleaseDate } from "./merge";
import { normalizePrintConfig } from "./normalize";
import type { PrintConfig } from "./types";

export const validatePrintConfig = (config: PrintConfig): string[] =>
{
    let normalized: PrintConfig;
    try { normalized = normalizePrintConfig(config); }
    catch(error)
    {
        return [error instanceof Error ? error.message : String(error)];
    }
    const problems: string[] = [];
    const title = normalized.metadata?.title;
    if(typeof title !== "string" || !title.trim()) { problems.push("metadata.title is required"); }
    if(normalized.metadata?.releaseDate !== undefined && !isIsoReleaseDate(normalized.metadata.releaseDate))
    {
        problems.push("metadata.releaseDate must be a valid YYYY-MM-DD date");
    }
    const publishProblems = ["kdp", "d2d"].flatMap((platform) =>
    {
        const settings = normalized.publish?.[platform];
        if(!settings || typeof settings !== "object" || !Reflect.has(settings, "releaseDate")) { return []; }
        return isIsoReleaseDate(Reflect.get(settings, "releaseDate"))
            ? [] : [`publish.${platform}.releaseDate must be a valid YYYY-MM-DD date`];
    });
    problems.push(...publishProblems);
    const chapters = normalized.content?.chapters;
    if(!Array.isArray(chapters) || chapters.length === 0)
    {
        problems.push("content.chapters needs at least one chapter");
        return problems;
    }
    chapters.forEach((chapter, index) =>
    {
        const hasInline = chapter.markdown !== undefined || chapter.html !== undefined || chapter.text !== undefined;
        if(!chapter.file && !hasInline) { problems.push(`content.chapters[${index}] needs a file or inline content`); }
    });
    const preset = normalized.outputs?.pdf?.page?.preset;
    if(preset)
    {
        try { pdfPagePreset(preset); }
        catch { problems.push(`outputs.pdf.page.preset is unknown: ${preset}`); }
    }
    const layout = normalized.outputs?.epub?.layout;
    if(layout !== undefined && layout !== "reflowable" && layout !== "fixed")
    {
        problems.push("outputs.epub.layout must be reflowable or fixed");
    }
    return problems;
};
