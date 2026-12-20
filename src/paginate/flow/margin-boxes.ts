import { MARGIN_BOX_NAMES, type MarginBoxName } from "../css/parser";
import { evaluateContent, parseContent, type ContentEnv, type ContentPart, type StringPolicy } from "../css/content";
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

const measureToken = (doc: Document, element: HTMLElement, token: string): number =>
{
    const probe = doc.createElement("span");
    probe.style.cssText = "position:absolute; left:0; top:0; visibility:hidden; white-space:pre; pointer-events:none;";
    probe.textContent = token;
    element.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
};

const leaderLine = (doc: Document, beforeText: string, afterText: string): {
    line: HTMLSpanElement;
    before: HTMLSpanElement;
    fill: HTMLSpanElement;
    after: HTMLSpanElement;
} =>
{
    const line = doc.createElement("span");
    line.className = "webprint-leader-line";
    const before = doc.createElement("span");
    before.className = "webprint-leader-before";
    before.textContent = beforeText;
    const fill = doc.createElement("span");
    fill.className = "webprint-leader-fill";
    const after = doc.createElement("span");
    after.className = "webprint-leader-after";
    after.textContent = afterText;
    line.append(before, fill, after);
    return { line, before, fill, after };
};

const renderLeader = (element: HTMLElement, parts: ContentPart[], env: ContentEnv): boolean =>
{
    const leaderIndex = parts.findIndex((part) => part.type === "leader");
    if(leaderIndex < 0) { return false; }
    const leader = parts[leaderIndex];
    if(leader.type !== "leader") { return false; }
    const token = leader.value || ".";
    const beforeText = evaluateContent(parts.slice(0, leaderIndex), env);
    const afterText = evaluateContent(parts.slice(leaderIndex + 1), env);
    const doc = element.ownerDocument;
    const elements = leaderLine(doc, beforeText, afterText);
    element.replaceChildren(elements.line);
    const available = elements.line.getBoundingClientRect().width - elements.before.getBoundingClientRect().width - elements.after.getBoundingClientRect().width;
    if(available <= 0) { return true; }
    const tokenWidth = measureToken(doc, element, token);
    if(tokenWidth <= 0) { return true; }
    const repeats = Math.max(1, Math.ceil((available + 0.5) / tokenWidth));
    elements.fill.textContent = token.repeat(repeats);
    return true;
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
    const env: ContentEnv = {
        page: page.number,
        pages: total,
        strings: (name, policy) => resolveString(page, name, policy),
        targetCounters,
    };
    if(renderLeader(element, parts, env))
    {
        element.classList.add("webprint-has-content");
        return;
    }
    const text = evaluateContent(parts, env);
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
