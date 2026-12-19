/* DOM classification helpers for the pagination engine (block vs inline, break properties, ...). */

export const isElementNode = (node: Node): node is Element => node.nodeType === 1;
export const isTextNode = (node: Node): node is Text => node.nodeType === 3;

export const normalizeText = (value: string | null | undefined): string =>
{
    return (value ?? "").replace(/\s+/g, " ").trim();
};

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "META", "NOSCRIPT", "BASE", "TITLE"]);
export const isSkippedTag = (tagName: string): boolean => SKIPPED_TAGS.has(tagName.toUpperCase());

const REPLACED_TAGS = new Set(["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "OBJECT", "EMBED", "INPUT", "SELECT", "TEXTAREA", "HR", "PICTURE"]);
export const isReplacedTag = (tagName: string): boolean => REPLACED_TAGS.has(tagName.toUpperCase());

export const isAnonWrapper = (element: Element): boolean =>
{
    return (element as HTMLElement).dataset?.webprintAnon !== undefined;
};

export const isDisplayNone = (element: Element): boolean =>
{
    if(isAnonWrapper(element)) { return false; }
    try { return getComputedStyle(element).display === "none"; }
    catch { return false; }
};

export const isBlockDisplay = (display: string): boolean =>
{
    if(!display) { return false; }
    if(display === "none" || display === "contents") { return false; }
    if(display.startsWith("inline")) { return false; }
    if(display === "ruby" || display.startsWith("ruby-")) { return false; }
    return true;
};

/** True when the element has at least one visible block-level child element. */
export const hasBlockChildren = (element: Element): boolean =>
{
    for(const child of Array.from(element.children))
    {
        if(isSkippedTag(child.tagName)) { continue; }
        let display = "";
        try { display = getComputedStyle(child).display; } catch { display = ""; }
        if(display === "none") { continue; }
        if(isBlockDisplay(display)) { return true; }
    }
    return false;
};

export const isHeadingTag = (tagName: string): boolean => /^H[1-6]$/i.test(tagName);

export const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6";

export const estimateLineHeight = (element: Element): number =>
{
    let fontSize = 12;
    let rawLineHeight = "";
    try
    {
        const style = getComputedStyle(element);
        const parsedSize = parseFloat(style.fontSize);
        if(Number.isFinite(parsedSize) && parsedSize > 0) { fontSize = parsedSize; }
        rawLineHeight = style.lineHeight;
    }
    catch
    {
        // detached or unstyled: use the defaults
    }
    const lineHeight = parseFloat(rawLineHeight);
    if(Number.isFinite(lineHeight) && lineHeight > 0) { return lineHeight; }
    return fontSize * 1.4;
};

export type BreakKind = "none" | "page" | "left" | "right";

const readStyleProperty = (element: Element, property: string, legacy?: string): string =>
{
    if(isAnonWrapper(element)) { return ""; }
    try
    {
        const style = getComputedStyle(element);
        let value = style.getPropertyValue(property).trim().toLowerCase();
        if(!value && legacy) { value = style.getPropertyValue(legacy).trim().toLowerCase(); }
        return value;
    }
    catch
    {
        return "";
    }
};

const normalizeBreak = (raw: string): BreakKind =>
{
    if(raw === "always" || raw === "page") { return "page"; }
    if(raw === "left" || raw === "verso") { return "left"; }
    if(raw === "right" || raw === "recto") { return "right"; }
    return "none";
};

export const readBreakBefore = (element: Element): BreakKind =>
{
    return normalizeBreak(readStyleProperty(element, "break-before", "page-break-before"));
};

export const readBreakAfter = (element: Element): BreakKind =>
{
    return normalizeBreak(readStyleProperty(element, "break-after", "page-break-after"));
};

export const readBreakAfterAvoid = (element: Element): boolean =>
{
    return readStyleProperty(element, "break-after", "page-break-after") === "avoid";
};

export const readBreakInsideAvoid = (element: Element): boolean =>
{
    const raw = readStyleProperty(element, "break-inside", "page-break-inside");
    return raw === "avoid" || raw === "avoid-page" || raw === "avoid-column";
};

export const readPageName = (element: Element): string | null =>
{
    const raw = readStyleProperty(element, "page");
    if(!raw || raw === "auto" || raw === "initial" || raw === "inherit") { return null; }
    return raw.split(/\s+/)[0] || null;
};

/** Text split point: backs up to the start of the current word when possible. */
export const adjustToWordBoundary = (text: string, offset: number): number =>
{
    if(offset <= 0 || offset >= text.length) { return offset; }
    const before = text[offset - 1];
    const after = text[offset];
    if(/\s/.test(before) || /\s/.test(after)) { return offset; }
    for(let i = offset - 1; i >= 0; i--)
    {
        if(/\s/.test(text[i])) { return i + 1; }
    }
    return offset;
};
