/* @page rules: geometry, named pages, :first/:left/:right/:blank and margin boxes. */
import {
    parsePageBody,
    parseStylesheet,
    splitTopLevel,
    splitWhitespaceTopLevel,
    type Declaration,
    type MarginBoxName,
} from "./parser";
import { classifyMedia } from "./media";

export interface PageSelector
{
    name: string | null;
    pseudos: string[];
    specificity: number;
}

export interface PageRule
{
    selectors: PageSelector[];
    declarations: Declaration[];
    marginBoxes: { name: MarginBoxName; declarations: Declaration[] }[];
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
    marginBoxes: Partial<Record<MarginBoxName, Record<string, string>>>;
}

export interface PageBoxContext
{
    name: string | null;
    pageNumber: number;
    isBlank: boolean;
}

const DEFAULT_SIZE_PX = { width: 8.5 * 96, height: 11 * 96 }; // CSS Paged Media default: letter
const DEFAULT_MARGIN_PX = 96; // 1in, matching Paged.js's default

const NAMED_SIZES_MM: Record<string, [number, number]> =
{
    a3: [297, 420],
    a4: [210, 297],
    a5: [148, 210],
    a6: [105, 148],
    b4: [250, 353],
    b5: [176, 250],
    "jis-b4": [257, 364],
    "jis-b5": [182, 257],
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    ledger: [279.4, 431.8],
};

const UNIT_FACTORS: Record<string, number> =
{
    px: 1,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    q: 96 / 101.6,
    pt: 96 / 72,
    pc: 16,
};

/** Converts a CSS length to px. Percentages need `relativeTo`. Returns null when unparsable. */
export const parseLength = (value: string, relativeTo?: number): number | null =>
{
    const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-zA-Z%]*)\s*$/.exec(value);
    if(!match) { return null; }
    const amount = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if(unit === "") { return amount === 0 ? 0 : null; }
    if(unit === "%")
    {
        if(relativeTo === undefined) { return null; }
        return amount / 100 * relativeTo;
    }
    if(unit === "em" || unit === "rem") { return amount * 16; }
    const factor = UNIT_FACTORS[unit];
    if(factor === undefined) { return null; }
    return amount * factor;
};

export const parsePageSize = (value: string | undefined): { width: number; height: number } =>
{
    if(!value) { return { ...DEFAULT_SIZE_PX }; }
    const tokens = splitWhitespaceTopLevel(value.toLowerCase());
    if(tokens.length === 0) { return { ...DEFAULT_SIZE_PX }; }

    let orientation: "portrait" | "landscape" | null = null;
    const remaining: string[] = [];
    for(const token of tokens)
    {
        if(token === "landscape" || token === "portrait") { orientation = token; }
        else if(token !== "auto") { remaining.push(token); }
    }

    let width = DEFAULT_SIZE_PX.width;
    let height = DEFAULT_SIZE_PX.height;

    if(remaining.length === 1)
    {
        const named = NAMED_SIZES_MM[remaining[0]];
        if(named)
        {
            // round away float noise (letter must be exactly 816 x 1056 px)
            width = Math.round(named[0] * UNIT_FACTORS.mm * 10000) / 10000;
            height = Math.round(named[1] * UNIT_FACTORS.mm * 10000) / 10000;
        }
    }
    else if(remaining.length >= 2)
    {
        const first = parseLength(remaining[0]);
        const second = parseLength(remaining[1]);
        if(first !== null && first > 0) { width = first; }
        if(second !== null && second > 0) { height = second; }
    }

    if(orientation === "landscape" && width < height) { [width, height] = [height, width]; }
    if(orientation === "portrait" && width > height) { [width, height] = [height, width]; }
    return { width, height };
};

export const parsePageSelectors = (prelude: string): PageSelector[] =>
{
    const text = prelude.trim();
    if(!text)
    {
        return [{ name: null, pseudos: [], specificity: 0 }];
    }
    const selectors: PageSelector[] = [];
    for(const part of splitTopLevel(text, ","))
    {
        let rest = part.trim();
        if(!rest) { continue; }
        let name: string | null = null;
        const nameMatch = /^([a-zA-Z_][\w-]*)/.exec(rest);
        if(nameMatch)
        {
            name = nameMatch[1];
            rest = rest.slice(nameMatch[0].length).trim();
        }
        const pseudos: string[] = [];
        const pseudoRe = /:([a-zA-Z-]+)/g;
        let pseudoMatch: RegExpExecArray | null;
        while((pseudoMatch = pseudoRe.exec(rest)) !== null)
        {
            pseudos.push(pseudoMatch[1].toLowerCase());
        }
        selectors.push({ name, pseudos, specificity: (name ? 1 : 0) + pseudos.length });
    }
    return selectors.length > 0 ? selectors : [{ name: null, pseudos: [], specificity: 0 }];
};

const collectFromCss = (css: string, rules: PageRule[], orderRef: { value: number }): void =>
{
    for(const node of parseStylesheet(css))
    {
        if(node.type === "at" && node.name === "page" && node.body !== null)
        {
            const parsed = parsePageBody(node.body);
            rules.push({
                selectors: parsePageSelectors(node.prelude),
                declarations: parsed.declarations,
                marginBoxes: parsed.marginBoxes,
                order: orderRef.value++,
            });
            continue;
        }
        if(node.type === "at" && node.name === "media" && node.body && classifyMedia(node.prelude) === "print")
        {
            collectFromCss(node.body, rules, orderRef);
        }
    }
};

/** Extracts all print-applicable @page rules from one or more CSS strings, in source order. */
export const parsePageRules = (css: string | string[]): PageRule[] =>
{
    const rules: PageRule[] = [];
    const orderRef = { value: 0 };
    const sources = Array.isArray(css) ? css : [css];
    for(const source of sources) { collectFromCss(source, rules, orderRef); }
    return rules;
};

export const selectorMatches = (selector: PageSelector, ctx: PageBoxContext): boolean =>
{
    if(selector.name && selector.name !== ctx.name) { return false; }
    for(const pseudo of selector.pseudos)
    {
        if(pseudo === "first") { if(ctx.pageNumber !== 1) { return false; } continue; }
        if(pseudo === "left") { if(ctx.pageNumber % 2 !== 0) { return false; } continue; }
        if(pseudo === "right") { if(ctx.pageNumber % 2 !== 1) { return false; } continue; }
        if(pseudo === "blank") { if(!ctx.isBlank) { return false; } continue; }
        return false;
    }
    return true;
};

/** Resolves the page geometry and margin boxes for one page. */
export const resolvePageBox = (rules: PageRule[], ctx: PageBoxContext): ResolvedPageBox =>
{
    const matching: { specificity: number; order: number; declarations: Declaration[]; marginBoxes: PageRule["marginBoxes"] }[] = [];
    for(const rule of rules)
    {
        let best = -1;
        for(const selector of rule.selectors)
        {
            if(selectorMatches(selector, ctx)) { best = Math.max(best, selector.specificity); }
        }
        if(best < 0) { continue; }
        matching.push({ specificity: best, order: rule.order, declarations: rule.declarations, marginBoxes: rule.marginBoxes });
    }
    matching.sort((a, b) => a.specificity - b.specificity || a.order - b.order);

    const boxProps: Partial<Record<MarginBoxName, Record<string, string>>> = {};

    for(const entry of matching)
    {
        for(const box of entry.marginBoxes)
        {
            const target = boxProps[box.name] ?? (boxProps[box.name] = {});
            for(const [prop, value] of box.declarations) { target[prop] = value; }
        }
    }

    // Expand margin shorthand at apply time so a later longhand can override an earlier shorthand.
    let size: string | undefined;
    const margins: PageMargins = { top: DEFAULT_MARGIN_PX, right: DEFAULT_MARGIN_PX, bottom: DEFAULT_MARGIN_PX, left: DEFAULT_MARGIN_PX };
    const marginTokens = { top: undefined as string | undefined, right: undefined as string | undefined, bottom: undefined as string | undefined, left: undefined as string | undefined };
    for(const entry of matching)
    {
        for(const [prop, value] of entry.declarations)
        {
            if(prop === "size") { size = value; continue; }
            if(prop === "margin" || prop.startsWith("margin-"))
            {
                applyMarginDeclaration(prop, value, marginTokens);
            }
        }
    }

    const base = parsePageSize(size);
    const width = base.width;
    const height = base.height;
    const resolveMargin = (raw: string | undefined, fallback: number, relativeTo: number): number =>
    {
        if(raw === undefined) { return fallback; }
        const parsed = parseLength(raw, relativeTo);
        if(parsed === null) { return fallback; }
        return Math.max(0, parsed);
    };
    margins.top = resolveMargin(marginTokens.top, DEFAULT_MARGIN_PX, height);
    margins.bottom = resolveMargin(marginTokens.bottom, DEFAULT_MARGIN_PX, height);
    margins.left = resolveMargin(marginTokens.left, DEFAULT_MARGIN_PX, width);
    margins.right = resolveMargin(marginTokens.right, DEFAULT_MARGIN_PX, width);

    // Never let margins consume the whole page.
    const maxHorizontal = width * 0.8;
    const maxVertical = height * 0.8;
    if(margins.left + margins.right > maxHorizontal)
    {
        const scale = maxHorizontal / (margins.left + margins.right);
        margins.left *= scale;
        margins.right *= scale;
    }
    if(margins.top + margins.bottom > maxVertical)
    {
        const scale = maxVertical / (margins.top + margins.bottom);
        margins.top *= scale;
        margins.bottom *= scale;
    }

    return { name: ctx.name, width, height, margins, marginBoxes: boxProps };
};

const applyMarginDeclaration = (
    prop: string,
    value: string,
    target: { top: string | undefined; right: string | undefined; bottom: string | undefined; left: string | undefined },
): void =>
{
    if(prop === "margin")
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
        return;
    }
    if(prop === "margin-top") { target.top = value; }
    else if(prop === "margin-right") { target.right = value; }
    else if(prop === "margin-bottom") { target.bottom = value; }
    else if(prop === "margin-left") { target.left = value; }
};

/** Builds the `@page` print rules so the browser maps each sheet exactly onto one PDF page. */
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
        const selector = box.name ? `@page ${box.name}` : "@page";
        rules.push(`${selector} { size: ${fmt(box.width)} ${fmt(box.height)}; margin: 0; }`);
    }
    return rules.join("\n");
};
