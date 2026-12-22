# SVG and documents

Turn SVG into PNG or vector PDF, and turn plain data into a tidy PDF document. No DOM, no canvas, no WASM, so it runs the same in Node, Bun, browsers and edge workers.

## SVG to PNG or PDF

```ts
import { svgToPng, svgToPdf, inspectSvg } from "@pandaqi/pq-webprint/svg";

const fonts = [fontBytes];
const { bytes, issues } = svgToPng(svg, { fonts, dpi: 300, background: "white" });
const pdf = svgToPdf(svg, { fonts, strict: true });
```

- `inspectSvg(svg, { fonts })` returns the size in CSS pixels and a list of `issues`: everything the file asks for that will not be drawn.
- `strict: true` throws `SvgUnsupportedError` instead of drawing an incomplete picture. Use it for print.
- `fonts` are TrueType or OpenType (CFF) files. Text is drawn as outlines, so the output never depends on fonts on the reader's machine. Without fonts, text is an issue.
- `dpi` (PNG: default 96) or `width` in pixels sets the raster size. Renders above 40 megapixels are refused (`maxPixels`).
- The PDF page takes the SVG's own size (`mm`, `cm`, `in`, `pt`, `px`).
- `drawSvg(document, page, svg, box)` places an SVG on a page of a `PdfDocument`.

## What draws

- Shapes, paths (all commands), groups, `use`, `symbol`, nested `svg`, `viewBox`, `preserveAspectRatio`
- Fill and stroke with caps, joins, miters and dashes
- Linear and radial gradients, opacity, group opacity, `clipPath`, `mask`
- `<style>` with element, class, id, descendant and child selectors
- Text with `tspan`, `text-anchor`, `dominant-baseline`, kerning, letter and word spacing, font fallback
- PNG and baseline or progressive JPEG pictures from `data:` URIs

## What does not

Reported as issues: filters, patterns, markers, `textPath`, blend modes, text decoration, right-to-left scripts, per-character positioning, external images and CSS at-rules.

## Vector or picture

`svgToPdf` stays vector. Masks, repeating or reflecting gradients and gradients with changing opacity cannot be written as vector PDF here. Then the whole drawing is placed as one picture at `dpi` (default 300) and `rasterized` is `true`.

## Documents from data

```ts
import { renderDocument } from "@pandaqi/pq-webprint/pdf/layout";

const { bytes, pageCount, missingCharacters } = renderDocument({
    title: "Invoice 1",
    language: "en",
    pageSize: "a4",
    marginMm: 20,
    footer: "INV-1",
    pages: [{ blocks: [
        { type: "heading", level: 1, text: "Invoice 1" },
        { type: "table", columns: [{ header: "Item" }, { header: "Total", align: "right" }], rows: [["Poster", "10.00"]] },
    ] }],
});
```

- Blocks: `heading`, `paragraph`, `table`, `key-value`, `image`, `divider`.
- Text wraps, pages break, table headers repeat and page numbers appear from two pages up.
- The built-in fonts only cover Western European letters. Pass `fonts` (TrueType) for anything else. `missingCharacters` tells you what could not be written.
- Embedded TrueType fonts are subset, so files stay small.

## Security

Input is untrusted: no entities beyond the standard ones, limits on element count, nesting and `use` expansion, and nothing is ever fetched.
