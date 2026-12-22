# Recipes

Common changes and the config keys they use.

## Start a new standalone book

Copy `examples/standalone-book` from the repository root (or `../examples/standalone-book` from `python/`). Edit `standalone-book.printconfig`, then run:

```bash
bookpipe validate standalone-book.printconfig
bookpipe build standalone-book.printconfig
bookpipe fill standalone-book.printconfig --dry-run
```

A Markdown book needs only `source`, one language and the plain theme.

## Use one config in both pipelines

Use the shared format. Set `formatVersion: 1` and top-level `pdf`, `epub`, `reader`, `metadata`, `content` or `source`, `style`, `languages`, `injections` and `hooks`.

Build with either pipeline from the same folder:

```bash
python -m bookpipe validate my-book.printconfig
python -m bookpipe build my-book.printconfig
pq-webprint validate my-book.printconfig
pq-webprint build my-book.printconfig --out out
```

A shared `hooks` list can name `hooks.py` and `hooks.js`. Each pipeline picks its own file.

- Fixed-layout EPUB, the editor and reader output are TypeScript-only.
- Store listings and fill are Python-only.
- Covers and wraparounds build in both pipelines.

See `../docs/guide/config.md` for the full key list and comparison table. See `../docs/guide/covers.md` for the cover design format.

## Add chapter epitaphs or signoffs

Set `content.epitaph` in the config to apply a pattern to all chapters. Or set `epitaph:` or `signoff:` in selected chapters.

A single image at the chapter start works with frontmatter alone:

```markdown
---
title: The Door
epitaph: images/door.png
epitaph-alt: An old wooden door
---
```

For a repeated pattern, use `content.epitaph` with `mode: "all"` and `param`, `values`, `counter` or `chapterNumber`:

```json
{
    "content": {
        "epitaph": {
            "mode": "all",
            "placement": "below",
            "layout": "inline",
            "param": "tokens",
            "image": "images/icon.png",
            "text": "{{value}}",
            "style": {
                "imageWidth": "1.2em",
                "gap": "0.35em",
                "textFontSize": "1.4em",
                "marginBottom": "6mm"
            }
        }
    }
}
```

- Chapter frontmatter supplies `tokens: 4`. Chapters without it are skipped.
- Use `signoff` with `counter: true` for automatic chapter-end numbering.
- `placement: "below"` is the default and keeps the epitaph under the heading.
- `placement: "above"` puts an epitaph before the heading.
- `layout: "inline"` puts the image before the text on one line.
- `values` can be a list by chapter number or an object keyed by number, id, title or index.
- Style spacing, image size and text font with `style.*` keys.
- TypeScript and Python resolve the same fields. See `docs/config-reference.md` for all keys and tokens.

## Add a language

Add a language entry with its own `slug`. Full filenames become `<slug>-<lang>.pdf` and `.epub`.

```json
{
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
}
```

Add the language to `stores.locales` in `bookpipe.project.json`, or set `store.locale`. Give it these fields: `label`, `kdp`, `marketplace` and `currency`.

Add category paths under `stores.categoryPaths.kdp...` and `stores.categoryPaths.d2d.de` when the store has matching categories.

Then run `bookpipe build` to make the files and `bookpipe fill` to fill them.

## Change a store field

Store text and prices live in `store/<id>.printconfig`:

```json
{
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
}
```

Then run `bookpipe build <config> --stage listing`. `fill` compares the fresh listing with `publish.json` and stops with the field path if they differ. Never patch `publish.json` by hand.

## Add a category

1. Add the category name to `languages.<lang>.store.categories` in the store profile.
2. Add its path in `bookpipe.project.json` under `stores.categoryPaths.kdp.ebook.<lang>` or `.print.<lang>`.
3. Add its BISAC entry under `stores.categoryPaths.d2d.<lang>`:

```json
{
    "d2d": {
        "en": {
            "fantasy": { "code": "FIC009000", "path": "FICTION / Fantasy / General" }
        }
    }
}
```

KDP takes up to three paths. D2D takes up to five unique codes. A book can override the project table with `languages.<lang>.store.categoryPaths`.

## Override a locale for one book

```json
{
    "locale": { "label": "English (UK)", "kdp": "english", "marketplace": "UK", "currency": "GBP" }
}
```

Without it, built-in `en` and `nl` values and the project `stores.locales` table apply.

## Add an EPUB head tag or a note around the contents page

```json
{
    "injections": [
        { "slot": "head", "file": "tweaks/meta.html", "format": "html" },
        { "slot": "beforeToc", "file": "tweaks/map.html", "format": "html" },
        { "slot": "afterToc", "file": "tweaks/note.md", "format": "markdown" }
    ]
}
```

- `head` is inserted into every XHTML head, including `nav.xhtml`.
- `beforeToc` and `afterToc` go around the TOC `<nav>` in `nav.xhtml`.
- Other slots work in the PDF or EPUB body as listed in the config reference.

## Transform slot text with a hook

```python
def epub_slot(context):
    text = context.data["text"]
    if context.slot == "head":
        return text + '\n<meta name="generator" content="custom">'
    return text
```

The hook runs once per slot, even when the slot has no snippet. For the EPUB body target read `context.data["markdown"]`. For PDF slots use `pdf_slot`.

## Change the page trim

Set `pdf.trim` and rebuild.

A design cover with panels, layers or `targets` works at any listed trim. It uses `cover.targets` for spine and bleed measurements.

Plain theme wraps need a trim with checked measurements. `5.5x8.5in` is supported by default.

## Add a new adapter or theme

Register it in `bookpipe.project.json`:

```json
{
    "plugins": ["pipelines"],
    "adapters": {
        "my-source": { "module": "my_pkg.adapter", "options": {} }
    },
    "themes": {
        "my-theme": { "module": "my_pkg.theme", "defaultsFile": "my_pkg/theme.json" }
    }
}
```

A theme module provides the render functions and can keep visual defaults in `theme.json` under `pdf`, `epub` and `cover`.

## Check before a live fill

```bash
bookpipe validate my-book.printconfig
bookpipe fill my-book.printconfig --dry-run --force
bookpipe build my-book.printconfig
bookpipe fill my-book.printconfig --dry-run
```

`--force` shows every edition, including ones marked done in `deliverables/.publish-state.json`. Without it, done D2D editions are skipped and KDP drafts are still listed.
