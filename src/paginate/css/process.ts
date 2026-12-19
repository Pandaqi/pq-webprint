import { parseDeclarations, parseStylesheet, type CssNode } from "./parser";
import { classifyMedia } from "./media";
import { parsePageRules, type PageRule } from "./page-rule";
import { parseStringSet, type ContentPart } from "./content";
import { scopeSelectorList } from "./scope";
import type { ResolvedStyleSheet } from "./collect";

export interface StringSetRule
{
    selector: string;
    name: string;
    parts: ContentPart[];
    order: number;
}

export interface PageNameRule
{
    selector: string;
    name: string;
    order: number;
}

export interface FootnoteRule
{
    selector: string;
    order: number;
}

export interface ProcessedStyleSheets
{
    injectedCss: string;
    pageRules: PageRule[];
    stringSetRules: StringSetRule[];
    pageNameRules: PageNameRule[];
    footnoteRules: FootnoteRule[];
}

const SKIPPED_AT_RULES = new Set(["page", "charset", "import"]);
const UNSCOPED_PRINT_AT_RULES = new Set(["font-face", "keyframes", "-webkit-keyframes", "property", "counter-style", "font-feature-values"]);
const WRAPPER_AT_RULES = new Set(["supports", "layer", "container"]);

const isPlainAllMedia = (prelude: string): boolean =>
{
    const text = prelude.trim().toLowerCase();
    return text.length === 0 || text === "all";
};

const expandPrintMedia = (node: CssNode): string[] | null =>
{
    if(node.type !== "at" || node.name !== "media" || node.body === null) { return null; }
    if(classifyMedia(node.prelude) !== "print") { return null; }
    return processPrintRulesForPrint(parseStylesheet(node.body));
};

const processPrintRulesForPrint = (nodes: CssNode[]): string[] =>
{
    const out: string[] = [];
    for(const node of nodes)
    {
        if(node.type === "rule") { out.push(node.raw); continue; }
        if(SKIPPED_AT_RULES.has(node.name)) { continue; }
        const expanded = expandPrintMedia(node);
        if(expanded !== null) { out.push(...expanded); continue; }
        out.push(node.raw);
    }
    return out;
};

const screenMediaOutput = (node: CssNode): string[] | null =>
{
    if(node.type !== "at" || node.name !== "media" || node.body === null) { return null; }
    const classification = classifyMedia(node.prelude);
    if(classification === "print") { return processPrintRulesForScreen(parseStylesheet(node.body)); }
    if(classification !== "conditional") { return []; }
    const inner = processPrintRulesForScreen(parseStylesheet(node.body));
    if(inner.length === 0) { return []; }
    return [`@media ${node.prelude} { ${inner.join("\n")} }`];
};

const screenWrapperOutput = (node: CssNode): string[] | null =>
{
    if(node.type !== "at" || !WRAPPER_AT_RULES.has(node.name) || node.body === null) { return null; }
    const inner = processPrintRulesForScreen(parseStylesheet(node.body));
    if(inner.length === 0) { return []; }
    return [`@${node.name}${node.prelude ? " " + node.prelude : ""} { ${inner.join("\n")} }`];
};

const screenRuleText = (node: CssNode & { type: "rule" }): string =>
{
    const selectors = scopeSelectorList(node.prelude);
    if(selectors.length === 0) { return ""; }
    return `${selectors} {${node.body}}`;
};

const processPrintRulesForScreen = (nodes: CssNode[]): string[] =>
{
    const out: string[] = [];
    for(const node of nodes)
    {
        const ruleText = node.type === "rule" ? screenRuleText(node) : "";
        if(ruleText.length > 0) { out.push(ruleText); continue; }
        if(node.type === "rule") { continue; }
        if(SKIPPED_AT_RULES.has(node.name)) { continue; }
        if(node.body === null) { out.push(node.raw); continue; }
        const mediaOut = screenMediaOutput(node);
        if(mediaOut !== null) { out.push(...mediaOut); continue; }
        if(UNSCOPED_PRINT_AT_RULES.has(node.name)) { out.push(node.raw); continue; }
        const wrapperOut = screenWrapperOutput(node);
        if(wrapperOut !== null) { out.push(...wrapperOut); continue; }
        out.push(node.raw);
    }
    return out;
};

const injectedMediaOutput = (node: CssNode): string[] | null =>
{
    if(node.type !== "at" || node.name !== "media" || node.body === null) { return null; }
    const plainAll = isPlainAllMedia(node.prelude);
    if(plainAll || classifyMedia(node.prelude) !== "print") { return [node.raw]; }
    const inner = parseStylesheet(node.body);
    const out: string[] = [];
    const forPrint = processPrintRulesForPrint(inner);
    if(forPrint.length > 0) { out.push(`@media print {\n${forPrint.join("\n")}\n}`); }
    out.push(...processPrintRulesForScreen(inner));
    return out;
};

const processInjected = (nodes: CssNode[]): string[] =>
{
    const out: string[] = [];
    for(const node of nodes)
    {
        if(node.type === "rule") { out.push(node.raw); continue; }
        const mediaOut = injectedMediaOutput(node);
        if(mediaOut !== null) { out.push(...mediaOut); continue; }
        if(SKIPPED_AT_RULES.has(node.name)) { continue; }
        out.push(node.raw);
    }
    return out;
};

const mediaPrintBody = (node: CssNode): string | null =>
{
    if(node.type !== "at" || node.name !== "media" || !node.body) { return null; }
    return classifyMedia(node.prelude) === "print" ? node.body : null;
};

const collectPageName = (
    rule: { prelude: string },
    pageValue: string,
    pageNameRules: PageNameRule[],
    orderRef: { stringSet: number; pageName: number },
): void =>
{
    const name = pageValue.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if(!name || name === "auto" || name === "initial" || name === "inherit") { return; }
    pageNameRules.push({ selector: rule.prelude, name, order: orderRef.pageName++ });
};

const collectRuleEngine = (
    rule: { prelude: string; body: string },
    stringSetRules: StringSetRule[],
    pageNameRules: PageNameRule[],
    footnoteRules: FootnoteRule[],
    orderRef: { stringSet: number; pageName: number; footnote: number },
): void =>
{
    const declarations = parseDeclarations(rule.body);
    let stringSetValue: string | null = null;
    let pageValue: string | null = null;
    let floatValue: string | null = null;
    for(const [prop, value] of declarations)
    {
        if(prop === "string-set") { stringSetValue = value; continue; }
        if(prop === "page") { pageValue = value; continue; }
        if(prop === "float") { floatValue = value; }
    }
    if(floatValue && floatValue.toLowerCase().split(/\s+/).includes("footnote"))
    {
        footnoteRules.push({ selector: rule.prelude, order: orderRef.footnote++ });
    }
    if(stringSetValue !== null)
    {
        for(const assignment of parseStringSet(stringSetValue))
        {
            stringSetRules.push({
                selector: rule.prelude,
                name: assignment.name,
                parts: assignment.parts,
                order: orderRef.stringSet++,
            });
        }
    }
    if(pageValue !== null) { collectPageName(rule, pageValue, pageNameRules, orderRef); }
};

const collectEngine = (
    nodes: CssNode[],
    stringSetRules: StringSetRule[],
    pageNameRules: PageNameRule[],
    footnoteRules: FootnoteRule[],
    orderRef: { stringSet: number; pageName: number; footnote: number },
): void =>
{
    for(const node of nodes)
    {
        const mediaBody = node.type === "at" && node.name === "media" ? mediaPrintBody(node) : null;
        if(mediaBody !== null)
        {
            collectEngine(parseStylesheet(mediaBody), stringSetRules, pageNameRules, footnoteRules, orderRef);
            continue;
        }
        if(node.type !== "rule") { continue; }
        collectRuleEngine(node, stringSetRules, pageNameRules, footnoteRules, orderRef);
    }
};

export const processStyleSheets = (sheets: ResolvedStyleSheet[]): ProcessedStyleSheets =>
{
    const injected: string[] = [];
    const pageRules: PageRule[] = [];
    const stringSetRules: StringSetRule[] = [];
    const pageNameRules: PageNameRule[] = [];
    const footnoteRules: FootnoteRule[] = [];
    const orderRef = { stringSet: 0, pageName: 0, footnote: 0 };
    let pageOrder = 0;

    for(const sheet of sheets)
    {
        const nodes = parseStylesheet(sheet.css);
        injected.push(processInjected(nodes).join("\n"));
        for(const rule of parsePageRules(sheet.css))
        {
            pageRules.push({ ...rule, order: pageOrder++ });
        }
        collectEngine(nodes, stringSetRules, pageNameRules, footnoteRules, orderRef);
    }

    return { injectedCss: injected.filter((part) => part.trim().length > 0).join("\n"), pageRules, stringSetRules, pageNameRules, footnoteRules };
};
