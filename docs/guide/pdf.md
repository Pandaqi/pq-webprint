# PDF writing

Write PDFs directly in the browser, Node, Bun or a worker. The PDF lane has no DOM dependency and no runtime dependencies.

```ts
import { PdfDocument, CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf"
```

## Quick start

### Draw a page with vectors and text

```ts
import { PdfDocument } from "@pandaqi/pq-webprint/pdf"

const doc = new PdfDocument({ title: "Test" })
const page = doc.addPage({ preset: "a5" })
page.circle(60, 60, 24)
page.fill()
page.drawText("Hello!", { x: 24, y: 110, font: "Helvetica-Bold", size: 18 })
const bytes = doc.toBytes()
```

### Turn canvases into full-page PDFs

```ts
import { CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf"

const pdf = new CanvasPdfBuilder({
    preset: "a4",
    orientation: "portrait",
})
await pdf.addCanvas(cardCanvas)
await pdf.addImage(backCanvas, "card-back")
await pdf.download("My Cards")
```

## `CanvasPdfBuilder`

Builds one full-page image per PDF page from canvases or images.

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
    metadata: { title: "Cards" },
    encryption: { ownerPassword: "owner", userPassword: "user" },
})

await pdf.addCanvas(canvas, "alias")
await pdf.addImage(imageElement)
await pdf.download("Cards")
```

Options and behavior:

- Supply `pageWidth` and `pageHeight`, or `preset` with `orientation`.
- `addCanvas` and `addImage` accept `HTMLCanvasElement`, `OffscreenCanvas`, `HTMLImageElement`, `ImageBitmap`, `ImageData` or `Blob`. Calls queue in order and return Promises.
- Alias strings or object identity reuse the first encoded image for repeated pages.
- `mode`: `jpeg`, `lossless` or `raw`. `quality` overrides JPEG quality.
- `compression`: `NONE` (raw RGB), `FAST` (JPEG 0.78), `MEDIUM` (JPEG 0.88), `SLOW` (JPEG 0.95).
- `lossless: true` forces lossless RGB with Flate.
- JPEG uses the browser canvas encoder and passes bytes through as `/DCTDecode`.
- Lossless uses the PNG Up filter with Flate. Raw stores RGB bytes.
- Transparent pixels flatten on white.
- `encryption` passes through to the PDF document.
- `pageCount`, `isFull` and `getPageSizeInPoints()` report state.
- `download(name)` appends `.pdf` unless it is already present.

## `PdfDocument`

Writes PDF 1.4 bytes directly.

### Pages, units and images

- Units: `pt` (default), `in`, `mm` and `px`.
- `addPage` accepts width and height, or `preset` and `orientation`.
- `pdfPagePreset(name, orientation)` returns `{ width, height, unit: "pt" }`.
- Images support JPEG passthrough, Flate with optional decode parameters (`/Predictor 15`), raw RGB, and `DeviceRGB` or `DeviceGray` color spaces.
- `encodePng` writes PNG bytes. `decodePng` and `readPngSize` handle PNG color types 0, 2, 3, 4 and 6, bit depths 1, 2, 4, 8 and 16, Adam7 and tRNS.
- `addPng` embeds RGB plus `/SMask` when alpha is kept. `addPngAsync` can fall back to browser decoding.
- Images dedupe by optional `key`. Images never placed on a page are omitted.
- Page placement starts at the top left in points. Defaults fill the page with `fit` support.
- `setAlpha(fill, stroke?)` adds `/ExtGState` entries. `save` and `restore` manage graphics state.

### Vector drawing

- Paths: `moveTo`, `lineTo`, `curveTo`, `closePath`, `rect`, `roundedRect`, `circle`, `ellipse`.
- Paint: `fill`, `fillAndStroke`, `stroke`, `clip`.
- Styles: `setFillColor`, `setStrokeColor` with hex strings, RGB arrays or numeric channels. Also `setLineWidth`, `setLineCap`, `setLineJoin` and `setDash`.

### Text and fonts

- `page.drawText(text, { x?, y?, font?, size?, color?, align?, lineHeight?, maxWidth? })`.
- `doc.measureText(...)` measures text with the same width tables.
- Built-in standard 14 fonts: Helvetica, Times, Courier families, Symbol and ZapfDingbats. They use WinAnsi encoding and width tables for wrapping and alignment.
- `doc.addFont(ttfBytes, { name?, key? })` embeds a TrueType font with `/FontFile2`, Identity-H, glyph widths, `/CIDToGIDMap /Identity` and a `/ToUnicode` CMap.
- CFF and OpenType fonts are rejected. Subsetting is not done for whole-font embedding here. The document layout renderer in `/pdf/layout` does subset its TrueType fonts.

### Templates, links, outlines and attachments

- `doc.addTemplate(page)` and `page.drawTemplate(handle, { x?, y?, width?, height?, fit?, opacity? })` draw Form XObjects scaled to a target box.
- `page.addLinkAnnotation({ x, y, width, height, target })` supports page destinations and URLs.
- `doc.addOutline({ title, pageIndex, y?, level? })` writes nested bookmarks and `/PageMode /UseOutlines`.
- `doc.attachFile(fileName, data, { description?, mimeType?, created?, modified? })` embeds files in catalog `/Names /EmbeddedFiles`.
- `doc.addJavaScript(name, script, { autoRun? })` adds catalog JavaScript actions. `autoRun` sets `/OpenAction`.

### Forms

`page.addFormField({ type, name, x, y, width, height, ... })` supports:

- `text`, `checkbox`, `choice`, `radio`, `button` and `signature` fields.

Common options:

- `value`, `defaultValue`, `fontSize`, `multiline`, `readOnly`, `required`, `maxLength`.
- `options`, `editable`, `checked`, `exportValue`, `group`, `label`, `tooltip`.

Radio fields sharing a `name` become one field group. Set `checked: true` on one field to select it. `exportValue` or a string `value` names the on state, default `On`.

Checkboxes use `checked: true` to select them. Checkbox and radio widgets get on-state and `/Off` appearance streams. Unselected widgets use `/AS /Off`.

The writer emits `/AcroForm`, field dictionaries, widget annotations, page `/Annots`, a shared Helvetica font and simple appearance streams.

### Encryption and metadata

- `new PdfDocument(metadata, { encryption })` or `doc.setEncryption(options)`. Pass `undefined` to disable encryption.
- `algorithm`: `rc4-40` or `rc4-128` (default).
- `userPassword`, `ownerPassword` and `permissions`.
- Permissions: `print`, `modify`, `copy`, `annotate`, `fillForms`, `accessibility`, `assemble`, `highQualityPrint`. All are allowed unless set to `false`.
- Standard Security V1/R2 and V2/R3 with RC4-encrypted strings and streams. This covers Info, attachments, JavaScript, forms, fonts and annotations.
- AES is not implemented.
- Metadata supports ASCII or UTF-16BE. `/Producer` defaults to `pq-webprint`.
- `toBytes()` returns `Uint8Array`. `toBlob()` returns a PDF Blob.

## Low-level helpers

- Canvas: `encodeCanvas`, `encodeCanvasToJpeg`, `flattenCanvasOnWhite`, `sourceToCanvas`.
- Pixels and PNG: `rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`, `encodePng`, `decodePng`, `readPngSize`.
- JPEG: `decodeJpeg`, `readJpegInfo`.
- Fonts: `parseTrueTypeFont`, `measureTrueTypeText`, `buildToUnicodeCMap`, `trueTypeGlyphWidth`, `STANDARD_FONT_NAMES`, `measureStandardText`, `encodeWinAnsi`, `escapePdfLiteralString`.
- Bytes: `encodeAscii`, `encodeUtf8`, `concatBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `UNIT_TO_POINTS`, `downloadBlob`.
- Compression and options: `deflateZlib`, `storedZlibBytes`, `resolveEncoding`.

## Data to PDF documents

`@pandaqi/pq-webprint/pdf/layout` turns headings, paragraphs, tables, key-value lists and images into a paged PDF. See [SVG and documents](/guide/svg).

## Next

- [Pagination](/guide/pagination)
- [Reader](/guide/reader)
- [EPUB](/guide/epub)
- [API reference](/guide/api)
