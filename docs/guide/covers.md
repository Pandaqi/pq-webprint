# Covers and wraparounds

The `cover` block describes a cover declaratively. The same spec compiles to SVG in TypeScript (browser, Node and editor) and in the Python `bookpipe` pipeline, then rasterizes through Chrome or the browser canvas. No code changes are needed for a new design.

## Config shape

A cover config can live inline in `.printconfig` or in separate sidecar files:

- `.coverconfig` holds the cover design: `dpi`, `trim`, `fonts`, `assets`, `vars`, `texts`, `front`, `back`, `spine`, `blurb`, `css`, `targets`, `paper`, `lossless`, `editions`, `platforms` and `pages`.
- `.wrapconfig` holds wraparound settings and target overrides. Its keys merge into the cover block; `targets` can override `spinePerPage`, `spineExtra`, `bleed`, `bleedX`, `bleedY`, `wrap`, `hinge`, `minPages`, `maxPages`, `spineTextMinPages`, `papers`, `safe`, `spineMargin`, `strict`, `barcode`, `defaultPaper`, `fileName` and `fileKey` per platform and edition.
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

## Platforms, editions and output names

`cover.editions` and `cover.platforms` are lists of names. They are not limited to built-in values: any string in those lists is built when `targets` defines a measurement table for that platform and edition pair. Built-in tables exist for `kdp` (`paperback`, `hardcover`) and `d2d` (`paperback`). A target for a new store or edition starts from generic defaults (white and cream paper, `0.125` in bleed, no spine extra) and must set its real values:

```json
{
    "editions": ["front", "paperback", "pocket"],
    "platforms": ["kdp", "store"],
    "targets": {
        "store": {
            "pocket": {
                "spinePerPage": { "white": 0.0025, "cream": 0.0028 },
                "spineExtra": 0.08,
                "bleedX": 0.2,
                "bleedY": 0.15,
                "minPages": 24,
                "maxPages": { "white": 800, "cream": 700 },
                "spineTextMinPages": 50,
                "papers": ["white", "cream"],
                "defaultPaper": "cream",
                "safe": 0.3,
                "spineMargin": 0.0625,
                "strict": false,
                "barcode": { "width": 2, "height": 1.2, "fromBottom": 0.25, "fromTrimRight": 0.25 },
                "fileName": "store-pocket-wrap",
                "fileKey": "store_pocket_wrap"
            }
        }
    }
}
```

A platform block can also hold fields directly (applied to every edition) or an `all` block, and only the fields you set override the base or generic table. A pair with no target is skipped with a warning.

Default wrap file names are `<edition>-wraparound` for `kdp` and `<edition>-wraparound-<platform>` for other platforms, with a `.pdf` extension. Set `fileName` on a target to override the base name (folders and `.pdf`/`.png` suffixes are stripped); set `fileKey` to override the manifest entry key. Custom platforms and editions therefore need no code changes in TypeScript, Python, the CLI or the editor.

## Panels and layers

`front`, `back` and `spine` each accept `background`, `textColor`, `css`, `assets`, `fonts`, and either `layers` (or `elements`) or raw `html` / `htmlFile`.

A layer has a `type` or infers it: `image` (`image`/`src`/`asset`), `text` (`text`/`value`), `rect`/`shape` (`fill`, optional gradient, `stroke`, `radius`), `html` (`html`), or `group` (`children`/`layers`/`elements`).

Shared layer keys:

- Position: `x`, `y` (fraction of content box, or panel box when `space: "panel"`), `dx`, `dy`, `anchorX`, `anchorY`, `scale`, `rotate`, `flipX`, `flipY`.
- Size: `w`, `h` as fractions of the box, or `wPx`, `hPx` at 300-DPI design pixels.
- Styling: `opacity`, `blendMode`, `glow: { color, blur }`, `filter`, `clip: { wPx, hPx, w, h, anchorX, anchorY, dx, dy }`.
- Visibility and templating: `when`/`if` hides a layer for empty/false values; `template: false` disables token replacement for text or HTML.

Text layers add `font`, `size`, `fill` or `fillGradient: { colors, direction }`, `gradientHeight`, `stroke`, `strokeWidth`, `strokeAlign`, `glow: { color, blur }`, `lineHeight`, `lineHeightLowercase`, `splitWords`, `smallCaps: { scale }`, `align`, `letterSpacing`, `wrap` (HTML foreignObject paragraph box using `w`/`h`), `textTransform` and `autoSize`. Centered single-line text is optically centered on its anchor point using the font's cap height (`OS/2.sCapHeight / unitsPerEm`), so rotated and horizontal spine text, badges and headings center on their box in both engines.

`autoSize` is opt-in. Use `{ "sizes": [225, 195, 175, 155, 135, 115], "maxWidth": 0.84 }` (or a plain `sizes` array) to try stepped font sizes from largest to smallest and use the first whose widest text line fits `maxWidth` as a fraction of the content box width (use `space: "panel"` to measure against the panel). Without `autoSize`, the engine never changes a font size; safe-area checks only flag overflow and suggest lowering the size or adding `autoSize`.

Image layers add `fit` (`fill`, `cover`, `contain`) and draw with their intrinsic aspect ratio when only one dimension is given.

Raw HTML panels or HTML layers receive `assets` data URLs and template fields, so custom markup can sit next to declarative layers.

## Template tokens

Strings use <code v-pre>{{path|filter}}</code>. Paths read metadata, source, `texts`, `vars` and flattened vars (for example <code v-pre>{{title}}</code>, <code v-pre>{{number}}</code>, <code v-pre>{{blurb}}</code>, <code v-pre>{{vars.frameY}}</code>, <code v-pre>{{assets.painting}}</code>). Filters: `upper`, `lower`, `trim`, `title`, `default:fallback`, `add:n`, `binary:bits`, `pad:width`, `replace:a=b`.

## Geometry and trim

`trim` accepts `5.5x8.5in`, `half-letter`, `6x9in`, `letter`, `a4`, `a5` or `WxHin`; it falls back to `pdf.trim` or the PDF page size. Standalone fronts render at trim-only size (`Math.ceil(inch * dpi)`). Wraps add the platform bleed, spine and wrap areas:

- `kdp.paperback`: 0.125 in bleed; default spine 0.002252 in/page for white, 0.0025 cream, 0.00235 groundwood; text safe margin 0.125 in and spine margin 0.0625 in (strict: violations fail the build).
- `kdp.hardcover`: 0.591 in wrap, 0.4 in hinge; text stays 0.125 in inside the board edge and 0.0625 in inside the spine edge (strict: violations fail the build).
- `d2d.paperback`: 0.125 in bleed; default spine 1/450 in/page plus 0.02; safe margin 0.25 in and spine margin 0.0625 in (warnings only, not strict).

Text boxes are collected while the wrap scene compiles. Any text that enters the spine margin or crosses a panel's safe boundary produces a warning; for strict targets such as KDP it is an error and the build stops. The message suggests reducing the font size or adding `autoSize`. The tolerance is 0.002 in. Target overrides use `safe`, `spineMargin`, `wrap`, `hinge` and `strict`.

Wrap pages come from `--pages` or `cover.pages` in the TypeScript CLI and library. Python build and the editor can also count the built interior PDF. Paper comes from `--paper`, cover `paper`, cover `storePaperKey`, the store `print` paper (`paperEdition`, `paperPlatform`, `paperKdp`, `paperHardcover`, `paper`) or the platform default. Both engines build the wrap PDF page at the exact spec size in inches. Wraps render back, spine and front panels in one scene with content frames offset by the bleed.

## Fonts and duplicate chapter titles

`pdf.fonts` and `epub.fonts` accept `regular`, `bold`, `italic`, `boldItalic`, `display` (font paths, resolved from the config or sidecar) and `bodyFamily` / `displayFamily` family names. The plain PDF theme embeds the configured fonts and uses those families; EPUB uses them in its CSS and embeds configured fonts when `epub.embedFonts` is `true`.

Markdown chapters can declare their title in YAML frontmatter (`title:`), as a leading Markdown `#`/`##` heading, or both. Both forms are recognized. When the leading heading matches the chapter title (ignoring markup, case and whitespace), the Python PDF and EPUB renderers strip the duplicate body heading so the chapter title is shown once; the TypeScript PDF keeps the single heading and its EPUB/reader output never adds a second one.

## Outputs

Python `bookpipe build` writes to `<config folder>/deliverables/<id>/<lang>/` when the project has no `outputDir`; the TypeScript CLI defaults `--out` to `<config folder>/deliverables`. Fronts export by default as `cover.jpg` and optimized `cover.webp`, wraps as PDF files only. PNG (and `cover.pdf`) exports are opt-in through `lossless` / `--lossless`.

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

The CLI writes `cover.jpg`, `cover.webp` and optional `cover.png`/`cover.pdf` (with `--lossless`) to `--out`, which defaults to `deliverables` beside the config. Wraps are built for every configured `platforms` x `editions` pair that has a target (or the pairs passed with `--platform` / `--edition`): default names are `paperback-wraparound.pdf`, `paperback-wraparound-d2d.pdf` and `hardcover-wraparound.pdf`, or the target's `fileName` (for example `store-pocket-wrap.pdf`). `--web-size`, `--json`, `--pages` and defaults from the cover config are supported. The CLI does not count the interior PDF, so pass `--pages` or set `cover.pages` when wraps are requested.

Editor: the `Cover` and `Wrap` tabs show live SVG previews. `Cover` previews the front at trim size; `Wrap` uses `cover.pages` or counts the generated interior PDF and shows each configured target pair with spine details and warnings. Downloading Cover saves the front JPG; downloading Wrap saves one PDF for every configured target wrap, using the configured file names.

## Python

`bookpipe` loads sidecars the same way, exposes `cover/dpi`/`targets` overrides through `bookpipe.cover.design`, and uses the design engine whenever a cover panel defines layers or raw HTML. Build stages:

```bash
bookpipe build book.printconfig
bookpipe fill book.printconfig --dry-run
```

`bookpipe build` writes fronts, PDF, EPUB, wraparounds and `publish.json`. `fill` reads `publish.json` and fills store forms per platform/edition using `keywordsByPlatform`, `categoryPaths`, prices, print options and reading age. `content.chapterMeta` rules render chapter frontmatter metadata (for example `(Clix: %key%)` from `clicky_number`). Relative chapter image links are localized so PDF and EPUB embed them.

## Store keys

`languages.<lang>.store` keys used by listings and form fill: `title`, `subtitle`, `description` (string, `{ "file": "..." }` or `{ "template": "...", "values": {...} }`), `descriptionBlurb` (per-book text for a template), `author`, `publisher`, `series`, `readingAge`, `keywords`, `keywordsByPlatform`, `categories`, `categoryPaths`, `prices`, `print`, `isbn`, `locale`. `publish.<platform>.editions` lists the editions to fill; `publish.kdp.allowCreateNew` controls KDP creation.

See also: [Book config](/guide/config), [Editor](/guide/editor), [PDF](/guide/pdf), [EPUB](/guide/epub).
