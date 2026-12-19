import { adjustToWordBoundary, isElementNode, isReplacedTag, isTextNode } from "./dom";

export interface SplitBoundary
{
    node: Node;
    offset: number;
    beforeElement: boolean;
}

const EPSILON = 0.5;

const textOverflowBoundary = (
    text: Text,
    value: string,
    limitY: number,
    range: Range,
): SplitBoundary | null | undefined =>
{
    if(!value.trim()) { return undefined; }
    range.selectNodeContents(text);
    const rect = range.getBoundingClientRect();
    if(rect.bottom <= limitY + EPSILON) { return undefined; }
    if(rect.top > limitY + EPSILON) { return { node: text, offset: 0, beforeElement: false }; }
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
};

const elementOverflowBoundary = (element: Element, limitY: number): SplitBoundary | null | undefined =>
{
    if(!isReplacedTag(element.tagName)) { return undefined; }
    const rect = element.getBoundingClientRect();
    if(rect.bottom > limitY + EPSILON || rect.top > limitY + EPSILON)
    {
        return { node: element, offset: 0, beforeElement: true };
    }
    return undefined;
};

const inspectOverflowNode = (
    node: Node,
    limitY: number,
    range: Range,
): SplitBoundary | null | undefined =>
{
    if(isElementNode(node)) { return elementOverflowBoundary(node, limitY); }
    if(!isTextNode(node)) { return undefined; }
    const text = node;
    return textOverflowBoundary(text, text.nodeValue ?? "", limitY, range);
};

export const findOverflowBoundary = (clone: Element, limitY: number): SplitBoundary | null =>
{
    const ownerDocument = clone.ownerDocument ?? document;
    const walker = ownerDocument.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const range = ownerDocument.createRange();
    let node: Node | null = walker.nextNode();
    while(node)
    {
        const boundary = inspectOverflowNode(node, limitY, range);
        if(boundary !== undefined) { return boundary; }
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

const elementHasVisibleContent = (element: Element): boolean =>
{
    const tag = element.tagName.toUpperCase();
    if(tag === "BR" || tag === "IMG" || tag === "HR" || isReplacedTag(tag)) { return true; }
    if((element.textContent ?? "").trim().length > 0) { return true; }
    return element.querySelector("img,svg,canvas,video,iframe,object,embed,input,select,textarea,hr,br") !== null;
};

export const nodeHasVisibleContent = (node: Node): boolean =>
{
    if(isTextNode(node)) { return (node.nodeValue ?? "").trim().length > 0; }
    if(isElementNode(node)) { return elementHasVisibleContent(node); }
    for(const child of Array.from(node.childNodes))
    {
        if(nodeHasVisibleContent(child)) { return true; }
    }
    return false;
};
