# Book config

One `.printconfig` or `.webprintconfig` JSON file can define a whole book. It holds metadata, chapters, style, enabled outputs and hooks.

The same config builds PDF, EPUB and reader output in TypeScript. The Python `bookpipe` package builds PDF and EPUB from it too.

## Quick start

```ts
import { buildBook } from "@pandaqi/pq-webprint/config"

const result = await buildBook({
    config: "https://example.com/books/moon.printconfig",
    files: {
        "chapter-1.md": "# One\n\nFirst chapter.",
        "cover.png": coverBytes,
    },
})
```

`buildBook` accepts a config URL, a JSON string or a config object. `result` contains the resolved metadata plus the `pdf`, `epub` and `reader` outputs. For local Node paths, use `buildBookFromFiles` from `@pandaqi/pq-webprint/config/node`.

The package also installs a `pq-webprint` CLI:

```bash
pq-webprint validate path/to/book.printconfig
pq-webprint plan path/to/book.printconfig --lang nl
pq-webprint build path/to/book.printconfig --out out --lang nl --format pdf,epub,reader
pq-webprint cover path/to/book.printconfig --out covers --pages 240 --lossless
```

The CLI defaults `--out` to `deliverables` next to the config. See the [CLI guide](/guide/cli) for every command.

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

## Chapters

Chapter entries accept:

- `id`, `file`, `title`
- `numbered` and `heading`
- `layout`: `default` or `centered`
- `format`: `auto`, `markdown`, `text` or `html`
- Inline `markdown`, `html` or `text`

`content.frontMatter` and `content.backMatter` work the same way. Chapter entries may also be plain file path strings.

How the main options behave:

- `numbered: false` removes the number from the heading. The chapter keeps its internal ordinal. The numbered counter skips unnumbered chapters, so the first numbered chapter is `1.`.
- `heading: false` omits the chapter heading. EPUB keeps a hidden heading so navigation still lists the chapter.
- `layout: "centered"` centers the chapter content on the PDF page and centers it as a block in EPUB.
- Markdown chapters can take a title from frontmatter `title:` or a leading heading. A duplicate leading heading is stripped in PDF and EPUB output.
- All these options also work in Markdown chapter frontmatter.

### Chapter metadata

`content.chapterMeta` renders chapter YAML frontmatter values as metadata lines. For example, a rule can show `(Tag: %key%)` from a `tag` frontmatter key.

Frontmatter is removed from output and kept in the chapter params. For richer badges, icons and signoffs, use [chapter decorations](/guide/decorations).

## Config keys

The canonical format uses one top-level key per output. Legacy `outputs.pdf`, `outputs.epub` and `outputs.reader` blocks still work as aliases and merge under the top-level keys. Top-level keys win. `version` is accepted as an alias for `formatVersion`.

| Key | Purpose |
| --- | --- |
| `formatVersion` | Must be `1` when present. `version` is an alias. |
| `id` | Output slug. Derived from the title when missing. |
| `extends`, `include` | Config files merged before this one. A string or an array. |
| `metadata` | `title`, `subtitle`, `author`, `language`, `languages`, `description`, `keywords`, `identifier`, `publisher`, `rights`, `edition`, `cover`, `releaseDate`. |
| `source` | Source adapter settings. `adapter: "content"` uses `content`. `root`, `parts` and `chapters` derive chapters when `content` is empty. |
| `content` | `chapters`, `frontMatter`, `backMatter`, `chapterMeta`, `epitaph` and `signoff`. |
| `style` | Shared `fontFamily`, `fontSize`, `lineHeight`, `paragraphSpacing`, `colors`, `css` and `cssFiles`. |
| `features` | Shared switches: `cover`, `toc`, `outline`. |
| `pdf` | PDF layout and rendering settings. |
| `epub` | EPUB layout and packaging settings. |
| `reader` | Reader options. |
| `languages` | Per-language slug, title, subtitle, source overlay, content overlay and store metadata. |
| `strings` | Named text values for templates and defaults such as `tocTitle`. |
| `locales` | Per-language overlay blocks such as `{ "nl": { "metadata": { "title": "..." } } }`. |
| `hooks` | Hook object, module path, array of paths or `{ "module": "..." }`. |
| `injections` | Snippets for slots in PDF and EPUB output. |
| `cover`, `wrap`, `store` | Cover design, wraparound targets and store settings. Inline object, sidecar path or `{ "file", ...overrides }`. |
| `projectFile`, `storeProfile` | Python-only project and store profile paths. |

### PDF keys

- Layout: `enabled`, `theme`, `trim`, `page` (`preset`, `orientation`, `width`, `height`, `unit`, `margin`, `margins`), `margins` in inches (`outer`, `inner`, `top`, `bottom`), `typography`.
- Book parts: `frontMatter`, `titlePage` (`lines`), `chapterPageBreaks`, `rectoStarts`.
- Page furniture: `header`, `footer`, `pageNumbers`, `toc`, `outline`, `runningHeaders`.
- Text and art: `dropCaps`, `fonts`.
- Styling: `css`, `cssFiles`, `inlineCss` and `theme`.
- Security: `encryption`.

PDF typography keys: `font`, `boldFont`, `italicFont`, `headingFont`, `headingBoldFont`, `fontSize`, `lineHeight`, `paragraphSpacing`, `headingScale`, `align`, `textColor`, `headingColor`, `mutedColor`.

### EPUB keys

- `enabled`, `theme`, `layout` (`reflowable` or `fixed`), `spread`, `cover`, `toc`, `identifier`, `metadata`.
- `css`, `cssFiles`, `inlineCss`.
- `fonts`, `embedFonts`, `splitLevel`, `dropCaps`, `chapterDividers`, `sceneBreaks`, `poems`, `authorDetails`.
- `frontMatter`, `titlePage` (`lines`), `pageWidth`, `pageHeight`.

`toc` accepts a boolean or `{ "enabled", "depth", "visible" }`.

### Reader keys

- `enabled`, `theme`, `fontSize`, `controls`, `progress`, `mode` (`scroll` or `paged`), `height`, `persistKey`.

## Title page lines

`pdf.titlePage.lines` and `epub.titlePage.lines` add centered template lines under the title page heading.

```json
{
    "pdf": {
        "titlePage": {
            "lines": [
                { "text": "Garden Tales", "style": "smallCaps" },
                { "text": "Volume {{seriesNumber}}", "style": "italic" }
            ]
        }
    }
}
```

- A line is a string or `{ "text", "style" }`.
- `style` is `plain`, `bold`, `italic` or `smallCaps`.
- Tokens: `title`, `subtitle`, `author`, `series`, `seriesTitle`, `seriesNumber`, `series_number`, `number`, `cycle`, `lang`, `language`.
- Dotted paths such as `metadata.*`, `source.*` and `strings.*` also work.

## Release date

`metadata.releaseDate` sets the planned release date as `YYYY-MM-DD`. `publish.kdp.releaseDate` and `publish.d2d.releaseDate` override it for one store. The pipeline uses this date for PDF and EPUB metadata, copyright years and store listings instead of the build date. A missing date falls back to today.

## Shared normalization

`normalizePrintConfig(config, locale?)` maps the shared format to the pipeline shape. Both loaders run it.

- `version` becomes `formatVersion`. `outputs.*` merges into top-level `pdf`, `epub` and `reader`.
- Missing `id` is derived from `metadata.title`.
- `source.chapters` or `source.parts` fill `content.chapters` when `content` is empty. String entries become chapter files. `source.root` is prepended.
- `languages[locale].title` and `subtitle` override the base values for that locale.
- `languages[locale].store` fills missing `title`, `subtitle`, `author`, `description`, `keywords` and `publisher`.
- `languages[locale].source` overlays `source`. `languages[locale].content` overlays content chapters.
- `locales[locale]` applies after that, so `locales[locale].metadata.title` beats `languages[locale].title`.
- `style.css` and `style.cssFiles` become shared CSS.
- `pdf.css` arrays and `pdf.cssFiles` become `outputs.pdf.cssFiles`. `pdf.css` strings and `pdf.inlineCss` become `outputs.pdf.inlineCss`.
- `epub.css` arrays and `epub.cssFiles` become `outputs.epub.cssFiles`. `epub.css` strings and `epub.inlineCss` become `outputs.epub.css`.
- `pdf.trim` fills `pdf.page` when it has no preset or size.
- `pdf.margins` in inches becomes `page.margins` in points when no page margin is set.
- `pdf.toc` and `epub.toc` accept booleans or objects with `enabled`. An explicit `pdf.toc` or `epub.toc` overrides `features.toc: false`.
- `hooks` keeps `.js`, `.mjs` and `.cjs` entries for TypeScript. Python picks the first other module or `{ "module": "..." }`.

## Outputs and fonts

- Python `bookpipe build` writes to `<config folder>/deliverables/<id>/<lang>/` when the project has no `outputDir`.
- The TypeScript CLI defaults `--out` to `deliverables` next to the config.
- Front covers export as `cover.jpg` and optimized `cover.webp`.
- Wraparounds export as PDF only.
- Lossless PNG and PDF cover files need `lossless` or `--lossless`.

`pdf.fonts` and `epub.fonts` accept `regular`, `bold`, `italic`, `boldItalic`, `display`, `bodyFamily` and `displayFamily`. Font paths resolve like other file references. The plain PDF theme embeds and uses configured fonts. EPUB uses the families and embeds fonts when `epub.embedFonts` is `true`.

## Inherited configs

`include` merges shared fragments first. `extends` merges parent configs next. Keys in the file itself override both. References resolve relative to the file that names them. Cycles throw an error.

```json
{
    "extends": "series.printconfig",
    "metadata": { "title": "Book Two", "volume": 2 }
}
```

Merge rules:

- Objects merge deeply.
- Arrays replace earlier arrays.
- Chapter arrays in a locale overlay are the exception. Entries merge by `id`, entries without a match overlay by position, and extra entries append.
- `hooks` values combine into one pipeline.
- In inherited fragments, relative `source.root` and `source.parts` or `source.chapters` paths rebase against the file that names them.
- Chapter entries stay relative to their `source.root`.

## Languages

Pick a language in one of three ways:

- Name the file `book-name.nl.printconfig`. The locale is inferred from the name.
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

- `languages[locale].title` and `subtitle` override the base values for that locale.
- `languages[locale].store` fills missing `keywords`, `publisher`, `subtitle` and `description`.
- <code v-pre>{{field}}</code> templates read metadata fields, `strings` keys and style tokens in CSS.
- CSS tokens include <code v-pre>{{colors.accent}}</code>, <code v-pre>{{style.fontFamily}}</code>, <code v-pre>{{style.fontSize}}</code> and <code v-pre>{{style.lineHeight}}</code>.
- Reader output also uses `tocTitle` and other localized strings.

## Hooks and snippets

Hooks live in separate modules so configs stay valid JSON. JavaScript modules export functions directly or from a default export.

```js
export function beforeBuild(context) {
    context.chapters[0].html += "<p>Note</p>"
}

export function transformChapter(chapter) {
    return chapter.html + "<p>Hooked</p>"
}

export function afterPdfPage(info, context) {
    info.page.drawText(context.strings.footer ?? "", { x: 24, y: 24, size: 9 })
}

export function beforeEpub(options, context) {
    options.css = `${options.css ?? ""}\np { orphans: 2 }`
}
```

Set `"hooks": "hooks.js"`, an array or `{ "module": "hooks.js" }`. A shared config can list both `"hooks.js"` and `"hooks.py"`. Each pipeline picks its own file. In JavaScript, pass live hook functions with `buildBook({ config, hooks: { transformChapter } })`.

Hook context has `config`, `metadata`, `strings` and `locale`. `beforeBuild` also receives the mutable `chapters` array. `afterPdfPage` receives `doc`, `page`, `pageIndex`, `pageNumber` and `chapterTitle`.

Snippets in `injections` use these tokens: <code v-pre>{{title}}</code>, <code v-pre>{{subtitle}}</code>, <code v-pre>{{author}}</code>, <code v-pre>{{language}}</code>, <code v-pre>{{chapter}}</code> and <code v-pre>{{part}}</code>.

- HTML snippets escape values.
- Markdown snippets keep values as text and convert to HTML.
- Snippets run after chapter transforms.

```json
{
    "injections": [
        { "slot": "beforeChapter", "file": "notes/chapter-note.html" },
        { "slot": "afterBody", "file": "notes/afterword.md", "format": "markdown" }
    ]
}
```

Injection slots: `head`, `beforeFrontMatter`, `afterFrontMatter`, `beforeToc`, `afterToc`, `beforePart`, `afterPart`, `beforeChapter`, `afterChapter`, `afterBody`.

## Chapter decorations

`content.epitaph` adds a section around the start of a chapter. `content.signoff` adds one at the end. Both use the same fields and also work per chapter in config or Markdown frontmatter.

```json
{
    "content": {
        "epitaph": {
            "placement": "below",
            "layout": "inline"
        },
        "signoff": {
            "counter": true,
            "text": "End of chapter {{count}}"
        }
    }
}
```

For full details and examples, see [Chapter decorations](/guide/decorations).

## Cross-language support

Both pipelines build the same canonical config for PDF and reflowable EPUB. Both read shared style, languages, locales, inheritance, snippets and hooks. Some differences remain.

| Area | TypeScript (`@pandaqi/pq-webprint`) | Python (`bookpipe`) |
| --- | --- | --- |
| PDF engine | DOM-free PDF flow renderer | MuPDF-based renderer with browser cover rendering |
| Output CSS | Shared `styleCss` and EPUB CSS feed the EPUB builder. Native PDF flow renders from `style` and `typography` fields. | Shared CSS plus `pdf` and `epub` CSS files and inline CSS apply to their output. |
| Source | `source.root`, `parts` and `chapters` derive content. No project adapters. | Same derivation plus project adapters and `projectFile` and `storeProfile`. |
| EPUB | Reflowable and fixed layout. | Reflowable only. `layout: "fixed"` is rejected. |
| Reader | Web reader and reader output. | No reader output. |
| Editor | Browser editor. | No editor UI. |
| Store fill, covers, listings | Cover engine, `cover` CLI command and editor Cover and Wrap tabs. | Playwright fill for D2D and KDP, cover engine and `publish.json`. |
| Hooks | JS functions: `beforeBuild`, `transformChapter`, `afterPdfPage`, `beforeEpub`. | Python functions: `transform_book`, `pdf_head`, `pdf_slot`, `epub_css`, `epub_slot`, `after_artifact`. |
| Injections | Renders `beforeChapter`, `afterChapter`, `beforeFrontMatter`, `afterFrontMatter` and `afterBody`. Other slots are ignored. | Renders every slot. |
| Snippet tokens | <code v-pre>{{title}}</code>, <code v-pre>{{subtitle}}</code>, <code v-pre>{{author}}</code>, <code v-pre>{{language}}</code>, <code v-pre>{{chapter}}</code>, <code v-pre>{{part}}</code>. | Also <code v-pre>{{series}}</code>, <code v-pre>{{series_number}}</code>, <code v-pre>{{cycle}}</code>, <code v-pre>{{number}}</code>. |
| `projectFile`, `storeProfile`, `publish`, `store` | Kept in config. Store sidecars resolve. | Used by build stages and store fill. |

## Next

- [Chapter decorations](/guide/decorations)
- [Covers and wraparounds](/guide/covers)
- [API reference](/guide/api)
- [Editor](/guide/editor)
