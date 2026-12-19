# Pagination

```ts
import { paginate, printPaged, collectStyles } from "@pandaqi/pq-webprint/paginate";
```

`paginate(options)` turns HTML into fixed-size `.webprint-page` elements synchronously. `printPaged(options)` paginates, calls `window.print()`, and removes the output after `afterprint`.

## Options

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `content` | `Element \| DocumentFragment \| string` | required | What to paginate. |
| `css` | `StyleSource \| StyleSource[]` | all page stylesheets | CSS strings or `{ css, url, media, baseUrl }` objects. |
| `mount` | `HTMLElement \| string` | `document.body` | Where `.webprint-output` is inserted. |
| `className` | `string` | | Extra class on `.webprint-output`. |
| `isolate` | `"none" \| "print" \| "screen" \| "both"` | `"print"` | Hides other content while keeping the output and its mount ancestors visible. |
| `waitForAssets` | `boolean` | `true` | Wait for fonts and images before measuring. |
| `imageTimeout` / `fontTimeout` | `number` | `10000` / `2000` | Wait caps in milliseconds. |
| `autoPrint` | `boolean` (`printPaged`) | `true` | `false` only paginates. |
| `cleanupAfterPrint` | `boolean` (`printPaged`) | `true` | Destroy the output on `afterprint`. |
| `onReady` | `(job) => void` (`printPaged`) | | Runs after pagination, before printing. |
| `onAfterPrint` | `() => void` (`printPaged`) | | Runs after cleanup. |

`paginate()` returns `{ root, pages, pageCount, width, height, destroy() }`. Width and height include bleed when a page uses bleed.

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

- Source content is measured in a hidden `.webprint-source-stage` (removed after pagination).
- Live source elements are moved during the job and put back by `destroy()`.
- Injected styles use `data-webprint-style="engine|css|geometry"` and are removed by `destroy()`.
- Mixed inline runs get a `.webprint-anon` wrapper block that can split.

## Supported CSS

- **Pages:** `@page`, named pages, `:first`, `:left`, `:right`, `:blank`, `:nth()` (numbers, `odd`/`even`, `An+B`, negative formulas); `size` for A3–A6, B4/B5, JIS-B4/B5, letter, legal, ledger, explicit lengths, portrait/landscape; `margin` shorthand and longhands; all 16 margin boxes.
- **Print marks:** `bleed` adds outer page size and offsets the page box; `marks: crop cross` renders corner crop marks and edge cross marks. Printed sheet size includes bleed.
- **Margin content:** strings, `counter(page)`/`counter(pages)` (decimal, roman, alpha), `string(name [, first|start|last|first-except])`, `target-counter("#id", page)`, `leader(". ")`, quotes, `none`/`normal`. Other declarations become inline styles.
- **Running strings:** `string-set` with strings, `attr()`, `content()`, comma-separated assignments.
- **Breaks:** `break-before`/`break-after` (`page`/`always`, `left`, `right` with blank parity pages), `break-inside: avoid`; legacy `page-break-*` fallback; table rows stay whole.
- **Keep with next:** a heading with `break-after: avoid` moves with about 2.5 lines of following content.
- **Splitting:** leaf blocks split at the last fitting line at a word boundary; split halves get `.webprint-split-to`/`.webprint-split-from`; ordered lists keep numbering; tables repeat `thead` and `colgroup`.
- **Footnotes:** `float: footnote` removes notes from flow, adds numbered `.webprint-footnote-call` markers and renders `.webprint-footnote` entries in `.webprint-footnote-area`; `@page { @footnote { ... } }` styles the area.
- **Footnote fit:** the footnote area reserves space in the page flow. A note that does not fit splits at a word boundary; the rest continues on a new continuation page as `.webprint-footnote-continued`.
- **Columns and rows:** `column-count`/`column-gap` split text across columns at fixed height; flex rows defer whole overflowing items; grid rows chunk by computed track height.
- **Replaced elements:** images, SVG, canvas, etc. move whole instead of splitting.
- **Imports:** `@import` rules (including data URLs, nested imports, media qualifiers and cycle protection) are inlined before processing.
- **Media and scoping:** `@media print` stays for print and gets a `.webprint-output`-scoped copy for screen preview and measurement; `html`/`:root`/`body` map to the output root; body classes are mirrored.
- **Conditional media and wrappers:** feature queries stay wrapped. Top-level `@supports`, `@layer`, `@container` stay as written; inside `@media print`, their inner rules get scoped preview copies.

## Limits

- Page floats beyond footnotes and running elements beyond `string-set`/margin boxes are not covered.
- Arbitrary fragmentation inside a single grid cell is not attempted; grid rows move as tracks.
- `leader()` inserts its fill token rather than filling the remaining margin-box width dynamically.

## Next

- [PDF writing](/guide/pdf)
- [Reader](/guide/reader)
- [EPUB](/guide/epub)
- [Architecture](/architecture)
