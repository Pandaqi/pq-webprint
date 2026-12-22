# PQ Webprint

**The problem?** Turning web content into a beautiful book version (PDF, EPUB, READER).

**The solution?** This framework ;)

Small, friendly tools for online reading, PDF export, and EPUB export. All in one zero-dependency package.

Use two supported paths.

- **Paginate**: turn HTML + paged-media CSS into a printable file, properly formatted.
- **Code**: turn JS + raw code/data into a printable file, properly formatted.

This repository holds two packages that share one `.printconfig` format.

- **TypeScript**: this package. It adds the browser editor, web reader, fixed-layout EPUB and the print and PDF tools.
- **Python `bookpipe`**: the package in `python/`. It adds MuPDF PDF output, store listings and Draft2Digital and KDP form fill.

Both packages build covers and wraparounds from one cover config. The config is in `.printconfig`, or in optional `.coverconfig`, `.wrapconfig` and `.storeconfig` sidecars.

A release tag bumps both package versions. It publishes the npm package and, with a `PYPI_TOKEN` secret, also publishes `bookpipe` to PyPI. Shared test fixtures live in `fixtures/`.

Pick from three supported output formats.

- **PDF**: images, vectors, text, fonts, forms, links, outlines and encryption.
- **EPUB**: as a reflowable book or a fixed-layout picture book.
- **READER**: a mountable, accessible reader to put on any web page. Read text, Markdown, HTML, URLs, EPUBs or PDFs.

Build a whole book from one `.printconfig`, or tweak it live in the optional browser editor.

And enjoy the benefits of a clean coding architecture.

- **TypeScript**: fully typed, type safety, static checks guarantee functionality.
- **Tree-Shakeable**: anything you don't use is _not bundled with your code_.
- **Use However You Want:** Import modules or include a `<script>` tag with one standalone browser file.

## Why?

For years, my websites (such as [Pandaqi](https://pandaqi.com) and [The Saga Of Life](https://thesagaoflife.com)) allowed users to ...

* Generate board game material on the fly ( = export high-resolution, complex PDFs).
* Read interactive rulebooks, and print them ( = turn that rulebook into a high-quality PDF with page numbers and more)
* Turn my free online fantasy short stories into a printable format. (I also used this system myself to create their PDF/ebook versions to sell in stores.)

I used `Paged.js` and `jsPDF` for this. They were the best (or only) thing many many years ago. 

But ... I was never satisfied! In general, sure, but now I'm specifically talking about being dissatisfied with having to use these dependencies.

* **They are quite large.** That's especially wasteful if you only use a tiny subset of PDF features, like my game material did.
* **They are quite slow.** Generating a PDF on Pandaqi could sometimes take up to a minute, and I always had the strong feeling that was absolutely not supposed to be the case.
* **They can be hard to use and unreliable.** Especially `Paged.js` has all sorts of weird undocumented behavior that made it very hard to connect to my own systems. Because they lacked types or complete documentation, I was constantly left guessing what on earth was going on.

So I wrote a plan for what I needed, based on my experience and my other frameworks that had to use it. I've been using `Paged.js` to turn my books (written in Markdown) into PDFs for 5+ years now, so I had a long list of things to change. I asked AI coding agents to challenge the plan, improve it, and then build it.

This framework is the end result!

* It's about 3x faster than the originals. 
* It's about 10x smaller. 
* It supports EPUB and other features the originals never did.
* All the features I was missing, or found extremely unreliable/hard to use, have been changed into something I find preferable.

This is not a slight against Paged and jsPDF. I am glad they exist, otherwise my old projects would not have been able to exist, and this framework would've taken far longer to figure out. I'm just explaining why I made it!

## Built with PQ Webprint

These book series use this framework for their print and ebook files.

- [The Saga of Life](https://tiamopastoor.com/books/the-saga-of-life/) by Tiamo Pastoor.
- [Wildebyte Arcades](https://tiamopastoor.com/series/wildebyte-arcades/) by Tiamo Pastoor, including [Burglars of Bohim](https://tiamopastoor.com/books/wildebyte-arcades/handheld-disk/burglars-of-bohim/) and [One Stroke Wonders](https://tiamopastoor.com/books/wildebyte-arcades/handheld-disk/one-stroke-wonders/).
- More books and series are on [tiamopastoor.com](https://tiamopastoor.com/books).

## Quick start

### Print a page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate"

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
})
```

`printPaged` paginates with your page CSS, waits for fonts and images, opens the print dialog and cleans up after printing. Use `paginate` when you only want the paged output.

### Build a PDF

```ts
import { PdfDocument } from "@pandaqi/pq-webprint/pdf"

const doc = new PdfDocument({ title: "Handout" })
const page = doc.addPage({ preset: "a5" })
page.circle(60, 60, 24)
page.fill()
page.drawText("Hello!", { x: 24, y: 110, font: "Helvetica-Bold", size: 18 })
const bytes = doc.toBytes()
```

For full-page canvas exports, use `CanvasPdfBuilder`. See the [PDF guide](https://pandaqi.github.io/pq-webprint/guide/pdf).

### Export an EPUB

```ts
import { buildReflowableEpub } from "@pandaqi/pq-webprint/epub"

const bytes = await buildReflowableEpub({
    title: "My Book",
    chapters: [{ title: "One", markdown: "# First chapter\n\nHello reader." }],
})
```

Use `buildFixedLayoutEpub` for picture books and exact page layouts.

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

The shadow-DOM reader supports themes, a table of contents, keyboard navigation, progress, paged mode, EPUB and PDF sources. Use `defineReaderElement()` for `<pq-reader>`.

### Build a book from config

```json
{
    "formatVersion": 1,
    "metadata": { "title": "The Moon Garden", "author": "Pandaqi" },
    "content": { "chapters": [{ "file": "chapter-1.md" }] },
    "pdf": { "page": { "preset": "a5", "margin": "18mm" } },
    "epub": { "layout": "reflowable" },
    "reader": { "theme": "sepia", "mode": "paged" }
}
```

```ts
import { buildBook } from "@pandaqi/pq-webprint/config"

const result = await buildBook({
    config: "https://example.com/moon.printconfig",
    files: { "chapter-1.md": chapterOne, "cover.png": coverBytes },
})
```

Or build from the command line:

```bash
bunx pq-webprint validate moon.printconfig
bunx pq-webprint build moon.printconfig --out out --format pdf,epub,reader
```

Chapter decorations can live in Markdown frontmatter. This shows an icon and `Badge: 7` under the heading.

```markdown
---
title: A Quiet Morning
epitaph: "Badge: 7"
epitaph-image: images/star.png
epitaph-alt: Star icon
---
```

See the [book config guide](https://pandaqi.github.io/pq-webprint/guide/config) and [decorations guide](https://pandaqi.github.io/pq-webprint/guide/decorations).

### Edit in the browser

```ts
import { mountEditor } from "@pandaqi/pq-webprint/editor"

mountEditor({ target: "#editor", format: "pdf" })
```

Upload files, edit the config or hooks and preview PDF, EPUB, reader, cover and wrap output. The editor is a separate entry. For a script tag, use `dist/pq-webprint.editor.global.js`.

## Screenshots

![The PQ Webprint reader](docs/public/screenshots/reader.png)

![The browser editor with a live preview](docs/public/screenshots/editor.png)

More screenshots are in the [docs](https://pandaqi.github.io/pq-webprint/).

## Documentation and development

- [Documentation](https://pandaqi.github.io/pq-webprint/)
- [API reference](https://pandaqi.github.io/pq-webprint/guide/api)
- [Python `bookpipe`](python/README.md)
- [Architecture](https://pandaqi.github.io/pq-webprint/architecture)
- [Benchmarks](https://pandaqi.github.io/pq-webprint/benchmarks)
- [Roadmap](ROADMAP.md)

```bash
bun install
bun run lint
bun run build
bun run typecheck
bun run test
bun run test:python
bun run test:browser
bun run benchmark
bun run docs:build
```

- `bun run test:python` needs `python -m pip install -e "./python"`.
- `bun run test:browser` needs Chrome and a fresh build.
- `bun run benchmark` needs reference builds at `../references/jspdf/dist/jspdf.umd.min.js` and `../references/pagedjs/dist/paged.polyfill.js`.
- Fetch the Paged.js 0.4.3 polyfill with:
  `curl -L -sS -o ../references/pagedjs/dist/paged.polyfill.js https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js`
