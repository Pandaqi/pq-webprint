# Recipes

Common changes and the config keys they use.

## Start a new standalone book

Copy `examples/standalone-book` from the repository root (or
`../examples/standalone-book` from `python/`), edit
`standalone-book.printconfig`, then run `bookpipe validate`, `bookpipe build`
and `bookpipe fill --dry-run`. A Markdown book needs only `source`, one
language and the plain theme.

## Use one config in both pipelines

Write the shared format: `formatVersion: 1`, top-level `pdf`, `epub`,
`reader`, `metadata`, `content` or `source`, `style`, `languages`,
`injections` and `hooks`. Build with either pipeline from the same folder:

```bash
python -m bookpipe validate my-book.printconfig
python -m bookpipe build my-book.printconfig
pq-webprint validate my-book.printconfig
pq-webprint build my-book.printconfig --out out
```

A shared `hooks` list can name `hooks.py` and `hooks.js`; each pipeline picks
its own file. Fixed-layout EPUB, the editor and reader output are
TypeScript-only; store listings and fill are Python-only. Covers and
wraparounds build in both pipelines. See `../docs/guide/config.md` for the
full key list and comparison table, and `../docs/guide/covers.md` for the
cover design format.

## Add a language

Add a language entry with its own `slug`. Full filenames become
`<slug>-<lang>.pdf` and `.epub`.

```json
"languages": {
  "en": { "slug": "my-book" },
  "de": {
    "slug": "mein-buch",
    "store": {
      "title": "Mein Buch",
      "description": { "file": "store/my-book.de.html" },
      "keywords": ["fantasy", "kurzgeschichten"],
      "categories": ["Fantasy"]
    }
  }
}
```

Add the language to `stores.locales` in `bookpipe.project.json` (or set
`store.locale`) with `label`, `kdp`, `marketplace` and `currency`. Add
category paths under `stores.categoryPaths.kdp...` and `...d2d.de` when the
store has matching categories. `bookpipe build` then makes its files and
`bookpipe fill` fills it.

## Change a store field

Store text and prices live in `store/<id>.printconfig`:

```json
"languages": {
  "en": {
    "store": {
      "subtitle": "A new subtitle",
      "description": "<p>New store text.</p>",
      "prices": {
        "kdp": { "ebook": 5.99, "paperback": 15.99, "hardcover": 21.99 },
        "d2d": { "ebook": 5.99, "paperback": 15.99 }
      }
    }
  }
}
```

Then run `bookpipe build <config> --stage listing`. `fill` compares the fresh
listing with `publish.json` and stops with the field path if they differ.
Never patch `publish.json` by hand.

## Add a category

1. Add the category name to `languages.<lang>.store.categories` in the store
   profile.
2. Add its path in `bookpipe.project.json` under
   `stores.categoryPaths.kdp.ebook.<lang>` or `.print.<lang>`.
3. Add its BISAC entry under `stores.categoryPaths.d2d.<lang>`:

```json
"d2d": {
  "en": {
    "fantasy": { "code": "FIC009000", "path": "FICTION / Fantasy / General" }
  }
}
```

KDP takes up to three paths; D2D takes up to five unique codes. A book can
override the project table with `languages.<lang>.store.categoryPaths`.

## Override a locale for one book

```json
"locale": { "label": "English (UK)", "kdp": "english", "marketplace": "UK", "currency": "GBP" }
```

Without it, built-in `en`/`nl` values and the project `stores.locales` table
apply.

## Add an EPUB head tag or a note around the contents page

```json
"injections": [
  { "slot": "head", "file": "tweaks/meta.html", "format": "html" },
  { "slot": "beforeToc", "file": "tweaks/map.html", "format": "html" },
  { "slot": "afterToc", "file": "tweaks/note.md", "format": "markdown" }
]
```

`head` is inserted into every XHTML head, including `nav.xhtml`. `beforeToc`
and `afterToc` go around the TOC `<nav>` in `nav.xhtml`. Other slots work in
the PDF and/or the EPUB body as listed in the config reference.

## Transform slot text with a hook

```python
def epub_slot(context):
    text = context.data["text"]      # "html" for head/beforeToc/afterToc
    if context.slot == "head":
        return text + '\n<meta name="generator" content="custom">'
    return text
```

The hook runs once per slot, also when the slot has no snippet. For the EPUB
body target read `context.data["markdown"]`. For PDF slots use `pdf_slot`.

## Change the page trim

Set `pdf.trim` and rebuild. A design cover (panels, layers or `targets`) works
at any listed trim and uses `cover.targets` for spine and bleed
measurements. Plain theme wraps need a trim with checked measurements;
`5.5x8.5in` is supported by default.

## Add a new adapter or theme

Register it in `bookpipe.project.json`:

```json
"plugins": ["pipelines"],
"adapters": {
  "my-source": { "module": "my_pkg.adapter", "options": {} }
},
"themes": {
  "my-theme": { "module": "my_pkg.theme", "defaultsFile": "my_pkg/theme.json" }
}
```

A theme module provides the render functions and can keep visual defaults in
`theme.json` under `pdf`, `epub` and `cover`.

## Check before a live fill

```bash
bookpipe validate my-book.printconfig
bookpipe fill my-book.printconfig --dry-run --force
bookpipe build my-book.printconfig
bookpipe fill my-book.printconfig --dry-run
```

`--force` shows every edition, including ones marked done in
`deliverables/.publish-state.json`. Without it, done D2D editions are skipped
and KDP drafts are still listed.
