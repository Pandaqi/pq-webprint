import { splitTopLevel } from "./parser";

export type MediaClass = "print" | "screen" | "conditional";

const classifySingle = (part: string): MediaClass =>
{
    let text = part.trim().toLowerCase();
    if(!text) { return "conditional"; }
    let negate = false;
    if(text.startsWith("not "))
    {
        negate = true;
        text = text.slice(4).trim();
    }
    else if(text.startsWith("only "))
    {
        text = text.slice(5).trim();
    }

    const match = /^([a-z][a-z0-9-]*)\b([\s\S]*)$/.exec(text);
    if(!match) { return "conditional"; }
    const type = match[1];
    const rest = match[2].trim();
    if(rest && !rest.startsWith("and ") && !rest.startsWith("(")) { return "conditional"; }

    if(type === "all") { return negate ? "screen" : "print"; }
    if(type === "print") { return negate ? "screen" : "print"; }
    if(type === "screen" || type === "speech") { return negate ? "print" : "screen"; }
    return "conditional";
};

export const classifyMedia = (query: string | undefined | null): MediaClass =>
{
    if(query === undefined || query === null) { return "print"; }
    const text = query.trim();
    if(!text || text.toLowerCase() === "all") { return "print"; }
    const parts = splitTopLevel(text, ",").map((part) => part.trim()).filter(Boolean);
    if(parts.length === 0) { return "print"; }

    const classes = parts.map((part) =>
    {
        const lowered = part.toLowerCase().replace(/^(only|not)\s+/, "");
        const hasFeature = lowered.includes("(") || lowered.includes(" and ");
        const base = classifySingle(part);
        return base === "print" && hasFeature ? "conditional" : base;
    });

    if(classes.every((c) => c === "print")) { return "print"; }
    if(classes.every((c) => c === "screen")) { return "screen"; }
    return "conditional";
};

const featureMatches = (feature: string): boolean =>
{
    try
    {
        if(typeof window !== "undefined" && typeof window.matchMedia === "function")
        {
            return window.matchMedia(feature).matches;
        }
    }
    catch
    {
    }
    return true;
};

const singleAppliesToPrint = (part: string): boolean =>
{
    const classification = classifySingle(part);
    if(classification === "print") { return true; }
    if(classification === "screen") { return false; }
    return featureMatches(part.trim());
};

export const mediaMatchesPrint = (query: string | undefined | null): boolean =>
{
    if(query === undefined || query === null) { return true; }
    const text = query.trim();
    if(!text) { return true; }
    return splitTopLevel(text, ",").some((part) => singleAppliesToPrint(part));
};
