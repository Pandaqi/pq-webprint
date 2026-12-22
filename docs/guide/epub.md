# EPUB

Build EPUB 3 archives in the browser, Node, Bun or a worker. Both builders return a `Promise<Uint8Array>` with a deterministic ZIP archive.

```ts
import { buildReflowableEpub, buildFixedLayoutEpub } from "@pandaqi/pq-webprint/epub"
```

Archive basics:

- `mimetype` is the first entry and stored uncompressed.
- Entries include `META-INF/container.xml`, `EPUB/package.opf`, `EPUB/nav.xhtml`, `EPUB/toc.ncx` and `EPUB/style.css`.
- The same input produces the same archive bytes.

## Reflowable book

Best for books that are mostly text. CSS controls styling and the ereader adapts the layout to its screen.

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
    css: "body { font-family: serif }",
    coverImage: pngBytes,
})
```

- Required: a non-empty `title` and at least one chapter.
- Chapter fields: `title?`, plus one of `html`, `markdown`, `text` or `content`.
- HTML is sanitized. Markdown and text reuse the reader adapters.
- A chapter heading is added unless the content already contains an `h1`.
- Chapters become `EPUB/chapter-1.xhtml`, `EPUB/chapter-2.xhtml` and so on.
- Heading ids become nested nav links where present.
- `coverImage` accepts PNG or JPEG bytes or `{ data, mediaType? }`. It adds a cover page and the `cover-image` manifest property.
- `identifier` defaults to a stable UUID-like urn from the title.
- `metadata` adds extra OPF `<meta>` entries.

## Fixed-layout book

Best for picture books and layouts where every element must stay in place.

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
})
```

- Required: a non-empty `title`, positive `pageWidth` and `pageHeight`, and at least one page.
- Page fields: `image` (PNG or JPEG bytes or `{ data, mediaType? }`) or `html`, `markdown`, `text`.
- Also optional: `alt` and `spread` (`left`, `right` or `none`).
- Image pages embed under `EPUB/images/page-N.ext`.
- Text pages use sanitized markup inside `.webprint-fixed-page`.
- Pages become `EPUB/page-N.xhtml` with a viewport meta tag matching the page size.
- The OPF sets `rendition:layout` to `pre-paginated`, plus viewport metadata, spread metadata and page spread spine properties.

## From paged pages

Turn output from `paginate` straight into a fixed-layout EPUB.

```ts
import { paginate } from "@pandaqi/pq-webprint/paginate"
import { buildPagedEpub } from "@pandaqi/pq-webprint/epub"

const job = await paginate({
    content: "<p>Page one</p>",
    css: "@page { size: 600px 800px }",
})

const bytes = await buildPagedEpub(
    {
        pages: Array.from(job.root.querySelectorAll(".webprint-page")),
        width: job.width,
        height: job.height,
        stylesheet: job.stylesheet,
    },
    {
        title: "Picture Book",
        author: "Pandaqi",
        pageLabels: ["Cover", "Page one"],
    },
)
```

`buildPagedEpub(source, options)`:

- Wraps each `.webprint-page` in a fixed-layout page.
- Keeps the pagination stylesheet and layout CSS.
- Sets the viewport to `width` times `height`.
- `source` is `{ pages, width, height, stylesheet? }`.
- Options: `title`, `author`, `language`, `identifier`, `coverImage`, `metadata`, `spread`, `css`, `pageLabels`.

## Book config EPUB

A `.printconfig` can build a reflowable EPUB with chapters, CSS, cover, fonts and front matter.

```json
{
    "epub": {
        "layout": "reflowable",
        "cover": true,
        "toc": { "depth": 2, "visible": true },
        "embedFonts": false,
        "cssFiles": ["styles/book.css"]
    }
}
```

`buildBook` returns `epub` bytes. The Python `bookpipe` pipeline builds reflowable EPUB from the same config. Fixed layout is TypeScript-only.

## Packaging helpers

- `containerXml()`
- `packageOpf(options)`
- `navXhtml(title, language, entries)`
- `tocNcx(options)`
- `xhtmlPage(options)`
- `toXhtmlFragment(html)`
- `defaultIdentifier(title)`
- `detectImageMedia(bytes)` for PNG and JPEG

## Next

- [Reader](/guide/reader)
- [Pagination](/guide/pagination)
- [Book config](/guide/config)
- [API reference](/guide/api)
