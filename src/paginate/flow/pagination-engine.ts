import type { StringPolicy } from "../css/content";
import { resolvePageBox } from "../css/page-rule";
import type { ProcessedStyleSheets } from "../css/process";
import {
    hasBlockChildren, isAnonWrapper, isElementNode, isReplacedTag, readBreakAfter,
    readBreakBefore, readBreakInsideAvoid, readPageName, type BreakKind,
} from "../dom";
import { extractLeafRemainder, findOverflowBoundary, type SplitBoundary } from "../split";
import { beginPageFrames, markPlaced, pruneEmptyFrames, resolvePlacementNode, significantChildren } from "./frames";
import { finalizePageMarginBoxes, geometryCssForPages } from "./margin-boxes";
import { isKeepWithNext, keepNeedPx } from "./keep";
import { buildGridChunks, placeGridChunks } from "./layout/grid";
import { layoutModeOf, type LayoutMode } from "./layout/modes";
import { multicolOverflows, placeMulticolLeaf } from "./layout/multicol";
import { createPageState } from "./page-factory";
import { pageContentHeightOf } from "./page-geometry";
import { recordStringSet, resolvePageString } from "./strings";
import type { Frame, KeepInfo, PageState, PaginationEngineOptions, PlacementNode } from "./types";

export type { PageState, PaginationEngineOptions } from "./types";

export class PaginationEngine
{
    private readonly pagesContainer: HTMLElement;
    private readonly sourceRoot: Element;
    private readonly processed: ProcessedStyleSheets;
    private readonly pages: PageState[] = [];
    private readonly frames: Frame[];
    private readonly runningStrings: Record<string, string> = {};
    private readonly reservedHeight: (page: PageState) => number;
    private pendingBreak: BreakKind = "none";

    constructor(options: PaginationEngineOptions)
    {
        this.pagesContainer = options.pagesContainer;
        this.sourceRoot = options.sourceRoot;
        this.processed = options.processed;
        this.reservedHeight = options.reservedHeight ?? (() => 0);
        this.frames = [{
            source: options.sourceRoot,
            isRoot: true,
            children: significantChildren(options.sourceRoot),
            childIndex: 0,
            pending: null,
            clone: options.pagesContainer,
            pendingKeep: null,
            placedOnPage: false,
        }];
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
        beginPageFrames(this.frames, this.page);
        if(isElementNode(this.sourceRoot))
        {
            this.recordStringSet(this.sourceRoot, this.page, false);
        }
        while(this.frames.length > 0) { this.step(); }
        return this.pages;
    }

    private step(): void
    {
        if(this.consumePendingBreak()) { return; }
        const frame = this.frames[this.frames.length - 1];
        if(!frame.pending && frame.childIndex >= frame.children.length) { this.finishFrame(frame); return; }
        const placement = resolvePlacementNode(frame, this.ownerDocument);
        if(!placement) { return; }
        const { node, isPending, synthetic } = placement;
        if(!isPending && !synthetic && this.handlePageBoundary(node)) { return; }
        if(!synthetic && this.isContainer(node)) { this.placeContainer(frame, node, placement); return; }
        this.placeLeaf(frame, node, placement);
    }

    private consumePendingBreak(): boolean
    {
        if(this.pendingBreak === "none") { return false; }
        const kind = this.pendingBreak;
        this.pendingBreak = "none";
        const side = kind === "left" || kind === "right" ? kind : undefined;
        this.startNewPage(this.page.pageName, side);
        return true;
    }

    private finishFrame(frame: Frame): void
    {
        this.frames.pop();
        if(this.frames.length === 0) { return; }
        const parent = this.frames[this.frames.length - 1];
        const keep = parent.pendingKeep;
        parent.pendingKeep = null;
        if(keep && keep.node === frame.source && this.checkKeepWithNext(parent, keep)) { return; }
        this.applyBreakAfter(frame.source as Element, false);
    }

    private applyNameBoundary(page: PageState, wantedName: string | null): boolean
    {
        if(page.hasContent) { this.startNewPage(wantedName); return true; }
        this.rebuildCurrentPage(wantedName);
        return true;
    }

    private applyPageBeforeBoundary(page: PageState): boolean
    {
        if(!page.hasContent) { return false; }
        this.startNewPage(page.pageName);
        return true;
    }

    private applySideBeforeBoundary(page: PageState, before: "left" | "right"): boolean
    {
        if(!page.hasContent) { return false; }
        this.startNewPage(page.pageName, before);
        return true;
    }

    private handlePageBoundary(node: Element): boolean
    {
        const page = this.page;
        const wantedName = this.resolvePageName(node);
        if(wantedName !== page.pageName) { return this.applyNameBoundary(page, wantedName); }
        const before = readBreakBefore(node);
        if(before === "none") { return false; }
        if(before === "page") { return this.applyPageBeforeBoundary(page); }
        return this.applySideBeforeBoundary(page, before);
    }

    private placeContainer(frame: Frame, node: Element, placement: PlacementNode): void
    {
        const atomic = this.isAtomicRow(node) || (readBreakInsideAvoid(node) && this.page.hasContent);
        if(atomic) { this.placeAtomicContainer(frame, node, placement.advanceCount); return; }
        const mode = layoutModeOf(node);
        if(mode === "grid") { this.placeGridContainer(frame, node, placement.advanceCount); return; }
        this.openContainer(frame, node, placement.advanceCount, mode);
    }

    private placeGridContainer(frame: Frame, element: Element, advanceCount: number): void
    {
        const chunks = buildGridChunks(element, this.pageContentHeight(this.page));
        placeGridChunks(chunks, {
            append: (chunk) => { frame.clone.appendChild(chunk); },
            fits: () => this.fits(this.page),
            pageHasContent: () => this.page.hasContent,
            markPageContent: () => { this.page.hasContent = true; this.page.itemsPlaced++; markPlaced(this.frames); },
            markPlaced: () => markPlaced(this.frames),
            startNewPage: () => this.startNewPage(this.page.pageName),
        });
        this.recordStringSet(element, this.page, false);
        this.advance(frame, advanceCount, false);
        this.applyBreakAfter(element, false);
    }

    finalizePages(targetCounters?: (target: string, name: string) => string | undefined): void
    {
        finalizePageMarginBoxes(this.pages, (page, name, policy: StringPolicy) => resolvePageString(page, name, policy), targetCounters);
    }

    appendContinuationPage(): PageState
    {
        return this.createPage(null, false);
    }

    geometryCss(): string
    {
        return geometryCssForPages(this.pages);
    }

    private pageContentHeight(page: PageState): number
    {
        const full = pageContentHeightOf(page.box);
        return Math.max(0, full - this.reservedHeight(page));
    }

    private fits(page: PageState): boolean
    {
        return page.flow.getBoundingClientRect().height <= this.pageContentHeight(page) + 0.5;
    }

    private createPage(name: string | null, isBlank: boolean): PageState
    {
        const number = this.pages.length + 1;
        const box = resolvePageBox(this.processed.pageRules, { name, pageNumber: number, isBlank });
        const page = createPageState(this.ownerDocument, this.pagesContainer, box, name, isBlank, number, this.runningStrings);
        this.pages.push(page);
        return page;
    }

    private startNewPage(name: string | null, side?: "left" | "right"): void
    {
        pruneEmptyFrames(this.frames);
        this.insertBlankPageForSide(name, side);
        const page = this.createPage(name, false);
        beginPageFrames(this.frames, page);
    }

    private insertBlankPageForSide(name: string | null, side?: "left" | "right"): void
    {
        if(!side) { return; }
        const nextNumber = this.pages.length + 1;
        const wantsOdd = side === "right";
        if((nextNumber % 2 === 1) !== wantsOdd) { this.createPage(name, true); }
    }

    private rebuildCurrentPage(name: string | null): void
    {
        const old = this.pages.pop();
        if(old) { old.element.remove(); }
        const page = this.createPage(name, false);
        beginPageFrames(this.frames, page);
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
            catch { }
        }
        if(matched) { return matched; }
        return readPageName(element);
    }

    private recordStringSet(element: Element, page: PageState, synthetic: boolean): void
    {
        recordStringSet(this.processed.stringSetRules, this.runningStrings, element, page, synthetic);
    }

    private applyBreakAfter(element: Element, synthetic: boolean): void
    {
        if(synthetic) { return; }
        const kind = readBreakAfter(element);
        if(kind !== "none") { this.pendingBreak = kind; }
    }

    private keepInfo(frame: Frame, page: PageState): KeepInfo
    {
        return {
            node: frame.children[frame.childIndex] as Element,
            childCountBefore: frame.clone.childNodes.length,
            indexBefore: frame.childIndex,
            pendingBefore: frame.pending,
            itemsBefore: page.itemsPlaced,
            pageNumber: page.number,
        };
    }

    private checkKeepWithNext(frame: Frame, keep: KeepInfo): boolean
    {
        const page = this.page;
        if(keep.pageNumber !== page.number) { return false; }
        if(keep.itemsBefore <= 0) { return false; }
        if(this.pendingBreak !== "none") { return false; }
        if(frame.childIndex >= frame.children.length) { return false; }
        const remaining = this.pageContentHeight(page) - page.flow.getBoundingClientRect().height;
        if(remaining >= keepNeedPx(keep.node)) { return false; }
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

    private openContainer(frame: Frame, element: Element, advanceCount: number, mode: LayoutMode = "block"): void
    {
        const page = this.page;
        const keepBase = this.keepInfo(frame, page);
        const clone = element.cloneNode(false) as HTMLElement;
        const fixedHeight = mode === "multicol" ? this.pageContentHeight(page) : undefined;
        if(fixedHeight !== undefined)
        {
            clone.style.height = `${fixedHeight}px`;
            clone.style.columnFill = "auto";
        }
        frame.clone.appendChild(clone);
        const keep = { ...keepBase, node: element };
        frame.pendingKeep = isKeepWithNext(element, clone, this.pageContentHeight(page)) ? keep : null;
        this.advance(frame, advanceCount, false);
        this.recordStringSet(element, page, false);
        this.frames.push({
            source: element,
            isRoot: false,
            children: significantChildren(element),
            childIndex: 0,
            pending: null,
            clone,
            pendingKeep: null,
            placedOnPage: false,
            layoutMode: mode,
            fixedHeight,
        });
    }

    private placeAtomicContainer(frame: Frame, element: Element, advanceCount: number): void
    {
        const page = this.page;
        const keep = { ...this.keepInfo(frame, page), node: element };
        const clone = element.cloneNode(true) as Element;
        frame.clone.appendChild(clone);
        if(this.fits(page))
        {
            this.acceptWholePlacement(frame, element, clone, page, keep, { node: element, advanceCount, isPending: false, synthetic: false });
            return;
        }
        clone.remove();
        if(page.hasContent)
        {
            this.pendingBreak = "page";
            return;
        }
        frame.clone.appendChild(clone);
        this.acceptForcedPlacement(frame, element, page, advanceCount);
    }

    private acceptWholePlacement(
        frame: Frame,
        element: Element,
        clone: Element,
        page: PageState,
        keep: KeepInfo,
        meta: PlacementNode,
    ): void
    {
        this.recordStringSet(element, page, meta.synthetic);
        this.advance(frame, meta.advanceCount, meta.isPending);
        page.hasContent = true;
        page.itemsPlaced++;
        const keepCheck = isKeepWithNext(element, clone, this.pageContentHeight(page)) && this.checkKeepWithNext(frame, keep);
        if(keepCheck) { return; }
        markPlaced(this.frames);
        this.applyBreakAfter(element, meta.synthetic);
    }

    private acceptForcedPlacement(frame: Frame, element: Element, page: PageState, advanceCount: number): void
    {
        this.recordStringSet(element, page, false);
        this.advance(frame, advanceCount, false);
        page.hasContent = true;
        page.itemsPlaced++;
        markPlaced(this.frames);
        this.applyBreakAfter(element, false);
    }

    private rejectOverflow(clone: Element, pageHadContent: boolean): boolean
    {
        if(!pageHadContent) { return false; }
        clone.remove();
        this.pendingBreak = "page";
        return true;
    }

    private placeWholeOrDefer(
        frame: Frame,
        element: Element,
        clone: Element,
        page: PageState,
        keep: KeepInfo,
        meta: PlacementNode,
    ): void
    {
        if(this.rejectOverflow(clone, page.hasContent)) { return; }
        this.acceptWholePlacement(frame, element, clone, page, keep, meta);
    }

    private placeLeaf(frame: Frame, element: Element, meta: PlacementNode): void
    {
        const page = this.page;
        const keep = { ...this.keepInfo(frame, page), node: element };
        const clone = element.cloneNode(true) as Element;
        const mode = frame.layoutMode ?? "block";
        frame.clone.appendChild(clone);
        const multicolFits = mode !== "multicol" || !multicolOverflows(frame.clone as HTMLElement);
        if(multicolFits && this.fits(page))
        {
            this.acceptWholePlacement(frame, element, clone, page, keep, meta);
            return;
        }
        if(mode === "flex" && page.hasContent)
        {
            clone.remove();
            this.pendingBreak = "page";
            return;
        }
        if(mode === "multicol")
        {
            placeMulticolLeaf(element, clone, frame.clone as HTMLElement, {
                contentHeight: () => this.pageContentHeight(page),
                pageHasContent: () => page.hasContent,
                deferWhole: () => { this.pendingBreak = "page"; },
                forcedPlacement: () => { frame.clone.appendChild(clone); this.acceptForcedPlacement(frame, element, page, meta.advanceCount); },
                splitApplied: (remainder) => {
                    this.recordStringSet(element, page, meta.synthetic);
                    frame.pending = remainder;
                    frame.childIndex += meta.isPending ? 0 : meta.advanceCount;
                    page.hasContent = true;
                    page.itemsPlaced++;
                    markPlaced(this.frames);
                    this.pendingBreak = "page";
                },
            });
            return;
        }
        if(readBreakInsideAvoid(element) || !this.canSplitLeaf(element))
        {
            this.placeWholeOrDefer(frame, element, clone, page, keep, meta);
            return;
        }
        const limitY = page.flow.getBoundingClientRect().top + this.pageContentHeight(page);
        const boundary = findOverflowBoundary(clone, limitY);
        if(!boundary)
        {
            this.placeWholeOrDefer(frame, element, clone, page, keep, meta);
            return;
        }
        this.placeSplitLeaf(frame, element, clone, page, keep, meta, boundary);
    }

    private placeSplitLeaf(
        frame: Frame,
        element: Element,
        clone: Element,
        page: PageState,
        keep: KeepInfo,
        meta: PlacementNode,
        boundary: SplitBoundary,
    ): void
    {
        const { fragment, prefixHasContent, remainderHasContent } = extractLeafRemainder(clone, boundary);
        if(!prefixHasContent)
        {
            clone.appendChild(fragment);
            this.placeWholeOrDefer(frame, element, clone, page, keep, meta);
            return;
        }
        if(!remainderHasContent)
        {
            this.acceptWholePlacement(frame, element, clone, page, keep, meta);
            return;
        }
        clone.classList.add("webprint-split-to");
        const remainder = element.cloneNode(false) as Element;
        remainder.classList.add("webprint-split-from");
        remainder.appendChild(fragment);
        this.recordStringSet(element, page, meta.synthetic);
        frame.pending = remainder;
        if(!meta.isPending) { frame.childIndex += meta.advanceCount; }
        page.hasContent = true;
        page.itemsPlaced++;
        markPlaced(this.frames);
        this.pendingBreak = "page";
    }
}
