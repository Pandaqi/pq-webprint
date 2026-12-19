# PQ Webprint

Two small print tools in one package: paginate HTML for print, and build PDFs from canvases.

- Zero runtime dependencies.
- TypeScript types included.
- Tree-shakeable subpath imports and one standalone browser file.
- One shared core for units, paper sizes, bytes and downloads.

## Install

```sh
bun add @pandaqi/pq-webprint
# or
npm install @pandaqi/pq-webprint
```

## Print a page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate";

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
});
```

`printPaged` paginates with the page's own CSS, waits for fonts and images, opens the print dialog, and cleans up after printing.

Use `paginate({ content, css })` to get the paged output without opening the print dialog. It returns `{ root, pages, pageCount, width, height, destroy() }`.

## Build a PDF from canvases

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";

const pdf = new CanvasPdfBuilder({
    pageWidth: 8.27,
    pageHeight: 11.69,
    unit: "in",
});

await pdf.addCanvas(cardCanvas);
await pdf.addImage(backCanvas, "card-back");
await pdf.download("My Cards");
```

- `CanvasPdfBuilder` turns canvases and images into one full-page image per page.
- `PdfDocument` is the DOM-free core underneath: pages, images, metadata and PDF bytes.
- Full-page images use native JPEG, lossless Flate, or raw RGB.

## Browser script

```html
<script src="https://unpkg.com/@pandaqi/pq-webprint/dist/pq-webprint.global.js"></script>
<script>
    PQ_WEBPRINT.printPaged({ content: document.querySelector("#content") });
</script>
```

## Imports

| Import | What it gives you |
| --- | --- |
| `@pandaqi/pq-webprint` | Both lanes |
| `@pandaqi/pq-webprint/paginate` | Pagination, printing, style collection |
| `@pandaqi/pq-webprint/paginate/css` | CSS parser and page/content helpers |
| `@pandaqi/pq-webprint/pdf` | PDF writer, canvas builder, encoders |
| `@pandaqi/pq-webprint/global` | Same API without touching `globalThis` |

## Learn more

- [Documentation](DOCS.md)
- [Architecture decision](https://github.com/Pandaqi/pq-webprint/blob/main/docs/architecture.md)
- [Benchmarks against Paged.js and jsPDF](https://github.com/Pandaqi/pq-webprint/blob/main/docs/benchmarks.md)
- [Roadmap](ROADMAP.md)

## Development

```sh
bun install
bun run lint
bun run typecheck
bun run build
bun run test              # unit tests
bun run test:browser      # real Chrome checks (build first)
bun run test:planned      # RED unit tests for roadmap features (expected to fail now)
bun run test:planned:browser  # RED browser tests for roadmap layout features
bun run benchmark         # measure against Paged.js and jsPDF
bun run docs:build
```

`bun run benchmark` expects local reference builds at `../references/jspdf/dist/jspdf.umd.min.js` and `../references/pagedjs/dist/paged.polyfill.js`. Fetch the Paged.js 0.4.3 polyfill with:

```sh
curl -L -sS -o ../references/pagedjs/dist/paged.polyfill.js https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js
```
