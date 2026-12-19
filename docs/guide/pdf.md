# PDF writing

```ts
import { PdfDocument, CanvasPdfBuilder, resolveEncoding } from "@pandaqi/pq-webprint/pdf";
```

`/pdf` is DOM-free at its core and has no runtime dependencies.

## `CanvasPdfBuilder`

Builds a PDF with one full-page image per page from canvases or images.

```ts
const pdf = new CanvasPdfBuilder({
    pageWidth: 8.27, pageHeight: 11.69, unit: "in",
    lossless: false,
    compression: "MEDIUM",
    maxPages: 0,
    metadata: { title: "Cards" },
});
await pdf.addCanvas(canvas, "alias");
await pdf.addImage(imageElement);
await pdf.download("Cards"); // Cards.pdf
```

- `addCanvas` / `addImage` accept `HTMLCanvasElement`, `OffscreenCanvas`, `HTMLImageElement`, `ImageBitmap`, `ImageData` or `Blob`, queued in order and returning Promises.
- An alias (string, or object identity via `aliasOf` in higher-level wrappers) reuses the encoded image for repeated pages.
- Encodings: native JPEG (`convertToBlob`/`toBlob`, quality by compression level) passes straight through as `/DCTDecode`; `lossless: true` uses RGB + PNG Up filter + Flate; `compression: "NONE"` stores raw RGB.
- Compression levels: `NONE` (raw RGB), `FAST` (JPEG 0.78), `MEDIUM` (JPEG 0.88), `SLOW` (JPEG 0.95).
- Transparent pixels are flattened on white.

## `PdfDocument`

Writes PDF 1.4 bytes directly:

```ts
const doc = new PdfDocument({ title: "Test" });
const img = doc.addImage({ ...encodedImage, key: "shared" });
doc.addPage({ width: 210, height: 297, unit: "mm" }).drawImage(img);
const bytes = doc.toBytes();
```

Images support JPEG passthrough, kinds of Flate streams (`decodeParms` for `/Predictor 15`), raw RGB, deduplication by `key`, and are emitted only when placed on a page.

## Low-level encoders

`rgbaToRgb`, `applyPngUpFilter`, `encodeRgbRaw`, `encodeRgbLossless`, `encodeRgbaToImage`, `readJpegSize`, `deflateZlib`, `storedZlibBytes`, `formatNumber`, `pdfTextString`, `toPoints`, `downloadBlob`.

See [ROADMAP.md](https://github.com/Pandaqi/pq-webprint/blob/main/ROADMAP.md) for vector drawing, text and other PDF features.
