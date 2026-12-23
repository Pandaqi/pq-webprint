# Config reference

Three JSON files work together:

1. **Book config** (`<id>.printconfig`): public book data and layout.
2. **Store profile** (`store/<id>.printconfig` or `storeProfile`): private store data. The loader deep-merges it into the book config.
3. **Project file** (`bookpipe.project.json`): shared paths, plugins, store tables and defaults.

Unknown keys fail validation. `formatVersion` must be `1`. `version` is accepted as an alias. The JSON Schema is `python/bookpipe/config/schema.json`.

The same `.printconfig` format is shared with `@pandaqi/pq-webprint`. Both loaders normalize the same keys, so one config can build in both pipelines. See "Shared format with pq-webprint" for details.

## Book config

| Key | Type | Meaning |
| --- | --- | --- |
| `formatVersion` | `1` | Required. `version` is accepted as an alias. |
| `id` | string | Optional. Lower-case slug. Derived from `metadata.title` when missing. |
| `author` | string | Fallback author. |
| `projectFile` | string | Optional path to the project file, relative to the config. |
| `storeProfile` | string | Optional path to a store profile, relative to the config. Without it, `storeDir/<id>.printconfig` is used when it exists. |
| `source` | object | Source adapter settings. `adapter` defaults to `content` when chapters exist, else `markdown` or a project adapter. |
| `languages` | object | One entry per language code such as `en`, `nl` or any other code. At least one is required. |
| `pdf` | object | PDF layout. |
| `epub` | object | EPUB layout. |
| `cover` | object or string | Cover and wraparound settings, or a path to a `.coverconfig` sidecar. |
| `wrap` | object or string | Wraparound layout settings, or a path to a `.wrapconfig` sidecar. |
| `store` | object or string | Store listing defaults, or a path to a `.storeconfig` sidecar. |
| `injections` | array | Snippet list. |
| `hooks` | object | Python hook module. A string, list or `{ "module": "hooks.py" }` is accepted. Python picks the first non-`.js` reference. |
| `publish` | object | Platform editions and KDP create policy. `publish.kdp.releaseDate` and `publish.d2d.releaseDate` optionally override `metadata.releaseDate`. |

Shared keys accepted by both loaders:

- `metadata`: `title`, `subtitle`, `author`, `language`, `description`, `keywords`, `publisher`, `releaseDate`.
- `content`: `chapters`, `frontMatter`, `backMatter`, `chapterMeta`, `epitaph`, `signoff`. Entries accept files, inline Markdown, HTML or text, or plain file path strings.
- `style`: shared style including `css` and `cssFiles`.
- `features`, `strings`, `reader`.
- `outputs`: legacy alias for top-level `pdf`, `epub` and `reader`. Top-level blocks win.

Language and metadata rules:

- `languages.<code>.title` and `subtitle` override metadata for that language.
- `languages.<code>.content` overlays content chapters.
- `locales.<code>.metadata.title` wins over `languages.<code>.title`.
- `languages.<code>.store` fills missing `title`, `subtitle`, `author`, `description`, `keywords` and `publisher`.
- `source.title`, `subtitle`, `author` and `blurb` fill missing metadata.
- Inherited `source` chapter paths stay relative to their rebased `source.root`.
- `style.css` and `style.cssFiles` are shared CSS.
- `pdf` and `epub` `css`, `cssFiles` and `inlineCss` stay output-specific.
- A canonical config with `hooks: ["hooks.js", "hooks.py"]` resolves to `{ "module": "hooks.py" }` here.

## Source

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

Paths resolve from the config folder. A plugin adapter adds its own keys. The JSON Schema allows extra source keys (`additionalProperties: true`).

Chapter entries accept optional `numbered` (default `true`), `heading` (default `true`) and `layout` (`default` or `centered`).

- Unnumbered chapters keep their internal ordinal but drop the `N. ` prefix from headings, TOC, navigation and running headers.
- Numbered chapters count only numbered chapters.
- `heading: false` omits the chapter heading and divider. EPUB keeps a `.hidden-heading` so the chapter stays in navigation.
- `layout: centered` centers chapter content vertically and horizontally on the PDF page and as a block in EPUB.
- The same options work in Markdown chapter frontmatter.

The built-in `content` adapter reads `content` directly. It is selected automatically when chapters exist.

When `content` is empty, `source.parts` or `source.chapters` fill it. String entries and chapter objects both work. `source.root` is prepended.

- Fixed-layout EPUB and the web reader: TypeScript only.
- Store listings and store fill: Python only.
- Covers and wraparounds: both packages, from the same design config.

`cover`, `wrap` and `store` sidecars merge like inline objects. Relative asset paths in a sidecar resolve from that sidecar.

## Languages

```json
{
    "languages": {
        "en": {
            "slug": "my-book",
            "dir": "optional override",
            "title": "Optional language title",
            "source": { "root": "book-en" },
            "store": { "title": "Store title" }
        }
    }
}
```

`slug` is required and names the local files (`<slug>-<lang>.pdf`). Any language code works.

Store labels, KDP language values, marketplaces and currencies come from `stores.locales` in the project file or `languages.<lang>.store.locale`. Built-in defaults exist for `en` and `nl`.

## PDF

| Key | Default | Meaning |
| --- | --- | --- |
| `theme` | `plain` | Theme name from the project, or `plain`. |
| `trim` | `5.5x8.5in` | Page trim: `5.5x8.5in`, `half-letter`, `6x9in`, `letter`, `a4` or `a5`. |
| `frontMatter` | `["title", "copyright", "toc"]` | Ordered names or objects with `type`, `template`, `heading`, `image` and `class`. |
| `titlePage` | none | `{ "lines": [...] }` centered template lines under the title page heading. Each line is a string or `{ "text", "style" }` with style `plain`, `bold`, `italic` or `smallCaps`. |
| `runningHeaders` | `{ "enabled": true, "show": ["part", "chapter"], "outside": true }` | Running header switch and fields. |
| `toc` | `{ "pageNumbers": true, "icons": false }` | Contents page switches. |
| `pageNumbers` | `true` | Page numbers. |
| `rectoStarts` | `["title", "toc", "part", "chapter"]` | Items that start on a right-hand page: `title`, `copyright`, `toc`, `part`, `poem`, `chapter` or `chapter:first`. `chapter` covers every chapter, including unnumbered chapters. `chapter:first` covers only the first chapter of each part. A blank filler page is added when needed. |
| `dropCaps` | `true` | First-paragraph drop cap. |
| `chapterDividers` | `true` | Chapter divider image. |
| `sceneBreaks` | `true` | Scene break markers. |
| `poems` | `true` | Part poems. EPUB also has this key. |
| `authorDetails` | `true` | Author line on the title page. |
| `fonts` | none | `regular`, `bold`, `italic`, `boldItalic`, `display`, `bodyFamily`, `displayFamily`. |
| `margins` | theme | `outer`, `inner`, `top`, `bottom` in inches. |
| `css` | `[]` | Extra CSS files, relative to the config. |

Title page tokens: `title`, `subtitle`, `author`, `series`, `seriesNumber`, `number`, `cycle`, `lang`, `language`, `metadata.*`, `source.*`, `strings.*`.

## EPUB

| Key | Default | Meaning |
| --- | --- | --- |
| `theme` | `plain` | Theme name, or `plain`. |
| `frontMatter` | `["title", "copyright"]` | Front matter names or objects. |
| `titlePage` | none | `{ "lines": [...] }` centered template lines under the title page heading. Same tokens and line styles as PDF. |
| `toc` | `{ "depth": 2, "visible": true }` | Navigation depth and contents visibility. |
| `cover` | `true` | Embed the cover image. |
| `embedFonts` | `false` | Embed configured fonts. |
| `splitLevel` | `2` | Pandoc split level. |
| `dropCaps` | `true` | Drop cap on the first chapter paragraph. |
| `chapterDividers`, `sceneBreaks`, `poems`, `authorDetails` | `true` | Layout switches. |
| `fonts`, `css` | none / `[]` | Fonts and extra CSS. |

## Content

| Key | Default | Meaning |
| --- | --- | --- |
| `content.chapterMeta` | none | Rules `{ "param", "template" }` that render Markdown frontmatter values as chapter metadata. Frontmatter is removed from output and kept in `Chapter.params`. |
| `content.epitaph`, `content.signoff` | none | Chapter decoration templates. See Chapter decorations below. Chapter entries and Markdown frontmatter can also set `epitaph` and `signoff`. |

## Chapter decorations

`content.epitaph` renders a section around the chapter heading. It goes below the heading by default. `content.signoff` renders the same system at the chapter end.

A chapter can set its own value in config (`epitaph` or `signoff` on the chapter entry) or in Markdown frontmatter. Frontmatter keys can be plain or prefixed, such as `epitaph-image:`, `epitaph-alt:` and `epitaph-style-marginTop:`.

Frontmatter values can be:

- Plain text
- An image path or Markdown image
- An HTML string starting with `<`
- A nested map such as `epitaph: { image, text, style: { ... } }`
- `false` to disable the decoration

The parser reads nested maps, dotted keys and block scalars (`|` and `>`).

| Key | Default | Meaning |
| --- | --- | --- |
| `mode` | `explicit` | `explicit` uses only chapters that set the decoration. `all` applies the pattern to every chapter with resolved content. |
| `placement` | `below` | `below` or `above` the heading. Epitaph only. Signoff is always at chapter end. |
| `layout` | `stack` | `stack` or `inline` for image and text on one line. |
| `text`, `template` | none | Text content. Defaults to `{{count}}` for counters, otherwise `{{value}}` when a value exists. |
| `image`, `imageAlt` | none | Image path or URL and alt text. Relative paths resolve from the config or chapter folder. Images embed in PDF and EPUB without a figcaption. |
| `html` | none | Custom HTML layout. Replaces text and image markup. |
| `param` | none | Read the value from this frontmatter key. Chapters missing the key or value are skipped. |
| `values` | none | List indexed by 1-based chapter position, or map keyed by chapter number, id, title or index. JSON text and comma-separated strings work in editor string fields. |
| `counter` | none | `true` for start 1 and step 1, a start number, `{ "start", "step" }`, or strings such as `"true"` and `"1,2"`. |
| `chapterNumber` | `false` | Use the 1-based chapter number as the value when none is set. |
| `class` | none | Extra CSS class names on the wrapper. |
| `style` | none | Margins, padding, width, max width, alignment, color, font, gap, `imageWidth`, `imageMaxWidth`, `imageHeight`, `imageBorderRadius`, `textFontFamily`, `textFontSize`, `textColor`, `textLetterSpacing` and related keys. |

Style details:

- Numeric values are points in PDF output.
- The TypeScript PDF renderer applies margins, width, max width, image width, image max width, image height, gap, alignment, text font, text size, text color and line height. It maps fonts to standard PDF font families.
- CSS-only keys such as padding, borders, backgrounds, opacity, letter spacing and transforms apply to EPUB, reader and this Python renderer.

Tokens:

- `{{value}}`, `{{count}}`
- `{{number}}`, `{{chapter}}`, `{{index}}` (all 1-based chapter number)
- `{{title}}`, `{{id}}`
- `{{param.NAME}}`, `{{params.NAME}}`
- Direct frontmatter keys
- Legacy `%key%` for the resolved value

HTML templates escape token values. Text values escape as HTML text.

Output markup uses `.chapter-epitaph` or `.chapter-signoff`. It adds `.chapter-epitaph-before-heading` for above-heading epitaphs and `.chapter-epitaph-inline` or `.chapter-signoff-inline` for inline layout. Any custom class is added too.

- EPUB embeds decoration images as package media with alt text and no figcaption. Above-heading epitaphs move before the chapter heading in the XHTML.
- PDF renders above-heading epitaphs before the heading and below-heading epitaphs after the heading and divider.
- Python and TypeScript resolve the same keys and tokens.

## Cover

| Key | Default | Meaning |
| --- | --- | --- |
| `theme` | `plain` | Cover theme. |
| `editions` | `["front"]` | Any names. `front` is the standalone cover. Other names build wraps when a target exists. Built-in editions: `paperback`, `hardcover`. |
| `platforms` | `["kdp"]` | Any names. Built-in targets exist for `kdp` and `d2d`. Each configured platform and non-front edition pair with a target builds a wrap. |
| `variant`, `opacity` | theme | Theme background variant and texture opacity from 0 to 1. |
| `paper` | theme default | `white`, `cream` or `groundwood`. |
| `pages` | manifest page count | Page count override for wraps. |
| `lossless` | `false` | Opt in to extra PNG cover and wrap files plus `cover.pdf`. Default exports only `cover.jpg`, `cover.webp` and wrap PDFs. |
| `front`, `back`, `spine` | theme | Theme overrides, or design panels with `background`, `layers` and optional `html`. |
| `dpi`, `trim`, `pages`, `image`, `blurb`, `lossless` | none | Front and wrap render settings. `pages` sets wrap page count. `trim` overrides `pdf.trim`. |
| `assets`, `fonts`, `vars` | none | Named images, font files and template variables for the design. |
| `targets` | built-in tables | Per-platform and per-edition overrides. |

Design panel details:

- Text layers support `stroke`, `strokeWidth`, `strokeAlign` and `glow: { color, blur }`.
- Centered single-line text uses the font cap height for optical centering in both engines.
- Text layers support opt-in `autoSize: { "sizes": [225, 195, 175], "maxWidth": 0.84 }` or a plain `sizes` array. It picks the first stepped font size whose widest line fits the content width fraction.
- Without `autoSize`, wrap checks only flag safe-area or spine overflow. They suggest a smaller size or adding `autoSize`.

Target keys: `spinePerPage`, `spineExtra`, `bleedX`, `bleedY`, `wrap`, `hinge`, `minPages`, `maxPages`, `spineTextMinPages`, `papers`, `defaultPaper`, `safe`, `spineMargin`, `strict`, `barcode`, `fileName`, `fileKey`.

- KDP targets are strict. Text in a margin stops the build.
- D2D and generic targets warn only.
- Text boxes are checked while the wrap scene compiles. Tolerance is 0.002 in.
- Default wrap names are `<edition>-wraparound.pdf` for KDP and `<edition>-wraparound-<platform>.pdf` for other platforms.
- `fileName` and `fileKey` override the base name and manifest key.

A design cover (`front`, `back` or `spine` panels, layers or `targets`) builds at any listed `pdf.trim`. It uses the target table for measurements.

Plain theme covers still need a trim with checked measurements. `5.5x8.5in` is supported. Target pairs without a table are skipped with a warning.

Markdown chapter titles can come from frontmatter `title:` or a leading heading. When both are set and match, Python PDF and EPUB strip the duplicate leading heading. The title then renders once.

`pdf.fonts` and `epub.fonts` configure `regular`, `bold`, `italic`, `boldItalic`, `display` files, and `bodyFamily` and `displayFamily`. Plain PDF embeds and uses them. EPUB embeds them when `epub.embedFonts` is true.

## Injections

Each injection has `slot`, `file` and optional `format` (`html` default, or `markdown`).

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

Snippets can use `{{title}}`, `{{author}}`, `{{language}}`, `{{series}}`, `{{series_number}}`, `{{cycle}}`, `{{number}}`, `{{part}}` and `{{chapter}}`. HTML targets escape values. Markdown targets keep them as text.

All snippets for a slot are joined first. The slot hook (`pdf_slot` for PDF, `epub_slot` for both EPUB targets) runs once per slot, even when the slot has no snippet. It receives `context.data` with:

- HTML targets: `values`, `html` (combined text), `text` (same).
- EPUB Markdown target: `values`, `markdown` (combined text), `text` (same).

A returned string replaces the slot text.

## Publishing lessons

The D2D create flow tolerates existing values and hides optional fields. It waits for validation messages. It retries bookshelf navigation on server errors.

Store fills stop before final Publish, Release or Submit buttons. See `docs/publishing-lessons.md` for the full rules.

## Hooks

The hook file is one Python module named by `hooks.module`. Only functions that exist are called. Every hook receives one `context` object with `loaded`, `book`, `lang`, `stage`, `slot`, `work` and `data`. `data["artifact"]` and `data["files"]` are used for `after_artifact`.

| Function | Called | Return |
| --- | --- | --- |
| `transform_book(context)` | before build stages | A book model or `None` |
| `pdf_head(context)` | PDF render | HTML string for `<head>` |
| `pdf_slot(context)` | each PDF slot | HTML string or `None` |
| `epub_css(context)` | EPUB render | CSS string or `None` |
| `epub_slot(context)` | each EPUB slot | Text string or `None` |
| `after_artifact(context)` | after a stage writes files | Optional extra file path |

Hooks affect local files only and cannot change store safety rules.

## Publish

```json
{
    "publish": {
        "kdp": { "editions": ["ebook", "paperback", "hardcover"], "allowCreateNew": false, "releaseDate": "2030-06-01" },
        "d2d": { "editions": ["ebook", "paperback"], "releaseDate": "2030-06-15" }
    }
}
```

- `publish.kdp.releaseDate` and `publish.d2d.releaseDate` override `metadata.releaseDate` as `YYYY-MM-DD`. Both fall back to today when missing.
- The date feeds PDF and EPUB metadata, copyright years, the listing and store fill fields.
- `allowCreateNew` permits a new KDP ebook when the title is not on the bookshelf.
- Existing entries are always opened. `--create` overrides that for one run.
- `--adopt [edition=]ID` takes over an unfinished KDP draft by id; its ids are kept in `.kdp-state.json`.
- D2D has no hardcover.
- The D2D create flow is idempotent. An existing draft auto-resumes.
- Uploaded cover, audience, language and series values are checked before re-entry.
- Age range is filled after BISAC only when visible.
- START EBOOK waits for validation text.
- Bookshelf navigation retries server errors.

## Store section

Under `languages.<lang>.store`:

| Key | Meaning |
| --- | --- |
| `title`, `subtitle`, `author`, `cycle` | Store title data. |
| `description` | HTML string, `{ "file": "...", "format": "html\|text\|markdown" }`, or `{ "template": "...", "format": "html\|text\|markdown", "values": { "name": "value" } }`. Tokens use `{{name}}` and are HTML-escaped in an HTML template. A triple hyphen becomes a long dash and `_text_` becomes italics. Built-in tokens: `title`, `subtitle`, `author`, `series`, `seriesNumber`, `number`, `blurb`, `descriptionBlurb`, `shortBlurb`, `publisher`, `language`. |
| `descriptionBlurb` | Long unique blurb for this book. It fills `{{descriptionBlurb}}` and `{{blurb}}` in a description template. Falls back to the book blurb. |
| `keywords` | Keyword list, or a pool `{ "must": [...], "option": [...] }` like `categories`. KDP fills its seven keyword fields with the first seven terms; D2D uses the full list as search terms. |
| `keywordsByPlatform` | Per-platform keyword overrides for `kdp` and `d2d`. Each value is a list or a pool. |
| `categories` | A list of category names, or a pool `{ "must": [...], "option": [...] }`: `must` names always come first in their order; `option` names fill the remaining slots in a stable per-book order. Each store takes the names it has paths or codes for (KDP up to three per form, D2D up to five). |
| `series` | `{ "title", "number" }`. |
| `readingAge` | `{ "min", "max" }`. KDP Details take a minimum from 0 (Baby) to 15 and a maximum from 7 to 17; 18+ is no longer offered. Print editions get the range only when both ends are set. D2D's create form takes one band: with both ends, the band closest to the midpoint wins (`9-12` and `8-17` both map to `9-12`); a minimum alone picks the first band that reaches it. KDP's Children's categories use 0-2, 3-5, 6-8 and 9-12; Teen & Young Adult uses 13-17. |
| `publisher` | Publisher or imprint. |
| `expandedDistribution` | Boolean for KDP Expanded Distribution. Default: `true` for paperbacks, `false` for eBooks, hardcovers and other stores. The driver ticks the pricing header box, which enrolls every marketplace box below it. KDP only shows the box on the paperback pricing page. |
| `kdp` | Answers for the KDP form questions: `accessibility.images`, `aiContent`, `drm`, `adultContent`, `publicDomain`, `lowContent`, `largePrint`, `kdpSelect`, `royaltyRate`. See [KDP form options](#kdp-form-options). |
| `isbn` | `{ "paperback", "hardcover", "ebook" }`. |
| `print` | `trimSize`, `bleed`, `paper`, `paperKdp`, `paperHardcover`, `coverFinish`. |
| `editions` | Per-edition overrides keyed by edition (`ebook`, `paperback`, `hardcover`). Any store field works (`description`, `descriptionBlurb`, `print`, `keywords`, `categories`, `series`, `isbn`, `readingAge`, `prices`, `price`, `releaseDate`, `title`, `subtitle`, `expandedDistribution`). A `kdp` or `d2d` block inside an edition applies only to that store. |
| `prices` | Per platform: `kdp` and `d2d` each map `ebook`, `paperback`, `hardcover` to a number. Missing values fall back to listing suggested prices. D2D ignores `hardcover`. |
| `locale` | `label`, `kdp`, `marketplace`, `currency` override. |
| `categoryPaths` | Per-platform category overrides, merged over the project tables. |
| `storeText` | Free-form store strings for a theme or plugin. |

Per-edition overrides keep one shared config for all versions of a book:

```json
"editions": {
    "paperback": { "kdp": { "print": { "paper": "Groundwood" } } },
    "hardcover": {
        "print": { "paper": "White" },
        "description": "<p>Description for the hardcover only.</p>"
    }
}
```

- An edition block can set any store field used by `bookpipe fill`. A `kdp` or `d2d` block inside the edition applies only to that store.
- A `description` override can be plain HTML or a template/file object, like the shared `description`.
- `prices` can be a table or one number for the edition; `price` is a shortcut for one number.
- Paper order: an explicit `print.paper` in the edition (or its platform block) wins. Otherwise KDP paperback uses `print.paperKdp`, KDP hardcover uses `print.paperHardcover`, and other cases use `print.paper`.
- KDP hardcover has no Groundwood paper. If `paper` is Groundwood for hardcover, the KDP flow uses white.
- The values show in the dry-run summary (`paper` and other fields) and apply to both KDP and D2D fills.
- `expandedDistribution` defaults to `true` for KDP paperbacks and `false` for KDP hardcovers and eBooks. Set it in the store or in an edition block (or its `kdp` block) to change that. The KDP pricing page only shows the box on paperbacks; hardcover and eBook pricing pages have none.

### Category pool

`categories` takes a fixed list or a `must`/`option` pool:

```json
"categories": {
    "must": ["Computers & Digital Media"],
    "option": ["Humorous Stories", "Fantasy & Magic", "Science Fiction", "Ages 9-12"]
}
```

- `must` names always come first, in their listed order. They have the highest priority.
- `option` names fill the remaining slots in a stable order made from a hash of the book id, the language and the name. A rebuild picks the same names for the same book; different books pick different options.
- KDP takes up to three mapped paths per form; the eBook and print category trees are separate. D2D takes up to five mapped BISAC codes. A name without a path or code for that store is skipped, and the next name takes the slot.
- A per-edition `categories` override can use the pool form too.
- A plain list keeps its fixed order, as before.

### Keyword pool

`keywords` and each `keywordsByPlatform.<platform>` value take a fixed list or a `must`/`option` pool, with the same resolver as categories:

```json
"keywords": {
    "must": ["video game books for kids 9-12"],
    "option": ["trapped in a video game book", "game design for kids", "funny middle grade fantasy"]
}
```

- `must` terms always come first, in their listed order. `option` terms follow in a stable per-book order made from a hash of the book id, the language, `keywords` and the term. A rebuild picks the same terms for the same book; different books pick different options.
- KDP takes the first seven terms (it has seven keyword fields). D2D gets the full ordered list as its prioritized search terms.
- `keywordsByPlatform.kdp` and `keywordsByPlatform.d2d` resolve their own pools, each with its own stable order.
- A per-edition `keywords` override can use the pool form too.
- A plain list keeps its fixed order. Names are compared without case, and duplicates are dropped.

### KDP form options

`store.kdp` sets the answers the KDP driver gives on the KDP forms. Every key is optional, and its default matches the flow before this block existed. Other stores ignore the block.

```json
"kdp": {
    "accessibility": { "images": "all" },
    "aiContent": false,
    "drm": false,
    "adultContent": false,
    "publicDomain": false,
    "lowContent": false,
    "largePrint": false,
    "kdpSelect": false,
    "royaltyRate": 70
}
```

| Key | Default | KDP control |
| --- | --- | --- |
| `accessibility.images` | not set (KDP keeps "I don't know") | eBook Content > Accessibility Features > "Are your images accessible?": `unknown` (I don't know), `none` (no informative images have alternative text or extended description), `some` (some do), `all` (all informative images include alternative text and/or extended description). KDP shows the answer on the product page. |
| `aiContent` | `false` (No) | eBook and print Content > AI-Generated Content. `false` answers No. An object answers Yes and sets the three follow-up selectors; omitted types use `none`. `texts` and `translations`: `none`, `some-minimal`, `some-extensive`, `entire-minimal`, `entire-extensive`. `images`: `none`, `few-minimal`, `few-extensive`, `many-minimal`, `many-extensive`. |
| `drm` | `false` | eBook Content > Digital Rights Management. `false` picks "No, do not apply DRM" and ticks the download-consent box; `true` applies DRM. |
| `adultContent` | `false` | Details > sexually explicit images or title: Yes or No. |
| `publicDomain` | `false` | Details > publishing rights: own copyright (`false`) or public domain work (`true`). |
| `lowContent` | `false` | Print Details > low-content book (journals, notebooks, planners). |
| `largePrint` | `false` | Print Details > large-print book (16-point text or larger). |
| `kdpSelect` | `false` | eBook Pricing > Enroll my book in KDP Select. Off unticks an old enrollment; KDP disables the box for some drafts. |
| `royaltyRate` | `70` | eBook Pricing > royalty rate: `70` or `35` (percent). |

- The answers apply to the whole listing entry on KDP, eBook and print together; they are not per-edition.
- Print territories stay worldwide and print editions get one list price per edition.

## Project file

The project file sits at the project root. It anchors the shared store browser profile (`.publish-profile/`). So every book in the project uses the same store login.

Without a project file, each book config folder is its own project root. It gets a separate browser profile and login.

When you add or move `bookpipe.project.json` to a higher folder, move the old `.publish-profile/` from the old root to the new project root. The saved login then stays in use. No new login is needed.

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

- `outputDir` is optional. When omitted, outputs stay next to the book config at `<config folder>/deliverables/<id>/<lang>/`. Relative `outputDir` values resolve from the project file folder.
- `plugins`: folders added to `sys.path` for adapter and theme modules.
- `adapters` and `themes`: registry. A theme may also read `theme.json` beside its module with `pdf`, `epub` and `cover` default blocks.
- `stores.locales`: add any language code with `label`, `kdp`, `marketplace` and `currency`. A book can override it in `store.locale`.
- `stores.categoryPaths.kdp.<ebook\|print>.<lang>`: category name in lower case to a path list. KDP uses up to three matching paths; names that do not match are skipped. An empty table for a language means "no list yet" and leaves categories empty.
- `stores.categoryPaths.d2d.<lang>`: category name in lower case to `{ "code": "BISACCODE", "path": "FICTION / ..." }`. D2D uses up to five unique codes; names without a code are skipped.
- `stores.d2d.oldSearchTerms`: terms an older draft may have. Fill removes them before adding the configured keywords.

## Generated files and state

- `<outputDir>/<id>/manifest.json`: output files, page counts, sizes, hashes, geometry and stage fingerprints.
- `<outputDir>/<id>/publish.json`: generated listing with planned `release_date` (global) and `release_dates` (per platform), plus per-platform `release_date` in fill entries. A mismatch with the config stops `fill`. A changed listed file stops `build`.
- `<outputDir>/.publish-state.json`: sorted `book:lang:d2d:edition` keys at the D2D review page.
- `<outputDir>/.kdp-state.json`: `book:lang` to `{ "ebook", "paperback", "hardcover" }` KDP ids. Old per-format keys keep their ebook id on first load. `--adopt` stores the taken-over draft ids here.

Store cookies live in the shared browser profile at the project root (`.publish-profile/` by default). Never put cookies or profiles in configs or Git. Ignore `.publish-profile/` in `.gitignore`.
