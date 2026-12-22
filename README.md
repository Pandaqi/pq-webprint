# PQ Webprint

**The problem?** Turning web content into a beautiful book version (PDF, EPUB, READER).

**The solution?** This framework ;)

Small, friendly tools for online reading, PDF export, and EPUB export. All in one zero-dependency package.

Use two supported paths.

- **Paginate**: turn HTML + paged-media CSS into a printable file, properly formatted.
- **Code**: turn JS + raw code/data into a printable file, properly formatted. 

One repository holds two packages that share one `.printconfig` format: this TypeScript package and the Python `bookpipe` package in `python/`. The TypeScript side adds the browser editor, web reader and fixed-layout EPUB; the Python side adds MuPDF PDF output, store listings and Draft2Digital/KDP form fill. Covers and wraparound files build in both pipelines from one cover design config, loaded from one `.printconfig` or optional `.coverconfig`, `.wrapconfig` and `.storeconfig` sidecars. A package release bumps both package versions, publishes npm and, when a `PYPI_TOKEN` secret exists, publishes the Python package to PyPI from the same tag. Shared conformance fixtures live in `fixtures/`.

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

## Print a page

```ts
import { printPaged } from "@pandaqi/pq-webprint/paginate";

await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
});
```

The async `printPaged` function,

* Paginates with the page's own CSS.
* Waits for fonts and images
* Opens the print dialog
* And cleans up after printing.

Use `paginate({ content, css })` to get the paged output without printing. It returns `{ root, pages, pageCount, width, height, destroy() }`.

Paged CSS includes many features from the specification like: named pages, margin boxes, running strings, footnotes, multi-column flow, flex/grid row handling, `:nth()` selectors, bleed and crop marks, `@import`, and cross-references.

## Build a PDF

`CanvasPdfBuilder` is the quick path for full-page images. This is all that I needed for my Pandaqi website: stamp the final canvases with high-resolution material onto empty PDF pages. So it became a first-class highway to success!

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";

const pdf = new CanvasPdfBuilder({
    preset: "a4",
    orientation: "portrait",
});

await pdf.addCanvas(cardCanvas);
await pdf.addImage(backCanvas, "card-back");
await pdf.download("My Cards");
```

Underneath, `PdfDocument` is a small DOM-free PDF writer with vector paths, standard fonts, TrueType embedding, PNG alpha, templates, links, bookmarks, attachments, JavaScript, AcroForm fields and RC4 encryption.

```ts
import { PdfDocument } from "@pandaqi/pq-webprint/pdf";

const doc = new PdfDocument({ title: "Handout" });
const page = doc.addPage({ preset: "a5" });
page.circle(60, 60, 24);
page.fill();
page.drawText("Hello!", { x: 24, y: 110, font: "Helvetica-Bold", size: 18 });
const bytes = doc.toBytes();
```

## Draw SVG, write documents

Turn an SVG into a print-ready PNG or a vector PDF, or turn data into an invoice-like PDF. Both are plain TypeScript and run on edge workers too.

```ts
import { svgToPdf, svgToPng } from "@pandaqi/pq-webprint/svg";

const png = svgToPng(svg, { fonts, dpi: 300 });
const pdf = svgToPdf(svg, { fonts, strict: true });
```

See [the SVG and documents guide](docs/guide/svg.md).

## Build an EPUB

There are two types: reflowable and fixed. 

**Reflowable** is the default. Behind the scenes, ebooks are just web pages that use CSS for styling and automatically adapt to ereaders. That is easy to support when your book is mostly text, and often what you want.

**Fixed** is useful when you have a complicated layout, such as a picture book, and need to ensure everything is exactly in the right place.

```ts
import { buildReflowableEpub } from "@pandaqi/pq-webprint/epub";

const bytes = await buildReflowableEpub({
    title: "My Book",
    author: "Pandaqi",
    chapters: [
        { title: "One", markdown: "# First chapter\n\nHello reader." },
        { title: "Two", html: "<p>A second chapter.</p>" },
    ],
});
```

Need exact page layouts? `buildFixedLayoutEpub({ title, pageWidth, pageHeight, pages })` packs image or HTML pages into a pre-paginated EPUB.


## Mount a reader

This is nothing fancy. I just wanted a proper "reader" you could mount into any website and that made reading these stories a joy. As similar to reading a book as it could be.

```ts
import { mountReader } from "@pandaqi/pq-webprint/reader";

const reader = mountReader({
    target: "#story",
    source: "# Chapter One\n\nOnce upon a time...",
    format: "markdown",
    title: "My Story",
    theme: "auto",
    persistKey: "my-story",
});
```

The reader renders in shadow DOM with a table of contents, keyboard navigation, themes, progress tracking, optional saved position and paged mode. It also opens EPUB files (`source: { epub }` or raw bytes) and embeds PDFs (`source: { pdf }` or bytes) with automatic detection.

The function `defineReaderElement()` gives you a `<pq-reader>` custom element.


## Build a whole book from config

One JSON file (`.printconfig` or `.webprintconfig`) can define metadata, chapters, style, enabled outputs, languages and hooks. Configs can `include` fragments or `extends` a series template.

```json
{
    "extends": "series.printconfig",
    "metadata": { "title": "The Moon Garden", "author": "Pandaqi" },
    "content": { "chapters": [{ "file": "chapter-1.md" }, { "file": "chapter-2.md" }] },
    "outputs": {
        "pdf": { "page": { "preset": "a5", "margin": "18mm" } },
        "epub": { "layout": "reflowable" },
        "reader": { "theme": "sepia", "mode": "paged" }
    }
}
```

```ts
import { buildBook } from "@pandaqi/pq-webprint/config";

const result = await buildBook({
    config: "https://example.com/books/moon.printconfig",
    files: { "chapter-1.md": chapterOne, "chapter-2.md": chapterTwo, "cover.png": coverBytes },
});
// result.pdf, result.epub, result.reader
```

`buildBook` accepts a URL, a JSON string or a config object. For local files in Node, `@pandaqi/pq-webprint/config/node` exports `buildBookFromFiles` and `loadPrintConfigFromFiles`:

```ts
import { buildBookFromFiles } from "@pandaqi/pq-webprint/config/node";

const result = await buildBookFromFiles("moon.printconfig", { baseDir: "books" });
```

Put locales in the same file under `locales` or use one config file per language, such as `moon.nl.printconfig`. The shared format also accepts top-level `pdf`, `epub` and `reader` blocks, `languages`, `source` parts, `injections` snippets and combined `hooks` lists; the loaders normalize legacy keys and pick the runtime's own hook module. A Node CLI ships with the package:

```sh
bunx pq-webprint validate moon.printconfig
bunx pq-webprint plan moon.printconfig --json
bunx pq-webprint build moon.printconfig --out out --format pdf,epub,reader
```

See [the config guide](docs/guide/config.md) for the full key list and the cross-language comparison.


## Edit in the browser

The optional `@pandaqi/pq-webprint/editor` module mounts a shadow-DOM UI: upload your chapters and config, change settings, edit raw JSON or hooks, and switch between live PDF, EPUB and Reader previews. Format-specific settings appear only on the matching tab. It is fully tree-shaken out unless you import `/editor`.

```ts
import { mountEditor } from "@pandaqi/pq-webprint/editor";

mountEditor({ target: "#editor", format: "pdf" });
```

For script tags use `dist/pq-webprint.editor.global.js`, which exposes both `PQ_WEBPRINT` and `PQ_WEBPRINT_EDITOR`.


## Browser script

In case you don't want to import the library. Just include the `.js` script and use the global it exposes to do what you need.

```html
<script src="https://unpkg.com/@pandaqi/pq-webprint/dist/pq-webprint.global.js"></script>
<script>
    PQ_WEBPRINT.printPaged({ content: document.querySelector("#content") });
</script>
```

The main `pq-webprint.global.js` bundle includes the config pipeline but not the editor. Use `pq-webprint.editor.global.js` when you want the editor too.

## Imports

| Import | What it gives you |
| --- | --- |
| `@pandaqi/pq-webprint` | Paginate + PDF lanes |
| `@pandaqi/pq-webprint/paginate` | Pagination, printing, style collection |
| `@pandaqi/pq-webprint/paginate/css` | CSS parser and page/content helpers |
| `@pandaqi/pq-webprint/pdf` | PDF writer, canvas builder, fonts, forms, encryption, encoders |
| `@pandaqi/pq-webprint/reader` | `mountReader`, `defineReaderElement` |
| `@pandaqi/pq-webprint/epub` | Reflowable and fixed-layout EPUB builders |
| `@pandaqi/pq-webprint/svg` | SVG to PNG and vector PDF |
| `@pandaqi/pq-webprint/pdf/layout` | Data blocks to a paged PDF document |
| `@pandaqi/pq-webprint/markup` | HTML sanitizer and text/Markdown converters |
| `@pandaqi/pq-webprint/config` | `.printconfig` loading, locales, hooks and whole-book exports |
| `@pandaqi/pq-webprint/config/node` | Filesystem loaders and dynamic hook imports for Node |
| `@pandaqi/pq-webprint/editor` | Optional browser editor UI with live PDF/EPUB/Reader previews |
| `@pandaqi/pq-webprint/global` | Same full API without touching `globalThis` |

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
bun run test              # TypeScript unit tests
bun run test:python       # Python bookpipe tests (pip install -e ./python first)
bun run test:browser      # real Chrome checks (build first)
bun run benchmark         # measure against Paged.js and jsPDF
bun run docs:build
```

`bun run benchmark` expects local reference builds at `../references/jspdf/dist/jspdf.umd.min.js` and `../references/pagedjs/dist/paged.polyfill.js`. Fetch the Paged.js 0.4.3 polyfill with:

```sh
curl -L -sS -o ../references/pagedjs/dist/paged.polyfill.js https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js
```
