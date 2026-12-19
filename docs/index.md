# PQ Webprint

Two small print tools in one package: paginate HTML for print, and build PDFs from canvases.

- Zero runtime dependencies, TypeScript types, tree-shakeable subpaths.
- Paginate lane: [Pagination guide](/guide/pagination).
- PDF lane: [PDF guide](/guide/pdf).
- Why two lanes: [Architecture](/architecture).
- Real browser numbers: [Benchmarks](/benchmarks).

## Print a page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate";

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
});
```

## Build a PDF from canvases

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";

const pdf = new CanvasPdfBuilder({
    pageWidth: 8.27,
    pageHeight: 11.69,
    unit: "in",
});

await pdf.addCanvas(cardCanvas);
await pdf.download("My Cards");
```

## More

- Full API reference: [DOCS.md](https://github.com/Pandaqi/pq-webprint/blob/main/DOCS.md).
- Planned work, including reader mode and EPUB: [ROADMAP.md](https://github.com/Pandaqi/pq-webprint/blob/main/ROADMAP.md).
