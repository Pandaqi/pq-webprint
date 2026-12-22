---
layout: home
hero:
  name: PQ Webprint
  text: Books from the web, ready to print and read.
  tagline: Paginate HTML, write PDFs, export EPUB and mount a reader. One small package with no runtime dependencies.
  image:
    src: /screenshots/reader.png
    alt: The PQ Webprint reader
  actions:
    - theme: brand
      text: Quick start
      link: /guide/config
    - theme: alt
      text: API reference
      link: /guide/api
    - theme: alt
      text: GitHub
      link: https://github.com/Pandaqi/pq-webprint
features:
  - title: Print-ready HTML
    details: Paginate with real page CSS. Margin boxes, running headers, footnotes, columns, bleed and crop marks work out of the box.
  - title: PDF writing
    details: Draw vectors, text, fonts, images, forms, links and bookmarks. Add RC4 encryption when you need it.
  - title: EPUB export
    details: Build reflowable books, fixed-layout picture books or fixed pages straight from paginated output.
  - title: Web reader
    details: Mount a clean shadow-DOM reader for Markdown, HTML, EPUB or PDF. Themes, TOC, keyboard keys and paged mode included.
  - title: Book config
    details: Describe a whole book in one printconfig. Share styles, languages, chapters and hooks across PDF, EPUB and reader.
  - title: Covers and editor
    details: Design covers and wraparound PDFs from config. Tweak everything live in the optional browser editor.
---

## Quick start

### Print a web page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate"

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
})
```

`printPaged` paginates with the page CSS, waits for fonts and images, opens the print dialog and cleans up after printing. Use `paginate` to get the paged output without printing.

### Build a PDF

```ts
import { PdfDocument } from "@pandaqi/pq-webprint/pdf"

const doc = new PdfDocument({ title: "Cards" })
const page = doc.addPage({ preset: "a5", orientation: "landscape" })
page.roundedRect(20, 20, 120, 70, 8)
page.stroke()
page.drawText("Card title", { x: 32, y: 44, font: "Helvetica-Bold", size: 14 })
const bytes = doc.toBytes()
```

### Mount a reader

```ts
import { mountReader } from "@pandaqi/pq-webprint/reader"

const reader = mountReader({
    target: "#story",
    source: "# Chapter One\n\nOnce upon a time...",
    format: "markdown",
    title: "My Story",
    persistKey: "my-story",
})
```

### Export an EPUB

```ts
import { buildReflowableEpub } from "@pandaqi/pq-webprint/epub"

const bytes = await buildReflowableEpub({
    title: "My Book",
    chapters: [{ title: "One", markdown: "# First chapter\n\nHello reader." }],
})
```

### Build a whole book

```ts
import { buildBook } from "@pandaqi/pq-webprint/config"

const result = await buildBook({
    config: "https://example.com/moon.printconfig",
    files: { "chapter-1.md": "# One\n\nFirst chapter." },
})
```

### Edit a book live

```ts
import { mountEditor } from "@pandaqi/pq-webprint/editor"

mountEditor({ target: "#editor" })
```

## Built with PQ Webprint

- [The Saga of Life](https://tiamopastoor.com/books/the-saga-of-life/) by Tiamo Pastoor.
- [Wildebyte Arcades](https://tiamopastoor.com/series/wildebyte-arcades/) by Tiamo Pastoor, including [Burglars of Bohim](https://tiamopastoor.com/books/wildebyte-arcades/handheld-disk/burglars-of-bohim/) and [One Stroke Wonders](https://tiamopastoor.com/books/wildebyte-arcades/handheld-disk/one-stroke-wonders/).
- More books and series are on [tiamopastoor.com](https://tiamopastoor.com/books).

## See it in action

![A chapter page from a PDF built with the example printconfig](/screenshots/pdf-page.png)

![The browser editor with a live reader preview](/screenshots/editor.png)

![The reader with sepia theme and table of contents](/screenshots/reader.png)

## Guides

- [Pagination](/guide/pagination): print-ready HTML with page CSS.
- [PDF writing](/guide/pdf): direct PDF bytes, canvas pages and rich features.
- [Reader](/guide/reader): mount a reading widget or `<pq-reader>` element.
- [EPUB](/guide/epub): reflowable, fixed-layout and paged books.
- [Book config](/guide/config): one printconfig for every output.
- [Chapter decorations](/guide/decorations): epitaphs and signoffs from frontmatter, config or editor.
- [Covers and wraparounds](/guide/covers): declarative print covers and wrap PDFs.
- [Editor](/guide/editor): browser UI for files, config, hooks and live previews.
- [SVG and documents](/guide/svg): SVG to PNG or PDF, and data to PDF.
- [CLI](/guide/cli): commands for validate, plan, build and cover.
- [API reference](/guide/api): exports, types and options.
- [Architecture](/architecture) and [benchmarks](/benchmarks): how it works and how it measures up.
