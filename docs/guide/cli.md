# CLI

The package installs a `pq-webprint` command for local builds. It runs on Node and Bun.

```bash
pq-webprint validate path/to/book.printconfig
pq-webprint plan path/to/book.printconfig --lang nl
pq-webprint build path/to/book.printconfig --out out --format pdf,epub,reader
pq-webprint cover path/to/book.printconfig --out covers --pages 240
```

No install? Use `bunx pq-webprint` or `npx pq-webprint`.

## Commands

### `validate`

Checks a config and reports its id, languages, project and store profile.

```bash
pq-webprint validate path/to/book.printconfig
```

Exit code is non-zero on validation errors.

### `plan`

Prints the resolved book summary.

```bash
pq-webprint plan path/to/book.printconfig --lang nl
pq-webprint plan path/to/book.printconfig --json
```

- `--lang CODE` picks a locale.
- `--json` prints machine-readable JSON.

### `build`

Builds the requested outputs.

```bash
pq-webprint build path/to/book.printconfig --out out --lang nl --format pdf,epub,reader
```

- `--out DIR` sets the output folder. Default is `deliverables` next to the config.
- `--lang CODE` picks a locale.
- `--format LIST` selects `pdf`, `epub` and `reader`, separated by commas. Default builds all enabled outputs.

Output files:

- `<slug>.pdf`
- `<slug>.epub`
- `<slug>.reader.json`

The build validates the config and resolves chapters, cover, CSS and hooks first.

### `cover`

Builds front covers and wraparound PDFs.

```bash
pq-webprint cover path/to/book.printconfig --out out --pages 240 --paper cream --lossless
```

Options:

- `--out DIR`: output folder. Default is `deliverables` next to the config.
- `--pages N`: interior page count for spine width. The TS CLI does not count the interior PDF, so pass this or set `cover.pages`.
- `--edition LIST`: editions to build, for example `paperback,hardcover`.
- `--platform LIST`: platforms to build, for example `kdp,d2d`.
- `--paper NAME`: `white`, `cream` or `groundwood`. Default comes from the cover config or target.
- `--lossless`: adds `cover.png`, `cover.pdf` and PNG wrap files.
- `--web-size N`: extra web cover width.
- `--json`: prints a JSON result summary.

Default outputs:

- Front: `cover.jpg` and `cover.webp`. With `--lossless`, also `cover.png` and `cover.pdf`.
- Wraps: one PDF per configured platform and edition pair with a target. Names default to `<edition>-wraparound.pdf` for KDP and `<edition>-wraparound-<platform>.pdf` for other platforms. A target `fileName` overrides the base name.

See [Covers and wraparounds](/guide/covers) for target fields and measurements.

## Config loading

The CLI loads configs from disk. Relative paths resolve from the config folder.

- `extends` and `include` merge parent configs before the file itself.
- `hooks` load `.js`, `.mjs` and `.cjs` modules from disk.
- Assets, chapters, CSS, fonts and sidecars resolve relative to the config or sidecar that names them.
- URL references use `fetch`.

## Python bookpipe CLI

The Python package in `python/` installs `bookpipe` with similar commands and extra store stages.

```bash
bookpipe validate path/to/book.printconfig
bookpipe plan path/to/book.printconfig
bookpipe build path/to/book.printconfig
bookpipe fill path/to/book.printconfig --dry-run
```

See `python/README.md` and `python/docs/config-reference.md` for Python commands, outputs and store fill.

## Next

- [Book config](/guide/config)
- [Covers and wraparounds](/guide/covers)
- [API reference](/guide/api)
