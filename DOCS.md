# PQ Webprint Documentation

`@pandaqi/pq-webprint` has two independent layers:

- **`/pdf`** — a DOM-free PDF writer and a canvas/image document builder. No browser APIs are needed to write bytes.
- **`/paginate`** — a print pagination engine that turns HTML into fixed-size `.webprint-page` elements, then prints them. It uses `/paginate/css` (a compact CSS parser) and no third-party code.

The layers do not import each other. `@pandaqi/pq-webprint` re-exports both, `@pandaqi/pq-webprint/global` is the same API without side effects, and `dist/pq-webprint.global.js` exposes everything as `PQ_WEBPRINT`.

## Architecture and tree-shaking

```
paginate/print.ts ─┐
paginate/paginate.ts ─┼─> paginate/engine.ts ─> paginate/dom.ts, split.ts
                      │                         paginate/css/* (parser, media, pageRule, content, collect, process)
                      ├─> paginate/baseCss.ts, assets.ts
                      └─> paginate/types.ts
pdf/builder.ts ─> pdf/canvas.ts ─> pdf/encode.ts ─> pdf/compress.ts, pdf/bytes.ts
               └─> pdf/document.ts ─> pdf/bytes.ts
               └─> pdf/download.ts
```

Every module is an ES module with its own `.d.ts`. The package declares `"sideEffects": false`, so a bundler that imports `printPaged` from `@pandaqi/pq-webprint/paginate` never pulls in `/pdf`, and importing only `PdfDocument` from `@pandaqi/pq-webprint/pdf` leaves out canvas/DOM helpers.

## Pagination: `@pandaqi/pq-webprint/paginate`

### `printPaged(options): Promise<PagedDocument>`

Calls `paginate(options)`, awaits `onReady`, calls `window.print()`, and (by default) waits for `afterprint` to call `job.destroy()`.

```ts
await printPaged({
    content: sourceElement,     // Element | DocumentFragment | HTML string
    css: undefined,             // optional CSS source(s); undefined = every stylesheet on the page
    mount: document.body,       // where .webprint-output is inserted
    className: "my-print",      // extra class on .webprint-output
    isolate: "print",           // "none" | "print" (default) | "screen" | "both"
    waitForAssets: true,        // wait for fonts (2 s cap) and images (10 s cap)
    autoPrint: true,            // false: just paginate and return the handle
    cleanupAfterPrint: true,    // false: caller destroys the handle
    onReady: (job) => {},       // after pagination, before window.print()
    onAfterPrint: () => {},     // after the output is destroyed on afterprint
});
```

`isolate` hides everything except the output and its mount ancestors (works for any `mount`, not only `body`):
- `"print"`: only in print; the preview is added below the live page on screen.
- `"both"`: on screen and in print, so the paginated pages replace the live content while the job exists. `destroy()` restores everything.
- `"screen"`: only while the preview exists.
- `"none"`: neither.

### `paginate(options): Promise<PagedDocument>`

Returns `{ root, pages, pageCount, width, height, destroy() }`. `root` is the `.webprint-output` element. `destroy()` removes the output and every injected `<style data-webprint-style>`, and puts a live source element back where it came from.

The engine creates `.webprint-pages > .webprint-page > .webprint-pagebox`, with 16 `.webprint-margin-*` boxes, `.webprint-content` and `.webprint-flow`. Pagination is synchronous DOM measurement; there are no animation frames, timers or observers, so it works in hidden tabs.

### CSS sources

`css` accepts a CSS string, an object `{ css?, url?, media?, baseUrl? }`, or an array of either. When omitted, `collectStyles(document)` is used: every `<style>` and `<link rel="stylesheet">` in document order (links are fetched and their relative `url(...)` references are made absolute). A failing stylesheet logs a warning and is skipped; fonts and media already in the document are unaffected.

```ts
await paginate({ content, css: [document.querySelector("style")!.textContent!, { url: "/extra.css" }] });
```

### Processed CSS

- Normal rules are injected into a `<style data-webprint-style="css">` at the end of `<head>`.
- `@media print` blocks stay for real printing and get a scoped copy for the on-screen preview and measurement: selectors are prefixed with `.webprint-output`, and `html`/`:root`/`body` map onto the output root (which mirrors the body's classes). Print rules therefore style the paginated pages without restyling the live page.
- `@page` blocks are removed from the injected CSS (the engine renders pages and margin boxes itself) and parsed into page rules.
- `@media` blocks for screen or browser features (`(max-width: 600px)`, `print and (color)`) stay as written.
- `@charset` and `@import` at-rules are skipped in the injected copy. `@font-face` and `@keyframes` stay.
- Engine base CSS uses `.webprint-*` classes and lives in `<style data-webprint-style="engine">`; print sheet geometry lives in `<style data-webprint-style="geometry">`.

### Supported paged-media features

**Page rules**

- `@page`, named pages (`@page wide`), `:first`, `:left`, `:right`, `:blank`.
- `size`: named sizes (`A3`, `A4`, `A5`, `A6`, `B4`, `B5`, `JIS-B4`, `JIS-B5`, `letter`, `legal`, `ledger`), explicit lengths (`mm`, `cm`, `in`, `pt`, `pc`, `px`, `q`), `portrait`/`landscape`. Default: letter (`816 × 1056 px`), 1 inch margins.
- `margin` shorthand and longhands. Percentages resolve against the page size.
- Margin boxes: `@top-left-corner`, `@top-left`, `@top-center`, `@top-right`, `@top-right-corner`, `@right-top`, `@right-middle`, `@right-bottom`, `@bottom-right-corner`, `@bottom-right`, `@bottom-center`, `@bottom-left`, `@bottom-left-corner`, `@left-bottom`, `@left-middle`, `@left-top`. Their declarations become inline styles (except `content`, which is evaluated).
- `content`: strings, `counter(page)`, `counter(pages)` (decimal, lower/upper roman, lower/upper alpha), `string(name [, first|start|last|first-except])`, `attr(name)`, `open-quote`, `close-quote`, `none`/`normal`.
- Named pages are selected by the `page` property (computed style or matching CSS rule). A page-name change forces a page break; continuing pages keep the name.

**Flow and breaks**

- Block containers are cloned onto each page; leaf blocks (a paragraph, heading, list item with inline content, table cell with inline content, ...) that overflow are split at the last fitting line using a text `Range`, backing up to a word boundary where possible. The two halves get `.webprint-split-to` and `.webprint-split-from` (reset top/bottom margins and padding; hidden continuation markers).
- `break-before` / `break-after`: `page`/`always`, `left`, `right` (blank parity pages are inserted; `:blank` matches them). Legacy `page-break-*` is read as a fallback.
- `break-inside: avoid` / `page-break-inside: avoid` keeps a block whole when it does not fit (it moves to the next page; a block taller than one page still splits / overflows as a last resort). Table rows (`<tr>`) are treated as unbreakable.
- `break-after: avoid` on a heading (and on a small block containing a heading, such as a section header) keeps it with at least 2.5 lines of the following content; when too little room remains, the block moves to the next page.
- `display: none` elements are skipped.
- Lists: `<ol>` continuation on later pages gets a `start` attribute equal to the split item's number; split `<li>` clones get `list-style: none; counter-increment: none`.
- Tables: `<thead>` and `<colgroup>` are repeated when a table continues on a new page.
- Mixed inline/text runs directly inside a container are grouped into a `.webprint-anon` wrapper block that can be split.

**Running headers (`string-set`)**

```css
.rulebook-print-source { string-set: rulebook-title attr(data-rulebook-title); }
.rulebook-section-header { string-set: section attr(data-section-title); }
@page { @top-left { content: string(rulebook-title) "  ›  " string(section); } }
```

`string-set` values support strings, `attr(name)`, `content()`/`content(text)` and comma-separated multiple assignments. Policies for `string()`: `first` (default: value set on this page, else carried), `start` (value at the start of the page), `last`, `first-except` (empty on the page where the element first appears).

### Not supported (by design or for now)

- Multi-column layout, footnotes/endnotes, cross-references (`target-counter`), PDF bookmarks/outlines.
- `:nth()` page selectors, `@page` bleed/marks, `counter-reset`/`counter-increment` (other than the built-in `page` and `pages` counters), `leader()`.
- Splitting inside replaced elements or arbitrary CSS grid/flex row layouts; such blocks move whole or overflow if larger than a page.
- `@import` in collected CSS.
- Exact browser parity for `%` margins in all edge cases and conditional page features.

## PDF: `@pandaqi/pq-webprint/pdf`

### `PdfDocument`

DOM-free PDF 1.4 writer. Pages contain images only (the pq-game-material use case):

```ts
import { PdfDocument, encodeRgbLossless, readJpegSize } from "@pandaqi/pq-webprint/pdf";

const doc = new PdfDocument({ title: "Cards", author: "Pandaqi" });
const image = await encodeRgbLossless(rgbBytes, width, height); // or raw RGB, or JPEG bytes + readJpegSize
doc.addImagePage(image, { width: 210, height: 297, unit: "mm" });
const bytes = doc.toBytes(); // Uint8Array; doc.toBlob() returns a Blob
```

- Units: `pt` (default), `in`, `mm`, `px`; converted to PDF points.
- Images: JPEG bytes pass through with `/DCTDecode`; lossless RGB uses `/FlateDecode` with `/Predictor 15` (PNG Up filter); raw RGB is stored unfiltered. Images are deduplicated by an optional `key`; images never placed on a page are left out.
- `PdfPage.drawImage(handle, { x?, y?, width?, height? })` places the image top-left at `(x, y)` in points; defaults fill the page.
- Metadata: ASCII strings or UTF-16BE hex, writer produces header, catalog, pages tree, info, image XObjects, content streams, xref table and trailer.

### `CanvasPdfBuilder`

```ts
const pdf = new CanvasPdfBuilder({
    pageWidth: 612, pageHeight: 792, unit: "pt", // or unit: "in" with inches
    lossless: false,        // true = lossless Flate instead of JPEG
    compression: "MEDIUM",  // "NONE" raw RGB | "FAST" JPEG 0.78 | "MEDIUM" 0.88 | "SLOW" 0.95
    maxPages: 0,            // 0 = unlimited
    metadata: { title: "My Game" },
});
await pdf.addCanvas(canvas, "alias"); // also accepts HTMLImageElement, ImageBitmap, ImageData, Blob
await pdf.addImage(otherCanvas);       // same as addCanvas
const bytes = await pdf.toBytes();     // waits for queued encodes
const blob = await pdf.toBlob();
await pdf.download("My Game");         // appends .pdf if missing
```

- Calls are queued in order and return Promises; an alias (string or object identity) reuses the first encoded image if the same canvas/image is added again.
- JPEG mode: flattens transparent pixels on white and uses the browser's native canvas JPEG encoder (`convertToBlob`/`toBlob`), then reads dimensions from the JPEG SOF marker and passes the bytes straight into the PDF.
- Lossless/raw modes: read pixels via `getImageData`, composite alpha on white, convert RGBA to RGB, apply the PNG Up filter and deflate with native `CompressionStream("deflate")` (with a valid stored-block zlib fallback when unavailable).
- `maxPages` stops adding pages once reached; `isFull` and `pageCount` expose the state.

### Low-level helpers

- `encodeCanvas`, `encodeCanvasToJpeg`, `flattenCanvasOnWhite`, `sourceToCanvas`
- `rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`
- `deflateZlib`, `storedZlibBytes`, `downloadBlob`
- `encodeAscii`, `encodeUtf8`, `concatBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `UNIT_TO_POINTS`
- `resolveEncoding(lossless, compression)`

See [ROADMAP.md](ROADMAP.md) for the next milestone: vector drawing and text with standard fonts, transparency, direct PNG embedding and more.
