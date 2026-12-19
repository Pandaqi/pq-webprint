/* Public types for the pagination layer. */

export interface StyleSourceObject
{
    /** Stylesheet URL to fetch. */
    url?: string;
    /** Raw CSS text. */
    css?: string;
    /** Optional media attribute; wrapped around the CSS before processing. */
    media?: string;
    /** Base URL for relative url(...) references in raw CSS. Defaults to the document base URI. */
    baseUrl?: string;
}

export type StyleSource = string | StyleSourceObject;

/** "print" hides the rest of the page only when printing; "both" also hides it on screen. */
export type Isolation = "none" | "print" | "screen" | "both";

export interface PagedDocument
{
    /** The `.webprint-output` element containing all pages. */
    root: HTMLElement;
    /** The `.webprint-page` elements, in order. */
    pages: HTMLElement[];
    pageCount: number;
    /** Size of the first page in CSS pixels. */
    width: number;
    height: number;
    /** Removes the generated pages and injected styles, and restores anything moved. */
    destroy(): void;
}

export interface PaginateOptions
{
    /** Content to paginate: an element, a fragment, or an HTML string. */
    content: Element | DocumentFragment | string;
    /** CSS sources to apply. Defaults to every stylesheet currently in the document. */
    css?: StyleSource | StyleSource[];
    /** Where the output root is inserted. Defaults to document.body. */
    mount?: HTMLElement | string;
    /** Extra class added to the `.webprint-output` root. */
    className?: string;
    /**
     * Whether everything except the output is hidden.
     * - "print" (default): only in print
     * - "both": on screen and in print
     * - "screen": only while the preview exists
     * - "none": never
     */
    isolate?: Isolation;
    /** Wait for fonts and images before measuring. Default true. */
    waitForAssets?: boolean;
    /** Maximum wait for images, in milliseconds. Default 10000. */
    imageTimeout?: number;
    /** Maximum wait for fonts, in milliseconds. Default 2000. */
    fontTimeout?: number;
}

export interface PrintPagedOptions extends PaginateOptions
{
    /** Call window.print() once the pages are ready. Default true. */
    autoPrint?: boolean;
    /** Remove the output after the print dialog closes (afterprint). Default true. */
    cleanupAfterPrint?: boolean;
    /** Called after pagination, before window.print(). */
    onReady?: (document: PagedDocument) => void | Promise<void>;
    /** Called after the output is destroyed on afterprint (cleanupAfterPrint must not be false). */
    onAfterPrint?: () => void;
}
