# PQ Webprint documentation

One package, two independent lanes, and a small shared core:

- **Paginate lane** — turns HTML into fixed-size `.webprint-page` elements and prints them.
- **PDF lane** — writes PDF bytes from full-page canvas/image documents; no DOM needed for byte writing.
- **Shared core** — units, paper sizes, byte helpers and browser downloads.

The lanes do not import each other. See [architecture](https://github.com/Pandaqi/pq-webprint/blob/main/docs/architecture.md) for why, and [ROADMAP.md](ROADMAP.md) for what comes next.

## Install

```sh
bun add @pandaqi/pq-webprint
```

Use subpath imports in real projects so unused lanes stay out of your bundle.

## Paginate lane

```ts
import { paginate, printPaged } from "@pandaqi/pq-webprint/paginate";
```

### Quick print

```ts
await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
});
```

`printPaged` runs `paginate`, awaits `onReady`, calls `window.print()`, then destroys the output after `afterprint` (unless `cleanupAfterPrint: false`).

### `paginate(options)`

Returns `{ root, pages, pageCount, width, height, destroy() }`.

| Option | Meaning |
| --- | --- |
| `content` | Element, `DocumentFragment`, or HTML string. |
| `css` | One or more CSS sources. Default: all stylesheets in the document. |
| `mount` | Element or selector where `.webprint-output` goes. Default: `document.body`. |
| `className` | Extra class on `.webprint-output`. |
| `isolate` | `"none"`, `"print"` (default), `"screen"`, or `"both"`. |
| `waitForAssets` | Wait for fonts and images before measuring. Default: `true`. |
| `imageTimeout` / `fontTimeout` | Wait caps in ms. Default: `10000` / `2000`. |

`printPaged` adds `autoPrint`, `cleanupAfterPrint`, `onReady`, and `onAfterPrint`.

### What you get back

```text
.webprint-output
  .webprint-pages
    .webprint-page
      .webprint-pagebox
        .webprint-margin.webprint-margin-top-left (16 margin boxes)
        .webprint-content
          .webprint-flow
```

- Pagination is synchronous DOM measurement; it works in background tabs.
- `destroy()` removes the output and all `style[data-webprint-style]` nodes.
- A live source element is moved during pagination and put back afterwards.
- `isolate` hides other content while keeping the output and its mount ancestors visible.
- Mixed inline text runs become a `.webprint-anon` wrapper block that can split.

### CSS sources

`css` accepts a string, an object `{ css?, url?, media?, baseUrl? }`, or an array of either.

- When omitted, `collectStyles(document)` reads `<style>` and `<link rel="stylesheet">` in order.
- Styles marked `data-webprint` or `data-webprint-style`, and alternate stylesheets, are skipped.
- Linked sheets are fetched; relative `url(...)` values are made absolute.
- A failed stylesheet logs a warning and is skipped.
- `loadStyleSheets(...)` returns resolved `{ css, baseUrl, source? }` sheets.

### How CSS is processed

- `@page` blocks are parsed by the engine and removed from injected CSS.
- `@media print` blocks stay for real printing and get a scoped copy for the on-screen preview and measurement.
- Scoped selectors start with `.webprint-output`; `html`, `:root` and `body` map onto the output root, which mirrors body classes.
- Screen and conditional media stay as written.
- `@charset` and `@import` are skipped in the injected copy. `@font-face` and `@keyframes` stay.
- Top-level `@supports`, `@layer` and `@container` blocks stay as written. Inside `@media print`, their inner rules get scoped preview copies.
- Engine, CSS and geometry styles use `data-webprint-style="engine"`, `"css"` and `"geometry"`.

### Supported paged-media features

**Page rules**

- `@page`, named pages, `:first`, `:left`, `:right`, `:blank`.
- `size`: A3–A6, B4/B5, JIS-B4/B5, letter, legal, ledger; explicit lengths in `mm`, `cm`, `in`, `pt`, `pc`, `px`, `q`; `portrait`/`landscape`.
- `margin` shorthand and longhands; percentages resolve against page size; oversized margins clamp to 80%.
- All 16 margin boxes; declarations become inline styles except `content`.
- Margin content: strings, `counter(page)`, `counter(pages)` (decimal, lower/upper roman, lower/upper alpha), `string(name [, first|start|last|first-except])`, `open-quote`, `close-quote`, `none`/`normal`.
- Named pages come from a matching `page` rule or the computed `page` property. A name change starts a new page.

**Flow and breaks**

- Block containers clone across pages; leaf blocks that overflow split at the last fitting line at a word boundary.
- Split pieces get `.webprint-split-to` and `.webprint-split-from`.
- `break-before` / `break-after`: `page`/`always`, `left`, `right` (blank parity pages use `:blank`).
- Legacy `page-break-*` properties work as fallbacks.
- `break-inside: avoid` moves a block whole when it does not fit; taller-than-page blocks still split or overflow as a last resort.
- `break-after: avoid` on a heading (or small heading block) keeps it with about 2.5 lines of following content.
- `display: none` content is skipped.
- Ordered lists continue numbering on later pages via `start`.
- Tables repeat `thead` and `colgroup` on continuation pages.
- Table rows are unbreakable.
- Replaced elements (images, SVG, etc.) move whole instead of splitting.

**Running strings**

```css
.section { string-set: section attr(data-title); }
h2 { string-set: chapter content(text); }
@page { @top-left { content: string(chapter, first) " / " string(section, last); } }
```

- `string-set` supports strings, `attr(name)`, `content()`/`content(text)`, and comma-separated assignments.
- Policies: `first` (default), `start`, `last`, `first-except`.

### Not yet supported

These have RED planned tests or roadmap entries:

- Multi-column flow, splitting inside flex/grid rows.
- Footnotes and endnotes.
- `target-counter()`, `leader()`, and PDF outlines.
- `:nth()` page selectors, `@page` bleed/marks.
- Custom `counter-reset` / `counter-increment` (non-built-in counters).
- `@import` resolution in collected CSS.

## CSS module

```ts
import {
    parseStylesheet,
    parsePageRules,
    resolvePageBox,
    parseContent,
    evaluateContent,
} from "@pandaqi/pq-webprint/paginate/css";
```

The parser exports rules, declarations, media helpers, page selectors, content/string-set evaluation, URL rewriting and scoping helpers for custom tooling.

## PDF lane

```ts
import { PdfDocument, CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";
```

### `PdfDocument`

DOM-free PDF 1.4 writer for image pages:

```ts
const doc = new PdfDocument({ title: "Cards", author: "Pandaqi" });
const image = await encodeRgbLossless(rgbBytes, width, height);
doc.addImagePage(image, { width: 210, height: 297, unit: "mm" });
const bytes = doc.toBytes();
const blob = doc.toBlob();
```

- Units: `pt` (default), `in`, `mm`, `px`.
- Images: JPEG passthrough (`/DCTDecode`), lossless RGB (`/FlateDecode` with PNG Up predictor), raw RGB, and `DeviceRGB` or `DeviceGray` color spaces.
- Images dedupe by optional `key`; images never placed are left out.
- `page.drawImage(handle, { x?, y?, width?, height? })` places top-left at `(x, y)` in points; defaults fill the page with no offset.
- Metadata supports ASCII or UTF-16BE strings, with `/Producer (pq-webprint)` by default.
- Output includes header, catalog, page tree, info, image XObjects, content streams, xref and trailer.

### `CanvasPdfBuilder`

```ts
const pdf = new CanvasPdfBuilder({
    pageWidth: 612,
    pageHeight: 792,
    unit: "pt",
    mode: "jpeg",
    quality: 0.88,
    lossless: false,
    compression: "MEDIUM",
    maxPages: 0,
    metadata: { title: "My Game" },
});

await pdf.addCanvas(canvas, "alias");
await pdf.addImage(otherCanvas);
const bytes = await pdf.toBytes();
const blob = await pdf.toBlob();
await pdf.download("My Game");
```

- `addCanvas` / `addImage` accept canvas types, `HTMLImageElement`, `ImageBitmap`, `ImageData`, or `Blob`.
- Calls queue in order and return Promises.
- Alias strings or object identity reuse the first encoded image.
- `mode` takes `"jpeg"`, `"lossless"`, or `"raw"`; `quality` overrides JPEG quality.
- `compression`: `"NONE"` raw, `"FAST"` JPEG 0.78, `"MEDIUM"` JPEG 0.88, `"SLOW"` JPEG 0.95.
- `lossless: true` forces lossless Flate RGB.
- Transparent pixels flatten on white in JPEG/lossless/raw builder output.
- `pageCount`, `isFull`, `getPageSizeInPoints()` report state.
- `download(name)` adds `.pdf` unless it is already there.

### Low-level helpers

- Canvas: `encodeCanvas`, `encodeCanvasToJpeg`, `flattenCanvasOnWhite`, `sourceToCanvas`.
- Pixels: `rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`.
- Bytes/compression: `deflateZlib`, `storedZlibBytes`, `encodeAscii`, `encodeUtf8`, `concatBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `UNIT_TO_POINTS`.
- Misc: `resolveEncoding`, `downloadBlob`.

## Tests and benchmarks

- `bun run test` — unit tests for CSS rules, shared helpers, PDF writer/encoders.
- `bun run test:browser` — Chrome checks for pagination, breaks, isolation, printing and PDF output.
- `bun run test:planned` — intended RED unit tests for not-yet-built roadmap features.
- `bun run test:planned:browser` — intended RED browser tests for roadmap layout features.
- `bun run benchmark` — real browser comparison against Paged.js and jsPDF; see [benchmarks](https://github.com/Pandaqi/pq-webprint/blob/main/docs/benchmarks.md).
