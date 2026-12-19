# PQ Webprint

Small, tree-shakeable tools for **printing the web**: paginate HTML for print (a focused replacement for Paged.js) and write print-ready PDFs (a tiny replacement for jsPDF for full-page canvas/image documents).

Zero runtime dependencies. Plain ES modules, complete TypeScript types, and a single-file browser build.

## Install

```
bun add @pandaqi/pq-webprint
# or
npm install @pandaqi/pq-webprint
```

## One-line advanced printing

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate";

// Paginates with the page's own stylesheets (including @page, string-set and break rules),
// waits for fonts and images, prints, and cleans up after the print dialog closes.
await printPaged({ content: document.getElementById("rulebook"), isolate: "both" });
```

`paginate({ content, css })` does the same without opening the print dialog and returns a handle with the generated `.webprint-page` elements. It runs synchronously (no animation frames or observers), so it also works in background tabs, and print-only CSS is scoped to the output on screen so the live page keeps its styling.

## One-line PDFs from canvases

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";

const pdf = new CanvasPdfBuilder({ pageWidth: 8.27, pageHeight: 11.69, unit: "in" });
await pdf.addCanvas(cardCanvas);                // native JPEG, no JS PNG decoding
await pdf.addImage(backCanvas, "card-back");    // alias: repeated images embed once
await pdf.download("My Cards");                  // adds .pdf and triggers a download
```

`PdfDocument` is the DOM-free core underneath: pages, image XObjects (JPEG passthrough, lossless Flate with PNG Up predictor, raw RGB), content streams, xref and trailer.

## One script tag

```html
<script src="https://unpkg.com/@pandaqi/pq-webprint/dist/pq-webprint.global.js"></script>
<script>
    PQ_WEBPRINT.printPaged({ content: document.querySelector("#content") });
</script>
```

The global bundle exposes everything as `PQ_WEBPRINT`. For real projects prefer subpath imports so unused layers never enter the bundle:

| Import | What you get |
| --- | --- |
| `@pandaqi/pq-webprint` | Everything (pagination + PDF) |
| `@pandaqi/pq-webprint/paginate` | Pagination engine, `paginate`, `printPaged`, style collection |
| `@pandaqi/pq-webprint/paginate/css` | CSS parser, `@page` rules, `content`/`string-set`, media queries |
| `@pandaqi/pq-webprint/pdf` | `PdfDocument`, `CanvasPdfBuilder`, encoders, download helper |
| `@pandaqi/pq-webprint/global` | Same API without touching `globalThis` |

See [DOCS.md](DOCS.md) for the full API and [ROADMAP.md](ROADMAP.md) for planned PDF features.

## Development

```
bun install
bun run typecheck
bun run build       # dist/: ESM + .d.ts and the IIFE bundle
bun run test        # unit tests (PDF writer, CSS parser, rule evaluation)
bun tests/browser/check.mjs   # real-browser checks (needs Chrome; run `bun run build` first)
```
