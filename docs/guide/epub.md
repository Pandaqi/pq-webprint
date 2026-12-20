# EPUB

```ts
import { buildReflowableEpub, buildFixedLayoutEpub } from "@pandaqi/pq-webprint/epub";
```

Both builders return a `Promise<Uint8Array>` with a deterministic EPUB 3 ZIP archive. `mimetype` is the first entry and stored uncompressed; archives include `META-INF/container.xml`, `EPUB/package.opf`, `EPUB/nav.xhtml`, `EPUB/toc.ncx` and `EPUB/style.css`.

## Reflowable book

```ts
const bytes = await buildReflowableEpub({
    title: "My Book",
    author: "Pandaqi",
    language: "en",
    chapters: [
        { title: "One", markdown: "# Opening\n\nHello **world**." },
        { title: "Two", html: "<p>Safe markup <script>bad()</script></p>" },
        { title: "Three", text: "Plain paragraphs" },
    ],
    css: "body { font-family: serif; }",
    coverImage: pngBytes,
});
```

- Required: non-empty `title` and at least one chapter.
- Chapter fields: `title?`, plus one of `html`, `markdown`, `text` or `content`.
- HTML is sanitized; Markdown and text reuse the reader adapters. A chapter heading is added unless the content already contains an `h1`.
- Chapters become `EPUB/chapter-1.xhtml`, `EPUB/chapter-2.xhtml`, ...; heading ids (where present) become nested nav links.
- `coverImage` accepts PNG/JPEG bytes or `{ data, mediaType? }` and adds a cover page plus `cover-image` manifest property.
- `identifier` defaults to a stable UUID-like urn from the title; `metadata` adds extra OPF `<meta>` entries.

## Fixed-layout book

```ts
const bytes = await buildFixedLayoutEpub({
    title: "Picture Book",
    pageWidth: 800,
    pageHeight: 1200,
    spread: "auto",
    pages: [
        { image: pageOnePng, alt: "Page one" },
        { html: "<p>Text page</p>", alt: "Page two", spread: "left" },
    ],
});
```

- Required: non-empty `title`, positive `pageWidth`/`pageHeight`, and at least one page.
- Page fields: `image` (PNG/JPEG bytes or `{ data, mediaType? }`) or `html`, `markdown`, `text`; optional `alt` and `spread` (`"left"`, `"right"`, `"none"`).
- Image pages embed under `EPUB/images/page-N.ext`; text pages use sanitized markup inside `.webprint-fixed-page`.
- Pages become `EPUB/page-N.xhtml` with a viewport meta tag matching the page size.
- OPF sets `rendition:layout` to `pre-paginated`, viewport metadata, spread metadata and page spread spine properties.

## From paged pages

```ts
import { paginate } from "@pandaqi/pq-webprint/paginate";
import { buildPagedEpub } from "@pandaqi/pq-webprint/epub";

const job = await paginate({ content: "<p>Page one</p>", css: "@page { size: 600px 800px; }" });
const bytes = await buildPagedEpub(
    { pages: Array.from(job.root.querySelectorAll(".webprint-page")), width: job.width, height: job.height, stylesheet: job.stylesheet },
    { title: "Picture Book", author: "Pandaqi", pageLabels: ["Cover", "Page one"] },
);
```

`buildPagedEpub(source, options)` wraps each `.webprint-page` in a fixed-layout page, keeps the pagination stylesheet and layout CSS, and sets the viewport to `width` × `height`. `source` is `{ pages, width, height, stylesheet? }`; options accept `title`, `author`, `language`, `identifier`, `coverImage`, `metadata`, `spread`, `css`, `pageLabels`.

## Packaging helpers

- `containerXml()`, `packageOpf(options)`, `navXhtml(title, language, entries)`, `tocNcx(options)`, `xhtmlPage(options)`, `toXhtmlFragment(html)`.
- `defaultIdentifier(title)`, `detectImageMedia(bytes)` (PNG/JPEG only).

## Next

- [Reader](/guide/reader)
- [Pagination](/guide/pagination)
- [PDF writing](/guide/pdf)
