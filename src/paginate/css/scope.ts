import { isQuoteChar, isSpaceChar, scanQuoted } from "./scanner";
import { splitTopLevel } from "./parser";

export const PRINT_SCOPE = ".webprint-output";

const isCombinator = (ch: string): boolean => ch === ">" || ch === "+" || ch === "~";

const splitFirstCompound = (selector: string): { compound: string; rest: string } =>
{
    let i = 0;
    let parens = 0;
    let brackets = 0;
    while(i < selector.length)
    {
        const ch = selector[i];
        if(isQuoteChar(ch)) { i = scanQuoted(selector, i); continue; }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "[") { brackets++; i++; continue; }
        if(ch === "]") { brackets = Math.max(0, brackets - 1); i++; continue; }
        if(parens === 0 && brackets === 0 && (isSpaceChar(ch) || isCombinator(ch))) { break; }
        i++;
    }
    return { compound: selector.slice(0, i), rest: selector.slice(i) };
};

const takeLeadingCombinator = (text: string): { rest: string } =>
{
    let i = 0;
    while(i < text.length && isSpaceChar(text[i])) { i++; }
    if(i < text.length && isCombinator(text[i]))
    {
        i++;
        while(i < text.length && isSpaceChar(text[i])) { i++; }
    }
    return { rest: text.slice(i) };
};

const mergeRootCompound = (compound: string, prefix: string): string | null =>
{
    if(compound === "html" || compound === ":root") { return prefix; }
    const match = /^(?:html|:root)(?=[.#:[])/.exec(compound);
    if(!match) { return null; }
    return prefix + compound.slice(match[0].length);
};

const mergeBodyCompound = (compound: string, prefix: string): string | null =>
{
    if(compound === "body") { return prefix; }
    if(!/^body(?=[.#:[])/.test(compound)) { return null; }
    return prefix + compound.slice(4);
};

const scopeRootCompound = (first: { compound: string; rest: string }, prefix: string): string[] | null =>
{
    const rootMerged = mergeRootCompound(first.compound, prefix);
    if(rootMerged === null) { return null; }
    const comb = takeLeadingCombinator(first.rest);
    const next = splitFirstCompound(comb.rest);
    const bodyMerged = next.compound ? mergeBodyCompound(next.compound, rootMerged) : null;
    if(bodyMerged !== null)
    {
        return [next.rest.trim() ? bodyMerged + next.rest : bodyMerged];
    }
    if(!comb.rest.trim()) { return [rootMerged]; }
    return [rootMerged + first.rest];
};

const scopeSingle = (selector: string, prefix: string): string[] =>
{
    const first = splitFirstCompound(selector);
    const rootScoped = scopeRootCompound(first, prefix);
    if(rootScoped !== null) { return rootScoped; }
    const bodyMerged = mergeBodyCompound(first.compound, prefix);
    if(bodyMerged !== null)
    {
        return [first.rest.trim() ? bodyMerged + first.rest : bodyMerged];
    }
    const descendant = `${prefix} ${selector}`;
    if(/^\./.test(first.compound)) { return [descendant, `${prefix}${selector}`]; }
    return [descendant];
};

export const scopeSelectorList = (selectorList: string, prefix = PRINT_SCOPE): string =>
{
    const out: string[] = [];
    const seen = new Set<string>();
    for(const part of splitTopLevel(selectorList, ","))
    {
        const selector = part.trim();
        if(!selector) { continue; }
        for(const scoped of scopeSingle(selector, prefix))
        {
            if(seen.has(scoped)) { continue; }
            seen.add(scoped);
            out.push(scoped);
        }
    }
    return out.join(", ");
};
