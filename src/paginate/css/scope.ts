/* Scopes selectors from `@media print` rules to the paginated output.
 *
 * Print rules are needed on screen while a preview is measured and shown, but applying them globally
 * would restyle (or hide) the live page. Prefixing selectors with `.webprint-output` keeps them inside
 * the preview. `html`, `:root` and `body` map onto the output root itself; a root-compound variant
 * lets rules keyed on body classes (mirrored onto the root by paginate()) match too.
 */
import { splitTopLevel } from "./parser";

export const PRINT_SCOPE = ".webprint-output";

const isSpace = (ch: string): boolean => ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
const isCombinator = (ch: string): boolean => ch === ">" || ch === "+" || ch === "~";

const splitFirstCompound = (selector: string): { compound: string; rest: string } =>
{
    let i = 0;
    let quote = "";
    let parens = 0;
    let brackets = 0;
    while(i < selector.length)
    {
        const ch = selector[i];
        if(quote)
        {
            if(ch === "\\") { i += 2; continue; }
            if(ch === quote) { quote = ""; }
            i++;
            continue;
        }
        if(ch === '"' || ch === "'") { quote = ch; i++; continue; }
        if(ch === "(") { parens++; i++; continue; }
        if(ch === ")") { parens = Math.max(0, parens - 1); i++; continue; }
        if(ch === "[") { brackets++; i++; continue; }
        if(ch === "]") { brackets = Math.max(0, brackets - 1); i++; continue; }
        if(parens === 0 && brackets === 0 && (isSpace(ch) || isCombinator(ch))) { break; }
        i++;
    }
    return { compound: selector.slice(0, i), rest: selector.slice(i) };
};

const takeLeadingCombinator = (text: string): { rest: string } =>
{
    let i = 0;
    while(i < text.length && isSpace(text[i])) { i++; }
    if(i < text.length && isCombinator(text[i]))
    {
        i++;
        while(i < text.length && isSpace(text[i])) { i++; }
    }
    return { rest: text.slice(i) };
};

const mergeRootCompound = (compound: string, prefix: string): string | null =>
{
    if(compound === "html" || compound === ":root") { return prefix; }
    const match = /^(?:html|:root)(?=[.#:\[])/.exec(compound);
    if(!match) { return null; }
    return prefix + compound.slice(match[0].length);
};

const mergeBodyCompound = (compound: string, prefix: string): string | null =>
{
    if(compound === "body") { return prefix; }
    if(!/^body(?=[.#:\[])/.test(compound)) { return null; }
    return prefix + compound.slice(4);
};

const scopeSingle = (selector: string, prefix: string): string[] =>
{
    const first = splitFirstCompound(selector);

    const rootMerged = mergeRootCompound(first.compound, prefix);
    if(rootMerged !== null)
    {
        const comb = takeLeadingCombinator(first.rest);
        const next = splitFirstCompound(comb.rest);
        const bodyMerged = next.compound ? mergeBodyCompound(next.compound, rootMerged) : null;
        if(bodyMerged !== null)
        {
            return [next.rest.trim() ? bodyMerged + next.rest : bodyMerged];
        }
        if(!comb.rest.trim()) { return [rootMerged]; }
        return [rootMerged + first.rest];
    }

    const bodyMerged = mergeBodyCompound(first.compound, prefix);
    if(bodyMerged !== null)
    {
        return [first.rest.trim() ? bodyMerged + first.rest : bodyMerged];
    }

    const descendant = `${prefix} ${selector}`;
    // A selector rooted in a class can also match the output root itself, which mirrors the body's
    // classes (e.g. `.display-mode-dark`).
    if(/^\./.test(first.compound))
    {
        return [descendant, `${prefix}${selector}`];
    }
    return [descendant];
};

/** Prefixes one selector list with the print scope, handling html/body/:root selectors. */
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
