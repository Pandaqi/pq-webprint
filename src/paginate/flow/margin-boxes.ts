import { MARGIN_BOX_NAMES, type MarginBoxName } from "../css/parser";
import { evaluateContent, parseContent, type StringPolicy } from "../css/content";
import { buildPrintGeometryCss, type ResolvedPageBox } from "../css/page-rule";
import type { PageState } from "./types";

const applyMarginDeclarations = (element: HTMLElement, declarations: Record<string, string>): string =>
{
    let contentValue = "normal";
    for(const [prop, value] of Object.entries(declarations))
    {
        if(prop === "content") { contentValue = value; continue; }
        if(prop === "vertical-align") { continue; }
        try { element.style.setProperty(prop, value); }
        catch { }
    }
    return contentValue;
};

const writeMarginBox = (
    page: PageState,
    marginName: MarginBoxName,
    total: number,
    resolveString: (page: PageState, name: string, policy: StringPolicy) => string,
    targetCounters?: (target: string, name: string) => string | undefined,
): void =>
{
    const declarations = page.box.marginBoxes[marginName];
    if(!declarations) { return; }
    const element = page.marginElements.get(marginName);
    if(!element) { return; }
    const contentValue = applyMarginDeclarations(element, declarations);
    const parts = parseContent(contentValue);
    const text = evaluateContent(parts, {
        page: page.number,
        pages: total,
        strings: (name, policy) => resolveString(page, name, policy),
        targetCounters,
    });
    element.textContent = text;
    if(text) { element.classList.add("webprint-has-content"); }
};

export const finalizePageMarginBoxes = (
    pages: PageState[],
    resolveString: (page: PageState, name: string, policy: StringPolicy) => string,
    targetCounters?: (target: string, name: string) => string | undefined,
): void =>
{
    const total = pages.length;
    for(const page of pages)
    {
        for(const marginName of MARGIN_BOX_NAMES)
        {
            writeMarginBox(page, marginName, total, resolveString, targetCounters);
        }
    }
};

export const geometryCssForPages = (pages: PageState[]): string =>
{
    const boxes: ResolvedPageBox[] = [];
    const seen = new Set<string>();
    for(const page of pages)
    {
        const key = page.pageName ?? "";
        if(seen.has(key)) { continue; }
        seen.add(key);
        boxes.push(page.box);
    }
    return buildPrintGeometryCss(boxes);
};
