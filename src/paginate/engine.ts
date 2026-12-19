/* The synchronous pagination engine.
 *
 * It walks the source DOM in document order, cloning block containers onto the current page and
 * measuring the flow height after every placement. When a leaf block overflows, it splits at the
 * last line that fits (via Range) and continues the remainder on the next page. No requestAnimationFrame
 * or ResizeObserver is used, so pagination also works in hidden tabs and before first paint.
 */
import { MARGIN_BOX_NAMES, type MarginBoxName } from "./css/parser";
import { evaluateContent, evaluateStringSet, parseContent, type StringPolicy } from "./css/content";
import { buildPrintGeometryCss, resolvePageBox, type ResolvedPageBox } from "./css/pageRule";
import type { ProcessedStyleSheets } from "./css/process";
import {
    estimateLineHeight, hasBlockChildren, HEADING_SELECTOR, isAnonWrapper, isBlockDisplay, isDisplayNone,
    isElementNode, isHeadingTag, isReplacedTag, isSkippedTag, isTextNode, readBreakAfter, readBreakAfterAvoid,
    readBreakBefore, readBreakInsideAvoid, readPageName, type BreakKind,
} from "./dom";
import { extractLeafRemainder, findOverflowBoundary } from "./split";

export interface PageState
{
    number: number;
    element: HTMLElement;
    pagebox: HTMLElement;
    content: HTMLElement;
    flow: HTMLElement;
    box: ResolvedPageBox;
    pageName: string | null;
    isBlank: boolean;
    hasContent: boolean;
    itemsPlaced: number;
    marginElements: Map<MarginBoxName, HTMLElement>;
    stringsStart: Record<string, string>;
    stringsFirst: Record<string, string>;
    stringsLast: Record<string, string>;
}

interface Frame
{
    source: Node;
    isRoot: boolean;
    children: Node[];
    childIndex: number;
    pending: Element | null;
    clone: Element;
    pendingKeep: KeepInfo | null;
    /** True when this container's clone on the current page has received content. */
    placedOnPage: boolean;
}

interface KeepInfo
{
    node: Element;
    childCountBefore: number;
    indexBefore: number;
    pendingBefore: Element | null;
    itemsBefore: number;
    pageNumber: number;
}

interface PlacementNode
{
    node: Element;
    advanceCount: number;
    isPending: boolean;
    synthetic: boolean;
}

export interface PaginationEngineOptions
{
    pagesContainer: HTMLElement;
    sourceRoot: Element;
    processed: ProcessedStyleSheets;
}

const marginPositions = (box: ResolvedPageBox): Record<MarginBoxName, [number, number, number, number]> =>
{
    const { width: W, height: H, margins: m } = box;
    const cw = Math.max(0, W - m.left - m.right);
    const ch = Math.max(0, H - m.top - m.bottom);
    const thirdW = cw / 3;
    const thirdH = ch / 3;
    return {
        "top-left-corner": [0, 0, m.left, m.top],
        "top-left": [m.left, 0, thirdW, m.top],
        "top-center": [m.left + thirdW, 0, thirdW, m.top],
        "top-right": [m.left + 2 * thirdW, 0, thirdW, m.top],
        "top-right-corner": [m.left + cw, 0, m.right, m.top],
        "right-top": [m.left + cw, m.top, m.right, thirdH],
        "right-middle": [m.left + cw, m.top + thirdH, m.right, thirdH],
        "right-bottom": [m.left + cw, m.top + 2 * thirdH, m.right, thirdH],
        "bottom-right-corner": [m.left + cw, m.top + ch, m.right, m.bottom],
        "bottom-right": [m.left + 2 * thirdW, m.top + ch, thirdW, m.bottom],
        "bottom-center": [m.left + thirdW, m.top + ch, thirdW, m.bottom],
        "bottom-left": [m.left, m.top + ch, thirdW, m.bottom],
        "bottom-left-corner": [0, m.top + ch, m.left, m.bottom],
        "left-bottom": [0, m.top + 2 * thirdH, m.left, thirdH],
        "left-middle": [0, m.top + thirdH, m.left, thirdH],
        "left-top": [0, m.top, m.left, thirdH],
    };
};

const pageContentHeightOf = (box: ResolvedPageBox): number =>
{
    return Math.max(0, box.height - box.margins.top - box.margins.bottom);
};

export class PaginationEngine
{
    private readonly pagesContainer: HTMLElement;
    private readonly sourceRoot: Element;
    private readonly processed: ProcessedStyleSheets;
    private readonly pages: PageState[] = [];
    private readonly frames: Frame[];
    private readonly runningStrings: Record<string, string> = {};
    private pendingBreak: BreakKind = "none";

    constructor(options: PaginationEngineOptions)
    {
        this.pagesContainer = options.pagesContainer;
        this.sourceRoot = options.sourceRoot;
        this.processed = options.processed;
        const rootFrame: Frame = {
            source: options.sourceRoot,
            isRoot: true,
            children: this.significantChildren(options.sourceRoot),
            childIndex: 0,
            pending: null,
            clone: null as unknown as Element,
            pendingKeep: null,
            placedOnPage: false,
        };
        this.frames = [rootFrame];
    }

    private get page(): PageState
    {
        return this.pages[this.pages.length - 1];
    }

    private get ownerDocument(): Document
    {
        return this.pagesContainer.ownerDocument ?? document;
    }

    run(): PageState[]
    {
        this.createPage(null, false);
        this.openFrameClones(this.page);
        this.resetPlacedOnPage();
        if(isElementNode(this.sourceRoot))
        {
            this.recordStringSet(this.sourceRoot, this.page, false);
        }

        while(this.frames.length > 0)
        {
            if(this.pendingBreak !== "none")
            {
                const kind = this.pendingBreak;
                this.pendingBreak = "none";
                this.startNewPage(this.page.pageName, kind === "left" || kind === "right" ? kind : undefined);
                continue;
            }

            const frame = this.frames[this.frames.length - 1];

            if(!frame.pending && frame.childIndex >= frame.children.length)
            {
                this.frames.pop();
                if(this.frames.length > 0)
                {
                    const parent = this.frames[this.frames.length - 1];
                    const sourceEl = frame.source as Element;
                    const keep = parent.pendingKeep;
                    parent.pendingKeep = null;
                    if(keep && keep.node === frame.source && this.checkKeepWithNext(parent, keep))
                    {
                        continue;
                    }
                    this.applyBreakAfter(sourceEl, false);
                }
                continue;
            }

            const placement = this.resolvePlacementNode(frame);
            if(!placement) { continue; }
            const { node, advanceCount, isPending, synthetic } = placement;
            const page = this.page;

            if(!isPending && !synthetic)
            {
                const wantedName = this.resolvePageName(node);
                if(wantedName !== page.pageName)
                {
                    if(page.hasContent) { this.startNewPage(wantedName); continue; }
                    this.rebuildCurrentPage(wantedName);
                    continue;
                }

                const before = readBreakBefore(node);
                if(before !== "none")
                {
                    if(before === "page")
                    {
                        if(page.hasContent) { this.startNewPage(page.pageName); continue; }
                    }
                    else if(page.hasContent)
                    {
                        this.startNewPage(page.pageName, before);
                        continue;
                    }
                }
            }

            if(!synthetic && this.isContainer(node))
            {
                if(this.isAtomicRow(node) || (readBreakInsideAvoid(node) && page.hasContent))
                {
                    this.placeAtomicContainer(frame, node, advanceCount);
                }
                else
                {
                    this.openContainer(frame, node, advanceCount);
                }
                continue;
            }

            this.placeLeaf(frame, node, { node, advanceCount, isPending, synthetic });
        }

        return this.pages;
    }

    finalizePages(): void
    {
        const total = this.pages.length;
        for(const page of this.pages)
        {
            const boxes = page.box.marginBoxes;
            for(const marginName of MARGIN_BOX_NAMES)
            {
                const declarations = boxes[marginName];
                if(!declarations) { continue; }
                const element = page.marginElements.get(marginName);
                if(!element) { continue; }

                let contentValue = "normal";
                for(const [prop, value] of Object.entries(declarations))
                {
                    if(prop === "content") { contentValue = value; continue; }
                    if(prop === "vertical-align") { continue; }
                    try { element.style.setProperty(prop, value); }
                    catch { /* ignore invalid declarations */ }
                }

                const parts = parseContent(contentValue);
                const text = evaluateContent(parts, {
                    page: page.number,
                    pages: total,
                    strings: (name, policy) => this.resolvePageString(page, name, policy),
                });
                element.textContent = text;
                if(text) { element.classList.add("webprint-has-content"); }
            }
        }
    }

    geometryCss(): string
    {
        const boxes: ResolvedPageBox[] = [];
        const seen = new Set<string>();
        for(const page of this.pages)
        {
            const key = page.pageName ?? "";
            if(seen.has(key)) { continue; }
            seen.add(key);
            boxes.push(page.box);
        }
        return buildPrintGeometryCss(boxes);
    }

    private resolvePageString(page: PageState, name: string, policy: StringPolicy): string
    {
        const first = page.stringsFirst[name];
        const last = page.stringsLast[name];
        const start = page.stringsStart[name] ?? "";
        switch(policy)
        {
            case "start": return start;
            case "last": return last ?? start;
            case "first-except": return first !== undefined ? "" : start;
            case "first":
            default: return first ?? start;
        }
    }

    private pageContentHeight(page: PageState): number
    {
        return pageContentHeightOf(page.box);
    }

    private fits(page: PageState): boolean
    {
        return page.flow.getBoundingClientRect().height <= this.pageContentHeight(page) + 0.5;
    }

    private createPage(name: string | null, isBlank: boolean): PageState
    {
        const number = this.pages.length + 1;
        const box = resolvePageBox(this.processed.pageRules, { name, pageNumber: number, isBlank });
        const doc = this.ownerDocument;

        const pageElement = doc.createElement("div");
        pageElement.className = isBlank ? "webprint-page webprint-blank-page" : "webprint-page";
        pageElement.dataset.pageNumber = String(number);
        if(name)
        {
            pageElement.dataset.pageName = name;
            pageElement.style.setProperty("page", name);
        }
        pageElement.style.width = `${box.width}px`;
        pageElement.style.height = `${box.height}px`;

        const pagebox = doc.createElement("div");
        pagebox.className = "webprint-pagebox";
        pagebox.style.width = `${box.width}px`;
        pagebox.style.height = `${box.height}px`;

        const marginElements = new Map<MarginBoxName, HTMLElement>();
        const positions = marginPositions(box);
        for(const marginName of MARGIN_BOX_NAMES)
        {
            const element = doc.createElement("div");
            element.className = `webprint-margin webprint-margin-${marginName}`;
            const [left, top, width, height] = positions[marginName];
            element.style.left = `${left}px`;
            element.style.top = `${top}px`;
            element.style.width = `${width}px`;
            element.style.height = `${height}px`;
            marginElements.set(marginName, element);
            pagebox.appendChild(element);
        }

        const content = doc.createElement("div");
        content.className = "webprint-content";
        content.style.left = `${box.margins.left}px`;
        content.style.top = `${box.margins.top}px`;
        content.style.width = `${Math.max(0, box.width - box.margins.left - box.margins.right)}px`;
        content.style.height = `${pageContentHeightOf(box)}px`;

        const flow = doc.createElement("div");
        flow.className = "webprint-flow";
        content.appendChild(flow);
        pagebox.appendChild(content);
        pageElement.appendChild(pagebox);
        this.pagesContainer.appendChild(pageElement);

        const page: PageState = {
            number,
            element: pageElement,
            pagebox,
            content,
            flow,
            box,
            pageName: name,
            isBlank,
            hasContent: false,
            itemsPlaced: 0,
            marginElements,
            stringsStart: { ...this.runningStrings },
            stringsFirst: {},
            stringsLast: {},
        };
        this.pages.push(page);
        return page;
    }

    private startNewPage(name: string | null, side?: "left" | "right"): void
    {
        this.pruneEmptyFrames();
        if(side)
        {
            const nextNumber = this.pages.length + 1;
            const wantsOdd = side === "right";
            if((nextNumber % 2 === 1) !== wantsOdd)
            {
                this.createPage(name, true);
            }
        }
        const page = this.createPage(name, false);
        for(const frame of this.frames) { frame.pendingKeep = null; }
        this.openFrameClones(page);
        this.resetPlacedOnPage();
    }

    private rebuildCurrentPage(name: string | null): void
    {
        const old = this.pages.pop();
        if(old) { old.element.remove(); }
        const page = this.createPage(name, false);
        for(const frame of this.frames) { frame.pendingKeep = null; }
        this.openFrameClones(page);
        this.resetPlacedOnPage();
    }

    private openFrameClones(page: PageState): void
    {
        const frames = this.frames;
        if(frames.length === 0) { return; }
        frames[0].clone = page.flow;

        for(let depth = 1; depth < frames.length; depth++)
        {
            const frame = frames[depth];
            const sourceEl = frame.source as Element;
            const clone = sourceEl.cloneNode(false) as Element;
            clone.classList.add("webprint-split-from");
            const tag = sourceEl.tagName.toUpperCase();

            if(tag === "OL")
            {
                let placedLis = 0;
                const limit = Math.min(frame.childIndex, frame.children.length);
                for(let i = 0; i < limit; i++)
                {
                    const child = frame.children[i];
                    if(isElementNode(child) && child.tagName.toUpperCase() === "LI") { placedLis++; }
                }
                if(frame.pending && frame.pending.tagName.toUpperCase() === "LI")
                {
                    placedLis = Math.max(0, placedLis - 1);
                }
                const rawStart = parseInt(sourceEl.getAttribute("start") ?? "1", 10);
                const baseStart = Number.isFinite(rawStart) ? rawStart : 1;
                clone.setAttribute("start", String(baseStart + placedLis));
            }

            if(tag === "TABLE")
            {
                const hasTheadFrame = frames.slice(depth + 1).some((deeper) =>
                    isElementNode(deeper.source) && deeper.source.tagName.toUpperCase() === "THEAD");
                if(!hasTheadFrame)
                {
                    for(const child of Array.from(sourceEl.children))
                    {
                        const childTag = child.tagName.toUpperCase();
                        if(childTag === "THEAD" || childTag === "COLGROUP")
                        {
                            clone.appendChild(child.cloneNode(true));
                        }
                    }
                }
            }

            frames[depth - 1].clone.appendChild(clone);
            frame.clone = clone;
        }
    }

    private resetPlacedOnPage(): void
    {
        for(const frame of this.frames) { frame.placedOnPage = false; }
    }

    private markPlaced(): void
    {
        for(const frame of this.frames) { frame.placedOnPage = true; }
    }

    /** Removes clones of containers opened on this page that never received content before a break. */
    private pruneEmptyFrames(): void
    {
        for(let depth = this.frames.length - 1; depth >= 1; depth--)
        {
            const frame = this.frames[depth];
            if(frame.placedOnPage) { continue; }
            if(frame.clone.parentNode) { frame.clone.remove(); }
        }
    }

    private significantChildren(source: Node): Node[]
    {
        const out: Node[] = [];
        for(const child of Array.from(source.childNodes))
        {
            if(isTextNode(child))
            {
                if((child.nodeValue ?? "").trim().length > 0) { out.push(child); }
                continue;
            }
            if(!isElementNode(child)) { continue; }
            if(isSkippedTag(child.tagName)) { continue; }
            if(isDisplayNone(child)) { continue; }
            out.push(child);
        }
        return out;
    }

    private isInlineLevelNode(node: Node): boolean
    {
        if(isTextNode(node)) { return true; }
        if(!isElementNode(node)) { return false; }
        if(isAnonWrapper(node)) { return false; }
        try { return !isBlockDisplay(getComputedStyle(node).display); }
        catch { return false; }
    }

    private resolvePlacementNode(frame: Frame): PlacementNode | null
    {
        if(frame.pending)
        {
            return { node: frame.pending, advanceCount: 0, isPending: true, synthetic: false };
        }
        const index = frame.childIndex;
        if(index >= frame.children.length) { return null; }
        const first = frame.children[index];

        if(this.isInlineLevelNode(first))
        {
            const wrapper = this.ownerDocument.createElement("div");
            wrapper.className = "webprint-anon";
            (wrapper as HTMLElement).dataset.webprintAnon = "true";
            let count = 0;
            for(let i = index; i < frame.children.length; i++)
            {
                const child = frame.children[i];
                if(!this.isInlineLevelNode(child)) { break; }
                wrapper.appendChild(child.cloneNode(true));
                count++;
            }
            return { node: wrapper, advanceCount: count, isPending: false, synthetic: true };
        }

        return { node: first as Element, advanceCount: 1, isPending: false, synthetic: false };
    }

    private advance(frame: Frame, advanceCount: number, isPending: boolean): void
    {
        if(isPending) { frame.pending = null; }
        else { frame.childIndex += advanceCount; }
    }

    private isContainer(element: Element): boolean
    {
        if(isAnonWrapper(element)) { return false; }
        if(isReplacedTag(element.tagName)) { return false; }
        const tag = element.tagName.toUpperCase();
        if(tag === "TABLE" || tag === "THEAD" || tag === "TBODY" || tag === "TFOOT" || tag === "TR")
        {
            return element.children.length > 0;
        }
        return hasBlockChildren(element);
    }

    private isAtomicRow(element: Element): boolean
    {
        return element.tagName.toUpperCase() === "TR";
    }

    private canSplitLeaf(element: Element): boolean
    {
        if(isReplacedTag(element.tagName)) { return false; }
        if((element.textContent ?? "").trim().length > 0) { return true; }
        return element.querySelector("img,svg,canvas,video,iframe,object,embed,input,select,textarea,hr,br") !== null;
    }

    private resolvePageName(element: Element): string | null
    {
        let matched: string | null = null;
        for(const rule of this.processed.pageNameRules)
        {
            try { if(element.matches(rule.selector)) { matched = rule.name; } }
            catch { /* invalid selector */ }
        }
        if(matched) { return matched; }
        return readPageName(element);
    }

    private recordStringSet(element: Element, page: PageState, synthetic: boolean): void
    {
        if(synthetic || this.processed.stringSetRules.length === 0) { return; }
        for(const rule of this.processed.stringSetRules)
        {
            let matches = false;
            try { matches = element.matches(rule.selector); }
            catch { matches = false; }
            if(!matches) { continue; }
            const value = evaluateStringSet(rule.parts, element);
            if(page.stringsFirst[rule.name] === undefined) { page.stringsFirst[rule.name] = value; }
            page.stringsLast[rule.name] = value;
            this.runningStrings[rule.name] = value;
        }
    }

    private applyBreakAfter(element: Element, synthetic: boolean): void
    {
        if(synthetic) { return; }
        const kind = readBreakAfter(element);
        if(kind !== "none") { this.pendingBreak = kind; }
    }

    private isKeepWithNext(element: Element, clone: Element | null): boolean
    {
        if(isAnonWrapper(element)) { return false; }
        if(readBreakAfterAvoid(element)) { return true; }
        const headings = isHeadingTag(element.tagName)
            ? [element]
            : Array.from(element.querySelectorAll(HEADING_SELECTOR));
        if(headings.length === 0) { return false; }
        if(!headings.some((heading) => readBreakAfterAvoid(heading))) { return false; }
        if(clone)
        {
            const height = clone.getBoundingClientRect().height;
            if(height > this.pageContentHeight(this.page) * 0.3) { return false; }
        }
        return true;
    }

    private keepNeedPx(element: Element): number
    {
        let basis: Element = element;
        if(!isHeadingTag(element.tagName))
        {
            const heading = element.querySelector(HEADING_SELECTOR);
            if(heading) { basis = heading; }
        }
        return Math.max(16, estimateLineHeight(basis) * 2.5);
    }

    private checkKeepWithNext(frame: Frame, keep: KeepInfo): boolean
    {
        const page = this.page;
        if(keep.pageNumber !== page.number) { return false; }
        if(keep.itemsBefore <= 0) { return false; }
        if(this.pendingBreak !== "none") { return false; }
        if(frame.childIndex >= frame.children.length) { return false; }

        const remaining = this.pageContentHeight(page) - page.flow.getBoundingClientRect().height;
        if(remaining >= this.keepNeedPx(keep.node)) { return false; }

        while(frame.clone.childNodes.length > keep.childCountBefore)
        {
            frame.clone.lastChild!.remove();
        }
        frame.childIndex = keep.indexBefore;
        frame.pending = keep.pendingBefore;
        frame.pendingKeep = null;
        page.itemsPlaced = keep.itemsBefore;
        this.startNewPage(page.pageName);
        return true;
    }

    private openContainer(frame: Frame, element: Element, advanceCount: number): void
    {
        const page = this.page;
        const childCountBefore = frame.clone.childNodes.length;
        const indexBefore = frame.childIndex;
        const pendingBefore = frame.pending;
        const itemsBefore = page.itemsPlaced;

        const clone = element.cloneNode(false) as Element;
        frame.clone.appendChild(clone);
        const keepCandidate = this.isKeepWithNext(element, clone);
        frame.pendingKeep = keepCandidate
            ? { node: element, childCountBefore, indexBefore, pendingBefore, itemsBefore, pageNumber: page.number }
            : null;

        this.advance(frame, advanceCount, false);
        this.recordStringSet(element, page, false);

        this.frames.push({
            source: element,
            isRoot: false,
            children: this.significantChildren(element),
            childIndex: 0,
            pending: null,
            clone,
            pendingKeep: null,
            placedOnPage: false,
        });
    }

    private placeAtomicContainer(frame: Frame, element: Element, advanceCount: number): void
    {
        const page = this.page;
        const pageHadContent = page.hasContent;
        const childCountBefore = frame.clone.childNodes.length;
        const indexBefore = frame.childIndex;
        const pendingBefore = frame.pending;
        const itemsBefore = page.itemsPlaced;

        const clone = element.cloneNode(true) as Element;
        frame.clone.appendChild(clone);

        if(this.fits(page))
        {
            this.recordStringSet(element, page, false);
            this.advance(frame, advanceCount, false);
            page.hasContent = true;
            page.itemsPlaced++;
            const keep: KeepInfo = { node: element, childCountBefore, indexBefore, pendingBefore, itemsBefore, pageNumber: page.number };
            if(this.isKeepWithNext(element, clone) && this.checkKeepWithNext(frame, keep)) { return; }
            this.markPlaced();
            this.applyBreakAfter(element, false);
            return;
        }

        clone.remove();
        if(pageHadContent)
        {
            this.pendingBreak = "page";
            return;
        }

        // Taller than a whole page: keep it whole and accept the overflow.
        frame.clone.appendChild(clone);
        this.recordStringSet(element, page, false);
        this.advance(frame, advanceCount, false);
        page.hasContent = true;
        page.itemsPlaced++;
        this.markPlaced();
        this.applyBreakAfter(element, false);
    }

    private placeLeaf(frame: Frame, element: Element, meta: PlacementNode): void
    {
        const page = this.page;
        const pageHadContent = page.hasContent;
        const childCountBefore = frame.clone.childNodes.length;
        const indexBefore = frame.childIndex;
        const pendingBefore = frame.pending;
        const itemsBefore = page.itemsPlaced;

        const clone = element.cloneNode(true) as Element;
        frame.clone.appendChild(clone);

        const acceptWhole = (): void =>
        {
            this.recordStringSet(element, page, meta.synthetic);
            this.advance(frame, meta.advanceCount, meta.isPending);
            page.hasContent = true;
            page.itemsPlaced++;
            const keep: KeepInfo = { node: element, childCountBefore, indexBefore, pendingBefore, itemsBefore, pageNumber: page.number };
            if(this.isKeepWithNext(element, clone) && this.checkKeepWithNext(frame, keep)) { return; }
            this.markPlaced();
            this.applyBreakAfter(element, meta.synthetic);
        };

        if(this.fits(page))
        {
            acceptWhole();
            return;
        }

        const avoid = readBreakInsideAvoid(element);
        const splittable = this.canSplitLeaf(element);

        if(avoid || !splittable)
        {
            if(pageHadContent)
            {
                clone.remove();
                this.pendingBreak = "page";
                return;
            }
            acceptWhole();
            return;
        }

        const limitY = page.flow.getBoundingClientRect().top + this.pageContentHeight(page);
        const boundary = findOverflowBoundary(clone, limitY);
        if(!boundary)
        {
            if(pageHadContent)
            {
                clone.remove();
                this.pendingBreak = "page";
                return;
            }
            acceptWhole();
            return;
        }

        const { fragment, prefixHasContent, remainderHasContent } = extractLeafRemainder(clone, boundary);

        if(!prefixHasContent)
        {
            clone.appendChild(fragment);
            if(pageHadContent)
            {
                clone.remove();
                this.pendingBreak = "page";
                return;
            }
            acceptWhole();
            return;
        }

        if(!remainderHasContent)
        {
            acceptWhole();
            return;
        }

        clone.classList.add("webprint-split-to");
        const remainder = element.cloneNode(false) as Element;
        remainder.classList.add("webprint-split-from");
        remainder.appendChild(fragment);

        this.recordStringSet(element, page, meta.synthetic);
        if(meta.isPending)
        {
            frame.pending = remainder;
        }
        else
        {
            frame.childIndex += meta.advanceCount;
            frame.pending = remainder;
        }
        page.hasContent = true;
        page.itemsPlaced++;
        this.markPlaced();
        this.pendingBreak = "page";
    }
}
