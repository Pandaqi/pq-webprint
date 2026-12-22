# bookpipe

One JSON file describes a book. `bookpipe` builds its local files and can fill
Draft2Digital and Amazon KDP forms up to the final Publish page.

```bash
bookpipe validate path/to/my-book.printconfig
bookpipe plan     path/to/my-book.printconfig
bookpipe build    path/to/my-book.printconfig
bookpipe fill     path/to/my-book.printconfig --dry-run
bookpipe fill     path/to/my-book.printconfig --platform all
bookpipe run      path/to/my-book.printconfig --fill
bookpipe browser  kdp
```

`build` makes the front cover, interior PDF, EPUB, print wraparound files and
`publish.json` listing. By default outputs go inside the book folder at
`<config folder>/deliverables/<id>/<lang>/`; fronts are `cover.jpg` and
`cover.webp` and wraps are PDFs. Lossless PNG/PDF cover files need `--lossless`
or `cover.lossless`. `fill` starts the store browser when needed, fills the
configured editions and stops before Publish, Release or Submit. No config
setting turns that guard off.

## Install

Python 3.11 or newer is needed. The local chain also needs Pandoc and Google
Chrome. Fill needs Playwright (`pip install "bookpipe[stores]"`). It drives a
normal Chrome window, so no Playwright browser download is needed.

This package lives in the `pq-webprint` repository at `python/`, next to the
TypeScript package. Install it from a checkout:

```bash
python -m pip install "<path-to-pq-webprint>/python"
```

For editable development:

```bash
python -m pip install -e "<path-to-pq-webprint>/python"
```

A release tag bumps this version together with the npm package and publishes
both when the repository has a `PYPI_TOKEN` secret.

The core and tests live at `python/bookpipe/` and `python/tests/`. The shared
examples are at `pq-webprint/examples/`, and the shared conformance fixtures at
`pq-webprint/fixtures/`.

## Shared config with pq-webprint

`bookpipe` and `@pandaqi/pq-webprint` use the same `.printconfig` format. The
schema is at `python/bookpipe/config/schema.json`. Both loaders normalize the
same keys:

- `formatVersion` (or legacy `version`) must be `1`.
- Top-level `pdf`, `epub` and `reader` blocks are canonical; legacy
  `outputs.*` blocks are merged underneath them.
- `metadata`, `content` (chapters with files or inline Markdown, HTML, text),
  `style` (`css`, `cssFiles`, font and color fields), `features`, `strings`,
  `languages` (`slug`, `title`, `subtitle`, `source`, `store`), `locales`,
  `extends`/`include`, `injections` and `hooks` mean the same in both
  pipelines.
- `source` accepts `adapter: "content"` or a `parts`/`chapters` list when the
  book has no explicit `content`. The Python pipeline still supports its
  project adapters and `projectFile`/`storeProfile`.
- `style.css`/`style.cssFiles` are shared CSS; `pdf.css`/`pdf.cssFiles`/`pdf.inlineCss`
  and `epub.css`/`epub.cssFiles`/`epub.inlineCss` stay output-specific.
  `languages.<code>.content` overlays content chapters and
  `locales.<code>.metadata.title` wins over `languages.<code>.title`. Chapter
  entries may be plain file path strings and accept `numbered`, `heading` and
  `layout` (`default` or `centered`); `source.title`, `subtitle`, `author`
  and `blurb` fill missing metadata. `pdf.titlePage.lines` and
  `epub.titlePage.lines` add centered template lines below the title page
  heading; a line is a string or `{ "text", "style" }` with style `plain`,
  `bold`, `italic` or `smallCaps`.
- `metadata.releaseDate` (`YYYY-MM-DD`) plans the future release date, with
  optional `publish.kdp.releaseDate` and `publish.d2d.releaseDate` overrides.
  PDF/EPUB metadata, copyright years, store listings and fill values use the
  resolved date instead of the build date.
- Wraparound builds collect text boxes and check them against the panel safe
  areas and spine margin. KDP targets are strict and stop the build on a
  violation; D2D and generic targets warn only. Target overrides include
  `safe`, `spineMargin`, `wrap`, `hinge` and `strict`.
- `hooks` can be a string, an array or `{ "module": "..." }`. Python picks the
  first non-`.js` reference (or the module object); the TypeScript package
  picks `.js`/`.mjs`/`.cjs` entries. A shared config can list both.
- `cover`, `wrap` and `store` may be objects or paths to `.coverconfig`, `.wrapconfig` and `.storeconfig` sidecars. Both loaders merge sidecars into the config and rebase relative asset paths.
- Covers and wraparounds use one declarative design format in both pipelines (front, back and spine panels, layers, template tokens, fonts, assets, `targets`). `editions` and `platforms` are config lists; built-in targets cover `kdp` paperback/hardcover and `d2d` paperback, and any other platform/edition target can be added with a `targets` table plus optional `fileName`/`fileKey`. `pdf.fonts` / `epub.fonts` configure plain-theme fonts; duplicate Markdown frontmatter and leading-heading chapter titles render once. `content.chapterMeta` renders frontmatter params as chapter metadata in both.
- `projectFile` and `storeProfile` are used by the Python pipeline and are kept unchanged by the TypeScript loader.

A canonical config that builds with `@pandaqi/pq-webprint` also builds with
`bookpipe` for PDF, reflowable EPUB, covers and wraparound files. Fixed-layout
EPUB, the browser editor and the web reader are TypeScript-only; store
listings, store fill and D2D/KDP form fill are Python-only. See
`../docs/guide/config.md` for the full comparison.

The TypeScript package also installs a Node CLI for local builds:

```bash
pq-webprint validate path/to/my-book.printconfig
pq-webprint plan     path/to/my-book.printconfig --lang nl
pq-webprint build    path/to/my-book.printconfig --out out
pq-webprint cover    path/to/my-book.printconfig --out out --edition paperback,hardcover --platform kdp,d2d
```

## Layout

```text
python/
  pyproject.toml
  bookpipe/
    config/     schema, defaults, loader, validation, normalization
    sources/    source adapters (markdown and content are built in)
    render/     PDF and EPUB renderers
    cover/      cover, plain theme and wrap measurements
    listing/    publish.json generation and prices
    stores/     D2D/KDP forms, browser, login, guards, state
    runner.py   stages in order with input fingerprints
    cli.py      command line
  docs/
    config-reference.md
    agent-guide.md
    recipes.md
  tests/
```

The core is generic: no project names, series names, art or store text live in
`python/bookpipe/`. A project adds those through `bookpipe.project.json`, a
theme plugin, an adapter plugin and per-book configs.

## Project file

`bookpipe.project.json` sits at the project root. The loader finds it by
walking up from the config, or you can point at it with `projectFile`. It can
set `outputDir`, `storeDir`, plugin modules, shared themes, default store
locales and category paths. `outputDir` is optional: without it, each book
builds into its own `<config folder>/deliverables/<id>/<lang>/`, keeping the
config, local images and deliverables together. When the project file moves
up a folder, move `.publish-profile/` from the old root to the new root so the
saved store login stays in use. See `docs/config-reference.md`.

## Config and store profile

A public `<id>.printconfig` holds identity, source, languages, layout switches
and cover settings. Store-only data (description, keywords, categories, ISBNs,
prices, print options, platform editions) can live in the same file or in
`store/<id>.printconfig`, outside the public website repository.

By default `pdf.rectoStarts` puts the title, table of contents, parts and every
chapter on a right-hand page, adding a blank filler page where needed. Set it
to `["title", "toc", "part", "chapter:first"]` to put only the first chapter
of each part on a right-hand page.

A store description can be a template object:
`{ "template": "<b>{{descriptionBlurb}}</b> ...", "format": "html", "values": {...} }`.
`{{name}}` tokens are filled from `values`, the built-in book fields and the
book's `store.descriptionBlurb`.

`manifest.json` and `publish.json` are generated. Do not edit them by hand:
`build` stops when a recorded output changes, and `fill` stops when
`publish.json` differs from the config. Move the value into the config and
build again.

## Store safety

- `bookpipe fill` drives the store pages through Playwright. Do not use
  desktop/computer-use tools; a new Draft2Digital title is created and filled
  automatically from the bookshelf through the create form and review page.
- Keep `bookpipe.project.json` at the project root so all books share one
  `.publish-profile/` browser login.

- Fill stops at any page with a final Publish, Release or Submit action, and
  never clicks one.
- A Draft2Digital page with `0 change tokens` is published; fill stops there.
- KDP has one bookshelf entry per book and language. A missing title needs
  `publish.kdp.allowCreateNew` in the config or `--create` on the command line.
- D2D wraparounds use the D2D template and are checked against its size
  before upload.

## Docs

- `docs/config-reference.md`: every config, project and store field.
- `docs/agent-guide.md`: short rules for an automated agent.
- `docs/publishing-lessons.md`: store page rules and the D2D create flow.
- `docs/recipes.md`: common changes with config snippets.
- `bookpipe/config/schema.json`: JSON Schema for the book config.
