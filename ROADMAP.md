# Roadmap

## Direction

- Keep one package with two independent lanes and a small shared core.
- Put pagination features in the paginate lane; keep `/pdf` free of DOM dependencies.
- Reuse shared primitives rather than the other lane.
- Planned features have RED tests now in `tests/planned/`. Turn them green as each feature lands.
- See [docs/architecture.md](docs/architecture.md) for the one-vs-two framework decision and where these milestones fit.

## PDF milestone: a small general-purpose writer

Today `/pdf` covers full-page canvas/image documents. The next milestone adds general PDF writing without bundled fonts or runtime dependencies.

### Vector drawing

- Add chainable methods to `PdfPage`: `moveTo`, `lineTo`, `curveTo`, `closePath`, `rect`, `roundedRect`, `circle`, `ellipse`, `fill`, `stroke`.
- Add styles: `setFillColor`, `setStrokeColor`, `setLineWidth`, `setLineCap`, `setLineJoin`, `setDash`.
- Emit standard PDF path operators into page content streams.
- Build paths as small serializable commands so unit tests do not need a DOM.
- Acceptance: `tests/planned/pdf-planned.test.ts` vector test passes; unit tests check generated operators and numeric formatting.

### Text with standard 14 fonts

- Add `PdfPage.drawText(text, options)` and `PdfDocument.measureText(text, options)`.
- Support Helvetica, Times and Courier families with regular/bold/italic/bold-italic, WinAnsi encoding, and no embedded font files.
- Options: `x`, `y`, `font`, `size`, `color`, `align`, `lineHeight`, `maxWidth`.
- Add width tables for wrapping, alignment and simple text boxes.
- Keep custom TrueType embedding as a later item.
- Acceptance: planned text test passes; unit tests cover standard 14 font names, escaping, wrapping and width measurement.

### Transparency and direct PNG embedding

- Add `PdfPage.setAlpha(alpha)` backed by graphics-state dictionaries (`/CA`, `/ca`); save/restore state around alpha changes.
- Add `encodePng(rgba, width, height, options?)` and `PdfDocument.addPng(pngBytes, options?)`.
- Embed non-interlaced 8-bit RGB/RGBA PNGs by reading IHDR/IDAT chunks, reusing Flate and PNG predictors, and using `/SMask` for alpha.
- Fall back to browser canvas decoding for interlaced or unusual PNGs.
- Transparency and PNG embedding share the alpha/soft-mask path; reuse `encodeRgbLossless` and `buildPrintGeometry`-style pure helpers where possible.
- Acceptance: planned transparency/PNG/preset test passes; tests verify `/ExtGState`, `/SMask`, PNG Chunk parsing and output bytes in two PDF readers.

### Page presets, templates, outlines and links

- Export `pdfPagePreset(name, orientation?)` returning a points size from shared paper data (A4, Letter, etc.).
- Add reusable templates: `PdfDocument.addTemplate(page)` and `PdfPage.drawTemplate(handle, options)`.
- Add document outlines/bookmarks: `PdfDocument.addOutline({ title, pageIndex, y? })`.
- Add links: `PdfPage.addLinkAnnotation({ x, y, width, height, target })` for internal page targets or URLs.
- Acceptance: planned preset/outline/link tests pass; tests validate catalog `/Outlines`, annotation dictionaries and destination pages.

## Pagination extras

### Page selectors and print marks

- `:nth()` page selectors: parse `:nth(2)` and `:nth(2n+1)` in `parsePageSelectors` and match them against `pageNumber` in `selectorMatches`.
- `@page` bleed/marks: expose `bleed` as px on `ResolvedPageBox` and `marks` as lowercase tokens (`["crop", "cross"]`, `[]` for `none`).
- Later render crop/cross marks and bleed area in page geometry/print CSS.
- Acceptance: planned `:nth()` and bleed/marks tests pass.

### Cross-references, leaders and custom counters

- Extend `parseContent` with `{ type: "target-counter", ... }` and `{ type: "leader", ... }` parts.
- Resolve `target-counter()` after pagination using an element-id to page-number map.
- Resolve `leader()` by repeating its fill string to the available margin-box width.
- Collect `counter-reset` and `counter-increment` declarations, track them per page and pass them through `ContentEnv.counters`.
- Let `evaluateContent("counter(chapter)")` read `env.counters.chapter`, keeping `page` and `pages` as built-ins.
- Acceptance: planned target-counter/leader and custom-counter tests pass.

### `@import` resolution

- Make `loadStyleSheets` fetch and inline `@import` rules recursively with cycle protection and the existing fetch cache.
- Wrap media-qualified imports and keep relative URL rewriting working per sheet URL.
- Remove `@import` from resolved CSS before processing.
- Acceptance: planned data-URL `@import` test passes and keeps `.keep` alongside `.imported`.

### Footnotes

- Collect `float: footnote` into `ProcessedStyleSheets.footnoteRules` as `{ selector, order }[]`.
- Parse `@page { @footnote { ... } }` into `PageRule.footnoteArea` declarations.
- Render `.webprint-footnote-area`, `.webprint-footnote-call` and `.webprint-footnote` elements.
- Keep footnote bodies out of normal flow, split across pages when the footnote area is full, and number calls in order.
- Acceptance: planned footnote unit test passes and planned browser footnotes check passes.

### Layout expansion

- Multi-column flow: honor `column-count`/`column-gap` while paginating so column content never overflows the page content height and text is preserved exactly.
- Flex/grid rows: split rows across pages when allowed instead of overflowing; keep rows unbreakable only when `break-inside: avoid` applies.
- Planned browser checks in `tests/planned/browser.mjs` cover footnote markers/area, multi-column height and text conservation, and flex row splitting (RED now with `bun run test:planned:browser`).
- Acceptance: planned browser checks turn green; existing browser checks stay green.

## Reader mode: a small readable-story widget

Goal: a zero-dependency, responsive reader that turns plain text, Markdown, or an existing HTML page/element into a comfortable whole-story reading experience. It belongs to the paginate side (DOM/CSS), not the PDF lane.

### Package entry

- Add subpath `@pandaqi/pq-webprint/reader` exporting `mountReader(options)`.
- Planned test: `tests/planned/reader-epub.test.ts` imports the subpath and checks `mountReader` is a function (RED now).

### API sketch

`mountReader(options)`:

- `target`: element or selector that hosts the reader.
- `source`: string, existing element, URL/page HTML, or `{ text }`, `{ markdown }`, `{ html }`.
- `format`: `"auto" | "text" | "markdown" | "html"`.
- `title`, `author`, optional cover image.
- `theme`: `"auto" | "light" | "dark" | "sepia"`.
- `fontSize`, `controls`, `progress`: `"scroll" | "pages" | "both" | "none"`.
- `persistKey` for optional saved progress; `onProgress`, `onSection`.

Returns `{ root, destroy(), setSource(), goTo(), next(), previous(), getProgress(), setTheme() }`.

### Milestones

1. **Source adapters**
   - Plain text: split into paragraphs, preserve line breaks in code/preformatted blocks.
   - Markdown: headings, paragraphs, lists, blockquotes, code blocks, links, images, emphasis, footnotes if present.
   - HTML/page: accept an element or HTML string, extract a title, normalize sections at headings, sanitize active content (scripts, event handlers, `javascript:` URLs).
   - Keep sanitization in the paginate/css layer so print and reader share one safe HTML normalizer.

2. **Structure and controls**
   - Auto table of contents from headings with stable anchors.
   - Prev/next section buttons, keyboard navigation (`ArrowLeft`/`ArrowRight`, `Home`/`End`), read-time estimate.
   - Scroll or paged progress bar, active section tracking with `IntersectionObserver`, optional `localStorage` persistence that degrades safely.
   - Events for progress/section changes.

3. **Reading UI**
   - Semantic accessible markup with one `<main>` and visible focus states.
   - Responsive typography with `clamp()`, comfortable line length (~65ch), system fonts by default.
   - Light, dark, sepia and system themes via CSS variables; honor `prefers-reduced-motion`.
   - Scoped styles or shadow DOM so host pages stay unaffected; print stylesheet for clean `print()`.
   - No runtime dependencies or framework.

4. **Mount and integration**
   - `mountReader` for script tags and bundlers; optional `<pq-reader>` custom element later.
   - Use on existing rulebook/story pages by passing an existing article element.
   - Reuse reader normalization for reflowable EPUB chapters and paginated print output.
   - Acceptance: unit tests for text/Markdown/HTML normalization and sanitization; browser tests for mount/destroy, themes, progress, keyboard navigation, mobile and desktop widths; bundle stays small in a reader-only bundle.

## EPUB export for both lanes

Goal: one EPUB module that packages content from either lane, without adding a third rendering framework.

### Package entry and shared packaging

- Add subpath `@pandaqi/pq-webprint/epub` exporting `buildReflowableEpub` and `buildFixedLayoutEpub`.
- Planned test: `tests/planned/reader-epub.test.ts` checks both exports (RED now).
- Add shared layer-0 packaging primitives: `src/shared/zip.ts` (CRC32, store and optional deflate, deterministic timestamps) and `src/shared/xml.ts` (escaping/attributes).
- EPUB container rules: uncompressed `mimetype` first, `META-INF/container.xml`, content OPF, EPUB 3 `nav.xhtml`, and `toc.ncx` compatibility.
- Validate with an independent unzip/XML reader in tests.

### Reflowable EPUB (paginate/reader side)

`buildReflowableEpub({ title, author?, language?, identifier?, chapters, css?, coverImage?, metadata? })`

- Chapters accept sanitized HTML or Markdown, reusing reader source adapters.
- Build one XHTML document per chapter, OPF metadata and spine, nav TOC, optional CSS, cover and local images.
- Escape XML, make content self-contained, and keep reading order and heading anchors.
- Acceptance: tests unzip the archive, check `mimetype` is first/stored, validate OPF spine/nav, and assert chapter text and sanitized markup.

### Fixed-layout EPUB (both lanes)

`buildFixedLayoutEpub({ title, author?, language?, identifier?, pageWidth, pageHeight, pages, css?, metadata? })`

- Paginate lane source: accept a `PagedDocument` or `.webprint-page` DOM pages; serialize each page to XHTML with page viewport metadata, scoped CSS, fonts/images, margin boxes and spread hints (`page-spread-left`/`page-spread-right`).
- PDF/canvas lane source: accept canvas/image pages or an encoded page list; render one image/SVG XHTML page per canvas using existing JPEG/PNG encoders and shared bytes.
- OPF sets `rendition:layout pre-paginated`, viewport dimensions, spine order and `rendition:spread`.
- Share ZIP/XML helpers and metadata naming with the PDF lane where practical; move pure image encoding helpers to shared only when both lanes need them.
- Acceptance: tests build fixed-layout EPUB from both a paged HTML fixture and canvas pages, unzip and check viewport meta, page count/spine order, embedded images and shared structure.

### Testing and docs

- Planned tests turn green first; add unit tests for zip/XML and EPUB structure.
- Add browser checks that unzip and parse the generated EPUB (independent parser, not only our own writer).
- Document both builders in `DOCS.md` and the VitePress guide when implemented.
