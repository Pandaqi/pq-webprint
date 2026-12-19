/* Turns resolved stylesheets into:
 *  - injected CSS: normal rules; `@media print` rules are kept for real printing AND copied with
 *    selectors scoped to `.webprint-output` so the on-screen preview and measurement get print styling
 *    without restyling the live page. `@page` blocks are left out because the engine renders them.
 *  - engine data: parsed @page rules, string-set rules and named-page rules.
 */
import { parseDeclarations, parseStylesheet, type CssNode } from "./parser";
import { classifyMedia } from "./media";
import { parsePageRules, type PageRule } from "./pageRule";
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

export interface ProcessedStyleSheets
{
    injectedCss: string;
    pageRules: PageRule[];
    stringSetRules: StringSetRule[];
    pageNameRules: PageNameRule[];
}

const SKIPPED_AT_RULES = new Set(["page", "charset", "import"]);
const UNSCOPED_PRINT_AT_RULES = new Set(["font-face", "keyframes", "-webkit-keyframes", "property", "counter-style", "font-feature-values"]);
const WRAPPER_AT_RULES = new Set(["supports", "layer", "container"]);

const isPlainAllMedia = (prelude: string): boolean =>
{
    const text = prelude.trim().toLowerCase();
    return text.length === 0 || text === "all";
};

/** Print-block rules for actual print: the original cascade, minus @page/@import/@charset. */
const processPrintRulesForPrint = (nodes: CssNode[]): string[] =>
{
    const out: string[] = [];
    for(const node of nodes)
    {
        if(node.type === "rule")
        {
            out.push(node.raw);
            continue;
        }
        if(SKIPPED_AT_RULES.has(node.name)) { continue; }
        if(node.name === "media" && node.body !== null)
        {
            if(classifyMedia(node.prelude) === "print")
            {
                out.push(...processPrintRulesForPrint(parseStylesheet(node.body)));
            }
            else
            {
                out.push(node.raw);
            }
            continue;
        }
        out.push(node.raw);
    }
    return out;
};

/** Print-block rules for the on-screen preview and measurement, scoped to `.webprint-output`. */
const processPrintRulesForScreen = (nodes: CssNode[]): string[] =>
{
    const out: string[] = [];
    for(const node of nodes)
    {
        if(node.type === "rule")
        {
            const selectors = scopeSelectorList(node.prelude);
            if(selectors.length > 0) { out.push(`${selectors} {${node.body}}`); }
            continue;
        }
        if(SKIPPED_AT_RULES.has(node.name)) { continue; }
        if(node.body === null)
        {
            out.push(node.raw);
            continue;
        }
        if(node.name === "media")
        {
            const classification = classifyMedia(node.prelude);
            if(classification === "print")
            {
                out.push(...processPrintRulesForScreen(parseStylesheet(node.body)));
            }
            else if(classification === "conditional")
            {
                const inner = processPrintRulesForScreen(parseStylesheet(node.body));
                if(inner.length > 0) { out.push(`@media ${node.prelude} { ${inner.join("\n")} }`); }
            }
            // A screen-only block nested in @media print can never apply while printing.
            continue;
        }
        if(UNSCOPED_PRINT_AT_RULES.has(node.name))
        {
            out.push(node.raw);
            continue;
        }
        if(WRAPPER_AT_RULES.has(node.name))
        {
            const inner = processPrintRulesForScreen(parseStylesheet(node.body));
            if(inner.length > 0)
            {
                out.push(`@${node.name}${node.prelude ? " " + node.prelude : ""} { ${inner.join("\n")} }`);
            }
            continue;
        }
        out.push(node.raw);
    }
    return out;
};

const processInjected = (nodes: CssNode[]): string[] =>
{
    const out: string[] = [];
    for(const node of nodes)
    {
        if(node.type === "rule")
        {
            out.push(node.raw);
            continue;
        }
        if(node.name === "media" && node.body !== null)
        {
            if(!isPlainAllMedia(node.prelude) && classifyMedia(node.prelude) === "print")
            {
                const inner = parseStylesheet(node.body);
                const forPrint = processPrintRulesForPrint(inner);
                if(forPrint.length > 0) { out.push(`@media print {\n${forPrint.join("\n")}\n}`); }
                out.push(...processPrintRulesForScreen(inner));
            }
            else
            {
                out.push(node.raw);
            }
            continue;
        }
        if(SKIPPED_AT_RULES.has(node.name)) { continue; }
        out.push(node.raw);
    }
    return out;
};

const collectEngine = (
    nodes: CssNode[],
    stringSetRules: StringSetRule[],
    pageNameRules: PageNameRule[],
    orderRef: { stringSet: number; pageName: number },
): void =>
{
    for(const node of nodes)
    {
        if(node.type === "at" && node.name === "media")
        {
            if(node.body && classifyMedia(node.prelude) === "print")
            {
                collectEngine(parseStylesheet(node.body), stringSetRules, pageNameRules, orderRef);
            }
            continue;
        }
        if(node.type !== "rule") { continue; }

        const declarations = parseDeclarations(node.body);
        let stringSetValue: string | null = null;
        let pageValue: string | null = null;
        for(const [prop, value] of declarations)
        {
            if(prop === "string-set") { stringSetValue = value; }
            else if(prop === "page") { pageValue = value; }
        }

        if(stringSetValue !== null)
        {
            for(const assignment of parseStringSet(stringSetValue))
            {
                stringSetRules.push({
                    selector: node.prelude,
                    name: assignment.name,
                    parts: assignment.parts,
                    order: orderRef.stringSet++,
                });
            }
        }

        if(pageValue !== null)
        {
            const name = pageValue.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
            if(name && name !== "auto" && name !== "initial" && name !== "inherit")
            {
                pageNameRules.push({ selector: node.prelude, name, order: orderRef.pageName++ });
            }
        }
    }
};

export const processStyleSheets = (sheets: ResolvedStyleSheet[]): ProcessedStyleSheets =>
{
    const injected: string[] = [];
    const pageRules: PageRule[] = [];
    const stringSetRules: StringSetRule[] = [];
    const pageNameRules: PageNameRule[] = [];
    const orderRef = { stringSet: 0, pageName: 0 };
    let pageOrder = 0;

    for(const sheet of sheets)
    {
        const nodes = parseStylesheet(sheet.css);
        injected.push(processInjected(nodes).join("\n"));
        for(const rule of parsePageRules(sheet.css))
        {
            pageRules.push({ ...rule, order: pageOrder++ });
        }
        collectEngine(nodes, stringSetRules, pageNameRules, orderRef);
    }

    return { injectedCss: injected.filter((part) => part.trim().length > 0).join("\n"), pageRules, stringSetRules, pageNameRules };
};
