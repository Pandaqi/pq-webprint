# Book config

One `.printconfig` (or `.webprintconfig`) JSON file can define a whole book: metadata, chapters, style, enabled outputs and hooks. The same config builds PDF, EPUB and reader output in TypeScript, and PDF and EPUB output in the Python `bookpipe` package. Both packages live in this repository and share this format, its schema and the fixtures under `fixtures/`.

```ts
import { buildBook } from "@pandaqi/pq-webprint/config";

const result = await buildBook({
    config: "https://example.com/books/moon.printconfig",
    files: {
        "chapter-1.md": "# One\n\nFirst chapter.",
        "cover.png": coverBytes,
    },
});
```

`buildBook` accepts a config URL, a JSON string or a config object. For local Node paths, use `buildBookFromFiles` from `@pandaqi/pq-webprint/config/node`. `result` contains `config`, `locale`, `metadata`, `chapters`, `coverImage` and the requested `pdf`, `epub` and `reader` outputs.

From the command line, the package installs a `pq-webprint` binary:

```bash
pq-webprint validate path/to/book.printconfig
pq-webprint plan path/to/book.printconfig --lang nl
pq-webprint build path/to/book.printconfig --out out --lang nl --format pdf,epub,reader
pq-webprint cover path/to/book.printconfig --out covers --pages 240 --lossless
```

`build` writes `<slug>.pdf`, `<slug>.epub` and `<slug>.reader.json` into `--out` (default `./out`). `cover` builds front covers and wraparounds (see [Covers and wraparounds](/guide/covers)). `plan --json` prints the resolved config summary as JSON.

## Minimal config

```json
{
    "formatVersion": 1,
    "metadata": {
        "title": "The Moon Garden",
        "author": "Pandaqi",
        "language": "en"
    },
    "content": {
        "chapters": [{ "file": "chapter-1.md" }]
    },
    "style": {
        "fontFamily": "Georgia, serif",
        "fontSize": 12,
        "lineHeight": 1.5,
        "colors": { "text": "#222222", "accent": "#b4532a" }
    },
    "pdf": { "page": { "preset": "a5", "margin": "18mm" } },
    "epub": { "layout": "reflowable" },
    "reader": { "theme": "sepia", "mode": "paged" }
}
```

Chapter entries accept `id`, `file`, `title`, `numbered`, `heading`, `layout`, `format` (`auto`, `markdown`, `text`, `html`) and inline `markdown`, `html` or `text`. `content.frontMatter` and `content.backMatter` work the same way. `numbered: false` removes the number from the chapter heading while keeping the internal chapter ordinal; the numbered counter skips unnumbered chapters so the first numbered chapter is `1.`. `heading: false` omits the chapter heading (EPUB keeps a hidden heading so navigation still lists the chapter). `layout: "centered"` centers the chapter content vertically and horizontally on the PDF page (and centers it as a block in EPUB). These options also work in Markdown chapter frontmatter.

## Keys

The canonical format uses one top-level key per output. Legacy `outputs.pdf`, `outputs.epub` and `outputs.reader` blocks are still accepted as an alias and merged under the top-level keys (top-level wins). `version` is accepted as an alias for `formatVersion`.

| Key | Purpose |
| --- | --- |
| `formatVersion` | Must be `1` when present. `version` is an alias. |
| `id` | Output slug. Derived from the title when missing. |
| `extends`, `include` | Config files merged before this one. Strings or arrays. |
| `metadata` | `title`, `subtitle`, `author`, `language`, `languages`, `description`, `keywords`, `identifier`, `publisher`, `rights`, `edition`, `cover`, `releaseDate`. |
| `source` | Source adapter settings. `adapter: "content"` uses `content`; `root`, `parts` and `chapters` derive chapters when `content` is empty. Markdown and project adapters read their own keys. |
| `content` | `chapters`, `frontMatter`, `backMatter`, `chapterMeta`; each entry has a file or inline content plus optional `numbered`, `heading` and `layout` (`default` or `centered`). Markdown chapter titles can come from frontmatter `title:` or a leading heading; a duplicate leading heading is stripped automatically in PDF and EPUB output. `chapterMeta` rules render chapter YAML frontmatter values (for example `(Clix: %key%)` from `clicky_number`). |
| `style` | Shared `fontFamily`, `fontSize`, `lineHeight`, `paragraphSpacing`, `colors` and shared `css` or `cssFiles` (`styleCss`). |
| `features` | Shared switches: `cover`, `toc`, `outline`. |
| `pdf` | `enabled`, `theme`, `trim`, `page` (`preset`, `orientation`, `width`, `height`, `unit`, `margin`, `margins`), `margins` (inches: `outer`, `inner`, `top`, `bottom`), `typography`, `header`, `footer`, `pageNumbers`, `cover`, `toc` (boolean or `{ enabled, pageNumbers, icons }`), `outline`, `chapterPageBreaks`, `encryption`, `css`, `cssFiles`, `inlineCss` (PDF-only), `dropCaps`, `runningHeaders`, `rectoStarts`, `fonts`, `frontMatter`, `titlePage` (`lines`). |
| `epub` | `enabled`, `theme`, `layout` (`reflowable` or `fixed`), `spread`, `cover`, `toc` (boolean or `{ enabled, depth, visible }`), `css`, `cssFiles`, `inlineCss` (EPUB-only), `identifier`, `metadata`, `pageWidth`, `pageHeight`, `fonts`, `embedFonts`, `splitLevel`, `dropCaps`, `frontMatter`, `titlePage` (`lines`). |
| `reader` | `enabled`, `theme`, `fontSize`, `controls`, `progress`, `mode` (`scroll` or `paged`), `height`, `persistKey`. |
| `languages` | Per-language `slug`, `title`, `subtitle`, `source` overlay, `content` overlay and `store` (`title`, `subtitle`, `description`, `keywords`, `publisher`, ...). |
| `strings` | Named text values for templates and defaults such as `tocTitle`. |
| `locales` | Per-language overlay blocks: `{ "nl": { "metadata": { "title": "..." } } }`. |
| `hooks` | Hook object, module path, array of paths or `{ "module": "..." }`. The Python pipeline picks the Python module; the TypeScript pipeline picks `.js`/`.mjs`/`.cjs` entries. |
| `injections` | Snippets: `{ "slot": "beforeChapter", "file": "note.html", "format": "html" }`. Slots: `head`, `beforeFrontMatter`, `afterFrontMatter`, `beforeToc`, `afterToc`, `beforePart`, `afterPart`, `beforeChapter`, `afterChapter`, `afterBody`. |
| `cover`, `wrap`, `store` | Declarative cover design, wraparound targets and store/publish settings. Each accepts an inline object, a sidecar path (`.coverconfig`, `.wrapconfig`, `.storeconfig`) or `{ "file", ...overrides }`. See [Covers and wraparounds](/guide/covers). |
| `projectFile`, `storeProfile` | Python-only project and store profile paths. |

PDF typography keys: `font`, `boldFont`, `italicFont`, `headingFont`, `headingBoldFont`, `fontSize`, `lineHeight`, `paragraphSpacing`, `headingScale`, `align`, `textColor`, `headingColor`, `mutedColor`.

`pdf.titlePage.lines` and `epub.titlePage.lines` add centered template lines under the title page heading, for example `[{"text": "The Handheld Disk", "style": "smallCaps"}, {"text": "Volume {{seriesNumber}}", "style": "italic"}]`. A line is a string (plain style) or `{ "text", "style" }` with `style` one of `plain`, `bold`, `italic` or `smallCaps`. Lines can use the title-page tokens `title`, `subtitle`, `author`, `series`, `seriesTitle`, `seriesNumber`, `series_number`, `number`, `cycle`, `lang`, `language`, plus dotted `metadata.*`, `source.*` and `strings.*` paths.

`metadata.releaseDate` sets the planned release date (`YYYY-MM-DD`). `publish.kdp.releaseDate` and `publish.d2d.releaseDate` override it for one store. The pipeline uses the date for PDF/EPUB metadata, copyright years and store listings instead of the build date; a missing date falls back to today.

### Shared normalization

`normalizePrintConfig(config, locale?)` (exported from `@pandaqi/pq-webprint/config`) maps the shared format to the pipeline shape. Both loaders run it:

- `version` becomes `formatVersion`; `outputs.*` merges into top-level `pdf`/`epub`/`reader`.
- Missing `id` is derived from `metadata.title`.
- `source.chapters` or `source.parts` fill `content.chapters` when `content` is empty. String entries become chapter files; `source.root` is prepended.
- `languages[locale].title` and `subtitle` override the base values for that locale; `languages[locale].store` fills missing `title`, `subtitle`, `author`, `description`, `keywords` and `publisher`. `languages[locale].source` overlays `source` and `languages[locale].content` overlays content chapters. A `locales[locale]` block applies after that, so `locales[locale].metadata.title` beats `languages[locale].title`.
- `style.css` (string) and `style.cssFiles` are shared CSS (`styleCss`). Output CSS stays separate: `pdf.css` arrays and `pdf.cssFiles` become `outputs.pdf.cssFiles`, `pdf.css` strings and `pdf.inlineCss` become `outputs.pdf.inlineCss` (`pdfCss`); `epub.css` arrays and `epub.cssFiles` become `outputs.epub.cssFiles`, `epub.css` strings and `epub.inlineCss` become `outputs.epub.css` (`epubCss`).
- `pdf.trim` fills `pdf.page` when it has no preset or size. `pdf.margins` in inches becomes `page.margins` in points when no page margin is set.
- `pdf.toc` and `epub.toc` accept booleans or objects with `enabled`; an explicit `pdf.toc` or `epub.toc` overrides `features.toc: false`, which turns off TOC for outputs without their own setting.
- `hooks` keeps `.js`/`.mjs`/`.cjs` entries for TypeScript, or the first other module (or `{ "module": "..." }`) for Python.

## Outputs and fonts

Python `bookpipe build` writes outputs inside the book folder by default: `<config folder>/deliverables/<id>/<lang>/` when the project has no `outputDir`. The TypeScript CLI also defaults `--out` to `deliverables` next to the config. Fronts export as `cover.jpg` and optimized `cover.webp`; wraps export as PDF only. Lossless PNG/PDF cover files require `lossless` / `--lossless`.

`pdf.fonts` and `epub.fonts` configure `regular`, `bold`, `italic`, `boldItalic`, `display` font files plus `bodyFamily` and `displayFamily`. Font paths resolve like other file references. The plain PDF theme embeds and uses the configured fonts; EPUB uses the families and embeds fonts when `epub.embedFonts` is true.

## Cross-language support

Both pipelines build the same canonical config for PDF and reflowable EPUB, and both read `style`, languages, `locales`, inheritance, snippets and hooks. Small differences remain:

| Area | TypeScript (`@pandaqi/pq-webprint`) | Python (`bookpipe`) |
| --- | --- | --- |
| PDF engine | Own DOM-free PDF flow renderer | MuPDF-based PDF renderer with browser cover render |
| Output CSS | Shared `styleCss` and EPUB CSS feed the EPUB builder; native PDF flow renders from `style` and `typography` fields | Shared CSS plus `pdf`/`epub` CSS files and inline CSS apply to their output |
| Source | `source.root`, `parts` and `chapters` derive content; no project adapters | Same derivation plus project adapters and `projectFile`/`storeProfile` |
| EPUB | Reflowable and fixed layout | Reflowable only (`layout: "fixed"` is rejected) |
| Reader | Mountable web reader and reader output | No reader output |
| Editor | Browser editor UI | No editor UI |
| Store fill, covers, wraparound, listings | Declarative cover engine (`@pandaqi/pq-webprint/cover`, `cover` CLI command, editor Cover/Wrap tabs) | Playwright fill for D2D and KDP, declarative cover/wraparound engine, `publish.json` |
| Hooks | JS module functions `beforeBuild`, `transformChapter`, `afterPdfPage`, `beforeEpub` | Python functions `transform_book`, `pdf_head`, `pdf_slot`, `epub_css`, `epub_slot`, `after_artifact` |
| Injections | Renders `beforeChapter`, `afterChapter`, `beforeFrontMatter`, `afterFrontMatter` and `afterBody`; other slots are ignored | Renders every slot |
| Placeholders in snippets | `{{title}}`, `{{subtitle}}`, `{{author}}`, `{{language}}`, `{{chapter}}`, `{{part}}` (empty) | Also `{{series}}`, `{{series_number}}`, `{{cycle}}`, `{{number}}` |
| `projectFile`, `storeProfile`, `publish`, `store` | `store` and `publish` kept in config; store sidecars resolved | Used by build stages and store fill |

## Inheritance

`include` merges shared fragments first; `extends` merges parent configs next; the file's own keys override both. References resolve relative to the file that names them. Cycles throw an error.

```json
{
    "extends": "series.printconfig",
    "metadata": { "title": "Book Two", "volume": 2 }
}
```

Objects merge deeply. Arrays replace earlier arrays, except chapter arrays in a locale overlay: entries merge by `id`, entries without a matching id overlay by position, and extra entries append. `hooks` values combine into one pipeline.

In inherited fragments, relative `source.root` and `source.parts`/`source.chapters` paths rebase against the file that names them; chapter entries (strings or objects) stay relative to their `source.root`.

## Languages

Pick a language in one of three ways:

- Name the file `book-name.nl.printconfig`; the locale is inferred from the name.
- Put all languages in one file under `locales` and pass `locale` to `loadPrintConfig` or `buildBook`.
- Set `metadata.language` when no locale suffix or block applies.

```json
{
    "metadata": { "title": "The Moon Garden", "series": "Garden Tales" },
    "languages": {
        "en": { "slug": "moon-garden", "store": { "keywords": ["fantasy"] } },
        "nl": { "slug": "maantuin", "title": "De Maantuin", "subtitle": "Een tuinverhaal" }
    },
    "strings": { "tocTitle": "Contents of {{series}}" },
    "locales": {
        "nl": {
            "metadata": { "description": "Een verhaal over een tuin." },
            "strings": { "tocTitle": "Inhoud van {{series}}" },
            "content": {
                "chapters": [{ "id": "chapter-1", "file": "h1.nl.md", "title": "Hoofdstuk 1" }]
            }
        }
    }
}
```

`languages[locale].title` and `subtitle` override the base title and subtitle for that locale. `languages[locale].store` fills missing `keywords`, `publisher`, `subtitle` and `description` metadata.

<code v-pre>{{field}}</code> templates read metadata fields, `strings` keys and (in CSS) style tokens such as <code v-pre>{{colors.accent}}</code>, <code v-pre>{{style.fontFamily}}</code>, <code v-pre>{{style.fontSize}}</code> and <code v-pre>{{style.lineHeight}}</code>. Reader output also uses `tocTitle` and other localized strings.

## Hooks and snippets

Hooks live in separate modules so configs stay valid JSON. JavaScript modules in the TypeScript pipeline export functions directly or from a default export:

```js
export function beforeBuild(context) { context.chapters[0].html += "<p>Note</p>"; }
export function transformChapter(chapter) { return chapter.html + "<p>Hooked</p>"; }
export function afterPdfPage(info, context) { info.page.drawText(context.strings.footer ?? "", { x: 24, y: 24, size: 9 }); }
export function beforeEpub(options, context) { options.css = `${options.css ?? ""}\np { orphans: 2; }`; }
```

Set `"hooks": "hooks.js"`, an array, or `{ "module": "hooks.js" }`. A shared config can list both `"hooks.js"` and `"hooks.py"`; each pipeline picks its own file. In JavaScript, pass live hook functions with `buildBook({ config, hooks: { transformChapter } })`.

Hook context has `config`, `metadata`, `strings` and `locale`. `beforeBuild` also receives the mutable `chapters` array. `afterPdfPage` receives `doc`, `page`, `pageIndex`, `pageNumber` and `chapterTitle`.

Snippets in `injections` use `{{title}}`, `{{subtitle}}`, `{{author}}`, `{{language}}`, `{{chapter}}` (chapter title) and `{{part}}`. HTML snippets escape values; Markdown snippets keep them as text and convert to HTML. Snippets run after chapter transforms.

```json
{
    "injections": [
        { "slot": "beforeChapter", "file": "notes/chapter-note.html" },
        { "slot": "afterBody", "file": "notes/afterword.md", "format": "markdown" }
    ]
}
```

## API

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
} from "@pandaqi/pq-webprint/config";
```

```ts
import { loadPrintConfigFromFiles, buildBookFromFiles } from "@pandaqi/pq-webprint/config/node";

const config = await loadPrintConfigFromFiles("moon.printconfig", { baseDir: "books", locale: "nl" });
const result = await buildBookFromFiles("moon.printconfig", { baseDir: "books", outputs: ["pdf", "epub"] });
```

- `loadPrintConfig(source, { locale, baseUrl, sourceName, loadText })` loads a URL, JSON string or config object, resolves includes/parents, normalizes the shared format and applies the locale.
- `buildBook({ config, locale, files, loadText, loadBytes, hooks, loadHooksModule, outputs })` resolves the book and builds outputs. `config` is a URL, JSON string or config object. `files` maps names to strings, `Uint8Array` or `Blob`; `outputs` is `"all"` or an array of `"pdf"`, `"epub"`, `"reader"`.
- `buildPdfBook(book)`, `buildEpubBook(book)` and `buildReaderOutput(book)` build one output from a resolved book.
- `validatePrintConfig(config)` normalizes a copy, then checks required metadata, chapters, PDF page preset and EPUB layout. `normalizePrintConfig(config, locale?)` returns the normalized config. `parsePrintConfig` and `stringifyPrintConfig` handle JSON text.
- The Node-only `/config/node` entry adds filesystem loading for configs, chapters, CSS, images and dynamic hook modules. Local paths resolve relative to `baseDir`; `https://` references use `fetch`.

## Next

- [Editor](/guide/editor)
- [Reader](/guide/reader)
- [EPUB](/guide/epub)
