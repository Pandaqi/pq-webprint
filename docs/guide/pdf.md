# PDF writing

```ts
import { PdfDocument, CanvasPdfBuilder } from "@pandaqi/pq-webprint/pdf";
```

The PDF lane is DOM-free at its core and has no runtime dependencies.

## `CanvasPdfBuilder`

Builds one full-page image per PDF page from canvases or images.

```ts
const pdf = new CanvasPdfBuilder({
    pageWidth: 8.27,
    pageHeight: 11.69,
    unit: "in",
    mode: "jpeg",
    quality: 0.88,
    lossless: false,
    compression: "MEDIUM",
    maxPages: 0,
    metadata: { title: "Cards" },
});

await pdf.addCanvas(canvas, "alias");
await pdf.addImage(imageElement);
await pdf.download("Cards");
```

- `addCanvas` / `addImage` accept `HTMLCanvasElement`, `OffscreenCanvas`, `HTMLImageElement`, `ImageBitmap`, `ImageData`, or `Blob`, queued in order and returning Promises.
- Alias strings or object identity reuse the first encoded image for repeated pages.
- `mode`: `"jpeg"`, `"lossless"`, or `"raw"`; `quality` overrides JPEG quality.
- `compression`: `"NONE"` (raw RGB), `"FAST"` (JPEG 0.78), `"MEDIUM"` (JPEG 0.88), `"SLOW"` (JPEG 0.95).
- `lossless: true` forces lossless RGB with Flate.
- JPEG uses the browser's canvas encoder and passes bytes through as `/DCTDecode`; lossless uses PNG Up filter with Flate; raw stores RGB bytes.
- Transparent pixels flatten on white in builder output.
- `pageCount`, `isFull`, and `getPageSizeInPoints()` report state.
- `download(name)` appends `.pdf` unless it is already present.

## `PdfDocument`

Writes PDF 1.4 bytes directly:

```ts
const doc = new PdfDocument({ title: "Test" });
const img = doc.addImage({ ...encodedImage, key: "shared" });
doc.addPage({ width: 210, height: 297, unit: "mm" }).drawImage(img);
const bytes = doc.toBytes();
```

- Units: `pt` (default), `in`, `mm`, `px`.
- Images support JPEG passthrough, Flate with optional decode parameters (`/Predictor 15`), raw RGB, and `DeviceRGB` or `DeviceGray` color spaces.
- Dedupes images by optional `key`; images never placed on a page are omitted.
- Page placement is top-left based in points; defaults fill the page.
- Metadata supports ASCII or UTF-16BE, with `/Producer (pq-webprint)` by default.
- `toBytes()` returns `Uint8Array`; `toBlob()` returns a PDF Blob.

## Low-level helpers

- Canvas: `encodeCanvas`, `encodeCanvasToJpeg`, `flattenCanvasOnWhite`, `sourceToCanvas`.
- Pixels: `rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`.
- Bytes: `encodeAscii`, `encodeUtf8`, `concatBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `UNIT_TO_POINTS`, `downloadBlob`.
- Compression and options: `deflateZlib`, `storedZlibBytes`, `resolveEncoding`.

## Planned features

Vector drawing, standard-font text, transparency, PNG passthrough, page presets, templates, outlines and links. See [ROADMAP.md](https://github.com/Pandaqi/pq-webprint/blob/main/ROADMAP.md).

## Next

- [Pagination](/guide/pagination)
- [Architecture](/architecture)
- [Benchmarks](/benchmarks)
