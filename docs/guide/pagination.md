# Pagination

Turn HTML into fixed-size print pages with real page CSS. Pagination runs in the browser, measures your existing DOM and keeps native print quality.

```ts
import { paginate, printPaged } from "@pandaqi/pq-webprint/paginate"
import { pagedToPdf } from "@pandaqi/pq-webprint"
```

- `paginate(options)` turns HTML into fixed-size `.webprint-page` elements. It returns the paged output and leaves it in the page.
- `printPaged(options)` paginates, waits for assets, opens `window.print()` and cleans up after printing.
- `pagedToPdf(job, options)` turns the paged output into a fixed-size PDF Blob. Use it when a platform print dialog ignores the `@page` size, such as on Android browsers.

## Quick start

### Print an element on the page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate"

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
})
```

Your page CSS controls the paper size, margins, page numbers and breaks.

```css
@page {
    size: A5
}

@page {
    margin: 18mm 16mm
}

@page {
    @bottom-center {
        content: counter(page)
    }
}

h1 {
    break-before: page
}
```

### Get the paged output without printing

```ts
import { paginate } from "@pandaqi/pq-webprint/paginate"

const job = await paginate({
    content: document.getElementById("rulebook"),
    css: "@page { size: 600px 800px } @page { margin: 24px }",
})

console.log(job.pageCount, job.width, job.height)
// job.root holds the paged output

job.destroy()
```

`paginate` returns `{ root, pages, pageCount, width, height, stylesheet, destroy() }`. Width and height include bleed when a page uses bleed.

### Save the paged output as a PDF

```ts
import { paginate } from "@pandaqi/pq-webprint/paginate"
import { pagedToPdf } from "@pandaqi/pq-webprint"
import { downloadBlob } from "@pandaqi/pq-webprint/pdf"

const job = await paginate({
    content: document.getElementById("rulebook"),
    isolate: "print",
})
const blob = await pagedToPdf(job, {
    metadata: { title: "Rulebook", author: "Author" },
    onProgress: (page, total) => console.log(page, "/", total),
})
downloadBlob(blob, "Rulebook.pdf")
```

`pagedToPdf` renders each `.webprint-page` to a canvas at `scale` times its CSS size, then writes one JPEG image per page with `CanvasPdfBuilder`. The PDF page size is `width` and `height` converted from CSS pixels to points.

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `scale` | `number` | `2` | Canvas pixels per CSS pixel, about 192 DPI. |
| `quality` | `number` | `0.88` | JPEG quality. |
| `metadata` | `PdfMetadata` | | PDF title, author and other metadata. |
| `onProgress` | `(page, total) => void` | | Runs after each page is added. |

- CSS `url()` assets and `<img>` sources are fetched and inlined as data URLs so they render inside the SVG page image.
- Output is image-based: text is not selectable and files are larger than a vector PDF.
- Iframes and other content that needs an external request are not included.

## Options

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `content` | `Element \| DocumentFragment \| string` | required | What to paginate. |
| `css` | `StyleSource \| StyleSource[]` | all page stylesheets | CSS strings or `{ css, url, media, baseUrl }` objects. |
| `mount` | `HTMLElement \| string` | `document.body` | Where `.webprint-output` is inserted. |
| `className` | `string` | | Extra class on `.webprint-output`. |
| `isolate` | `"none" \| "print" \| "screen" \| "both"` | `"print"` | Hides other content while keeping the output and its mount ancestors visible. |
| `waitForAssets` | `boolean` | `true` | Wait for fonts and images before measuring. |
| `imageTimeout`, `fontTimeout` | `number` | `10000`, `2000` | Wait caps in milliseconds. |

`printPaged` also accepts:

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `autoPrint` | `boolean` | `true` | Set to `false` to paginate only. |
| `cleanupAfterPrint` | `boolean` | `true` | Destroy the output on `afterprint`. |
| `onReady` | `(job) => void` | | Runs after pagination and before printing. |
| `onAfterPrint` | `() => void` | | Runs after cleanup. |

## Output structure

```text
.webprint-output
  .webprint-pages
    .webprint-page
      .webprint-pagebox
        .webprint-margin.webprint-margin-top-left (16 margin boxes)
        .webprint-content
          .webprint-flow
          .webprint-footnote-area
```

- Source content is measured in a hidden `.webprint-source-stage`. That stage is removed after pagination.
- Live source elements move during the job and return to their place when you call `destroy()`.
- Injected styles carry `data-webprint-style="engine|css|geometry"` and are removed by `destroy()`.
- Mixed inline runs get a `.webprint-anon` wrapper block that can split.
- Split halves get `.webprint-split-to` and `.webprint-split-from` classes.

## Supported CSS

### Pages and margins

- `@page`, named pages, `:first`, `:left`, `:right`, `:blank` and `:nth()` with numbers, `odd`, `even`, `An+B` and negative formulas.
- `size`: A3 to A6, B4, B5, JIS-B4, JIS-B5, letter, legal, ledger, explicit lengths, portrait and landscape.
- `margin` shorthand and longhands.
- All 16 margin boxes.
- `bleed` adds outer page size and offsets the page box. The printed sheet size includes bleed.
- `marks: crop cross` renders corner crop marks and edge cross marks.

### Margin content

- Strings, quotes, `none` and `normal`.
- `counter(page)` and `counter(pages)` in decimal, roman and alpha styles.
- `string(name [, first|start|last|first-except])`.
- `target-counter("#id", page)`.
- `leader(". ")` fills the remaining line width.
- Other declarations become inline styles.

### Running text and breaks

- `string-set` with strings, `attr()`, `content()` and comma-separated assignments.
- `break-before` and `break-after`: `page`, `always`, `left`, `right` and blank parity pages.
- `break-inside: avoid` and the legacy `page-break-*` fallback.
- Table rows stay whole.
- A heading with `break-after: avoid` moves with about 2.5 lines of following content.

### Splitting and flow

- Leaf blocks split at the last fitting line at a word boundary.
- Ordered lists keep their numbering across splits.
- Tables repeat `thead` and `colgroup`.
- `float: footnote` removes notes from flow, adds numbered `.webprint-footnote-call` markers and renders `.webprint-footnote` entries in `.webprint-footnote-area`.
- `@page { @footnote { ... } }` styles the footnote area.
- The footnote area reserves space in the page flow. Notes that do not fit split at a word boundary and continue on a new page as `.webprint-footnote-continued`.
- `column-count` and `column-gap` split text across columns at fixed height.
- Flex rows move whole overflowing items to the next page.
- Grid rows move as tracks by computed track height.
- Images, SVG, canvas and other replaced elements move whole instead of splitting.

### Imports, media and scoping

- `@import` rules are inlined before processing. This includes data URLs, nested imports, media qualifiers and cycle protection.
- `@media print` stays for print and gets a `.webprint-output`-scoped copy for screen preview and measurement.
- `html`, `:root` and `body` map to the output root. Body classes are mirrored.
- Feature queries stay wrapped.
- Top-level `@supports`, `@layer` and `@container` stay as written. Inside `@media print`, inner rules get scoped preview copies.

## Limits

- Page floats beyond footnotes are not covered.
- Running elements beyond `string-set` and margin boxes are not covered.
- Arbitrary fragmentation inside a single grid cell is not attempted. Grid rows move as tracks.

## Next

- [PDF writing](/guide/pdf)
- [Reader](/guide/reader)
- [EPUB](/guide/epub)
- [Architecture](/architecture)
