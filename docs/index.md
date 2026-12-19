# PQ Webprint

Small, tree-shakeable tools for printing the web: **paginate HTML for print** (a focused replacement for Paged.js) and **write print-ready PDFs** (a tiny replacement for jsPDF for full-page canvas/image documents).

Zero runtime dependencies, strict TypeScript, and one standalone browser file (`PQ_WEBPRINT`).

## Start here

- [Pagination](/guide/pagination) — `paginate()`, `printPaged()`, CSS features, limits.
- [PDF writing](/guide/pdf) — `PdfDocument`, `CanvasPdfBuilder`, image encodings.
- [API overview](#quick-examples) below.

## Quick examples

### Print a page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate";

await printPaged({ content: document.getElementById("rulebook"), isolate: "both" });
```

### Build a PDF from canvases

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";

const pdf = new CanvasPdfBuilder({ pageWidth: 8.27, pageHeight: 11.69, unit: "in" });
await pdf.addCanvas(cardCanvas);
await pdf.download("My Cards");
```

See [DOCS.md](https://github.com/Pandaqi/pq-webprint/blob/main/DOCS.md) on GitHub for the full reference, and [ROADMAP.md](https://github.com/Pandaqi/pq-webprint/blob/main/ROADMAP.md) for planned PDF features.
