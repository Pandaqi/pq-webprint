import {
    parsePageBody,
    parseStylesheet,
    splitTopLevel,
    splitWhitespaceTopLevel,
    type CssAtRuleNode,
    type CssNode,
    type Declaration,
    type MarginBoxName,
} from "./parser";
import { classifyMedia } from "./media";
import { parseLength } from "../../shared/units";
import { pageSizeFromTokens } from "../../shared/paper";

export { parseLength };

export interface PageSelector
{
    name: string | null;
    pseudos: string[];
    nth?: string;
    specificity: number;
}

export interface PageRule
{
    selectors: PageSelector[];
    declarations: Declaration[];
    marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[];
    footnoteArea: Declaration[];
    order: number;
}

export interface PageMargins
{
    top: number;
    right: number;
    bottom: number;
    left: number;
}

export interface ResolvedPageBox
{
    name: string | null;
    width: number;
    height: number;
    margins: PageMargins;
    bleed: number;
    marks: string[];
    marginBoxes: Partial<Record<MarginBoxName, Record<string, string>>>;
    footnoteArea: Record<string, string>;
}

export interface PageBoxContext
{
    name: string | null;
    pageNumber: number;
    isBlank: boolean;
}

const DEFAULT_MARGIN_PX = 96;

export const parsePageSize = (value: string | undefined): { width: number; height: number } =>
{
    if(!value) { return pageSizeFromTokens([]); }
    return pageSizeFromTokens(splitWhitespaceTopLevel(value.toLowerCase()));
};

const parsePageSelector = (part: string): PageSelector | null =>
{
    let rest = part.trim();
    if(!rest) { return null; }
    let name: string | null = null;
    const nameMatch = /^([a-zA-Z_][\w-]*)/.exec(rest);
    if(nameMatch)
    {
        name = nameMatch[1];
        rest = rest.slice(nameMatch[0].length).trim();
    }
    let nth: string | undefined = undefined;
    rest = rest.replace(/:nth\(\s*([^)]*?)\s*\)/i, (_match, expression: string) =>
    {
        nth = expression.trim().toLowerCase();
        return "";
    });
    const pseudos: string[] = [];
    const pseudoRe = /:([a-zA-Z-]+)/g;
    let pseudoMatch: RegExpExecArray | null = null;
    while((pseudoMatch = pseudoRe.exec(rest)) !== null)
    {
        pseudos.push(pseudoMatch[1].toLowerCase());
    }
    const specificity = (name ? 1 : 0) + pseudos.length + (nth ? 1 : 0);
    return { name, pseudos, nth, specificity };
};

export const parsePageSelectors = (prelude: string): PageSelector[] =>
{
    const text = prelude.trim();
    if(!text) { return [{ name: null, pseudos: [], specificity: 0 }]; }
    const selectors: PageSelector[] = [];
    for(const part of splitTopLevel(text, ","))
    {
        const parsed = parsePageSelector(part);
        if(parsed) { selectors.push(parsed); }
    }
    return selectors.length > 0 ? selectors : [{ name: null, pseudos: [], specificity: 0 }];
};

const mediaPrintBody = (node: CssNode): string | null =>
{
    if(node.type !== "at" || node.name !== "media" || !node.body) { return null; }
    return classifyMedia(node.prelude) === "print" ? node.body : null;
};

const collectFromCss = (css: string, rules: PageRule[], orderRef: { value: number }): void =>
{
    for(const node of parseStylesheet(css))
    {
        if(node.type === "at" && node.name === "page" && node.body !== null)
        {
            const atRule = node as CssAtRuleNode;
            const parsed = parsePageBody(atRule.body ?? "");
            rules.push({
                selectors: parsePageSelectors(atRule.prelude),
                declarations: parsed.declarations,
                marginBoxes: parsed.marginBoxes,
                footnoteArea: parsed.footnoteArea,
                order: orderRef.value++,
            });
            continue;
        }
        const printBody = mediaPrintBody(node);
        if(printBody !== null) { collectFromCss(printBody, rules, orderRef); }
    }
};

export const parsePageRules = (css: string | string[]): PageRule[] =>
{
    const rules: PageRule[] = [];
    const orderRef = { value: 0 };
    const sources = Array.isArray(css) ? css : [css];
    for(const source of sources) { collectFromCss(source, rules, orderRef); }
    return rules;
};

const nthMatches = (expression: string, pageNumber: number): boolean =>
{
    const text = expression.replace(/\s+/g, "").toLowerCase();
    if(text === "odd") { return pageNumber % 2 === 1; }
    if(text === "even") { return pageNumber % 2 === 0; }
    if(/^[+-]?\d+$/.test(text)) { return pageNumber === parseInt(text, 10); }
    const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(text);
    if(!match) { return false; }
    const rawA = match[1];
    let a = 1;
    if(rawA === "-") { a = -1; }
    else if(rawA !== "" && rawA !== "+") { a = parseInt(rawA, 10); }
    const b = match[2] ? parseInt(match[2], 10) : 0;
    if(a === 0) { return pageNumber === b; }
    const diff = pageNumber - b;
    const k = diff / a;
    return Number.isInteger(k) && k >= 0;
};

const pseudoMatches = (pseudo: string, ctx: PageBoxContext): boolean =>
{
    switch(pseudo)
    {
        case "first": return ctx.pageNumber === 1;
        case "left": return ctx.pageNumber % 2 === 0;
        case "right": return ctx.pageNumber % 2 === 1;
        case "blank": return ctx.isBlank;
        default: return false;
    }
};

export const selectorMatches = (selector: PageSelector, ctx: PageBoxContext): boolean =>
{
    if(selector.name && selector.name !== ctx.name) { return false; }
    if(selector.nth && !nthMatches(selector.nth, ctx.pageNumber)) { return false; }
    for(const pseudo of selector.pseudos)
    {
        if(!pseudoMatches(pseudo, ctx)) { return false; }
    }
    return true;
};

interface MatchingEntry
{
    specificity: number;
    order: number;
    declarations: Declaration[];
    marginBoxes: PageRule["marginBoxes"];
    footnoteArea: Declaration[];
}

const matchingEntries = (rules: PageRule[], ctx: PageBoxContext): MatchingEntry[] =>
{
    const matching: MatchingEntry[] = [];
    for(const rule of rules)
    {
        const specificities = rule.selectors
            .filter((selector) => selectorMatches(selector, ctx))
            .map((selector) => selector.specificity);
        if(specificities.length === 0) { continue; }
        matching.push({
            specificity: Math.max(...specificities),
            order: rule.order,
            declarations: rule.declarations,
            marginBoxes: rule.marginBoxes,
            footnoteArea: rule.footnoteArea,
        });
    }
    matching.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    return matching;
};

const mergeMarginBoxes = (entries: MatchingEntry[]): Partial<Record<MarginBoxName, Record<string, string>>> =>
{
    const boxProps: Partial<Record<MarginBoxName, Record<string, string>>> = {};
    for(const entry of entries)
    {
        for(const box of entry.marginBoxes)
        {
            const target = boxProps[box.name] ?? (boxProps[box.name] = {});
            for(const [prop, value] of box.declarations) { target[prop] = value; }
        }
    }
    return boxProps;
};

interface MarginTokens
{
    top: string | undefined;
    right: string | undefined;
    bottom: string | undefined;
    left: string | undefined;
}

const applyMarginShorthand = (target: MarginTokens, value: string): void =>
{
    const tokens = splitWhitespaceTopLevel(value);
    if(tokens.length === 0) { return; }
    const top = tokens[0];
    const right = tokens[1] ?? top;
    const bottom = tokens[2] ?? top;
    const left = tokens[3] ?? right;
    target.top = top;
    target.right = right;
    target.bottom = bottom;
    target.left = left;
};

const applyMarginDeclaration = (prop: string, value: string, target: MarginTokens): void =>
{
    switch(prop)
    {
        case "margin": applyMarginShorthand(target, value); break;
        case "margin-top": target.top = value; break;
        case "margin-right": target.right = value; break;
        case "margin-bottom": target.bottom = value; break;
        case "margin-left": target.left = value; break;
    }
};

interface PageDeclarations
{
    size: string | undefined;
    marginTokens: MarginTokens;
    bleed: string | undefined;
    marks: string | undefined;
}

const applyPageDeclarations = (entries: MatchingEntry[]): PageDeclarations =>
{
    let size: string | undefined = undefined;
    let bleed: string | undefined = undefined;
    let marks: string | undefined = undefined;
    const marginTokens: MarginTokens = { top: undefined, right: undefined, bottom: undefined, left: undefined };
    for(const entry of entries)
    {
        for(const [prop, value] of entry.declarations)
        {
            if(prop === "size") { size = value; continue; }
            if(prop === "bleed") { bleed = value; continue; }
            if(prop === "marks") { marks = value; continue; }
            if(prop === "margin" || prop.startsWith("margin-")) { applyMarginDeclaration(prop, value, marginTokens); }
        }
    }
    return { size, marginTokens, bleed, marks };
};

const parseMarks = (raw: string | undefined): string[] =>
{
    if(!raw) { return []; }
    const out: string[] = [];
    for(const token of raw.toLowerCase().split(/\s+/))
    {
        if(!token || token === "none" || out.includes(token)) { continue; }
        out.push(token);
    }
    return out;
};

const mergeFootnoteArea = (entries: MatchingEntry[]): Record<string, string> =>
{
    const out: Record<string, string> = {};
    for(const entry of entries)
    {
        for(const [prop, value] of entry.footnoteArea) { out[prop] = value; }
    }
    return out;
};

const resolveMargin = (raw: string | undefined, fallback: number, relativeTo: number): number =>
{
    if(raw === undefined) { return fallback; }
    const parsed = parseLength(raw, relativeTo);
    if(parsed === null) { return fallback; }
    return Math.max(0, parsed);
};

const clampPair = (first: number, second: number, max: number): [number, number] =>
{
    const sum = first + second;
    if(sum <= max || sum <= 0) { return [first, second]; }
    const scale = max / sum;
    return [first * scale, second * scale];
};

const clampMargins = (margins: PageMargins, width: number, height: number): void =>
{
    const horizontal = clampPair(margins.left, margins.right, width * 0.8);
    margins.left = horizontal[0];
    margins.right = horizontal[1];
    const vertical = clampPair(margins.top, margins.bottom, height * 0.8);
    margins.top = vertical[0];
    margins.bottom = vertical[1];
};

export const resolvePageBox = (rules: PageRule[], ctx: PageBoxContext): ResolvedPageBox =>
{
    const entries = matchingEntries(rules, ctx);
    const marginBoxes = mergeMarginBoxes(entries);
    const footnoteArea = mergeFootnoteArea(entries);
    const { size, marginTokens, bleed, marks } = applyPageDeclarations(entries);
    const base = parsePageSize(size);
    const margins: PageMargins = {
        top: resolveMargin(marginTokens.top, DEFAULT_MARGIN_PX, base.height),
        right: resolveMargin(marginTokens.right, DEFAULT_MARGIN_PX, base.width),
        bottom: resolveMargin(marginTokens.bottom, DEFAULT_MARGIN_PX, base.height),
        left: resolveMargin(marginTokens.left, DEFAULT_MARGIN_PX, base.width),
    };
    clampMargins(margins, base.width, base.height);
    const bleedPx = bleed ? Math.max(0, parseLength(bleed, base.width) ?? 0) : 0;
    return { name: ctx.name, width: base.width, height: base.height, margins, bleed: bleedPx, marks: parseMarks(marks), marginBoxes, footnoteArea };
};

const PAGE_PSEUDO_SELECTORS = ["", " :first", " :left", " :right", " :blank"];

export const buildPrintGeometryCss = (boxes: ResolvedPageBox[]): string =>
{
    const fmt = (n: number): string => `${Math.round(n * 1000) / 1000}px`;
    const emitted = new Set<string>();
    const rules: string[] = [];
    for(const box of boxes)
    {
        const key = box.name ?? "";
        if(emitted.has(key)) { continue; }
        emitted.add(key);
        const base = box.name ? `@page ${box.name}` : "@page";
        const extra = box.bleed * 2;
        const declarations = `size: ${fmt(box.width + extra)} ${fmt(box.height + extra)}; margin: 0;`;
        // Page pseudo-classes from the author stylesheet have higher
        // specificity than the base @page rule. Repeat the geometry for every
        // pseudo-class so author margins or sizes cannot leak onto the real
        // printed sheet.
        for(const pseudo of PAGE_PSEUDO_SELECTORS)
        {
            rules.push(`${base}${pseudo} { ${declarations} }`);
        }
    }
    return rules.join("\n");
};
