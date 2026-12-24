# API reference

This page lists the public entry points and main exports. Each guide page has full options, examples and behavior details.

## Entry points

| Import | Main exports |
| --- | --- |
| `@pandaqi/pq-webprint` | All PDF and paginate exports, including `pagedToPdf` |
| `@pandaqi/pq-webprint/paginate` | `paginate`, `printPaged`, `collectStyles`, `loadStyleSheets`, CSS and flow helpers |
| `@pandaqi/pq-webprint/paginate/css` | CSS parser, media helpers, scoping helpers |
| `@pandaqi/pq-webprint/pdf` | `PdfDocument`, `CanvasPdfBuilder`, fonts, encoders, compression, PDF features |
| `@pandaqi/pq-webprint/pdf/layout` | `renderDocument` and document block types |
| `@pandaqi/pq-webprint/reader` | `mountReader`, `defineReaderElement`, `parseEpub` |
| `@pandaqi/pq-webprint/epub` | `buildReflowableEpub`, `buildFixedLayoutEpub`, `buildPagedEpub`, packaging helpers |
| `@pandaqi/pq-webprint/svg` | `svgToPng`, `svgToPdf`, `inspectSvg`, `readSvgSize`, `drawSvg` |
| `@pandaqi/pq-webprint/markup` | `sanitizeHtml`, `toSafeHtml`, `textToHtml`, `markdownToHtml`, `detectContentFormat` |
| `@pandaqi/pq-webprint/config` | `loadPrintConfig`, `buildBook`, `buildPdfBook`, `buildEpubBook`, `buildReaderOutput`, `resolveBook`, validation and normalization |
| `@pandaqi/pq-webprint/config/node` | `loadPrintConfigFromFiles`, `buildBookFromFiles` |
| `@pandaqi/pq-webprint/cover` | `buildCoverFiles`, `buildCoverFront`, `buildCoverWraps`, `compileFrontScene`, `compileWrapScene`, `coverEditions`, `coverPlatforms`, `parseTrim`, `trimOf`, `wrapDetails`, `renderTemplate`, `buildCoverContext`, `createBrowserCoverRenderer`, `browserCoverRenderer`, `svgToDataUrl` |
| `@pandaqi/pq-webprint/cover/node` | `createChromeCoverRenderer`, `findChrome` |
| `@pandaqi/pq-webprint/editor` | `mountEditor`, `EDITOR_FIELDS`, `EDITOR_GROUPS`, `evaluateHooksSource` |
| `@pandaqi/pq-webprint/global` | The full non-editor API without touching `globalThis` |

## Config API

```ts
import {
    loadPrintConfig,
    buildBook,
    buildPdfBook,
    buildEpubBook,
    buildReaderOutput,
    resolveBook,
    validatePrintConfig,
    normalizePrintConfig,
    parsePrintConfig,
    stringifyPrintConfig,
} from "@pandaqi/pq-webprint/config"
```

- `loadPrintConfig(source, { locale, baseUrl, sourceName, loadText })` loads a URL, JSON string or config object. It resolves includes and parents, normalizes the shared format and applies the locale.
- `buildBook({ config, locale, files, loadText, loadBytes, hooks, loadHooksModule, outputs })` resolves the book and builds outputs.
  - `config` is a URL, JSON string or config object.
  - `files` maps names to strings, `Uint8Array` or `Blob`.
  - `outputs` is `"all"` or an array of `"pdf"`, `"epub"` and `"reader"`.
- `buildPdfBook(book)`, `buildEpubBook(book)` and `buildReaderOutput(book)` build one output from a resolved book.
- `validatePrintConfig(config)` normalizes a copy, then checks metadata, chapters, PDF page preset and EPUB layout.
- `normalizePrintConfig(config, locale?)` returns the normalized config.
- `parsePrintConfig(text)` and `stringifyPrintConfig(config)` handle JSON text.
- `resolveBook(config, options)` resolves chapters, cover, CSS and hooks into one `ResolvedBook`.

More config exports:

- Merge and locale helpers: `mergePrintConfigs`, `mergeObjects`, `applyLocale`, `cloneValue`, `inferLocaleFromName`, `interpolateTemplate`, `resolveBookMetadata`, `resolveStrings`.
- Chapter markup helpers: `parseChapterBlocks`, `parseInlineRuns`, `parseDataUrl`.

### Node config API

```ts
import { loadPrintConfigFromFiles, buildBookFromFiles } from "@pandaqi/pq-webprint/config/node"

const config = await loadPrintConfigFromFiles("moon.printconfig", {
    baseDir: "books",
    locale: "nl",
})
const result = await buildBookFromFiles("moon.printconfig", {
    baseDir: "books",
    outputs: ["pdf", "epub"],
})
```

Local paths resolve relative to `baseDir`. `https://` references use `fetch`. Dynamic hook modules load from local `.js`, `.mjs` or `.cjs` files.

## Paginate API

```ts
import { paginate, printPaged, collectStyles } from "@pandaqi/pq-webprint/paginate"
```

### `paginate(options)`

Turns HTML into fixed-size `.webprint-page` elements.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `content` | `Element \| DocumentFragment \| string` | required | What to paginate. |
| `css` | `StyleSource \| StyleSource[]` | all page stylesheets | CSS strings or `{ css, url, media, baseUrl }` objects. |
| `mount` | `HTMLElement \| string` | `document.body` | Where `.webprint-output` is inserted. |
| `className` | `string` | | Extra class on `.webprint-output`. |
| `isolate` | `"none" \| "print" \| "screen" \| "both"` | `"print"` | Hides other content while keeping the output and its mount ancestors visible. |
| `waitForAssets` | `boolean` | `true` | Wait for fonts and images before measuring. |
| `imageTimeout`, `fontTimeout` | `number` | `10000`, `2000` | Wait caps in milliseconds. |

Returns `{ root, pages, pageCount, width, height, stylesheet, destroy() }`. Width and height include bleed when a page uses bleed.

### `printPaged(options)`

Accepts the same options plus:

- `autoPrint` (default `true`)
- `cleanupAfterPrint` (default `true`)
- `onReady(job)` before printing
- `onAfterPrint()` after cleanup

### `pagedToPdf(job, options?)`

Renders a `PagedDocument` from `paginate` to an image-based PDF and returns a `Blob`. Exported from the root entry and the global bundle.

- `job`: the object returned by `paginate(options)`.
- `scale` (default `2`) and `quality` (default `0.88`).
- `metadata`: `PdfMetadata` for title, author and so on.
- `onProgress(page, total)` runs after each page is added.

CSS `url()` assets and `<img>` sources are inlined as data URLs first. Page size matches the paged page, converted from CSS pixels to points. Text is not selectable.

### Other exports

- `collectStyles`, `loadStyleSheets`, `absolutizeCssUrls`, `type ResolvedStyleSheet`
- `classifyMedia`, `mediaMatchesPrint`, `type MediaClass`
- `scopeSelectorList`, `PRINT_SCOPE`
- `waitForFonts`, `waitForImages`
- `buildBaseCss`, `markIsolationPath`

See [Pagination](/guide/pagination) for supported CSS and output structure.

## PDF API

```ts
import { PdfDocument, CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf"
```

### `PdfDocument`

- `new PdfDocument(metadata?, { encryption? })`
- `addPage({ width?, height?, preset?, orientation? })`
- `pdfPagePreset(name, orientation?)`
- `toBytes()` returns `Uint8Array`
- `toBlob()` returns a Blob
- `measureText(text, options)`
- `addFont(ttfBytes, { name?, key? })`
- `addPng(bytes, options)`, `addPngAsync(source, options)`
- `addTemplate(page)`
- `addOutline({ title, pageIndex, y?, level? })`
- `attachFile(fileName, data, options?)`
- `addJavaScript(name, script, { autoRun? })`
- `setEncryption(options)` or `undefined` to disable

Page methods:

- Paths: `moveTo`, `lineTo`, `curveTo`, `closePath`, `rect`, `roundedRect`, `circle`, `ellipse`
- Paint: `fill`, `fillAndStroke`, `stroke`, `clip`, `save`, `restore`
- Style: `setFillColor`, `setStrokeColor`, `setLineWidth`, `setLineCap`, `setLineJoin`, `setDash`, `setAlpha`
- Text: `drawText(text, options)`
- Images: `drawImage`, `drawTemplate`
- Annotations: `addLinkAnnotation`, `addFormField`

### `CanvasPdfBuilder`

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf"

const pdf = new CanvasPdfBuilder({
    preset: "a4",
    orientation: "portrait",
    unit: "pt",
    mode: "jpeg",
    quality: 0.88,
    lossless: false,
    compression: "MEDIUM",
    metadata: { title: "Cards" },
})

await pdf.addCanvas(canvas, "alias")
await pdf.addImage(imageElement)
await pdf.download("Cards")
```

- `pageWidth` and `pageHeight` or `preset` plus `orientation`.
- Inputs: `HTMLCanvasElement`, `OffscreenCanvas`, `HTMLImageElement`, `ImageBitmap`, `ImageData` or `Blob`.
- Repeated aliases or object identity reuse the first encoded image.
- `mode`: `jpeg`, `lossless` or `raw`.
- `compression`: `NONE`, `FAST`, `MEDIUM` or `SLOW`.
- `lossless: true` forces lossless RGB with Flate.
- `pageCount`, `isFull` and `getPageSizeInPoints()` report state.
- `download(name)` appends `.pdf` unless present.

### Forms

`page.addFormField({ type, name, x, y, width, height, ... })` supports:

- `text`, `multiline`, `checkbox`, `choice`, `radio`, `button`, `signature`

Common options:

- `value`, `defaultValue`, `fontSize`, `multiline`, `readOnly`, `required`, `maxLength`
- `options`, `editable`, `checked`, `exportValue`, `group`, `label`, `tooltip`

Radio fields sharing `group` or `name` become one field group. Set `checked: true` on one field to select it.

### Encryption

- `algorithm`: `rc4-40` or `rc4-128` (default).
- `userPassword` and `ownerPassword`.
- `permissions`: `print`, `modify`, `copy`, `annotate`, `fillForms`, `accessibility`, `assemble`, `highQualityPrint`. All are allowed unless set to `false`.
- RC4 is implemented. AES is not.

### Low-level exports

- Canvas: `encodeCanvas`, `encodeCanvasToJpeg`, `flattenCanvasOnWhite`, `sourceToCanvas`.
- Pixels and PNG: `rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`, `encodePng`, `decodePng`, `readPngSize`.
- JPEG: `decodeJpeg`, `readJpegInfo`.
- Fonts: `parseTrueTypeFont`, `measureTrueTypeText`, `buildToUnicodeCMap`, `trueTypeGlyphWidth`, `STANDARD_FONT_NAMES`, `resolveStandardFontName`, `isStandardFontName`, `measureStandardText`, `encodeWinAnsi`, `encodePdfLiteralBytes`, `escapePdfLiteralString`, `hexFromBytes`.
- Bytes: `encodeAscii`, `encodeUtf8`, `concatBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `UNIT_TO_POINTS`, `downloadBlob`.
- Compression and options: `deflateZlib`, `storedZlibBytes`, `resolveEncoding`.
- Standard font types: `PdfFontHandle`, `PdfFontInput`, `StandardFontName`.
- Feature types: `PdfPagePreset`, `PdfEncryptionOptions`, `PdfPermissions`, `PdfFormField`, `PdfFormFieldOptions`, `PdfFormFieldType`, `PdfFormOption`.

See [PDF writing](/guide/pdf) for details.

## Reader API

```ts
import { mountReader, defineReaderElement, parseEpub } from "@pandaqi/pq-webprint/reader"
```

### `mountReader(options)`

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `target` | `HTMLElement \| string` | required | Host element or selector. |
| `source` | string, Element, URL, bytes, Blob or source object | required | Reading content. |
| `format` | `"auto" \| "text" \| "markdown" \| "html"` | `"auto"` | Source conversion. |
| `title`, `author`, `cover` | string | | Header metadata and optional cover URL. |
| `theme` | `"auto" \| "light" \| "dark" \| "sepia"` | `"auto"` | Color theme. |
| `fontSize` | number | responsive clamp | Base reading size in px. |
| `controls` | boolean | `true` | Show header and footer controls. |
| `progress` | `"scroll" \| "pages" \| "both" \| "none"` | `"scroll"` | Progress display mode. |
| `mode` | `"scroll" \| "paged"` | `"scroll"` | Scroll or page columns. |
| `fontFamily`, `lineHeight`, `colors` | string, number, object | | Typography overrides. |
| `persistKey` | string | | Saves theme and section to `localStorage`. |
| `height` | string | `85vh` max | Host height. |
| `onProgress`, `onSection` | callbacks | | Progress and section events. |

Source object keys: `text`, `markdown`, `html`, `epub`, `pdf`, `title`, `author`.

Returns `{ root, host, shadow, kind, destroy(), setSource(), goTo(), next(), previous(), getProgress(), setTheme(), getSections() }`.

- `kind` is `"text"`, `"epub"` or `"pdf"`.
- `goTo` accepts a section id, a CSS selector inside the content, or a section index or progress fraction.
- `getSections()` returns `{ id, title, element, index }[]`.

### `defineReaderElement(tagName?)`

Registers `<pq-reader>`. Attributes: `source`, `src` (alias), `format`, `title`, `author`, `cover`, `theme`, `font-size`, `controls`, `progress`, `mode`, `persist-key`, `height`.

### `parseEpub(bytes)`

Unpacks `Uint8Array` EPUB bytes without mounting a reader. Returns a `ParsedEpub` object:

- `title`, `author`, `language`
- `layout`: `reflowable` or `fixed`
- `html` and `chapterCount`
- `cover`
- `css`
- `pageWidth` and `pageHeight` for fixed-layout books

See [Reader](/guide/reader) for keys, sources and safety.

## EPUB API

```ts
import {
    buildReflowableEpub,
    buildFixedLayoutEpub,
    buildPagedEpub,
    toXhtmlFragment,
    xhtmlPage,
    markdownToHtml,
    sanitizeHtml,
    textToHtml,
    toSafeHtml,
} from "@pandaqi/pq-webprint/epub"
```

- `buildReflowableEpub(options)` accepts `title`, `author`, `language`, `identifier`, `chapters`, `css`, `coverImage`, `metadata`.
- `buildFixedLayoutEpub(options)` accepts `title`, `author`, `language`, `identifier`, `pageWidth`, `pageHeight`, `spread`, `pages`, `css`, `coverImage`, `metadata`.
- `buildPagedEpub(source, options)` converts paginated pages to a fixed-layout book.
  - `source`: `{ pages, width, height, stylesheet? }`.
  - `options`: `title`, `author`, `language`, `identifier`, `coverImage`, `metadata`, `spread`, `css`, `pageLabels`.

Packaging helpers: `containerXml`, `packageOpf`, `navXhtml`, `tocNcx`, `defaultIdentifier`, `detectImageMedia`, `xhtmlPage`, `toXhtmlFragment`.

See [EPUB](/guide/epub) for chapter fields, page fields and archive structure.

## SVG and document API

```ts
import { svgToPng, svgToPdf, inspectSvg, readSvgSize, SvgUnsupportedError } from "@pandaqi/pq-webprint/svg"
import { renderDocument } from "@pandaqi/pq-webprint/pdf/layout"
```

- `inspectSvg(svg, options)` returns size and issues.
- `svgToPng(svg, { fonts, dpi, width, background, maxPixels })` returns `{ bytes, issues, ... }`.
- `svgToPdf(svg, { fonts, dpi, strict })` returns `{ bytes, issues, ... }`.
- `drawSvg(document, page, svg, box)` places an SVG on a PDF page.
- `readSvgSize(svg)` returns width and height in CSS pixels.
- `renderDocument(spec)` builds a paged document from data blocks and returns `{ bytes, pageCount, missingCharacters }`.

See [SVG and documents](/guide/svg) for supported features and security limits.

## Cover API

```ts
import {
    buildCoverFiles,
    buildCoverFront,
    buildCoverWraps,
    compileFrontScene,
    compileWrapScene,
    coverEditions,
    coverPlatforms,
    parseTrim,
    trimOf,
    wrapDetails,
    renderTemplate,
    buildCoverContext,
    createBrowserCoverRenderer,
    browserCoverRenderer,
    svgToDataUrl,
} from "@pandaqi/pq-webprint/cover"
import { createChromeCoverRenderer, findChrome } from "@pandaqi/pq-webprint/cover/node"
```

- `buildCoverFiles(options)` returns `{ front, wraps, scenes, warnings }`.
  - `front` holds front files such as `cover.jpg` and `cover.webp`.
  - `wraps` holds each wrap result with `platform`, `edition`, `details` and `files`.
  - `scenes` holds the compiled SVG scenes.
  - `warnings` lists skipped target pairs and safe-area issues.
- `buildCoverFront(options)` builds front files from one scene.
- `buildCoverWraps(options)` builds wrap files and returns `{ wraps, scenes, warnings }`.
- `compileFrontScene(options)` and `compileWrapScene(options)` compile the SVG scene and measurements.
- `coverEditions(cover, override?)` and `coverPlatforms(cover, override?)` list names.
- `parseTrim(value)` returns `{ widthIn, heightIn }`. `trimOf(config, cover)` resolves trim for a config.
- `wrapDetails(options)` computes spine, cover size, safe areas and warnings.
- `renderTemplate(text, context)` replaces cover tokens. `buildCoverContext(input)` builds the token context.
- `createBrowserCoverRenderer()`, `browserCoverRenderer` and `svgToDataUrl(svg)` render covers in the browser.
- `createChromeCoverRenderer(options)` renders SVG scenes through headless Chrome.
- `findChrome(configured?)` finds a local Chrome or Edge binary.

See [Covers and wraparounds](/guide/covers) for layout, targets and outputs.

## Editor API

```ts
import { mountEditor, EDITOR_FIELDS, EDITOR_GROUPS } from "@pandaqi/pq-webprint/editor"
```

`mountEditor(options)` accepts:

- `target`, `config`, `configName`, `files`, `locale`
- `format`: `pdf`, `epub`, `reader`, `cover` or `wrap`
- `autoBuild`, `buildDelay`, `onBuild`, `onError`

Returns `{ root, host, shadow, getFormat(), setFormat(), getConfig(), setConfig(), setFiles(), getFiles(), getResult(), build(), download(), destroy() }`.

`evaluateHooksSource(source)` evaluates hook JavaScript for browser sessions. `EDITOR_FIELDS` and `EDITOR_GROUPS` describe the form schema.

See [Editor](/guide/editor) for panels, previews and downloads.

## Markup API

- `sanitizeHtml(html)` returns safe HTML.
- `sanitizeUrl(url)` returns a safe URL or empty string.
- `escapeHtmlText(text)` and `escapeHtmlAttribute(text)` escape values.
- `textToHtml(text)` turns plain text into paragraphs and line breaks.
- `markdownToHtml(text)` converts Markdown to safe HTML.
- `detectContentFormat(text)` detects Markdown or HTML.
- `toSafeHtml(source, format?)` converts and sanitizes a source.

## CLI

The `pq-webprint` binary supports:

- `validate <config>`
- `plan <config> [--json] [--lang CODE]`
- `build <config> [--out DIR] [--lang CODE] [--format pdf,epub,reader]`
- `cover <config> [--out DIR] [--pages N] [--edition LIST] [--platform LIST] [--paper NAME] [--lossless] [--web-size N] [--json]`

See [CLI](/guide/cli) for examples.

## Browser bundles

- `dist/pq-webprint.global.js` exposes `PQ_WEBPRINT` with pagination, PDF, EPUB, reader and config. It omits the editor.
- `dist/pq-webprint.editor.global.js` exposes `PQ_WEBPRINT` and `PQ_WEBPRINT_EDITOR`.

## Python bookpipe

The Python package in `python/` uses the same `.printconfig` format. Its exports, config fields, store fill and publishing rules live in `python/docs/config-reference.md` and `python/README.md`.
