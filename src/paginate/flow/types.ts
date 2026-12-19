import type { MarginBoxName } from "../css/parser";
import type { ResolvedPageBox } from "../css/page-rule";
import type { ProcessedStyleSheets } from "../css/process";
import type { LayoutMode } from "./layout/modes";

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

export interface Frame
{
    source: Node;
    isRoot: boolean;
    children: Node[];
    childIndex: number;
    pending: Element | null;
    clone: Element;
    pendingKeep: KeepInfo | null;
    placedOnPage: boolean;
    layoutMode?: LayoutMode;
    fixedHeight?: number;
}

export interface KeepInfo
{
    node: Element;
    childCountBefore: number;
    indexBefore: number;
    pendingBefore: Element | null;
    itemsBefore: number;
    pageNumber: number;
}

export interface PlacementNode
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
    reservedHeight?: (page: PageState) => number;
}
