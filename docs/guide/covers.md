# Covers and wraparounds

The `cover` block describes a cover declaratively. The same spec compiles to SVG in TypeScript (browser, Node and editor) and in the Python `bookpipe` pipeline, then rasterizes through Chrome or the browser canvas. No code changes are needed for a new design.

## Config shape

A cover config can live inline in `.printconfig` or in separate sidecar files:

- `.coverconfig` holds the cover design: `dpi`, `trim`, `fonts`, `assets`, `vars`, `texts`, `front`, `back`, `spine`, `blurb`, `css`, `targets`, `paper`, `lossless`, `editions`, `platforms` and `pages`.
- `.wrapconfig` holds wraparound settings and target overrides. Its keys merge into the cover block; `targets` can override `spinePerPage`, `spineExtra`, `bleed`, `bleedX`, `bleedY`, `minPages`, `maxPages`, `spineTextMinPages`, `papers`, `safe`, `barcode` and `defaultPaper` per platform and edition.
- `.storeconfig` holds publishing and store forms: `publish` platforms/editions and per-language `store` metadata (description, keywords, `keywordsByPlatform`, categories, `categoryPaths`, prices, print options, reading age, locale).

Reference a sidecar by path or with overrides:

```json
{
    "formatVersion": 1,
    "extends": "shared/series.printconfig",
    "cover": {
        "file": "shared/series.coverconfig",
        "assets": { "painting": "art/book.webp" },
        "vars": { "choiceStory": true },
        "blurb": "Back cover text."
    },
    "wrap": "shared/series.wrapconfig",
    "store": "shared/series.storeconfig"
}
```

Sidecar `fonts` and `assets` entries take a path (or `{ "path", "width", "height" }`). Asset and font references resolve relative to the sidecar file; inline overrides resolve relative to the printconfig. Sidecars support `extends` and `include` like normal configs. `.printconfig` alone still works.

## Panels and layers

`front`, `back` and `spine` each accept `background`, `textColor`, `css`, `assets`, `fonts`, and either `layers` (or `elements`) or raw `html` / `htmlFile`.

A layer has a `type` or infers it: `image` (`image`/`src`/`asset`), `text` (`text`/`value`), `rect`/`shape` (`fill`, optional gradient, `stroke`, `radius`), `html` (`html`), or `group` (`children`/`layers`/`elements`).

Shared layer keys:

- Position: `x`, `y` (fraction of content box, or panel box when `space: "panel"`), `dx`, `dy`, `anchorX`, `anchorY`, `scale`, `rotate`, `flipX`, `flipY`.
- Size: `w`, `h` as fractions of the box, or `wPx`, `hPx` at 300-DPI design pixels.
- Styling: `opacity`, `blendMode`, `glow: { color, blur }`, `filter`, `clip: { wPx, hPx, w, h, anchorX, anchorY, dx, dy }`.
- Visibility and templating: `when`/`if` hides a layer for empty/false values; `template: false` disables token replacement for text or HTML.

Text layers add `font`, `size`, `fill` or `fillGradient: { colors, direction }`, `gradientHeight`, `stroke`, `strokeWidth`, `strokeAlign`, `lineHeight`, `lineHeightLowercase`, `splitWords`, `smallCaps: { scale }`, `align`, `letterSpacing`, `wrap` (HTML foreignObject paragraph box using `w`/`h`) and `textTransform`.

Image layers add `fit` (`fill`, `cover`, `contain`) and draw with their intrinsic aspect ratio when only one dimension is given.

Raw HTML panels or HTML layers receive `assets` data URLs and template fields, so custom markup can sit next to declarative layers.

## Template tokens

Strings use `{{path|filter}}`. Paths read metadata, source, `texts`, `vars` and flattened vars (for example `{{title}}`, `{{number}}`, `{{blurb}}`, `{{vars.frameY}}`, `{{assets.painting}}`). Filters: `upper`, `lower`, `trim`, `title`, `default:fallback`, `add:n`, `binary:bits`, `pad:width`, `replace:a=b`.

## Geometry and trim

`trim` accepts `5.5x8.5in`, `half-letter`, `6x9in`, `letter`, `a4`, `a5` or `WxHin`; it falls back to `pdf.trim` or the PDF page size. Standalone fronts render at trim-only size (`Math.ceil(inch * dpi)`). Wraps add the platform bleed, spine and wrap areas:

- `kdp.paperback`: 0.125 in bleed; default spine 0.002252 in/page for white, 0.0025 cream, 0.00235 groundwood.
- `kdp.hardcover`: default bleedX 0.788, bleedY 0.709, hinge extra 0.189.
- `d2d.paperback`: 0.125 in bleed; default spine 1/450 in/page plus 0.02.

Wrap pages come from `--pages` or `cover.pages` in the TypeScript CLI and library. Python build and the editor can also count the built interior PDF. Paper comes from `--paper`, `cover.paper`, the store `print` paper (`paperKdp`, `paperHardcover`, `paper`) or the platform default. Both engines build the wrap PDF page at the exact spec size in inches. Wraps render back, spine and front panels in one scene with content frames offset by the bleed.

## TypeScript

Browser and library builds:

```ts
import { browserCoverRenderer, buildCoverFiles } from "@pandaqi/pq-webprint/cover";
import { loadPrintConfigFromFiles } from "@pandaqi/pq-webprint/config/node";
import { createChromeCoverRenderer } from "@pandaqi/pq-webprint/cover/node";

const config = await loadPrintConfigFromFiles("book.printconfig");
const result = await buildCoverFiles({
    config,
    cover: config.cover,
    renderer: createChromeCoverRenderer(),
    loadBytes,
    loadText,
    pages: 257,
});
```

`result.front` holds `cover.jpg` and `cover.webp`; `lossless` adds `cover.png` and `cover.pdf`. `result.wraps` holds each platform/edition PDF, plus a PNG when `lossless` is on, with `details` (spine, cover size, warnings). Use `compileFrontScene` / `compileWrapScene` when only the SVG scene is needed.

CLI:

```bash
pq-webprint cover book.printconfig --out out --pages 257 --edition paperback,hardcover \
    --platform kdp,d2d --paper cream --lossless
```

The CLI writes `cover.jpg`, `cover.webp` and optional `cover.png`/`cover.pdf` (with `--lossless`). Wraps are written only when the cover config has wrap editions or `--edition` passes `paperback` or `hardcover`: `paperback-wraparound.*`, `paperback-wraparound-d2d.*` and `hardcover-wraparound.*`. `--web-size`, `--json`, `--pages` and defaults from the cover config are supported. The CLI does not count the interior PDF, so pass `--pages` or set `cover.pages` when wraps are requested.

Editor: the `Cover` and `Wrap` tabs show live SVG previews. `Cover` previews the front at trim size; `Wrap` uses `cover.pages` or counts the generated interior PDF and shows each configured platform/edition with spine details and warnings. Downloads render the front JPG, or one PDF for every configured platform/edition wrap, with the browser canvas/PDF writer.

## Python

`bookpipe` loads sidecars the same way, exposes `cover/dpi`/`targets` overrides through `bookpipe.cover.design`, and uses the design engine whenever a cover panel defines layers or raw HTML. Build stages:

```bash
bookpipe build book.printconfig
bookpipe fill book.printconfig --dry-run
```

`bookpipe build` writes fronts, PDF, EPUB, wraparounds and `publish.json`. `fill` reads `publish.json` and fills store forms per platform/edition using `keywordsByPlatform`, `categoryPaths`, prices, print options and reading age. `content.chapterMeta` rules render chapter frontmatter metadata (for example `(Clix: %key%)` from `clicky_number`). Relative chapter image links are localized so PDF and EPUB embed them.

## Store keys

`languages.<lang>.store` keys used by listings and form fill: `title`, `subtitle`, `description` (string or `{ "file": "..." }`), `author`, `publisher`, `series`, `readingAge`, `keywords`, `keywordsByPlatform`, `categories`, `categoryPaths`, `prices`, `print`, `isbn`, `locale`. `publish.<platform>.editions` lists the editions to fill; `publish.kdp.allowCreateNew` controls KDP creation.

See also: [Book config](/guide/config), [Editor](/guide/editor), [PDF](/guide/pdf), [EPUB](/guide/epub).
