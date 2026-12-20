import type { StyleSource } from "./css/types";

export type { StyleSource, StyleSourceObject } from "./css/types";

export type Isolation = "none" | "print" | "screen" | "both";

export interface PagedDocument
{
    root: HTMLElement;
    pages: HTMLElement[];
    pageCount: number;
    width: number;
    height: number;
    stylesheet: string;
    destroy(): void;
}

export interface PaginateOptions
{
    content: Element | DocumentFragment | string;
    css?: StyleSource | StyleSource[];
    mount?: HTMLElement | string;
    className?: string;
    isolate?: Isolation;
    waitForAssets?: boolean;
    imageTimeout?: number;
    fontTimeout?: number;
}

export interface PrintPagedOptions extends PaginateOptions
{
    autoPrint?: boolean;
    cleanupAfterPrint?: boolean;
    onReady?: (document: PagedDocument) => void | Promise<void>;
    onAfterPrint?: () => void;
}
