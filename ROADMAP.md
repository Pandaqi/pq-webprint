# Roadmap

## PDF milestone: a small general-purpose writer

Today `/pdf` deliberately covers one use case: full-page canvas or image documents (cards, tokens, boards). The next milestone adds the features a general PDF writer needs, still without fonts bundled and without third-party code.

1. **Vector drawing API on `PdfPage`**
   - Add operators for lines, rectangles, rounded rectangles, circles/ellipses and arbitrary paths (`moveTo`, `lineTo`, `curveTo`, `closePath`, `fill`, `stroke`), with RGB/Gray fill and stroke colours, line width, line cap/join and dash patterns.
   - Reuse the existing content-stream serializer; pure functions that can be unit-tested without a DOM.
2. **Text with the standard 14 PDF fonts**
   - `addText(text, { x, y, font, size, color, align })` using Helvetica, Times and Courier families (WinAnsi encoding) so no font files are embedded.
   - Width measurement tables for the standard fonts to support wrapping, alignment and simple text boxes.
   - Optional UTF-16BE text for symbols outside WinAnsi; custom font embedding (TrueType subsetting) stays a separate later item.
3. **Transparency**
   - Graphics state dictionaries with constant alpha (`/CA`, `/ca`) and soft masks (`/SMask`) from RGBA images so transparent PNGs do not have to be flattened on white.
   - Alpha channel image encoding alongside the existing opaque paths.
4. **Direct PNG embedding**
   - Decode PNG IHDR/IDAT chunks in JS (or accept the already-decoded IDAT stream) and embed non-interlaced 8-bit RGB/RGBA PNGs with FlateDecode + PNG predictors, skipping the canvas re-encode for image sources.
   - Fallback to `createImageBitmap` + canvas encoding for interlaced or unusual PNGs.
5. **Page layout conveniences**
   - Reusable `PdfTemplate` pages (draw once, reuse by reference across pages) and named page-size presets (A4, Letter, etc.).
   - Optional linearization hint or object streams only if file size justifies it.
6. **Tests and docs**
   - Unit tests for each new content-stream operator and text-width table; verify output with two independent PDF readers.
   - Extend `DOCS.md` and add a runnable example per feature.

## Pagination extras (optional, after the PDF milestone)

- Footnotes and endnotes.
- `target-counter()` cross-references and PDF bookmarks/outline generation.
- Splitting inside grid/flex rows and replaced elements.
- `leader()` and dotted TOC leaders.
- `@import` resolution in collected stylesheets.
- Multi-column flow.
- CSS `counter-reset` / `counter-increment` for custom running counters (e.g., chapter numbering in margin boxes).
