# Covers and wraparounds

The `cover` block describes a cover in JSON. The same config becomes SVG in TypeScript, the browser editor and Python `bookpipe`. Then Chrome or the browser canvas turns it into images and PDFs. New designs need no code changes.

![The Small Lantern cover built from the example printconfig](/screenshots/cover.jpg)

## Quick start

```bash
pq-webprint cover book.printconfig --out out --pages 240 --paper cream --lossless
```

The CLI writes front covers and every configured wraparound PDF. `--pages` sets the interior page count used for spine width. The TypeScript CLI does not count the interior PDF, so pass `--pages` or set `cover.pages` when you build wraps.

From TypeScript:

```ts
import { buildCoverFiles } from "@pandaqi/pq-webprint/cover"
import { loadPrintConfigFromFiles } from "@pandaqi/pq-webprint/config/node"
import { createChromeCoverRenderer } from "@pandaqi/pq-webprint/cover/node"

const config = await loadPrintConfigFromFiles("book.printconfig")
const result = await buildCoverFiles({
    config,
    cover: config.cover,
    renderer: createChromeCoverRenderer(),
    pages: 240,
})
```

In the browser editor, open the `Cover` and `Wrap` tabs for live previews and downloads.

## Config shape

A cover config can live inline in `.printconfig` or in separate sidecar files:

- `.coverconfig` holds the cover design: `dpi`, `trim`, `fonts`, `assets`, `vars`, `texts`, `front`, `back`, `spine`, `blurb`, `css`, `targets`, `paper`, `lossless`, `editions`, `platforms` and `pages`.
- `.wrapconfig` holds wraparound settings and target overrides. Its keys merge into the cover block.
- `.storeconfig` holds publishing and store form data: `publish` platforms and editions, plus per-language store metadata such as descriptions, keywords, categories, prices, print options and KDP form answers.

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

- Sidecar `fonts` and `assets` entries take a path or `{ "path", "width", "height" }`.
- Asset and font references resolve relative to the sidecar file.
- Inline overrides resolve relative to the printconfig.
- Sidecars support `extends` and `include` like normal configs.
- A plain `.printconfig` without sidecars still works.

## Platforms, editions and output names

`cover.editions` and `cover.platforms` are lists of names. Any string works when `targets` defines a measurement table for that platform and edition pair.

Built-in tables exist for:

- `kdp`: `paperback`, `hardcover`
- `d2d`: `paperback`

A new platform or edition starts from generic defaults: white and cream paper, 0.125 inch bleed, no spine extra. Set its real values in `targets`.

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

- A platform block can hold fields directly for every edition, or an `all` block.
- Only the fields you set override the base or generic table.
- A pair with no target is skipped with a warning.

Target override keys:

- Spine and pages: `spinePerPage`, `spineExtra`, `minPages`, `maxPages`, `spineTextMinPages`, `pages`.
- Geometry: `bleed`, `bleedX`, `bleedY`, `wrap`, `hinge`, `trim`.
- Safety: `papers`, `defaultPaper`, `safe`, `spineMargin`, `strict`.
- Extras: `barcode`, `fileName`, `fileKey`.

Wrap file names:

- `kdp`: `<edition>-wraparound.pdf`
- Other platforms: `<edition>-wraparound-<platform>.pdf`
- `fileName` overrides the base name. Folders and `.pdf` or `.png` suffixes are stripped.
- `fileKey` overrides the manifest entry key.
- Custom platforms and editions need no code changes in TypeScript, Python, the CLI or the editor.

## Panels and layers

`front`, `back` and `spine` each accept `background`, `textColor`, `css`, `assets`, `fonts`, and either `layers` (or `elements`) or raw `html` or `htmlFile`.

A layer takes its `type` or infers it:

- `image`: `image`, `src` or `asset`
- `text`: `text` or `value`
- `rect` or `shape`: `fill`, optional gradient, `stroke`, `radius`
- `html`: raw markup
- `group`: `children`, `layers` or `elements`

Shared layer keys:

- Position: `x`, `y`, `dx`, `dy`, `anchorX`, `anchorY`, `scale`, `rotate`, `flipX`, `flipY`.
- `x` and `y` are fractions of the content box. Use `space: "panel"` to measure against the panel box.
- Size: `w`, `h` as fractions of the box, or `wPx`, `hPx` at 300-DPI design pixels.
- Styling: `opacity`, `blendMode`, `glow`, `filter`.
- Clipping: `clip` with `wPx`, `hPx`, `w`, `h`, `anchorX`, `anchorY`, `dx`, `dy`.
- Visibility: `when` or `if` hides a layer for empty or false values.
- Templating: `template: false` disables token replacement for text or HTML.

Text layers add:

- `font`, `size`, `fill` or `fillGradient` with `colors` and `direction`, `gradientHeight`.
- `stroke`, `strokeWidth`, `strokeAlign`, `glow`.
- `lineHeight`, `lineHeightLowercase`, `splitWords`, `smallCaps`, `smallWords`, `align`, `letterSpacing`.
- `smallWords`: `{ "words": ["of", "the", ...], "scale": 0.6 }` renders those words smaller (whole line, font size and line height) when `splitWords` is on. Use it for short connecting words in display titles. `true` uses a default list at 0.6.
- `wrap` for a paragraph box using `w` and `h`, `textTransform` and `autoSize`.

Centered single-line text is optically centered on its anchor using the font cap height. That keeps horizontal and rotated spine text, badges and headings centered in both engines.

### Auto-size text

`autoSize` is opt-in. It tries stepped font sizes from largest to smallest and uses the first size whose widest line fits `maxWidth`.

```json
{
    "autoSize": {
        "sizes": [225, 195, 175, 155, 135, 115],
        "maxWidth": 0.84
    }
}
```

- A plain `sizes` array works too.
- `maxWidth` is a fraction of the content box width.
- Use `space: "panel"` to measure against the panel.
- Without `autoSize`, the engine never changes a font size. Safe-area checks only flag overflow and suggest lowering the size or adding `autoSize`.

Image layers add `fit`: `fill`, `cover` or `contain`. When only one dimension is set, the image keeps its intrinsic aspect ratio.

Raw HTML panels and layers receive `assets` data URLs and template fields. Custom markup can sit next to declarative layers.

## Template tokens

Strings use <code v-pre>{{path|filter}}</code>. Paths read metadata, source, `texts`, `vars` and flattened vars.

Examples:

- <code v-pre>{{title}}</code>
- <code v-pre>{{number}}</code>
- <code v-pre>{{blurb}}</code>
- <code v-pre>{{vars.frameY}}</code>
- <code v-pre>{{assets.painting}}</code>

Filters: `upper`, `lower`, `trim`, `title`, `default:fallback`, `add:n`, `binary:bits`, `pad:width`, `replace:a=b`.

## Geometry and trim

`trim` accepts `5.5x8.5in`, `half-letter`, `6x9in`, `letter`, `a4`, `a5` or `WxHin`. It falls back to `pdf.trim` or the PDF page size.

Standalone fronts render at trim-only size. Wraps add platform bleed, spine and wrap areas.

Built-in measurements:

- **KDP paperback**: 0.125 in bleed. Spine is 0.002252 in per page for white, 0.0025 for cream and 0.00235 for groundwood. Text safe margin is 0.125 in. Spine margin is 0.0625 in. Strict: violations fail the build.
- **KDP hardcover**: 0.591 in wrap and 0.4 in hinge. Text stays 0.125 in inside the board edge and 0.0625 in inside the spine edge. Strict: violations fail the build.
- **D2D paperback**: 0.125 in bleed. Spine is 1/450 in per page plus 0.02. Safe margin is 0.25 in. Spine margin is 0.0625 in. Warnings only, not strict.

The build collects text boxes while the wrap scene compiles. It warns when text enters the spine margin or crosses a panel safe boundary.

For strict targets such as KDP, it is an error and the build stops. The message suggests reducing the font size or adding `autoSize`. Tolerance is 0.002 in. Target overrides use `safe`, `spineMargin`, `wrap`, `hinge` and `strict`.

Wrap pages come from `--pages` or `cover.pages` in the TypeScript CLI and library. Python build and the editor can also count the built interior PDF.

Paper comes from:

1. `--paper`
2. `cover.paper` or `cover.storePaperKey`
3. Store `print` paper fields such as `paperEdition`, `paperPlatform`, `paperKdp`, `paperHardcover` and `paper`
4. The platform default

Both engines build the wrap PDF page at the exact spec size in inches. Back, spine and front panels share one scene with content frames offset by the bleed.

## Fonts and chapter titles

`pdf.fonts` and `epub.fonts` accept `regular`, `bold`, `italic`, `boldItalic`, `display`, `bodyFamily` and `displayFamily`. Paths resolve from the config or sidecar. The plain PDF theme embeds and uses configured fonts. EPUB uses the families and embeds fonts when `epub.embedFonts` is `true`.

Markdown chapters can declare a title in YAML frontmatter, as a leading `#` or `##` heading, or both. Both forms are recognized.

When the leading heading matches the title, ignoring markup, case and whitespace, Python PDF and EPUB remove the duplicate body heading. TypeScript PDF keeps one heading. EPUB and reader output never add a second one.

## Outputs

Python `bookpipe build` writes to `<config folder>/deliverables/<id>/<lang>/` when the project has no `outputDir`. The TypeScript CLI defaults `--out` to `<config folder>/deliverables`.

- Fronts export as `cover.jpg` and optimized `cover.webp`.
- Wraps export as PDF files only.
- PNG and `cover.pdf` exports are opt-in through `lossless` or `--lossless`.

### TypeScript output

`buildCoverFiles` returns:

- `front`: `cover.jpg` and `cover.webp`. `lossless` adds `cover.png` and `cover.pdf`.
- `wraps`: each platform and edition PDF, plus a PNG when `lossless` is on, with `platform`, `edition`, `details` for spine and cover size, and `files`.
- `scenes`: the compiled SVG scenes.
- `warnings`: skipped target pairs and safe-area warnings.

Use `buildCoverFront` or `buildCoverWraps` for one half of the work. Use `compileFrontScene` or `compileWrapScene` when you only need the SVG scene. The cover entry also exports `parseTrim`, `trimOf`, `wrapDetails`, `renderTemplate`, `buildCoverContext`, `createBrowserCoverRenderer`, `browserCoverRenderer` and `svgToDataUrl`.

### CLI output

```bash
pq-webprint cover book.printconfig --out out --pages 257 --edition paperback,hardcover \
    --platform kdp,d2d --paper cream --lossless
```

The CLI writes to `--out`, default `deliverables` beside the config. Wraps build for every configured platform and edition pair with a target. `--platform` and `--edition` narrow the pairs.

Default names are `paperback-wraparound.pdf`, `paperback-wraparound-d2d.pdf` and `hardcover-wraparound.pdf`. A target `fileName` overrides the name.

Also supported: `--web-size`, `--json`, `--pages` and defaults from the cover config.

### Editor output

- `Cover` previews the front at trim size. Download saves the front JPG.
- `Wrap` uses `cover.pages` or counts the generated interior PDF. It shows each configured target pair with spine details and warnings.
- Download on `Wrap` saves one PDF for every configured target, using configured file names.

## Python

`bookpipe` loads sidecars the same way and exposes `cover`, `dpi` and `targets` overrides through `bookpipe.cover.design`. It uses the design engine whenever a cover panel defines layers or raw HTML.

```bash
bookpipe build book.printconfig
bookpipe fill book.printconfig --dry-run
```

- `bookpipe build` writes fronts, PDF, EPUB, wraparounds and `publish.json`.
- `bookpipe fill` reads `publish.json` and fills store forms per platform and edition. It uses `keywordsByPlatform`, `categoryPaths`, prices, print options and reading age.
- Relative chapter image links are localized so PDF and EPUB embed them.
- `content.chapterMeta` renders chapter frontmatter metadata. For richer chapter marks, see [Chapter decorations](/guide/decorations).

## Store keys

`languages.<lang>.store` keys used by listings and form fill:

- Identity: `title`, `subtitle`, `author`, `publisher`, `series`, `readingAge`, `isbn`, `locale`. `readingAge` is `{ "min", "max" }` (KDP takes minimum 0-15 and maximum 7-17).
- Text: `description`, `descriptionBlurb`. A description can be a string, `{ "file": "..." }` or `{ "template": "...", "values": { ... } }`.
- Market: `keywords`, `keywordsByPlatform`, `categories`, `categoryPaths`, `prices`, `print`.
- Pools: `keywords`, `keywordsByPlatform.<platform>` and `categories` take a fixed list or `{ "must": [...], "option": [...] }`. `must` names come first; `option` names follow in a stable per-book order. KDP uses its first seven keywords and up to three mapped category paths per form; D2D uses all keywords and up to five BISAC codes.
- KDP forms: `kdp` sets the KDP answers: `accessibility.images` (`unknown`, `none`, `some`, `all`), `aiContent` (`false` or an object with `texts`, `images`, `translations` levels), `drm`, `adultContent`, `publicDomain`, `lowContent`, `largePrint`, `kdpSelect` and `royaltyRate` (`35` or `70`). `expandedDistribution` toggles KDP Expanded Distribution. `editions` overrides store fields per edition, with an optional `kdp` or `d2d` block; the `kdp` answers are set once for the whole book.

`publish.<platform>.editions` lists the editions to fill. `publish.kdp.allowCreateNew` controls KDP title creation. Full field tables are in `python/docs/config-reference.md` in the repository.

## Next

- [Book config](/guide/config)
- [Editor](/guide/editor)
- [API reference](/guide/api)
- [CLI](/guide/cli)
