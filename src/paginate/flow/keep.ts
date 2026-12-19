import { estimateLineHeight, HEADING_SELECTOR, isAnonWrapper, isHeadingTag, readBreakAfterAvoid } from "../dom";

export const isKeepWithNext = (element: Element, clone: Element | null, contentHeight: number): boolean =>
{
    if(isAnonWrapper(element)) { return false; }
    if(readBreakAfterAvoid(element)) { return true; }
    const headings = isHeadingTag(element.tagName)
        ? [element]
        : Array.from(element.querySelectorAll(HEADING_SELECTOR));
    if(headings.length === 0) { return false; }
    if(!headings.some((heading) => readBreakAfterAvoid(heading))) { return false; }
    const height = clone ? clone.getBoundingClientRect().height : 0;
    if(clone && height > contentHeight * 0.3) { return false; }
    return true;
};

export const keepNeedPx = (element: Element): number =>
{
    const candidate = isHeadingTag(element.tagName) ? element : element.querySelector(HEADING_SELECTOR);
    const basis = candidate ?? element;
    return Math.max(16, estimateLineHeight(basis) * 2.5);
};
