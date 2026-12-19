export interface MulticolSplit
{
    prefix: string;
    remainder: string;
}

const rectFits = (rect: DOMRect, left: number, right: number, top: number, bottom: number): boolean =>
{
    return rect.left >= left - 1 && rect.right <= right + 1 && rect.top >= top - 1.5 && rect.bottom <= bottom + 0.5;
};

const rangeFits = (
    clone: Element,
    container: HTMLElement,
    height: number,
    length: number,
    original: string,
): boolean =>
{
    clone.textContent = original.slice(0, length);
    const bounds = container.getBoundingClientRect();
    const left = bounds.left;
    const right = bounds.left + container.clientWidth;
    const top = bounds.top;
    const bottom = bounds.top + height;
    const doc = container.ownerDocument;
    if(!doc) { return true; }
    const range = doc.createRange();
    range.selectNodeContents(clone);
    const rects = Array.from(range.getClientRects());
    if(rects.length === 0) { return length === 0; }
    return rects.every((rect) => rectFits(rect, left, right, top, bottom));
};

export const multicolOverflows = (container: HTMLElement): boolean =>
{
    if(container.scrollWidth > container.clientWidth + 1) { return true; }
    const bounds = container.getBoundingClientRect();
    const right = bounds.left + container.clientWidth + 1;
    const bottom = bounds.top + container.clientHeight + 1;
    for(const child of Array.from(container.children))
    {
        const rect = child.getBoundingClientRect();
        if(rect.right > right || rect.bottom > bottom) { return true; }
    }
    return false;
};

export const splitMulticolText = (
    clone: Element,
    container: HTMLElement,
    height: number,
): MulticolSplit | null =>
{
    if(clone.children.length > 0) { return null; }
    const original = clone.textContent ?? "";
    if(!original.trim()) { return null; }
    let low = 0;
    let high = original.length;
    while(low < high)
    {
        const mid = Math.ceil((low + high) / 2);
        if(rangeFits(clone, container, height, mid, original)) { low = mid; }
        else { high = mid - 1; }
    }
    clone.textContent = original;
    if(low >= original.length) { return null; }
    let cut = low;
    while(cut > 0 && cut < original.length && !/\s/.test(original[cut])) { cut--; }
    if(cut <= 0) { return null; }
    const prefix = original.slice(0, cut);
    const remainder = original.slice(cut);
    if(!prefix.trim() || !remainder.trim()) { return null; }
    return { prefix, remainder };
};

export interface MulticolLeafContext
{
    pageHasContent(): boolean;
    contentHeight(): number;
    splitApplied(remainder: Element): void;
    forcedPlacement(): void;
    deferWhole(): void;
}

export const placeMulticolLeaf = (
    element: Element,
    clone: Element,
    container: HTMLElement,
    context: MulticolLeafContext,
): void =>
{
    const split = splitMulticolText(clone, container, context.contentHeight());
    if(split)
    {
        clone.textContent = split.prefix;
        clone.classList.add("webprint-split-to");
        const remainder = element.cloneNode(false) as Element;
        remainder.classList.add("webprint-split-from");
        remainder.textContent = split.remainder;
        context.splitApplied(remainder);
        return;
    }
    clone.remove();
    if(context.pageHasContent())
    {
        context.deferWhole();
        return;
    }
    context.forcedPlacement();
};
