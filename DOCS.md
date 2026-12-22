# PQ Webprint documentation

One zero-dependency package with small pieces you can import separately:

- **Paginate lane** — turns HTML into fixed-size `.webprint-page` elements and prints them.
- **PDF lane** — writes PDF bytes directly; the core is DOM-free.
- **Reader** — mounts text, Markdown, HTML or a URL in a clean reading widget.
- **SVG and documents** — SVG to PNG or vector PDF, and data blocks to a PDF: [guide](docs/guide/svg.md).
- **EPUB** — packs reflowable books or fixed-layout pages into EPUB 3 archives.
- **Markup** — shared sanitizer and text/Markdown converters used by the reader and EPUB.
- **Book config** — one `.printconfig` JSON builds PDF, EPUB and reader output for a whole book, with inheritance, locales and JS hooks.
- **Editor** — optional shadow-DOM UI to upload files, tweak a config and preview PDF, EPUB and Reader live.

The lanes do not import each other. See [architecture](https://github.com/Pandaqi/pq-webprint/blob/main/docs/architecture.md) for the layer map.

## Install

```sh
bun add @pandaqi/pq-webprint
```

Use subpath imports in real projects so unused pieces stay out of your bundle.

## Paginate lane

```ts
import { paginate, printPaged } from "@pandaqi/pq-webprint/paginate";
```

### Quick print

```ts
await printPaged({
    content: document.getElementById("rulebook"),
    isolate: "both",
});
```

`printPaged` runs `paginate`, awaits `onReady`, calls `window.print()`, then destroys the output after `afterprint` (unless `cleanupAfterPrint: false`).

### `paginate(options)`

Returns `{ root, pages, pageCount, width, height, destroy() }`. `width` and `height` include bleed when a page uses it.

| Option | Meaning |
| --- | --- |
| `content` | Element, `DocumentFragment`, or HTML string. |
| `css` | One or more CSS sources. Default: all stylesheets in the document. |
| `mount` | Element or selector where `.webprint-output` goes. Default: `document.body`. |
| `className` | Extra class on `.webprint-output`. |
| `isolate` | `"none"`, `"print"` (default), `"screen"`, or `"both"`. |
| `waitForAssets` | Wait for fonts and images before measuring. Default: `true`. |
| `imageTimeout` / `fontTimeout` | Wait caps in ms. Default: `10000` / `2000`. |

`printPaged` adds `autoPrint`, `cleanupAfterPrint`, `onReady`, and `onAfterPrint`.

### What you get back

```text
.webprint-output
  .webprint-pages
    .webprint-page
      .webprint-marks (optional crop/cross marks)
      .webprint-pagebox
        .webprint-margin.webprint-margin-top-left (16 margin boxes)
        .webprint-content
          .webprint-flow
          .webprint-footnote-area
```

- Pagination is synchronous DOM measurement; it works in background tabs.
- `.webprint-page` includes the bleed area when `bleed` is set; `.webprint-pagebox` sits at the bleed offset.
- `destroy()` removes the output and all `style[data-webprint-style]` nodes.
- A live source element is moved during pagination and put back afterwards.
- `isolate` hides other content while keeping the output and its mount ancestors visible.
- Mixed inline text runs become a `.webprint-anon` wrapper block that can split.

### CSS sources

`css` accepts a string, an object `{ css?, url?, media?, baseUrl? }`, or an array of either.

- When omitted, `collectStyles(document)` reads `<style>` and `<link rel="stylesheet">` in order.
- Styles marked `data-webprint` or `data-webprint-style`, and alternate stylesheets, are skipped.
- Linked sheets are fetched; relative `url(...)` values are made absolute.
- `@import` rules are fetched and inlined recursively, with cycle protection, media wrapping and the fetch cache.
- A failed stylesheet logs a warning and is skipped.
- `loadStyleSheets(...)` returns resolved `{ css, baseUrl, source? }` sheets.

### How CSS is processed

- `@page` blocks are parsed by the engine and removed from injected CSS.
- `@media print` blocks stay for real printing and get a scoped copy for the on-screen preview and measurement.
- Scoped selectors start with `.webprint-output`; `html`, `:root` and `body` map onto the output root, which mirrors body classes.
- Screen and conditional media stay as written. `@import` is already inlined before processing.
- `@charset` is skipped in the injected copy. `@font-face` and `@keyframes` stay.
- Top-level `@supports`, `@layer` and `@container` blocks stay as written. Inside `@media print`, their inner rules get scoped preview copies.
- Engine, CSS and geometry styles use `data-webprint-style="engine"`, `"css"` and `"geometry"`.

### Supported paged-media features

**Page rules**

- `@page` with named pages, `:first`, `:left`, `:right`, `:blank` and `:nth()` (numbers, `odd`, `even`, `An+B`, negative formulas).
- `size`: A3–A6, B4/B5, JIS-B4/B5, letter, legal, ledger; explicit lengths in `mm`, `cm`, `in`, `pt`, `pc`, `px`, `q`; `portrait`/`landscape`.
- `margin` shorthand and longhands; percentages resolve against page size; oversized margins clamp to 80%.
- `bleed` and `marks`: bleed adds outer page size and offsets the page box; `marks: crop cross` renders corner crop marks and edge cross marks. Print geometry CSS includes the bleed area.
- All 16 margin boxes; declarations become inline styles except `content`.
- Margin content: strings, `counter(page)`, `counter(pages)` (decimal, lower/upper roman, lower/upper alpha), `string(name [, first|start|last|first-except])`, `target-counter("#id", page)`, `leader(". ")`, `open-quote`, `close-quote`, `none`/`normal`.
- `target-counter()` resolves element ids after pagination using an id-to-page map; missing targets render as empty text.
- Custom counters read from `ContentEnv.counters` when using `evaluateContent` directly; built-in `page` and `pages` stay available.
- Named pages come from a matching `page` rule or the computed `page` property. A name change starts a new page.
- `@page { @footnote { ... } }` declarations apply to each page's footnote area.

**Flow and breaks**

- Block containers clone across pages; leaf blocks that overflow split at the last fitting line at a word boundary.
- Split pieces get `.webprint-split-to` and `.webprint-split-from`.
- `break-before` / `break-after`: `page`/`always`, `left`, `right` (blank parity pages use `:blank`).
- Legacy `page-break-*` properties work as fallbacks.
- `break-inside: avoid` moves a block whole when it does not fit; taller-than-page blocks still split or overflow as a last resort.
- `break-after: avoid` on a heading (or small heading block) keeps it with about 2.5 lines of following content.
- `display: none` content is skipped.
- Ordered lists continue numbering on later pages via `start`.
- Tables repeat `thead` and `colgroup` on continuation pages.
- Table rows are unbreakable.
- Replaced elements (images, SVG, etc.) move whole instead of splitting.

**Footnotes**

```css
.footnote { float: footnote; }
@page { @footnote { border-top: 1px solid black; padding-top: 4px; } }
```

- Elements matching a `float: footnote` rule leave normal flow and become `.webprint-footnote` notes inside `.webprint-footnote-area`.
- Each note gets a numbered `.webprint-footnote-call` marker at its source position.
- The footnote area reserves space in the page flow, so body text ends above it.
- Notes are numbered in order. A note that does not fit splits at a word boundary, and the rest continues in the footnote area of a new continuation page (`.webprint-footnote-continued`).
- The footnote area inherits `@page { @footnote { ... } }` styles.

**Multi-column, flex and grid**

- `column-count` / `column-gap` flow into fixed-height columns; text splits at a measured range boundary and continues on the next page or column.
- Flex rows that do not fit move whole items to the next page instead of overflowing the content box.
- Grid layouts split by computed row tracks into per-page grid clones, keeping rows within the content height.

**Running strings**

```css
.section { string-set: section attr(data-title); }
h2 { string-set: chapter content(text); }
@page { @top-left { content: string(chapter, first) " / " string(section, last); } }
```

- `string-set` supports strings, `attr(name)`, `content()`/`content(text)`, and comma-separated assignments.
- Policies: `first` (default), `start`, `last`, `first-except`.

**Limits**

- Page floats beyond footnotes and running elements beyond `string-set`/margin boxes are not covered.
- Arbitrary CSS grid fragmentation inside a single cell is not attempted; rows move as whole tracks.
- `leader()` fills the remaining margin-box width by repeating its token in a flex row.

## CSS module

```ts
import {
    parseStylesheet,
    parsePageRules,
    resolvePageBox,
    parseContent,
    evaluateContent,
} from "@pandaqi/pq-webprint/paginate/css";
```

The module also exports media helpers, page selector/preset helpers, `buildPrintGeometryCss`, `processStyleSheets`, scoping helpers, URL rewriting, content/string-set evaluation and parsers for custom tooling. The paginate entry also re-exports the CSS helpers.

## Reader

```ts
import { mountReader, defineReaderElement } from "@pandaqi/pq-webprint/reader";
```

### `mountReader(options)`

```ts
const reader = mountReader({
    target: "#story",
    source: "# Chapter One\n\nOnce upon a time...",
    format: "markdown",
    title: "My Story",
    author: "Pandaqi",
    theme: "auto",
    persistKey: "my-story",
});
```

| Option | Meaning |
| --- | --- |
| `target` | Element or selector that hosts the reader. |
| `source` | String, existing Element, URL, bytes/Blob, or `{ text }`, `{ markdown }`, `{ html }`, `{ epub }`, `{ pdf }` with optional title/author. |
| `format` | `"auto"`, `"text"`, `"markdown"` or `"html"`. |
| `mode` | `"scroll"` (default) or `"paged"` columns turned page by page. |
| `fontFamily`, `lineHeight`, `colors` | Typography overrides; colors are `{ text?, background?, accent?, muted? }`. |
| `title`, `author`, `cover` | Header text and optional cover image URL. |
| `theme` | `"auto"` (default), `"light"`, `"dark"` or `"sepia"`. |
| `fontSize` | Base reading size in pixels. |
| `controls` | Show header/footer controls. Default `true`. |
| `progress` | `"scroll"` (default), `"pages"`, `"both"` or `"none"`. |
| `persistKey` | Optional `localStorage` key for theme and active section. |
| `height` | CSS height for the reader host (default max-height `85vh`). |
| `onProgress`, `onSection` | Callbacks for progress changes and active section changes. |

Sources:

- Strings: `format: "auto"` detects Markdown or HTML; otherwise plain text becomes paragraphs with line breaks and indented code blocks.
- Elements: the element's sanitized inner HTML is used and a title is taken from its first `h1`/`h2`.
- URL strings: loaded with `fetch` and converted using the requested format (Markdown URLs infer Markdown).
- EPUB: bytes, `ArrayBuffer`, `Blob`, `{ epub }` or `.epub` URLs are unpacked; chapters, cover, title and author feed the reader, and `reader.kind` becomes `"epub"`.
- PDF: `Uint8Array`, `ArrayBuffer`, `Blob`, `{ pdf }` or `.pdf` URLs show an embedded PDF panel and link; `reader.kind` becomes `"pdf"`.
- Active content is sanitized: scripts, event handlers, unsafe URLs and dangerous styles are removed.

Behavior:

- Shadow DOM isolates reader styles from the host page.
- Headings (`h1`–`h3`) become sections with stable ids and TOC entries; if there are no headings the whole text is one "Start" section.
- Prev/next buttons, footer actions, TOC links and keyboard keys (`ArrowLeft`/`PageUp`, `ArrowRight`/`PageDown`/space, `Home`, `End`) move between sections.
- Paged mode lays content out in fixed columns; `next()`, `previous()` and keys turn pages, and the header shows `page/total`.
- Progress bar, section counter and read-time estimate update as you read.
- Persisted state restores the active section and theme when storage is available; blocked storage degrades silently.
- Print styles hide controls and expand the content.

Returns `{ root, host, shadow, kind, destroy(), setSource(source, format?), goTo(target), next(), previous(), getProgress(), setTheme(theme), getSections() }`.

- `goTo` accepts a section id (with or without `#`), a CSS selector inside the content, or a section index / progress fraction.
- `setSource` replaces content and rebuilds the TOC.
- `destroy()` removes the host and listeners.

### `<pq-reader>` element

```ts
defineReaderElement();
defineReaderElement("my-reader");
```

Attributes: `source`, `format`, `title`, `author`, `cover`, `theme`, `font-size`, `controls="false"`, `progress`, `persist-key`, `height`. When `source` is absent, the element's text content is used as the source.

## EPUB

```ts
import { buildReflowableEpub, buildFixedLayoutEpub } from "@pandaqi/pq-webprint/epub";
```

Both builders return `Promise<Uint8Array>` with a deterministic ZIP:

- `mimetype` is the first local entry, stored uncompressed as `application/epub+zip`.
- Includes `META-INF/container.xml`, `EPUB/package.opf`, `EPUB/nav.xhtml`, `EPUB/toc.ncx` and `EPUB/style.css`.
- OPF uses EPUB 3 metadata, a stable modification date, spine order and manifest entries.
- Fixed-layout OPF adds `rendition:layout` pre-paginated, viewport metadata and spread settings.

### `buildReflowableEpub(options)`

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

- Required: `title` (non-empty) and at least one chapter in `chapters`.
- Chapter fields: `title?`, plus one of `html`, `markdown`, `text` or `content`.
- HTML is sanitized; Markdown and text use the shared adapters. A default chapter heading is added unless the content already has an `h1`.
- Chapters become `EPUB/chapter-1.xhtml`, ... with heading ids (where present) linked in the nested nav.
- `coverImage` accepts PNG/JPEG bytes or `{ data, mediaType? }`; adds a cover page and `cover-image` manifest property.
- `metadata` adds extra `<meta>` entries; `language` defaults to `en`; `identifier` defaults to a stable UUID-like urn from the title.

### `buildFixedLayoutEpub(options)`

```ts
const bytes = await buildFixedLayoutEpub({
    title: "Picture Book",
    pageWidth: 800,
    pageHeight: 1200,
    pages: [
        { image: pageOnePng, alt: "Page one" },
        { html: "<p>Text page</p>", alt: "Page two", spread: "left" },
    ],
});
```

- Required: non-empty `title`, positive `pageWidth`/`pageHeight`, at least one page.
- Page fields: `image` (PNG/JPEG bytes or `{ data, mediaType? }`), or `html`, `markdown` or `text`; optional `alt` and `spread` (`"left"`, `"right"`, `"none"`).
- Image pages embed images under `EPUB/images/page-N.ext` and render a full-page image; HTML pages render sanitized content inside `.webprint-fixed-page`.
- Each page becomes `EPUB/page-N.xhtml` with a viewport meta tag matching the page size.
- `spread` on the book (`"auto"`, `"none"`, `"landscape"`, `"portrait"`, `"both"`) controls OPF spread metadata; page spread hints add `page-spread-left`/`page-spread-right` spine properties.

### `buildPagedEpub(source, options)`

- Turns `{ pages, width, height, stylesheet? }` from a `PagedDocument` into a fixed-layout EPUB; each page's outer HTML is wrapped in `.webprint-paged-output`.
- Keeps the pagination stylesheet plus fixed-page layout CSS; options accept `title`, `author`, `language`, `identifier`, `coverImage`, `metadata`, `spread`, `css` and `pageLabels`.

### Packaging helpers

- `containerXml()`, `packageOpf(options)`, `navXhtml(title, language, entries)`, `tocNcx(options)`, `xhtmlPage(options)`, `toXhtmlFragment(html)`.
- `defaultIdentifier(title)`, `detectImageMedia(bytes)` (PNG/JPEG only), `buildEpubZip` internals via shared ZIP helpers.

## Markup

```ts
import { sanitizeHtml, markdownToHtml, textToHtml, toSafeHtml, detectContentFormat, sanitizeUrl } from "@pandaqi/pq-webprint/markup";
```

- `sanitizeHtml(html)` keeps safe structural/formatting tags and attributes, strips dangerous tags (`script`, `style`, `iframe`, `object`, `form`, `svg`, `math`, ...), event handlers, `javascript:`/`vbscript:`/unsafe data URLs and unsafe CSS.
- `sanitizeUrl(raw, image?)` allows relative paths, `#fragment`, `http(s)`, and for links `mailto`/`tel`; images may use `data:image/png|jpeg|gif|webp;base64,...`.
- `escapeHtmlText` and `escapeHtmlAttribute` escape text/attributes without breaking existing entities in attributes.
- `textToHtml` turns blank-line blocks into paragraphs with `<br>` line breaks; indented blocks become `<pre><code>`.
- `markdownToHtml` supports headings, paragraphs, emphasis/strong/del, inline code, fenced code blocks, links, images, blockquotes, ordered/unordered nested lists, horizontal rules and footnotes. Raw HTML is escaped and link/image URLs are sanitized.
- `detectContentFormat`, `toSafeHtml(source, format)` handle strings or `{ text, markdown, html }` objects.

## PDF lane

```ts
import { PdfDocument, CanvasPdfBuilder, pdfPagePreset } from "@pandaqi/pq-webprint/pdf";
```

The PDF core is DOM-free and writes PDF 1.4 without runtime dependencies or bundled font files.

### `PdfDocument`

```ts
const doc = new PdfDocument({ title: "Handout", author: "Pandaqi" });
const page = doc.addPage({ preset: "a5", orientation: "portrait" });
page.circle(60, 60, 24);
page.fill();
page.drawText("Hello!", { x: 24, y: 110, font: "Helvetica-Bold", size: 18 });
const bytes = doc.toBytes();
const blob = doc.toBlob();
```

**Pages and units**

- `addPage({ width, height, unit?, preset?, orientation? })`; units: `pt` (default), `in`, `mm`, `px`.
- `pdfPagePreset(name, orientation)` returns `{ width, height, unit: "pt" }` from shared paper sizes (A3–A6, B4/B5, JIS-B4/B5, letter, legal, ledger).
- Page placement coordinates are top-left based in points; image/template placement defaults fill the page.
- `addImagePage(image, pageOptions)` adds a page and fills it with an image.

**Images, PNG and alpha**

- Images: JPEG passthrough (`/DCTDecode`), lossless RGB (`/FlateDecode` with PNG predictor), raw RGB, `DeviceRGB`/`DeviceGray`.
- `encodePng(rgba, width, height, { alpha?, background? })` writes PNG bytes.
- `decodePng(bytes)` and `readPngSize(bytes)` are pure JS decoders supporting PNG color types 0/2/3/4/6, bit depths 1/2/4/8/16, Adam7 interlace and tRNS keys/alpha.
- `addPng(pngBytes, { key?, alpha? })` decodes PNG bytes and embeds RGB plus `/SMask` when alpha is kept; `addPngAsync` falls back to browser decoding when needed.
- `addImage(encoded, { key? })` accepts `{ width, height, format, data, decodeParms?, colorSpace?, softMask? }`; images dedupe by `key` and unused images are omitted.
- `page.setAlpha(fill, stroke?)` creates `/ExtGState` entries and sets fill/stroke alpha for subsequent drawing; `save`/`restore` manage graphics state.

**Vector drawing**

- Paths: `moveTo`, `lineTo`, `curveTo`, `closePath`, `rect`, `roundedRect`, `circle`, `ellipse`.
- Paint: `fill`, `fillAndStroke`, `stroke`, `clip` (`"nonzero"` or `"evenodd"`).
- Styles: `setFillColor`, `setStrokeColor`, `setLineWidth`, `setLineCap`, `setLineJoin`, `setDash`.
- Colors accept hex strings (`#rgb`/`#rrggbb`), `[r, g, b]` arrays, or numeric channels; unknown strings fall back to black. Colors emit DeviceRGB operators.

**Text and fonts**

- `page.drawText(text, { x?, y?, font?, size?, color?, align?, lineHeight?, maxWidth? })` returns `{ width, height, lines, font }`.
- `doc.measureText(text, options)` measures width with the chosen font and size.
- Standard 14 fonts: Helvetica, Helvetica-Bold, Helvetica-Oblique, Helvetica-BoldOblique, Times-Roman/Bold/Italic/BoldItalic, Courier/... plus Symbol and ZapfDingbats, WinAnsi encoded with built-in width tables.
- `doc.addFont(ttfBytes, { name?, key? })` parses TrueType sfnt fonts (cmap format 4/12, head, hhea, maxp, hmtx, post, name, OS/2), embeds `/FontFile2` with zlib, maps glyph ids via Identity-H, writes `/W` widths, `/CIDToGIDMap /Identity` and a `/ToUnicode` CMap for text extraction. Fonts dedupe by `key`; CFF/OpenType fonts are rejected. Fonts are embedded whole (no subsetting).

**Templates, links, outlines and annotations**

- `doc.addTemplate(page)` returns a handle; `page.drawTemplate(handle, { x?, y?, width?, height?, fit?, opacity? })` draws it as a Form XObject scaled to the requested box (`fit`: `"fill"`, `"contain"`, `"cover"`).
- `page.addLinkAnnotation({ x, y, width, height, target })` accepts `{ pageIndex, y? }` internal destinations or `{ url }` URI actions.
- `doc.addOutline({ title, pageIndex, y?, level? })` builds a nested `/Outlines` tree; levels beyond the first nest under the previous item. Invalid page indexes throw when writing.

**Attachments and JavaScript**

- `doc.attachFile(fileName, data, { description?, mimeType?, created?, modified? })` embeds a Flate-compressed file stream with a Filespec and catalog `/Names /EmbeddedFiles` entry.
- `doc.addJavaScript(name, script, { autoRun? })` adds a catalog `/Names /JavaScript` action; `autoRun: true` sets `/OpenAction` to the last auto-run script.

**Forms**

```ts
page.addFormField({
    type: "text", name: "fullName", x: 20, y: 20, width: 160, height: 24,
    value: "Ada", required: true, maxLength: 80, tooltip: "Your name",
});
```

- Types: `"text"`, `"checkbox"`, `"choice"`, `"radio"`, `"button"`, `"signature"`.
- Options: `name`, `x`, `y`, `width`, `height`, `value`, `defaultValue`, `fontSize`, `multiline`, `readOnly`, `required`, `maxLength`, `options` (strings or `{ label, value }`), `editable`, `checked`, `exportValue`, `group`, `label`, `tooltip`.
- Radio fields share a field group when they share `group` (or `name`). Set `checked: true` on one radio field to select it, and use `exportValue` (or a string `value`) to name its on state (default `On`).
- Checkboxes use `checked: true` for the selected state. Checkbox and radio widgets get on-state and `/Off` appearance streams; unselected widgets use `/AS /Off`.
- The writer emits an `/AcroForm` catalog entry, field dictionaries, widget annotations, `/Annots` entries on pages, a shared Helvetica font and per-widget appearance streams. Complex text layout inside appearances is intentionally simple.

**Encryption and metadata**

- `new PdfDocument(metadata, { encryption })` or `doc.setEncryption(options)`; `setEncryption(undefined)` disables it.
- Options: `userPassword?`, `ownerPassword?`, `algorithm?: "rc4-40" | "rc4-128"` (default RC4-128), `permissions?: { print?, modify?, copy?, annotate?, fillForms?, accessibility?, assemble?, highQualityPrint? }` (all allowed unless set to `false`).
- Standard Security handler (V1/R2 and V2/R3): owner/user values, permissions, deterministic file id, RC4-encrypted strings and streams, encrypted Info, attachments, JavaScript, forms, font strings and link targets. Uses RC4 for compatibility; AES is not implemented.
- Metadata accepts ASCII or UTF-16BE strings with `/Producer (pq-webprint)` by default.

### `CanvasPdfBuilder`

```ts
const pdf = new CanvasPdfBuilder({
    preset: "a4",
    orientation: "portrait",
    unit: "pt",
    mode: "jpeg",
    quality: 0.88,
    lossless: false,
    compression: "MEDIUM",
    maxPages: 0,
    metadata: { title: "My Game" },
    encryption: { ownerPassword: "owner", userPassword: "user" },
});

await pdf.addCanvas(canvas, "alias");
await pdf.addImage(otherCanvas);
const bytes = await pdf.toBytes();
const blob = await pdf.toBlob();
await pdf.download("My Game");
```

- Supply `pageWidth`/`pageHeight` or `preset` (+ `orientation`); missing sizes throw.
- `addCanvas` / `addImage` accept canvas types, `HTMLImageElement`, `ImageBitmap`, `ImageData`, or `Blob`; calls queue in order and return Promises.
- Alias strings or object identity reuse the first encoded image.
- `mode`: `"jpeg"`, `"lossless"` or `"raw"`; `quality` overrides JPEG quality.
- `compression`: `"NONE"` raw, `"FAST"` JPEG 0.78, `"MEDIUM"` JPEG 0.88, `"SLOW"` JPEG 0.95; `lossless: true` forces Flate RGB.
- Transparent pixels flatten on white; `encryption` passes through to the underlying document.
- `pageCount`, `isFull`, `getPageSizeInPoints()` report state; `download(name)` adds `.pdf` unless present.

### Low-level helpers

- Canvas: `encodeCanvas`, `encodeCanvasToJpeg`, `flattenCanvasOnWhite`, `sourceToCanvas`.
- Pixels: `rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`.
- PNG: `encodePng`, `decodePng`, `readPngSize`.
- Fonts: `parseTrueTypeFont`, `measureTrueTypeText`, `buildToUnicodeCMap`, `trueTypeGlyphWidth`, `STANDARD_FONT_NAMES`, `measureStandardText`, `encodeWinAnsi`, `escapePdfLiteralString`.
- Bytes/compression: `deflateZlib`, `storedZlibBytes`, `encodeAscii`, `encodeUtf8`, `concatBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `UNIT_TO_POINTS`, `downloadBlob`.
- Misc: `resolveEncoding`.

## Book config

```ts
import { buildBook, loadPrintConfig, resolveBook, validatePrintConfig } from "@pandaqi/pq-webprint/config";
```

A `.printconfig` or `.webprintconfig` file is JSON (`formatVersion` must be `1` when present; `version` is an alias). It is shared with the Python `bookpipe` package in `python/`: keys are `id`, `metadata`, `source`, `content`, `style`, `features`, `strings`, `languages`, `locales`, `pdf`, `epub`, `reader`, `hooks`, `injections`, `cover`, `wrap`, `store`, `publish`, `include` and `extends`. `cover`, `wrap` and `store` may point to optional `.coverconfig`, `.wrapconfig` and `.storeconfig` sidecar files; relative asset refs inside a sidecar resolve from that sidecar. Legacy `outputs.pdf`/`outputs.epub`/`outputs.reader` blocks are merged under the top-level `pdf`/`epub`/`reader` keys (top-level wins).

```json
{
    "extends": "series.printconfig",
    "metadata": { "title": "Book Two", "author": "Pandaqi", "language": "en" },
    "content": { "chapters": [{ "file": "chapter-1.md" }] },
    "strings": { "tocTitle": "Contents of {{series}}" },
    "locales": { "nl": { "metadata": { "title": "Boek Twee" }, "content": { "chapters": [{ "id": "chapter-1", "file": "h1.nl.md" }] } } },
    "outputs": { "pdf": { "page": { "preset": "a5" } }, "epub": { "layout": "reflowable" }, "reader": { "mode": "paged" } }
}
```

- `include` merges shared fragments first, `extends` merges parents next, and the file's own keys override both. Objects merge deeply; arrays replace, except chapter arrays in a locale overlay merge by `id`, overlay by position when no id matches, and append extras. `hooks` values combine into one pipeline. Cycles throw.
- Chapter entries have `id?`, `file?`, `title?`, `numbered?`, `heading?`, `layout?`, `format?` and inline `markdown`, `html` or `text`; `content.frontMatter` and `content.backMatter` work the same way. `numbered: false` drops the number (the numbered counter skips it), `heading: false` omits the chapter heading and divider, and `layout: "centered"` centers the chapter on the PDF page (and as a block in EPUB). `pdf.titlePage.lines` and `epub.titlePage.lines` render centered template lines under the title page heading; a line is a string or `{ "text", "style" }` with style `plain`, `bold`, `italic` or `smallCaps`. `metadata.releaseDate` (`YYYY-MM-DD`) plans the release date, with optional `publish.kdp.releaseDate` and `publish.d2d.releaseDate` overrides; listings, PDF/EPUB metadata and copyright years use it instead of the build date. Wrap builds check text against safe areas and spine margins: KDP violations stop the build, D2D and generic targets warn; messages suggest lowering the font size or adding `autoSize`. Target fields include `safe`, `spineMargin`, `wrap`, `hinge` and `strict`. Text layers accept opt-in `autoSize: { sizes, maxWidth }` (or a `sizes` array) to choose the first stepped font size that fits the text width; without it the engine never changes font sizes. When `content` is empty, `source.chapters` or `source.parts` fill `content.chapters` (with `source.root` prepended); `source.adapter` defaults to `content` when content exists. Chapter entries can also be plain file path strings. `source.title`, `subtitle`, `author` and `blurb` fill missing metadata. Inherited source chapter paths stay relative to their rebased `source.root`.
- Shared `style` (`fontFamily`, `fontSize`, `lineHeight`, `paragraphSpacing`, `colors`, `css`, `cssFiles`) feeds PDF, EPUB and reader; output CSS stays separate (`pdf.css`/`pdf.cssFiles`/`pdf.inlineCss` become `outputs.pdf.cssFiles`/`inlineCss`, `epub.css`/`epub.cssFiles`/`epub.inlineCss` become `outputs.epub.cssFiles`/`css`). `features` toggles `cover`, `toc` and PDF `outline`; an explicit `pdf.toc`/`epub.toc` overrides `features.toc: false`, and both accept booleans or objects with `enabled`.
- `pdf.trim` fills `pdf.page` when it has no preset or size. `pdf.margins` in inches (`outer`, `inner`, `top`, `bottom`) becomes `page.margins` in points when no page margin is set. `languages[locale].title` and `subtitle` override the base values for that locale; `languages[locale].source` overlays `source` and `languages[locale].content` overlays content chapters; `locales[locale]` metadata wins over `languages[locale].title`; `languages[locale].store` fills missing `title`, `subtitle`, `author`, `description`, `keywords` and `publisher`. A missing `id` derives from `metadata.title`.
- `injections` is a list of `{ slot, file, format? }` snippets. Slots: `head`, `beforeFrontMatter`, `afterFrontMatter`, `beforeToc`, `afterToc`, `beforePart`, `afterPart`, `beforeChapter`, `afterChapter`, `afterBody`. Placeholders: `{{title}}`, `{{subtitle}}`, `{{author}}`, `{{language}}`, `{{chapter}}` (chapter title) and `{{part}}`. The TypeScript pipeline renders `beforeChapter`, `afterChapter`, `beforeFrontMatter`, `afterFrontMatter` and `afterBody`; Python renders every slot.
- Locale comes from `options.locale`, a file-name suffix such as `.nl.`, `metadata.language` or `metadata.languages[0]`, defaulting to `en`. The matching `locales[locale]` block is merged last and its chapter entries overlay by `id`. `{{field}}` templates resolve metadata fields and `strings` values; CSS also resolves `{{colors.accent}}`, `{{style.fontFamily}}`, `{{style.fontSize}}` and `{{style.lineHeight}}`.
- `hooks` accepts a hook object, a module path, an array of paths or `{ module }`. The TypeScript pipeline keeps `.js`/`.mjs`/`.cjs` refs; the Python pipeline picks the first non-JS ref (or `{ module }`), so one shared config can list both `hooks.js` and `hooks.py`. JS modules export `beforeBuild`, `transformChapter`, `afterPdfPage`, `beforeEpub` directly or via default export. `beforeBuild({ chapters, ...context })`, `transformChapter(chapter, context)`, `afterPdfPage({ doc, page, pageIndex, pageNumber, chapterTitle }, context)` and `beforeEpub(options, context)` match the builder lifecycle.
- `normalizePrintConfig(config, locale?)` maps the shared format to the internal shape and is idempotent; `loadPrintConfig`, `resolveBook` and `validatePrintConfig` run it. `loadPrintConfig(source, { locale, baseUrl, sourceName, loadText })` accepts a path, JSON string or object and returns a locale-applied normalized config with resolved strings. `parsePrintConfig` and `stringifyPrintConfig` support tooling and the editor. Fixed-layout EPUB, the editor, the reader and browser previews are TypeScript-only; store fill and form submission are Python-only (see `python/README.md`). Python also accepts `store.descriptionBlurb` and `{ "template", "format", "values" }` store descriptions, defaults `pdf.rectoStarts` to every chapter (`chapter:first` limits it to first chapters), and updates existing Draft2Digital drafts in place with `--force`. Covers and wraparounds build in both pipelines from the same design config; see `docs/guide/covers.md`.
- `resolveBook({ config, locale, files, loadText, loadBytes, hooks, loadHooksModule })` returns chapters, metadata, cover, shared CSS (`styleCss`), output CSS (`pdfCss`, `epubCss`) and composed hooks; `buildPdfBook`, `buildEpubBook` and `buildReaderOutput` build one output; `buildBook({ config, ..., outputs })` accepts a config path/URL, JSON string or object, builds `"all"` or a chosen list and returns `{ config, locale, metadata, chapters, coverImage, coverPreview, pdf?, epub?, reader? }`. Shared style values project into PDF, EPUB CSS and reader options.
- `files` maps names to strings, `Uint8Array` or `Blob`; relative chapter, CSS, cover and hook references are rewritten against the config's URL before resolution.
- `@pandaqi/pq-webprint/config/node` exports `loadPrintConfigFromFiles(source, { baseDir, locale, baseUrl, loadText })` and `buildBookFromFiles(source, options)` with filesystem readers, optional `fetch` for `http(s)` URLs and dynamic `import()` for hook modules. The package `bin` `pq-webprint` (`dist/config/cli.js`) runs `validate`, `plan [--json]`, `build [--out DIR] [--lang CODE] [--format pdf,epub,reader]` and `cover <config> [--out DIR] [--pages N] [--edition NAME] [--platform NAME] [--paper NAME] [--lossless] [--web-size N] [--json]`. `build` writes `<slug>.pdf`, `<slug>.epub` and `<slug>.reader.json`; `cover` writes the front cover and wraparound files for the selected editions and platforms. The default `--out` is `deliverables` next to the config; fronts are `cover.jpg` and `cover.webp`, wraps are PDFs, and PNG/PDF source files require `--lossless`. A `cover` object can hold a full design (`front`, `back`, `spine` panels with layers, template tokens `{{path|filter}}`, fonts, assets and `targets`); `cover.editions` and `cover.platforms` accept any names, and a target table defines new platforms or editions with optional `fileName`/`fileKey` overrides. The same design is used by the Python `bookpipe` renderer. `pdf.fonts`/`epub.fonts` configure plain-theme fonts, and duplicate Markdown frontmatter/heading chapter titles render once. Centered single-line cover text uses the font's cap height for optical centering in both engines. Shared conformance fixtures live in `fixtures/` and run in both suites: `python/tests/test_unified_config.py`, `tests/shared/printconfig-compat.test.ts` and the cover parity fixture in `tests/shared/cover-parity.test.ts` (normalized front and wrap SVGs plus wrap PDF page boxes).

## Editor

```ts
import { mountEditor } from "@pandaqi/pq-webprint/editor";
const editor = mountEditor({ target: "#editor", files: { "book.printconfig": configText, "chapter-1.md": "# One\n\nText." }, format: "pdf" });
```

- Options: `target`, `config`, `configName`, `files` (map, `File[]` or `FileList`), `locale`, `format` (`"pdf"`, `"epub"`, `"reader"`, `"cover"` or `"wrap"`), `autoBuild`, `buildDelay`, `onBuild`, `onError`.
- Upload or drop files, pick the active `.printconfig`, edit grouped settings in the schema form or raw JSON, write browser hook code, and switch PDF/EPUB/Reader/Cover/Wrap tabs. Cover and Wrap tabs draw the cover design scenes as SVG previews; Wrap builds every configured target pair and downloads one PDF per wrap using the configured file names. The wrap uses `cover.pages` or the generated PDF page count. Format-specific groups hide or show per tab, and the PDF/EPUB download button hides on Reader.
- Configs without chapters derive chapters from uploaded Markdown/HTML/text files in name order; a `cover.*` image fills a missing cover. Missing titles default to `Untitled book`.
- Returns `{ root, host, shadow, getFormat(), setFormat(format), getConfig(), setConfig(config, configName?), setFiles(files), getFiles(), getResult(), build(format?), download(format?), destroy() }`.
- The editor is only in `/editor` and `dist/pq-webprint.editor.global.js` (which exposes `PQ_WEBPRINT` and `PQ_WEBPRINT_EDITOR`). The main entry, `/config` and `dist/pq-webprint.global.js` do not include editor code.

## Tests and benchmarks

- `bun run test` — unit tests for CSS rules, shared helpers, PDF writer/encoders/forms/encryption/fonts, markup, reader packaging, EPUB, the book config pipeline and the shared TS/Python cover parity fixture.
- `bun run test:browser` — Chrome checks for pagination, footnotes, bleed/marks, multi-column/flex/grid, reader (including EPUB/PDF/paged), leader fill, paged-to-EPUB export, editor previews and multi-file downloads (including Cover/Wrap previews and wrap PDFs), printing and PDF output.
- `bun run benchmark` — real browser comparison against Paged.js and jsPDF; see [benchmarks](https://github.com/Pandaqi/pq-webprint/blob/main/docs/benchmarks.md).
