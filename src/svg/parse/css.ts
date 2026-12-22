import type { XmlElement } from "./xml";

interface Compound
{
    name: string;
    id: string;
    classes: string[];
    child: boolean;
}

export interface CssRule
{
    selector: Compound[];
    specificity: number;
    declarations: [string, string][];
}

export const parseDeclarations = (source: string): [string, string][] =>
{
    const out: [string, string][] = [];
    for(const part of source.split(/;(?![^(]*\))/))
    {
        const colon = part.indexOf(":");
        if(colon < 1) { continue; }
        const value = part.slice(colon + 1).replace(/!important\s*$/i, "").trim();
        out.push([part.slice(0, colon).trim().toLowerCase(), value]);
    }
    return out;
};

const parseSelector = (source: string): Compound[] | null =>
{
    const compounds: Compound[] = [];
    let child = false;
    for(const part of source.trim().replace(/\s*>\s*/g, " > ").split(/\s+/))
    {
        if(part === ">") { child = true; continue; }
        if(!/^(\*|[\w-]+)?([.#][\w-]+)*$/.test(part)) { return null; }
        const compound: Compound = { name: /^[\w-]+/.exec(part)?.[0] ?? "", id: "", classes: [], child };
        for(const [, kind, value] of part.matchAll(/([.#])([\w-]+)/g))
        {
            if(kind === "#") { compound.id = value; }
            else { compound.classes.push(value); }
        }
        compounds.push(compound);
        child = false;
    }
    return compounds.length > 0 ? compounds : null;
};

const specificityOf = (selector: Compound[]): number =>
{
    return selector.reduce((sum, part) => sum + (part.id ? 10000 : 0) + part.classes.length * 100 + (part.name ? 1 : 0), 0);
};

export const parseStyleSheet = (source: string, issues: Set<string>): CssRule[] =>
{
    let css = source.replace(/\/\*[\s\S]*?\*\//g, "");
    if(/@(font-face|import|media|supports)/i.test(css)) { issues.add("css at-rules"); }
    css = css.replace(/@[\w-]+[^{;]*(;|\{(?:[^{}]|\{[^{}]*\})*\})/g, "");
    const rules: CssRule[] = [];
    for(const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    {
        const declarations = parseDeclarations(body);
        for(const text of selectors.split(","))
        {
            const selector = parseSelector(text);
            if(!selector) { issues.add("css selector"); continue; }
            rules.push({ selector, specificity: specificityOf(selector), declarations });
        }
    }
    return rules.sort((a, b) => a.specificity - b.specificity);
};

const fits = (element: XmlElement, part: Compound): boolean =>
{
    if(part.name && part.name !== element.name) { return false; }
    if(part.id && element.attrs.get("id") !== part.id) { return false; }
    if(part.classes.length === 0) { return true; }
    const names = (element.attrs.get("class") ?? "").split(/\s+/);
    return part.classes.every((name) => names.includes(name));
};

export const matches = (element: XmlElement, selector: Compound[]): boolean =>
{
    let index = selector.length - 1;
    if(!fits(element, selector[index])) { return false; }
    let node = element.parent;
    let direct = selector[index].child;
    index--;
    while(index >= 0 && node)
    {
        const found = fits(node, selector[index]);
        if(direct && !found) { return false; }
        direct = found ? selector[index].child : direct;
        index -= found ? 1 : 0;
        node = node.parent;
    }
    return index < 0;
};
