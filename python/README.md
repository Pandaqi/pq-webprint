# bookpipe

A pipeline for easy book file creation and publishing.

* One JSON file describes a book. 
* `bookpipe` builds the local files. 
* (Optional) It automatically fills Draft2Digital and Amazon KDP forms up to the final Publish page.

The relevant commands are as follows.

```bash
bookpipe validate path/to/my-book.printconfig
bookpipe plan     path/to/my-book.printconfig
bookpipe build    path/to/my-book.printconfig
bookpipe fill     path/to/my-book.printconfig --dry-run
bookpipe fill     path/to/my-book.printconfig --platform all
bookpipe run      path/to/my-book.printconfig --fill
bookpipe browser  kdp
```

More specifically,

- `build` makes the cover, interior PDF, EPUB, wraparound files and `publish.json` listing.
- Outputs go to `<config folder>/deliverables/<id>/<lang>/` unless the project sets `outputDir`.
- `fill` starts the store browser when needed, fills the configured editions and **stops before Publish, Release or Submit**.
- No config setting turns off that safety guard.

**DISCLAIMER: Draft2Digital and Amazon KDP regularly make minor changes to their (form) layout.** The pipeline was created conservatively to make sure it _never_ breaks anything, publishes anything, buys anything. Such changes are more likely to "subtly break" the pipeline, making it omit certain information or stall before the end. Manual review is always necessary, just like manually pressing that publish button ;) In any case, D2D and KDP have strict limits on the number of titles you can create (3 per day/3 per week), so abuse isn't possible either.

## Install

You need:

- Python 3.11 or newer.
- Pandoc and Google Chrome for local builds.
- Playwright for store fill: `pip install "bookpipe[stores]"`. It drives a normal Chrome window.

This package lives in the `pq-webprint` repository at `python/`. The TypeScript package is next to it.

```bash
python -m pip install "<path-to-pq-webprint>/python"
python -m pip install -e "<path-to-pq-webprint>/python"
```

The first installs the package. The second installs it in editable mode for development.

A release tag bumps this version with the npm package. With a `PYPI_TOKEN` secret, it publishes both.

## Quick start

Copy `examples/standalone-book` as a template. A Markdown book needs only `source`, one language and the plain theme.

```bash
bookpipe validate standalone-book.printconfig
bookpipe build standalone-book.printconfig
bookpipe fill standalone-book.printconfig --dry-run
```

## Shared config with pq-webprint

`bookpipe` and `@pandaqi/pq-webprint` use the same `.printconfig` format. 

- The schema is at `python/bookpipe/config/schema.json`. 
- Both loaders normalize the same shared keys. 
- Both merge `cover`, `wrap` and `store` sidecars.
- Shared keys, decorations and covers: [book config guide](../docs/guide/config.md), [decorations guide](../docs/guide/decorations.md), [covers guide](../docs/guide/covers.md).
- Python adds project adapters, `projectFile`, `storeProfile`, plain-theme PDF output, store listings and store fill.
- Fixed-layout EPUB, the browser editor and the web reader are TypeScript-only.
- Store listings, store fill and D2D and KDP form fill are Python-only.

See `docs/config-reference.md` for Python fields and `docs/recipes.md` for Python sidecar, adapter and store examples.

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
  tests/
```

The core is generic. No project names, series names, art or store text live in `python/bookpipe/`. A project adds them through:

- `bookpipe.project.json`
- a theme plugin
- an adapter plugin
- per-book configs

## Project file and store profile

`bookpipe.project.json` sits at the project root. The loader finds it by walking up from the config, or you set `projectFile`.

The project file can set `outputDir`, `storeDir`, plugins, shared themes, default store locales and category paths.

Without `outputDir`, each book builds into `<config folder>/deliverables/<id>/<lang>/`. When the project file moves up a folder, move `.publish-profile/` with it to keep the saved store login. See `docs/config-reference.md`.

Store-only data can live in the public `<id>.printconfig` or in `store/<id>.printconfig` outside the public website repository. A store description can be a template object:

```json
{
    "template": "<b>{{descriptionBlurb}}</b> ...",
    "format": "html",
    "values": {}
}
```

`manifest.json` and `publish.json` are generated. Do not edit them by hand. `build` stops when a recorded output changes. `fill` stops when `publish.json` differs from the config. Move the value into the config and build again.

## Store safety

- `bookpipe fill` drives store pages through Playwright. Do not use desktop or computer-use tools on store pages.
- Keep `bookpipe.project.json` at the project root so all books share one `.publish-profile/` browser login.
- Fill stops at any page with a final Publish, Release or Submit action. It never clicks one.
- A Draft2Digital page with `0 change tokens` is published. Fill stops there.
- KDP has one bookshelf entry per book and language. A missing title needs `publish.kdp.allowCreateNew` in the config or `--create` on the command line. `--adopt [edition=]ID` takes over an existing unfinished draft by id; its other formats are added inside the same entry. Ids already saved in `.kdp-state.json` are skipped, so the same command can run again.
- D2D wraparounds use the D2D template and are checked against its size before upload.

## Docs

- [Book config guide](../docs/guide/config.md): shared config format.
- `docs/config-reference.md`: Python config, project and store fields.
- `docs/agent-guide.md`: short rules for an automated agent.
- `docs/publishing-lessons.md`: store page rules and the D2D create flow.
- `docs/recipes.md`: common changes with config snippets.
- `bookpipe/config/schema.json`: JSON Schema for the book config.
