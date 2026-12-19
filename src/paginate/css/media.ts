/* Print media queries. On screen the browser will not evaluate `@media print`, so the engine has to
 * decide itself which blocks apply to the printed page. Only queries that target print outright are
 * unwrapped; responsive feature queries stay as normal conditional blocks. */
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

    // media type followed by optional `and ...` conditions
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

/**
 * "print": every comma-separated query targets print (and has no feature conditions) -> unwrap.
 * "screen": every query targets screen only -> leave wrapped.
 * "conditional": anything else (responsive features, mixed lists) -> keep as a media block.
 */
export const classifyMedia = (query: string | undefined | null): MediaClass =>
{
    if(query === undefined || query === null) { return "print"; }
    const text = query.trim();
    if(!text || text.toLowerCase() === "all") { return "print"; }
    const parts = splitTopLevel(text, ",").map((part) => part.trim()).filter(Boolean);
    if(parts.length === 0) { return "print"; }

    const classes = parts.map((part) =>
    {
        // `print and (color)` has a feature condition: do not unwrap unconditionally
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
        // an unparsable feature is treated as matching
    }
    return true;
};

const singleAppliesToPrint = (part: string): boolean =>
{
    const classification = classifySingle(part);
    if(classification === "print") { return true; }
    if(classification === "screen") { return false; }
    // feature-only query: evaluate it against the current viewport as a best effort
    return featureMatches(part.trim());
};

/** Whether a media query list applies when printing. */
export const mediaMatchesPrint = (query: string | undefined | null): boolean =>
{
    if(query === undefined || query === null) { return true; }
    const text = query.trim();
    if(!text) { return true; }
    return splitTopLevel(text, ",").some((part) => singleAppliesToPrint(part));
};
