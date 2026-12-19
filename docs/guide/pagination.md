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

`paginate()` returns `{ root, pages, pageCount, width, height, destroy() }`.

## Output structure

```text
.webprint-output
  .webprint-pages
    .webprint-page
      .webprint-pagebox
        .webprint-margin.webprint-margin-top-left (16 margin boxes)
        .webprint-content
          .webprint-flow
```

- Source content is measured in a hidden `.webprint-source-stage` (removed after pagination).
- Live source elements are moved during the job and put back by `destroy()`.
- Injected styles use `data-webprint-style="engine|css|geometry"` and are removed by `destroy()`.
- Mixed inline runs get a `.webprint-anon` wrapper block that can split.

## Supported CSS

- **Pages:** `@page`, named pages, `:first`, `:left`, `:right`, `:blank`; `size` for A3–A6, B4/B5, JIS-B4/B5, letter, legal, ledger, explicit lengths, portrait/landscape; `margin` shorthand and longhands; all 16 margin boxes.
- **Margin content:** strings, `counter(page)`/`counter(pages)` (decimal, roman, alpha), `string(name [, first|start|last|first-except])`, quotes, `none`/`normal`. Other declarations become inline styles.
- **Running strings:** `string-set` with strings, `attr()`, `content()`, comma-separated assignments.
- **Breaks:** `break-before`/`break-after` (`page`/`always`, `left`, `right` with blank parity pages), `break-inside: avoid`; legacy `page-break-*` fallback; table rows stay whole.
- **Keep with next:** a heading with `break-after: avoid` moves with about 2.5 lines of following content.
- **Splitting:** leaf blocks split at the last fitting line at a word boundary; split halves get `.webprint-split-to`/`.webprint-split-from`; ordered lists keep numbering; tables repeat `thead` and `colgroup`.
- **Replaced elements:** images, SVG, canvas, etc. move whole instead of splitting.
- **Media and scoping:** `@media print` stays for print and gets a `.webprint-output`-scoped copy for screen preview and measurement; `html`/`:root`/`body` map to the output root; body classes are mirrored.
- **Conditional media and wrappers:** feature queries stay wrapped. Top-level `@supports`, `@layer`, `@container` stay as written; inside `@media print`, their inner rules get scoped preview copies.

## Not yet supported

Multi-column flow, flex/grid row splitting, footnotes, `target-counter()`, `leader()`, `:nth()` page selectors, `@page` bleed/marks, custom counters, `@import` resolution, and PDF outlines. See [ROADMAP.md](https://github.com/Pandaqi/pq-webprint/blob/main/ROADMAP.md).

## Next

- [PDF writing](/guide/pdf)
- [Architecture](/architecture)
- [Benchmarks](/benchmarks)
