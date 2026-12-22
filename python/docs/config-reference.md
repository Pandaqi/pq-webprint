# Config reference

Three JSON files work together:

1. **Book config** (`<id>.printconfig`): public book data and layout.
2. **Store profile** (`store/<id>.printconfig` or `storeProfile`): private
   store data. The loader deep-merges it into the book config.
3. **Project file** (`bookpipe.project.json`): shared paths, plugins, store
   tables and defaults.

Unknown keys fail validation. `formatVersion` must be `1` (`version` is
accepted as an alias). The JSON Schema is
`python/bookpipe/config/schema.json`. The same `.printconfig` format is shared
with `@pandaqi/pq-webprint`; both loaders normalize the same keys, so one
config can build in both pipelines (see "Shared format with pq-webprint").

## Book config

| Key | Type | Meaning |
| --- | --- | --- |
| `formatVersion` | `1` | Required (`version` is accepted as an alias). |
| `id` | string | Optional. Lower-case slug; derived from `metadata.title` when missing. |
| `author` | string | Fallback author. |
| `projectFile` | string | Optional path to the project file, relative to the config. |
| `storeProfile` | string | Optional path to a store profile, relative to the config. Without it, `storeDir/<id>.printconfig` is used when it exists. |
| `source` | object | Source adapter settings. `adapter` defaults to `content` when chapters exist, else `markdown` or a project adapter. |
| `languages` | object | One entry per language code (`en`, `nl`, any code). At least one. |
| `pdf` | object | PDF layout. |
| `epub` | object | EPUB layout. |
| `cover` | object or string | Cover and wraparound settings, or a path to a `.coverconfig` sidecar. |
| `wrap` | object or string | Wraparound layout settings, or a path to a `.wrapconfig` sidecar. |
| `store` | object or string | Store listing defaults, or a path to a `.storeconfig` sidecar. |
| `injections` | array | Snippet list. |
| `hooks` | object | Python hook module. A string, list or `{ "module": "hooks.py" }` is accepted; Python picks the first non-`.js` reference. |
| `publish` | object | Platform editions and KDP create policy. `publish.kdp.releaseDate` and `publish.d2d.releaseDate` optionally override `metadata.releaseDate`. |

Shared keys accepted by both loaders: `metadata` (`title`, `subtitle`,
`author`, `language`, `description`, `keywords`, `publisher`, `releaseDate`), `content`
(`chapters`, `frontMatter`, `backMatter` with files, inline Markdown, HTML or
text, or plain file path strings), `style` (including `css` and `cssFiles`),
`features`, `strings`, `reader`, and `outputs` as a legacy alias for top-level
`pdf`/`epub`/`reader` (top-level wins). `languages.<code>.title` and `subtitle`
override metadata for that language; `languages.<code>.content` overlays
content chapters; `locales.<code>.metadata.title` wins over
`languages.<code>.title`; `languages.<code>.store` fills missing `title`,
`subtitle`, `author`, `description`, `keywords` and `publisher`. `source.title`,
`subtitle`, `author` and `blurb` fill missing metadata, and inherited `source`
chapter paths stay relative to their rebased `source.root`. `style.css` and
`style.cssFiles` are shared CSS; `pdf` and `epub` `css`, `cssFiles` and
`inlineCss` stay output-specific. A canonical config with
`hooks: ["hooks.js", "hooks.py"]` resolves to `{ "module": "hooks.py" }` here.

### Source

For the built-in Markdown adapter:

```json
{
  "adapter": "markdown",
  "root": "book",
  "title": "My Book",
  "subtitle": "A short subtitle",
  "series": "My Series",
  "seriesNumber": 1,
  "blurb": "Back cover and store text.",
  "parts": [
    {
      "title": "Part One",
      "blurb": "Part blurb.",
      "poemFile": "front/poem.md",
      "chapters": [
        { "file": "chapters/01.md" },
        { "file": "chapters/02.md", "title": "A chapter title" }
      ]
    }
  ]
}
```

Paths resolve from the config folder. A plugin adapter adds its own keys; the
JSON Schema allows extra source keys (`additionalProperties: true`).

Chapter entries accept optional `numbered` (default `true`), `heading` (default
`true`) and `layout` (`default` or `centered`). Unnumbered chapters keep their
internal ordinal but drop the `N. ` prefix from headings, TOC, navigation and
running headers; numbered chapters count only numbered chapters. `heading: false`
omits the chapter heading and divider (EPUB keeps a `.hidden-heading` so the
chapter stays in navigation). `layout: centered` centers the chapter content
vertically and horizontally on the PDF page and as a block in EPUB. The same
options can be set in Markdown chapter frontmatter.

The built-in `content` adapter reads `content` directly and is selected
automatically when chapters exist. When `content` is empty, `source.parts` or
`source.chapters` (strings or chapter objects) fill it, with `source.root`
prepended. Fixed-layout EPUB and the web reader are TypeScript-only; store listings and
fill are Python-only. Covers and wraparounds build in both `bookpipe` and
`@pandaqi/pq-webprint` from the same design config. `cover`, `wrap` and `store`
sidecars merge like inline objects; relative asset paths in a sidecar resolve
from that sidecar.

### Languages

```json
"languages": {
  "en": {
    "slug": "my-book",
    "dir": "optional override",
    "title": "Optional language title",
    "source": { "root": "book-en" },
    "store": { "title": "Store title" }
  }
}
```

`slug` is required and names the local files (`<slug>-<lang>.pdf`). Any
language code works. Store labels, KDP language values, marketplaces and
currencies come from `stores.locales` in the project file or
`languages.<lang>.store.locale`; built-in defaults exist for `en` and `nl`.

### PDF

| Key | Default | Meaning |
| --- | --- | --- |
| `theme` | `plain` | Theme name from the project, or `plain`. |
| `trim` | `5.5x8.5in` | Page trim: `5.5x8.5in`, `half-letter`, `6x9in`, `letter`, `a4`, `a5`. |
| `frontMatter` | `["title", "copyright", "toc"]` | Ordered names or objects with `type`, `template`, `heading`, `image`, `class`. |
| `titlePage` | none | `{ "lines": [...] }` centered template lines under the title page heading. Each line is a string or `{ "text", "style" }` with `style` `plain`, `bold`, `italic` or `smallCaps`. Tokens: `title`, `subtitle`, `author`, `series`, `seriesNumber`, `number`, `cycle`, `lang`, `language`, `metadata.*`, `source.*`, `strings.*`. |
| `runningHeaders` | `{ "enabled": true, "show": ["part", "chapter"], "outside": true }` | Running header switch and fields. |
| `toc` | `{ "pageNumbers": true, "icons": false }` | Contents page switches. |
| `pageNumbers` | `true` | Page numbers. |
| `rectoStarts` | `["title", "toc", "part", "chapter"]` | Items that start on a right-hand page: `title`, `copyright`, `toc`, `part`, `poem`, `chapter` (every chapter, including unnumbered chapters and design lessons) or `chapter:first` (first chapter of each part only). When an item would start on a left-hand page, a blank filler page is added before it. |
| `dropCaps` | `true` | First-paragraph drop cap. |
| `chapterDividers` | `true` | Chapter divider image. |
| `sceneBreaks` | `true` | Scene break markers. |
| `poems` | `true` | Part poems (EPUB also has this key). |
| `authorDetails` | `true` | Author line on the title page. |
| `fonts` | none | `regular`, `bold`, `italic`, `boldItalic`, `display`, `bodyFamily`, `displayFamily`. |
| `margins` | theme | `outer`, `inner`, `top`, `bottom` in inches. |
| `css` | `[]` | Extra CSS files, relative to the config. |

### EPUB

| Key | Default | Meaning |
| --- | --- | --- |
| `theme` | `plain` | Theme name, or `plain`. |
| `frontMatter` | `["title", "copyright"]` | Front matter names or objects. |
| `titlePage` | none | `{ "lines": [...] }` centered template lines under the title page heading (same tokens and line styles as PDF). |
| `toc` | `{ "depth": 2, "visible": true }` | Navigation depth and contents visibility. |
| `cover` | `true` | Embed the cover image. |
| `embedFonts` | `false` | Embed configured fonts. |
| `splitLevel` | `2` | Pandoc split level. |
| `dropCaps` | `true` | Drop cap on first chapter paragraph. |
| `chapterDividers`, `sceneBreaks`, `poems`, `authorDetails` | `true` | Layout switches. |
| `fonts`, `css` | none / `[]` | Fonts and extra CSS. |

### Cover

| Key | Default | Meaning |
| --- | --- | --- |
| `theme` | `plain` | Cover theme. |
| `editions` | `["front"]` | Any names; `front` is the standalone cover, other names build wraps when a target exists. Built-in editions: `paperback`, `hardcover`. |
| `platforms` | `["kdp"]` | Any names; built-in targets exist for `kdp` and `d2d`. Each configured platform x non-front edition pair with a target builds a wrap. |
| `variant`, `opacity` | theme | Theme background variant and texture opacity (0..1). |
| `paper` | theme default | `white`, `cream`, `groundwood`. |
| `pages` | manifest page count | Page count override for wraps. |
| `lossless` | `false` | Opt in to extra PNG cover and wrap files plus `cover.pdf`. Default exports only `cover.jpg`, `cover.webp` and wrap PDFs. |
| `front`, `back`, `spine` | theme | Theme overrides, or design panels with `background`, `layers` and optional `html`. Text layers support `stroke`, `strokeWidth`, `strokeAlign`, `glow: { color, blur }`; centered single-line text uses the font's cap height for optical centering in both engines. |
| `dpi`, `trim`, `pages`, `image`, `blurb`, `lossless` | - | Front/wrap render settings. `pages` sets wrap page count; `trim` overrides `pdf.trim`. |
| `assets`, `fonts`, `vars` | - | Named images, font files and template variables for the design. |
| `targets` | built-in tables | Per-platform and per-edition overrides: `spinePerPage`, `spineExtra`, `bleedX`, `bleedY`, `wrap`, `hinge`, `minPages`, `maxPages`, `spineTextMinPages`, `papers`, `defaultPaper`, `safe`, `spineMargin`, `strict`, `barcode`, `fileName`, `fileKey`. KDP targets are strict (text in a margin stops the build); D2D and generic targets warn only. Text boxes are checked while the wrap scene compiles; tolerance is 0.002 in. Default wrap names are `<edition>-wraparound.pdf` (kdp) and `<edition>-wraparound-<platform>.pdf`; `fileName`/`fileKey` override the base name and manifest key. |
| `content.chapterMeta` | - | Rules `{ "param", "template" }` that render Markdown frontmatter values as chapter metadata; frontmatter is removed from output and kept in `Chapter.params`. |

Text layers support opt-in `autoSize: { "sizes": [225, 195, 175], "maxWidth": 0.84 }` (or a `sizes` array) that picks the first stepped font size whose widest line fits the content width fraction. Without it, wrap checks only flag safe-area/spine overflow and suggest reducing the size or adding `autoSize`.

A design cover (`front`/`back`/`spine` panels, layers or `targets`) builds at
any listed `pdf.trim` and uses the target table for measurements. Plain theme
covers still need a trim with checked measurements; `5.5x8.5in` is supported.
Target pairs without a table are skipped with a warning.

Markdown chapter titles can come from frontmatter `title:` or a leading
heading. When both are set and match, Python PDF and EPUB strip the duplicate
leading heading so the chapter title is rendered once. `pdf.fonts` / `epub.fonts`
configure `regular`, `bold`, `italic`, `boldItalic`, `display` files and
`bodyFamily`/`displayFamily`; plain PDF embeds and uses them, and EPUB embeds
them when `epub.embedFonts` is true.

### Injections

Each injection has `slot`, `file` and optional `format` (`html` default, or
`markdown`).

| Slot | PDF target | EPUB target |
| --- | --- | --- |
| `head` | `<head>` | `<head>` of every XHTML file, including `nav.xhtml` |
| `beforeFrontMatter` | before front matter | start of the book Markdown |
| `afterFrontMatter` | after front matter | after front matter |
| `beforeToc` | before the contents page | inside `nav.xhtml` before the TOC `<nav>` |
| `afterToc` | after the contents page | inside `nav.xhtml` after the TOC `<nav>` |
| `beforePart`, `afterPart` | around a part | around a part |
| `beforeChapter`, `afterChapter` | around a chapter | around a chapter |
| `afterBody` | after the body | end of the book Markdown |

Snippets can use `{{title}}`, `{{author}}`, `{{language}}`, `{{series}}`,
`{{series_number}}`, `{{cycle}}`, `{{number}}`, `{{part}}` and `{{chapter}}`.
HTML targets escape values; Markdown targets keep them as text.

All snippets for a slot are joined first. The slot hook (`pdf_slot` for PDF,
`epub_slot` for both EPUB targets) runs once per slot, also when the slot has
no snippet. It receives `context.data` with:

- HTML targets: `values`, `html` (combined text), `text` (same).
- EPUB Markdown target: `values`, `markdown` (combined text), `text` (same).

A returned string replaces the slot text.

### Hooks

The hook file is one Python module named by `hooks.module`. Only functions
that exist are called. Every hook receives one `context` object with `loaded`,
`book`, `lang`, `stage`, `slot`, `work` and `data` (`data["artifact"]` and
`data["files"]` for `after_artifact`).

| Function | Called | Return |
| --- | --- | --- |
| `transform_book(context)` | before build stages | a book model or `None` |
| `pdf_head(context)` | PDF render | HTML string for `<head>` |
| `pdf_slot(context)` | each PDF slot | HTML string or `None` |
| `epub_css(context)` | EPUB render | CSS string or `None` |
| `epub_slot(context)` | each EPUB slot | text string or `None` |
| `after_artifact(context)` | after a stage writes files | optional extra file path |

Hooks affect local files only and cannot change store safety rules.

### Publish

```json
"publish": {
  "kdp": { "editions": ["ebook", "paperback", "hardcover"], "allowCreateNew": false, "releaseDate": "2030-06-01" },
  "d2d": { "editions": ["ebook", "paperback"], "releaseDate": "2030-06-15" }
}
```

`publish.kdp.releaseDate` and `publish.d2d.releaseDate` override
`metadata.releaseDate` (`YYYY-MM-DD`); both fall back to today when missing.
The date feeds PDF/EPUB metadata, copyright years, the listing and store fill
fields. `allowCreateNew` permits a new KDP eBook when the title is not on the
bookshelf. Existing entries are always opened; `--create` overrides it for one
run. D2D has no hardcover.

### Store section

Under `languages.<lang>.store`:

| Key | Meaning |
| --- | --- |
| `title`, `subtitle`, `author`, `cycle` | Store title data. |
| `description` | HTML string, `{ "file": "...", "format": "html\|text\|markdown" }`, or `{ "template": "...", "format": "html\|text\|markdown", "values": { "name": "value" } }`. Tokens use `{{name}}` and are HTML-escaped when substituted into an HTML template; `---` becomes an em dash and `_text_` becomes italics. Built-in tokens: `title`, `subtitle`, `author`, `series`, `seriesNumber`/`number`, `blurb`/`descriptionBlurb`, `shortBlurb`, `publisher`, `language`. |
| `descriptionBlurb` | Long unique blurb for this book. It fills `{{descriptionBlurb}}` and `{{blurb}}` in a description template. Falls back to the book blurb. |
| `keywords` | Keyword list. |
| `keywordsByPlatform` | Per-platform keyword overrides (`kdp`, `d2d`). |
| `categories` | Category names, matched against configured category paths. |
| `series` | `{ "title", "number" }`. |
| `readingAge` | `{ "min", "max" }`. D2D's create form needs this; `min: 9` maps to the `9-12` age range, `min: 13` and up maps to `13 and Up`. |
| `publisher` | Publisher or imprint. |
| `isbn` | `{ "paperback", "hardcover", "ebook" }`. |
| `print` | `trimSize`, `bleed`, `paper`, `paperKdp`, `paperHardcover`, `coverFinish`. |
| `prices` | Per platform: `kdp` and `d2d` each map `ebook`, `paperback`, `hardcover` to a number. Missing values fall back to listing suggested prices. D2D ignores `hardcover`. |
| `locale` | `label`, `kdp`, `marketplace`, `currency` override. |
| `categoryPaths` | Per-platform category overrides, merged over the project tables. |
| `storeText` | Free-form store strings for a theme or plugin. |

## Project file

The project file sits at the project root. It also anchors the shared store
browser profile (`.publish-profile/`), so every book in the project uses the
same store login. Without a project file each book config folder is its own
project root and gets a separate browser profile and login.

When you add or move `bookpipe.project.json` to a higher folder, move the old
`.publish-profile/` from the old root (for example a book folder) to the new
project root. The saved login then stays in use; no new login is needed.

```json
{
  "formatVersion": 1,
  "outputDir": "deliverables",
  "storeDir": "store",
  "plugins": ["pipelines"],
  "adapters": { "my-adapter": { "module": "my_pkg.adapter", "options": {} } },
  "themes": { "my-theme": { "module": "my_pkg.theme", "defaultsFile": "my_pkg/theme.json" } },
  "defaults": {},
  "stores": {
    "d2d": { "oldSearchTerms": [] },
    "locales": {
      "en": { "label": "English", "kdp": "english", "marketplace": "US", "currency": "USD" }
    },
    "categoryPaths": {
      "kdp": {
        "ebook": { "en": { "fantasy": ["Fiction", "Fantasy", "Epic"] } },
        "print": { "en": { "fantasy": ["Fiction", "Fantasy", "Print Epic"] } }
      },
      "d2d": {
        "en": { "fantasy": { "code": "FIC009000", "path": "FICTION / Fantasy / General" } }
      }
    }
  }
}
```

- `outputDir` is optional. When omitted, outputs stay next to the book config
  at `<config folder>/deliverables/<id>/<lang>/`. Relative `outputDir` values
  resolve from the project file folder.
- `plugins`: folders added to `sys.path` for adapter and theme modules.
- `adapters` / `themes`: registry. A theme may also read `theme.json` beside
  its module with `pdf`, `epub` and `cover` default blocks.
- `stores.locales`: add any language code with `label`, `kdp`,
  `marketplace` and `currency`. A book can override it in `store.locale`.
- `stores.categoryPaths.kdp.<ebook|print>.<lang>`: category name (lower-case)
  to a path list. KDP uses up to three matching paths. An empty table for a
  language means "no list yet" and leaves categories empty.
- `stores.categoryPaths.d2d.<lang>`: category name (lower-case) to
  `{ "code": "BISACCODE", "path": "FICTION / ..." }`. D2D uses up to five
  unique codes.
- `stores.d2d.oldSearchTerms`: terms an older draft may have; fill removes
  them before adding the configured keywords.

## Generated files and state

- `<outputDir>/<id>/manifest.json`: output files, page counts, sizes, hashes,
  geometry and stage fingerprints.
- `<outputDir>/<id>/publish.json`: generated listing, including planned
  `release_date` (global) and `release_dates` (per platform), plus per-platform
  `release_date` in fill entries. A mismatch with the config stops `fill`; a
  changed listed file stops `build`.
- `<outputDir>/.publish-state.json`: sorted `book:lang:d2d:edition` keys at
  the D2D review page.
- `<outputDir>/.kdp-state.json`: `book:lang` to `{ "ebook", "paperback",
  "hardcover" }` KDP ids. Old per-format keys keep their eBook id on first
  load.

Store cookies live in the shared browser profile at the project root
(`.publish-profile/` by default). Never put cookies or profiles in configs or
Git; ignore `.publish-profile/` in `.gitignore`.
