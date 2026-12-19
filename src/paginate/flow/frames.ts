import { isAnonWrapper, isBlockDisplay, isDisplayNone, isElementNode, isSkippedTag, isTextNode } from "../dom";
import type { Frame, PageState, PlacementNode } from "./types";

const isSignificantChild = (child: Node): boolean =>
{
    if(isTextNode(child)) { return (child.nodeValue ?? "").trim().length > 0; }
    if(!isElementNode(child)) { return false; }
    if(isSkippedTag(child.tagName)) { return false; }
    if(isDisplayNone(child)) { return false; }
    return true;
};

export const significantChildren = (source: Node): Node[] =>
{
    const out: Node[] = [];
    for(const child of Array.from(source.childNodes))
    {
        if(isSignificantChild(child)) { out.push(child); }
    }
    return out;
};

const computedDisplay = (element: Element): string =>
{
    try { return getComputedStyle(element).display; }
    catch { return ""; }
};

export const isInlineLevelNode = (node: Node): boolean =>
{
    if(isTextNode(node)) { return true; }
    if(!isElementNode(node)) { return false; }
    if(isAnonWrapper(node)) { return false; }
    const display = computedDisplay(node);
    try { return !isBlockDisplay(display); }
    catch { return false; }
};

export const resolvePlacementNode = (frame: Frame, doc: Document): PlacementNode | null =>
{
    if(frame.pending)
    {
        return { node: frame.pending, advanceCount: 0, isPending: true, synthetic: false };
    }
    const index = frame.childIndex;
    if(index >= frame.children.length) { return null; }
    const first = frame.children[index];
    if(!isInlineLevelNode(first)) { return { node: first as Element, advanceCount: 1, isPending: false, synthetic: false }; }

    const wrapper = doc.createElement("div");
    wrapper.className = "webprint-anon";
    wrapper.dataset.webprintAnon = "true";
    let count = 0;
    for(let i = index; i < frame.children.length; i++)
    {
        const child = frame.children[i];
        if(!isInlineLevelNode(child)) { break; }
        wrapper.appendChild(child.cloneNode(true));
        count++;
    }
    return { node: wrapper, advanceCount: count, isPending: false, synthetic: true };
};

const countPlacedLis = (frame: Frame): number =>
{
    let placedLis = 0;
    const limit = Math.min(frame.childIndex, frame.children.length);
    for(let i = 0; i < limit; i++)
    {
        const child = frame.children[i];
        if(isElementNode(child) && child.tagName.toUpperCase() === "LI") { placedLis++; }
    }
    if(frame.pending && frame.pending.tagName.toUpperCase() === "LI") { placedLis = Math.max(0, placedLis - 1); }
    return placedLis;
};

const olStartFor = (frame: Frame, sourceEl: Element): number =>
{
    const rawStart = parseInt(sourceEl.getAttribute("start") ?? "1", 10);
    const baseStart = Number.isFinite(rawStart) ? rawStart : 1;
    return baseStart + countPlacedLis(frame);
};

const hasTheadFrame = (frames: Frame[], depth: number): boolean =>
{
    return frames.slice(depth + 1).some((deeper) =>
        isElementNode(deeper.source) && deeper.source.tagName.toUpperCase() === "THEAD");
};

const appendTableParts = (clone: Element, sourceEl: Element): void =>
{
    for(const child of Array.from(sourceEl.children))
    {
        const childTag = child.tagName.toUpperCase();
        if(childTag === "THEAD" || childTag === "COLGROUP") { clone.appendChild(child.cloneNode(true)); }
    }
};

const openFrameClone = (frames: Frame[], depth: number): void =>
{
    const frame = frames[depth];
    const sourceEl = frame.source as Element;
    const clone = sourceEl.cloneNode(false) as HTMLElement;
    clone.classList.add("webprint-split-from");
    if(frame.fixedHeight !== undefined)
    {
        clone.style.height = `${frame.fixedHeight}px`;
        clone.style.columnFill = "auto";
    }
    const tag = sourceEl.tagName.toUpperCase();
    if(tag === "OL") { clone.setAttribute("start", String(olStartFor(frame, sourceEl))); }
    if(tag === "TABLE" && !hasTheadFrame(frames, depth)) { appendTableParts(clone, sourceEl); }
    frames[depth - 1].clone.appendChild(clone);
    frame.clone = clone;
};

export const openFrameClones = (frames: Frame[], page: PageState): void =>
{
    if(frames.length === 0) { return; }
    frames[0].clone = page.flow;
    for(let depth = 1; depth < frames.length; depth++) { openFrameClone(frames, depth); }
};

export const resetPlacedOnPage = (frames: Frame[]): void =>
{
    for(const frame of frames) { frame.placedOnPage = false; }
};

export const markPlaced = (frames: Frame[]): void =>
{
    for(const frame of frames) { frame.placedOnPage = true; }
};

export const pruneEmptyFrames = (frames: Frame[]): void =>
{
    for(let depth = frames.length - 1; depth >= 1; depth--)
    {
        const frame = frames[depth];
        if(frame.placedOnPage) { continue; }
        if(frame.clone.parentNode) { frame.clone.remove(); }
    }
};

export const beginPageFrames = (frames: Frame[], page: PageState): void =>
{
    for(const frame of frames) { frame.pendingKeep = null; }
    openFrameClones(frames, page);
    resetPlacedOnPage(frames);
};
