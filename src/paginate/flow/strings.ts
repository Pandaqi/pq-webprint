import { evaluateStringSet, type StringPolicy } from "../css/content";
import type { StringSetRule } from "../css/process";
import type { PageState } from "./types";

export const resolvePageString = (page: PageState, name: string, policy: StringPolicy): string =>
{
    const first = page.stringsFirst[name];
    const last = page.stringsLast[name];
    const start = page.stringsStart[name] ?? "";
    switch(policy)
    {
        case "start": return start;
        case "last": return last ?? start;
        case "first-except": return first !== undefined ? "" : start;
        case "first":
        default: return first ?? start;
    }
};

const matchesSelector = (element: Element, selector: string): boolean =>
{
    try { return element.matches(selector); }
    catch { return false; }
};

export const recordStringSet = (
    rules: StringSetRule[],
    runningStrings: Record<string, string>,
    element: Element,
    page: PageState,
    synthetic: boolean,
): void =>
{
    if(synthetic || rules.length === 0) { return; }
    for(const rule of rules)
    {
        if(!matchesSelector(element, rule.selector)) { continue; }
        const value = evaluateStringSet(rule.parts, element);
        if(page.stringsFirst[rule.name] === undefined) { page.stringsFirst[rule.name] = value; }
        page.stringsLast[rule.name] = value;
        runningStrings[rule.name] = value;
    }
};
