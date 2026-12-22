# Roadmap and status

## Direction

- Keep one package with two independent lanes (`/paginate` and `/pdf`), a small shared core, and small reader/EPUB helpers plus the optional book config and editor on top.
- Keep `/pdf` free of DOM dependencies; pagination, reader and EPUB stay on the DOM/packaging side.
- Reuse shared primitives rather than the other lane; `src/markup` holds the DOM-free sanitizer and text converters shared by reader and EPUB.
- No runtime dependencies. Keep sibling usage (`pq-rulebook`, `pq-game-material`) on simple `printPaged` / `CanvasPdfBuilder` calls.
- See [architecture](https://github.com/Pandaqi/pq-webprint/blob/main/docs/architecture.md) for the one-package layout and layer map.

## Shipped

### PDF writer

- Vector drawing: `moveTo`, `lineTo`, `curveTo`, `closePath`, `rect`, `roundedRect`, `circle`, `ellipse`, `fill`, `fillAndStroke`, `stroke`, `clip`, `save`, `restore` and style setters for fill/stroke colors, line width, cap, join and dash.
- Text: `drawText` and `measureText` with the standard 14 Helvetica/Times/Courier fonts, WinAnsi encoding, wrapping, alignment and line height.
- Custom fonts: `addFont` embeds TrueType fonts with cmap parsing (format 4/12), widths, CIDFontType2, Identity-H ToUnicode maps and `/FontFile2`.
- Transparency and images: `setAlpha` graphics states, PNG encode/decode (all standard color types, bit depths, Adam7 and tRNS keys), `addPng` with `/SMask`, JPEG passthrough and lossless RGB.
- Page presets: `pdfPagePreset(name, orientation)` and preset/orientation options on pages and `CanvasPdfBuilder`.
- Reusable templates: `addTemplate(page)` and `drawTemplate(handle, placement)` with Form XObjects, fit modes and opacity.
- Navigation: links (page or URL targets), nested outlines/bookmarks, page annotation lists.
- Packaging: file attachments (`attachFile`), document JavaScript (`addJavaScript`, optional auto-run), Info metadata.
- Forms: `addFormField` for text, multiline text, checkbox, choice, radio groups, push buttons and signature fields with field dictionaries, widget annotations and appearance streams.
- Security: RC4-40 and RC4-128 Standard Security encryption with user/owner passwords, permission flags and encrypted strings/streams, including attachments, JavaScript, forms and font dictionaries.
- `CanvasPdfBuilder`: optional `preset`/`orientation` and `encryption` options alongside the existing `pageWidth`/`pageHeight` API.

### SVG and documents

- `/svg`: own SVG parser, anti-aliased rasterizer and vector PDF backend, with a list of anything it cannot draw and a strict mode.
- `/pdf/layout`: headings, paragraphs, tables, key-value lists and images flowed over pages.
- Own deflate for small PNG and PDF files, baseline and progressive JPEG decoding, TrueType and CFF outlines, pair kerning and TrueType subsetting.

### Paginate

- Page selectors: `:first`, `:left`, `:right`, `:blank` and `:nth()` with numbers, `odd`/`even`, `An+B` and negative formulas.
- Print page geometry: `bleed` and `marks` (`crop`, `cross`) parsed and rendered as bleed area plus crop/cross mark elements; print geometry CSS includes bleed.
- Content: `target-counter()` resolved after pagination via an id-to-page lookup, width-aware `leader()` fill in margin boxes, custom `counter()` values through `ContentEnv.counters`.
- CSS loading: recursive `@import` inlining with data URLs, media wrappers, cycle protection and the style cache.
- Footnotes: `float: footnote` extraction, numbered call markers, per-page `.webprint-footnote-area`, queued/split notes across pages, `@page { @footnote { ... } }`.
- Layout: multi-column flow with column splitting, flex row deferral, grid row chunking across pages.
- Existing behavior stays intact: breaks, tables, lists, margin boxes, running strings, isolation and printing.

### Reader

- `@pandaqi/pq-webprint/reader` exports `mountReader` and `defineReaderElement`.
- Sources: plain text, Markdown, HTML strings, elements and URLs, EPUB bytes/Blob/URLs and PDF bytes/Blob/URLs, plus `{ text }`, `{ markdown }`, `{ html }`, `{ epub }`, `{ pdf }` objects with optional title/author; `kind` reports `text`, `epub` or `pdf`.
- Shadow DOM UI with themes (`auto`, `light`, `dark`, `sepia`), font size, controls, progress modes, cover, read-time estimate, section TOC, prev/next buttons and keyboard navigation.
- Paged mode (`mode: "paged"`) with fixed-height columns, page-by-page `next()`/`previous()`/key navigation and `page/total` readout; EPUB preview embeds PDFs in an embedded panel with an open link.
- `goTo`, `next`, `previous`, `getProgress`, `setTheme`, `setSource`, `getSections`, `destroy`, plus `onProgress`/`onSection` callbacks.
- Optional `localStorage` persistence for theme and active section, degrading safely when storage is blocked.
- `<pq-reader>` custom element with attributes for source, format, title, author, cover, theme, font-size, controls, progress, persist-key and height.

### EPUB

- `@pandaqi/pq-webprint/epub` exports `buildReflowableEpub`, `buildFixedLayoutEpub` and packaging helpers.
- Deterministic ZIP archives with uncompressed `mimetype` first, `META-INF/container.xml`, `EPUB/package.opf`, `EPUB/nav.xhtml`, `EPUB/toc.ncx`, CSS, cover and XHTML chapters/pages.
- Reflowable chapters accept HTML, Markdown, text or auto content; sanitized; heading anchors with ids become nested nav entries.
- Fixed layout accepts PNG/JPEG page images or HTML/Markdown/text pages, viewport metadata, `rendition:layout pre-paginated`, spread hints and page spread properties.
- `buildPagedEpub(source, options)` converts `PagedDocument` pages directly into fixed-layout EPUB pages with cloned margin boxes and styles;
- Tests unzip archives and parse XHTML independently (including DOMParser in Chrome).

### Book config and editor

- One repository and one `.printconfig` format for the TypeScript package and the Python `bookpipe` package in `python/`: shared schema in `python/bookpipe/config/schema.json`, shared conformance fixtures in `fixtures/`, `formatVersion`/`version`, top-level `pdf`/`epub`/`reader` blocks with legacy `outputs.*` aliases, `source` content adapters, `languages` overlays, `injections` snippets and cross-runtime `hooks` selection.
- Node CLI `pq-webprint` (`validate`, `plan [--json]`, `build [--out DIR] [--lang CODE] [--format pdf,epub,reader]`) and CI workflow for both suites; the release workflow also publishes `bookpipe` to PyPI when a `PYPI_TOKEN` secret exists.
- Python `bookpipe` puts every chapter on a right-hand page by default (`chapter:first` narrows this), builds store descriptions from templates with a per-book `descriptionBlurb`, updates existing Draft2Digital drafts in place with `--force`, and fills KDP/Kindle children's category paths, reading age and print/hardcover pricing.
- Chapter controls: per-chapter `numbered`, `heading` and `layout: "centered"` (PDF page-centered content and EPUB centered blocks), plus `titlePage.lines` template lines for PDF and EPUB title pages.
- `.printconfig`/`.webprintconfig` JSON format: metadata, chapters (files or inline), shared style/features, per-format `outputs`, `strings`, `locales`, `include`/`extends` inheritance with deep merge, locale chapter overlays, template interpolation and cycle errors.
- JS hook modules (`beforeBuild`, `transformChapter`, `afterPdfPage`, `beforeEpub`) loaded in the browser or dynamically in Node; Node entry `@pandaqi/pq-webprint/config/node` loads configs, chapters, CSS, images and hooks from disk.
- `buildBook` exports PDF, EPUB and reader output from one config; `outputs` selects formats. Token-based PDF flow renderer supports covers, TOC with leaders/links, outlines, header/footer, images and inline formatting.
- Optional `@pandaqi/pq-webprint/editor`: shadow-DOM UI with file upload/drop, active config selector, schema form, raw JSON, browser hooks, live PDF/EPUB/Reader previews, format-specific setting visibility and PDF/EPUB download; excluded from the main entry and main global bundle.
- Separate IIFE bundles: `pq-webprint.global.js` (without editor) and `pq-webprint.editor.global.js` (with editor, exposes `PQ_WEBPRINT` and `PQ_WEBPRINT_EDITOR`).

### Covers and wraparounds

- One declarative cover design works in TypeScript, its CLI, the browser editor and Python `bookpipe`: `front`, `back` and `spine` panels with layers, template tokens, fonts, assets, raw HTML escapes and `targets` for spine and bleed measurements. `cover.platforms` and `cover.editions` are config lists; built-in targets cover KDP paperback/hardcover and D2D paperback, and new platforms or editions are added through target overrides with optional `fileName`/`fileKey` overrides. Python `spec.py` and TS `geometry.ts` share the same rules.
- Optional `.coverconfig`, `.wrapconfig` and `.storeconfig` sidecars load beside a normal `.printconfig`, with relative asset paths resolved from the sidecar.
- TS CLI `pq-webprint cover <config>` and editor Cover/Wrap tabs preview and export config-driven fronts and wraparound PDFs; Wrap downloads every configured target PDF. Default outputs stay next to the book config (`deliverables/<id>/<lang>/` in Python, `--out deliverables` in TS), with JPG/WebP fronts and wrap PDFs only unless `lossless` is requested.
- `pdf.fonts` and `epub.fonts` configure plain-theme fonts (PDF embeds and uses them, EPUB optionally embeds them).
- Chapter Markdown frontmatter is stripped from output, exposed as `params`, and can render metadata lines through `content.chapterMeta`. A chapter title in frontmatter and/or a leading Markdown heading is recognized once; duplicate leading headings are removed automatically.
- A shared cover parity fixture (`fixtures/cover/parity.printconfig`, `tests/shared/cover-parity.test.ts`) compiles the same config in TypeScript and Python and compares normalized front/wrap SVGs, geometry and wrap PDF page boxes.
- Text layers support opt-in stepped `autoSize: { sizes, maxWidth }` fitting in both cover engines. Wrap safe-area checks flag overflow against panel safe areas and spine margins; KDP stops strict builds, D2D and generic targets warn, and messages suggest reducing size or adding `autoSize`.

### Markup helpers

- `@pandaqi/pq-webprint/markup` exports `sanitizeHtml`, `sanitizeUrl`, `escapeHtmlText`, `escapeHtmlAttribute`, `textToHtml`, `markdownToHtml`, `detectContentFormat` and `toSafeHtml`.
- Markdown supports headings, paragraphs, emphasis, code spans/blocks, links, images, blockquotes, nested lists, horizontal rules and footnotes, escaping raw HTML and unsafe URLs.

## Possible next steps

- SVG: patterns, markers, `textPath`, right-to-left and complex scripts, vector soft masks.
- Subsetting and embedding for CFF fonts in document text.
- AES encryption in addition to RC4 for newer PDF security expectations.
- Optional PDF outline/bookmark editing from the editor and multi-locale preview switching in the UI.
