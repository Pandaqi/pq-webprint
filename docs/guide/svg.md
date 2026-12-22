# SVG and documents

Turn SVG into PNG or vector PDF. Turn structured data into a tidy paged PDF. Both are plain TypeScript with no DOM, canvas or WASM, so they run in Node, Bun, browsers and edge workers.

## SVG to PNG or PDF

```ts
import { svgToPng, svgToPdf, inspectSvg } from "@pandaqi/pq-webprint/svg"

const fonts = [fontBytes]
const { bytes, issues } = svgToPng(svg, { fonts, dpi: 300, background: "white" })
const pdf = svgToPdf(svg, { fonts, strict: true })
```

### Options and behavior

- `inspectSvg(svg, { fonts })` returns the size in CSS pixels and a list of `issues`. Issues list everything the file asks for that will not be drawn.
- `strict: true` throws `SvgUnsupportedError` instead of drawing an incomplete picture. Use it for print.
- `fonts` are TrueType or OpenType (CFF) files. Text draws as outlines, so output never depends on fonts on the reader's machine. Without fonts, text is reported as an issue.
- `dpi` sets the raster size for PNG. Default is 96.
- `width` in pixels sets the raster size directly.
- `background` sets the PNG background.
- Renders above 40 megapixels are refused. Set `maxPixels` to change the cap.
- The PDF page takes the SVG's own size in `mm`, `cm`, `in`, `pt` or `px`.
- `drawSvg(document, page, svg, box)` places an SVG on a page of a `PdfDocument`.

## What draws

- Shapes, paths with all commands, groups, `use`, `symbol`, nested `svg`, `viewBox` and `preserveAspectRatio`.
- Fill and stroke with caps, joins, miters and dashes.
- Linear and radial gradients, opacity, group opacity, `clipPath` and `mask`.
- `<style>` with element, class, id, descendant and child selectors.
- Text with `tspan`, `text-anchor`, `dominant-baseline`, kerning, letter spacing, word spacing and font fallback.
- PNG and baseline or progressive JPEG pictures from `data:` URIs.

## What does not draw

These are reported as issues:

- Filters, patterns and markers
- `textPath`
- Blend modes and text decoration
- Right-to-left scripts
- Per-character positioning
- External images
- CSS at-rules

## Vector or picture output

`svgToPdf` stays vector where it can. Some features cannot be written as vector PDF here:

- Masks
- Repeating or reflecting gradients
- Gradients with changing opacity

For those cases, the whole drawing is placed as one picture at `dpi` (default 300). The result sets `rasterized` to `true`.

## Documents from data

```ts
import { renderDocument } from "@pandaqi/pq-webprint/pdf/layout"

const { bytes, pageCount, missingCharacters } = renderDocument({
    title: "Invoice 1",
    language: "en",
    pageSize: "a4",
    marginMm: 20,
    footer: "INV-1",
    pages: [
        {
            blocks: [
                { type: "heading", level: 1, text: "Invoice 1" },
                {
                    type: "table",
                    columns: [
                        { header: "Item" },
                        { header: "Total", align: "right" },
                    ],
                    rows: [["Poster", "10.00"]],
                },
            ],
        },
    ],
})
```

Block types:

- `heading`
- `paragraph`
- `table`
- `key-value`
- `image`
- `divider`

How it lays out:

- Text wraps and pages break.
- Table headers repeat on new pages.
- Page numbers appear from two pages up.
- Built-in fonts cover Western European letters.
- Pass `fonts` with TrueType files for anything else.
- `missingCharacters` tells you what could not be written.
- Embedded TrueType fonts are subset, so files stay small.

### Options

- `title` and `language` set document metadata.
- `pageSize` accepts presets such as `a4` or `letter`.
- `marginMm` sets page margins in millimeters.
- `footer` sets footer text.
- `pages` is a list of `{ blocks }` entries.

## Security

SVG and document input is treated as untrusted.

- No entities beyond the standard ones.
- Limits on element count, nesting and `use` expansion.
- Nothing is ever fetched.
- External images are reported as issues instead of loaded.

## Next

- [PDF writing](/guide/pdf)
- [API reference](/guide/api)
- [Architecture](/architecture)
