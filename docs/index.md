# PQ Webprint

Small, friendly tools for print, PDF and reading in one zero-dependency package.

- **Paginate** HTML for print with paged-media CSS.
- **Write PDFs** with vectors, text, fonts, images, forms, links and encryption.
- **Read** text, Markdown, HTML or a URL in a clean shadow-DOM reader.
- **Export EPUB** as a reflowable book or a fixed-layout book.
- TypeScript types included, tree-shakeable subpaths and one browser bundle.

## Print a page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate";

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
});
```

## Build a PDF

```ts
import { PdfDocument } from "@pandaqi/pq-webprint/pdf";

const doc = new PdfDocument({ title: "Cards" });
const page = doc.addPage({ preset: "a5", orientation: "landscape" });
page.roundedRect(20, 20, 120, 70, 8);
page.stroke();
page.drawText("Card title", { x: 32, y: 44, font: "Helvetica-Bold", size: 14 });
const bytes = doc.toBytes();
```

## Mount a reader

```ts
import { mountReader } from "@pandaqi/pq-webprint/reader";

const reader = mountReader({
    target: "#story",
    source: "# Chapter One\n\nOnce upon a time...",
    format: "markdown",
    title: "My Story",
    persistKey: "my-story",
});
```

## Build an EPUB

```ts
import { buildReflowableEpub } from "@pandaqi/pq-webprint/epub";

const bytes = await buildReflowableEpub({
    title: "My Book",
    chapters: [{ title: "One", markdown: "# First chapter\n\nHello reader." }],
});
```

## More

- [Pagination guide](/guide/pagination)
- [PDF guide](/guide/pdf)
- [Reader guide](/guide/reader)
- [EPUB guide](/guide/epub)
- [Architecture](/architecture)
- [Benchmarks](/benchmarks)
- Full API reference: [DOCS.md](https://github.com/Pandaqi/pq-webprint/blob/main/DOCS.md).
