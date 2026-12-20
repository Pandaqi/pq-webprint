# Book config

One `.printconfig` (or `.webprintconfig`) JSON file can define a whole book: metadata, chapters, style, enabled outputs and hooks. The same config builds PDF, EPUB and reader output.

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

## Minimal config

```json
{
    "version": 1,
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
    "outputs": {
        "pdf": { "page": { "preset": "a5", "margin": "18mm" } },
        "epub": { "layout": "reflowable" },
        "reader": { "theme": "sepia", "mode": "paged" }
    }
}
```

Chapter entries accept `id`, `file`, `title`, `format` (`auto`, `markdown`, `text`, `html`) and inline `markdown`, `html` or `text`. `content.frontMatter` and `content.backMatter` work the same way.

## Keys

| Key | Purpose |
| --- | --- |
| `version` | Must be `1` when present. |
| `extends`, `include` | Config files merged before this one. Strings or arrays. |
| `metadata` | `title`, `subtitle`, `author`, `language`, `languages`, `description`, `keywords`, `identifier`, `publisher`, `rights`, `edition`, `cover`. |
| `content` | `chapters`, `frontMatter`, `backMatter`; each entry has a file or inline content. |
| `style` | Shared `fontFamily`, `fontSize`, `lineHeight`, `paragraphSpacing`, `colors` and `css` or `cssFiles`. |
| `features` | Shared switches: `cover`, `toc`, `outline`. |
| `outputs.pdf` | `enabled`, `page` (`preset`, `orientation`, `width`, `height`, `unit`, `margin`, `margins`), `typography`, `header`, `footer`, `pageNumbers`, `cover`, `toc`, `outline`, `chapterPageBreaks`, `encryption`. |
| `outputs.epub` | `enabled`, `layout` (`reflowable` or `fixed`), `spread`, `cover`, `toc`, `css`, `cssFiles`, `identifier`, `metadata`, `pageWidth`, `pageHeight`. |
| `outputs.reader` | `enabled`, `theme`, `fontSize`, `controls`, `progress`, `mode` (`scroll` or `paged`), `height`, `persistKey`. |
| `hooks` | Hook object, module path or array of module paths. |
| `strings` | Named text values for templates and defaults such as `tocTitle`. |
| `locales` | Per-language overlay blocks: `{ "nl": { "metadata": { "title": "..." } } }`. |

PDF typography keys: `font`, `boldFont`, `italicFont`, `headingFont`, `headingBoldFont`, `fontSize`, `lineHeight`, `paragraphSpacing`, `headingScale`, `align`, `textColor`, `headingColor`, `mutedColor`.

## Inheritance

`include` merges shared fragments first; `extends` merges parent configs next; the file's own keys override both. References resolve relative to the file that names them. Cycles throw an error.

```json
{
    "extends": "series.printconfig",
    "metadata": { "title": "Book Two", "volume": 2 }
}
```

Objects merge deeply. Arrays replace earlier arrays, except chapter arrays in a locale overlay: entries merge by `id`, entries without a matching id overlay by position, and extra entries append. `hooks` values combine into one pipeline.

## Languages

Pick a language in one of three ways:

- Name the file `book-name.nl.printconfig`; the locale is inferred from the name.
- Put all languages in one file under `locales` and pass `locale` to `loadPrintConfig` or `buildBook`.
- Set `metadata.language` when no locale suffix or block applies.

```json
{
    "metadata": { "title": "The Moon Garden", "series": "Garden Tales" },
    "strings": { "tocTitle": "Contents of {{series}}" },
    "locales": {
        "nl": {
            "metadata": { "title": "De Maantuin" },
            "strings": { "tocTitle": "Inhoud van {{series}}" },
            "content": {
                "chapters": [{ "id": "chapter-1", "file": "h1.nl.md", "title": "Hoofdstuk 1" }]
            }
        }
    }
}
```

<code v-pre>{{field}}</code> templates read metadata fields, `strings` keys and (in CSS) style tokens such as <code v-pre>{{colors.accent}}</code>, <code v-pre>{{style.fontFamily}}</code>, <code v-pre>{{style.fontSize}}</code> and <code v-pre>{{style.lineHeight}}</code>. Reader output also uses `tocTitle` and other localized strings.

## Hooks

Hooks live in separate JavaScript modules so configs stay valid JSON. Export functions directly or from a default export:

```js
export function beforeBuild(context) { context.chapters[0].html += "<p>Note</p>"; }
export function transformChapter(chapter) { return chapter.html + "<p>Hooked</p>"; }
export function afterPdfPage(info, context) { info.page.drawText(context.strings.footer ?? "", { x: 24, y: 24, size: 9 }); }
export function beforeEpub(options, context) { options.css = `${options.css ?? ""}\np { orphans: 2; }`; }
```

Set `"hooks": "hooks.js"` or an array in the config. In JavaScript, pass live hook functions with `buildBook({ config, hooks: { transformChapter } })`.

Hook context has `config`, `metadata`, `strings` and `locale`. `beforeBuild` also receives the mutable `chapters` array. `afterPdfPage` receives `doc`, `page`, `pageIndex`, `pageNumber` and `chapterTitle`.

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
    parsePrintConfig,
    stringifyPrintConfig,
} from "@pandaqi/pq-webprint/config";
```

```ts
import { loadPrintConfigFromFiles, buildBookFromFiles } from "@pandaqi/pq-webprint/config/node";

const config = await loadPrintConfigFromFiles("moon.printconfig", { baseDir: "books", locale: "nl" });
const result = await buildBookFromFiles("moon.printconfig", { baseDir: "books", outputs: ["pdf", "epub"] });
```

- `loadPrintConfig(source, { locale, baseUrl, sourceName, loadText })` loads a URL, JSON string or config object, resolves includes/parents and applies the locale.
- `buildBook({ config, locale, files, loadText, loadBytes, hooks, loadHooksModule, outputs })` resolves the book and builds outputs. `config` is a URL, JSON string or config object. `files` maps names to strings, `Uint8Array` or `Blob`; `outputs` is `"all"` or an array of `"pdf"`, `"epub"`, `"reader"`.
- `buildPdfBook(book)`, `buildEpubBook(book)` and `buildReaderOutput(book)` build one output from a resolved book.
- `validatePrintConfig(config)` checks required metadata, chapters, PDF page preset and EPUB layout. `parsePrintConfig` and `stringifyPrintConfig` handle JSON text.
- The Node-only `/config/node` entry adds filesystem loading for configs, chapters, CSS, images and dynamic hook modules. Local paths resolve relative to `baseDir`; `https://` references use `fetch`.

## Next

- [Editor](/guide/editor)
- [Reader](/guide/reader)
- [EPUB](/guide/epub)
