# Pagination

```ts
import { paginate, printPaged, collectStyles } from "@pandaqi/pq-webprint/paginate";
```

`paginate(options)` turns HTML into fixed-size `.webprint-page` elements synchronously (no animation frames, no observers, works in hidden tabs). `printPaged(options)` paginates, calls `window.print()` and removes the output after `afterprint`.

## Options

| Key | Type | Default | |
| --- | --- | --- | --- |
| `content` | `Element \| DocumentFragment \| string` | — | What to paginate. |
| `css` | `StyleSource \| StyleSource[]` | all page stylesheets | CSS strings, `{ css, url, media, baseUrl }` objects. |
| `mount` | `HTMLElement \| string` | `document.body` | Where `.webprint-output` is inserted. |
| `className` | `string` | | Extra class on `.webprint-output`. |
| `isolate` | `"none" \| "print" \| "screen" \| "both"` | `"print"` | Hides `body > *:not(.webprint-output)` in the chosen media. `"both"` hides the live page on screen and in print. |
| `waitForAssets` | `boolean` | `true` | Wait for fonts and images before measuring. |
| `imageTimeout` / `fontTimeout` | `number` | `10000` / `2000` | Caps in milliseconds. |
| `autoPrint` | `boolean` (printPaged) | `true` | `false` only paginates. |
| `cleanupAfterPrint` | `boolean` (printPaged) | `true` | Remove the output on `afterprint`. |
| `onReady` | `(job) => void` (printPaged) | | Runs after pagination, before `window.print()`. |
| `onAfterPrint` | `() => void` (printPaged) | | Runs after the output is destroyed on `afterprint`. |

`paginate()` returns `{ root, pages, pageCount, width, height, destroy() }`.

## Output structure

```
.webprint-output
  .webprint-pages
    .webprint-page
      .webprint-pagebox
        .webprint-margin.webprint-margin-top-left (and 15 other margin boxes)
        .webprint-content
          .webprint-flow   <- paginated content
```

The source is measured in a hidden `.webprint-source-stage` (removed afterwards), never by modifying your live content. Injected styles carry `data-webprint-style="engine|css|geometry"` and are removed by `destroy()`.

## Supported CSS

- **Pages:** `@page`, named pages (`@page wide`), `:first`, `:left`, `:right`, `:blank`, `size` (A3–A6, B4/B5, JIS-B4/B5, letter, legal, ledger, explicit lengths, portrait/landscape), `margin` shorthand and longhands, all 16 margin boxes.
- **Margin box content:** strings, `counter(page)`, `counter(pages)` (decimal/roman/alpha), `string(name [, first|start|last|first-except])`, `attr(name)`, quotes, `none`. Declarations like `font-size`, `color`, `letter-spacing` apply as inline styles.
- **Running headers:** `string-set: name attr(x)` or `content()`, comma-separated assignments.
- **Breaks:** `break-before` / `break-after` (`page`/`always`, `left`, `right` with blank parity pages), `break-inside: avoid`; legacy `page-break-*` fallback. Table rows are unbreakable.
- **Keep with next:** a heading (or small block containing a heading) with `break-after: avoid` reserves 2.5 lines; if less space remains it moves to the next page.
- **Splitting:** leaf blocks split at the last fitting line at a word boundary; `.webprint-split-to` / `.webprint-split-from` reset box spacing and list markers. Ordered lists continue their numbering (`start` attribute), tables repeat `thead` and `colgroup`.
- **Media:** `@media print` blocks are kept for print and copied with selectors scoped to `.webprint-output` for on-screen preview and measurement, so they never restyle the live page. `html`/`:root`/`body` selectors map onto the output root, which mirrors body classes. Conditional feature queries stay wrapped.

## Not supported

Multi-column layouts, footnotes, `target-counter()` cross-references, PDF outlines, `:nth()` page selectors, `@page` bleed/marks, `@import`, and splitting inside replaced elements or arbitrary flex/grid rows (such blocks move whole, or overflow if taller than a page).
