/* Splitting a leaf block (a paragraph, heading, list item cell, ...) at the last line that fits. */
import { adjustToWordBoundary, isElementNode, isReplacedTag, isTextNode } from "./dom";

export interface SplitBoundary
{
    node: Node;
    offset: number;
    beforeElement: boolean;
}

const EPSILON = 0.5;

/**
 * Finds the first position in `clone` whose content extends below `limitY` (viewport coordinates).
 * Returns null when no text or replaced element is the cause (overflow comes from the box itself).
 */
export const findOverflowBoundary = (clone: Element, limitY: number): SplitBoundary | null =>
{
    const ownerDocument = clone.ownerDocument ?? document;
    const walker = ownerDocument.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const range = ownerDocument.createRange();

    let node: Node | null = walker.nextNode();
    while(node)
    {
        if(isElementNode(node))
        {
            if(isReplacedTag(node.tagName))
            {
                const rect = node.getBoundingClientRect();
                if(rect.bottom > limitY + EPSILON || rect.top > limitY + EPSILON)
                {
                    return { node, offset: 0, beforeElement: true };
                }
            }
            node = walker.nextNode();
            continue;
        }

        if(isTextNode(node))
        {
            const text = node;
            const value = text.nodeValue ?? "";
            if(!value.trim())
            {
                node = walker.nextNode();
                continue;
            }

            range.selectNodeContents(text);
            const rect = range.getBoundingClientRect();
            if(rect.bottom <= limitY + EPSILON)
            {
                node = walker.nextNode();
                continue;
            }
            if(rect.top > limitY + EPSILON)
            {
                return { node: text, offset: 0, beforeElement: false };
            }

            // Binary search for the last character offset whose line still fits.
            let low = 0;
            let high = value.length;
            while(low < high)
            {
                const mid = Math.ceil((low + high) / 2);
                range.setStart(text, 0);
                range.setEnd(text, mid);
                const midRect = range.getBoundingClientRect();
                if(midRect.bottom <= limitY + EPSILON) { low = mid; }
                else { high = mid - 1; }
            }

            const offset = adjustToWordBoundary(value, low);
            return { node: text, offset, beforeElement: false };
        }

        node = walker.nextNode();
    }

    return null;
};

export interface LeafSplitResult
{
    fragment: DocumentFragment;
    prefixHasContent: boolean;
    remainderHasContent: boolean;
}

/** Removes everything from the boundary onwards from `clone` and returns it as a fragment. */
export const extractLeafRemainder = (clone: Element, boundary: SplitBoundary): LeafSplitResult =>
{
    const ownerDocument = clone.ownerDocument ?? document;
    const range = ownerDocument.createRange();
    if(boundary.beforeElement) { range.setStartBefore(boundary.node); }
    else { range.setStart(boundary.node, boundary.offset); }
    range.setEnd(clone, clone.childNodes.length);
    const fragment = range.extractContents();
    return {
        fragment,
        prefixHasContent: nodeHasVisibleContent(clone),
        remainderHasContent: nodeHasVisibleContent(fragment),
    };
};

/** Text with visible characters, or any replaced/inline-break element, counts as content. */
export const nodeHasVisibleContent = (node: Node): boolean =>
{
    if(isTextNode(node))
    {
        return (node.nodeValue ?? "").trim().length > 0;
    }
    if(isElementNode(node))
    {
        const tag = node.tagName.toUpperCase();
        if(tag === "BR" || tag === "IMG" || tag === "HR" || isReplacedTag(tag)) { return true; }
        if((node.textContent ?? "").trim().length > 0) { return true; }
        return node.querySelector("img,svg,canvas,video,iframe,object,embed,input,select,textarea,hr,br") !== null;
    }
    for(const child of Array.from(node.childNodes))
    {
        if(nodeHasVisibleContent(child)) { return true; }
    }
    return false;
};
