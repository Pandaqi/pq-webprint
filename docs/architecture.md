# Architecture decision

## Decision

Ship one package with two independent lanes, a small shared core and shared markup helpers:

- **Paginate lane** keeps HTML, CSS and browser DOM layout.
- **PDF lane** writes PDF bytes directly and needs no DOM.
- **Reader and EPUB** sit on the DOM/packaging side and reuse the shared sanitizer/markup adapter.
- **Book config** sits beside the lanes and builds PDF, EPUB and reader output from one JSON format with inheritance, locales and hooks.
- **Editor** is a separate top-layer browser UI that consumes the book config pipeline and stays out of every other entry and bundle.
- **Shared layer 0** holds units, paper sizes, bytes, zlib, ZIP, XML helpers and downloads.
- No lane imports the other; the linter enforces the layers.

## Options considered

### One framework: HTML/CSS to PDF for everything

- Pros: one mental model; all documents get print CSS, selectable text and vector output.
- Cons: canvas/card/board documents are forced through HTML layout.
- Cons: PDF byte writing still needs its own image, vector and text code.
- Cons: a DOM-dependent pipeline cannot write PDFs in workers or simple scripts.
- Cons: one bundle ships everything.
- Rejected: wrong fit for half the use case, larger runtime, and a hard DOM dependency for PDF output.

### One framework: pagination emits direct PDF drawing commands

- Pros: one output format; no browser print path.
- Cons: we would reimplement line breaking, font shaping, CSS cascade and layout.
- Cons: we would lose native browser printing and CSS fidelity.
- Cons: far more code and surface area than the browser-measured approach.
- Rejected: too large, and it discards the browser's layout engine, which is the main strength of the paginate lane.

### Two lanes in one package (chosen)

- Paginate lane: HTML/CSS measurement, page elements and printing.
- PDF lane: direct byte writer, canvas/image builder and optional rich document primitives.
- Shared core avoids duplicating units, paper sizes, bytes, ZIP/XML and download code without coupling layout to PDF bytes.
- `src/markup` holds a DOM-free sanitizer and text/Markdown converter so reader, EPUB and tests share one safe path.
- Tree-shakeable subpath imports keep each piece small; a global bundle still exists for script tags.
- Each piece has its own tests: unit tests for pure parsers/writers and real Chrome checks for DOM/canvas behavior.

## Module fit

### Reader

- `@pandaqi/pq-webprint/reader` belongs to the DOM side and does not import `/pdf`.
- It reuses the shared sanitizer and markup adapters and ships its own scoped shadow-DOM styles.
- Layer position: level 4, along with the paginate entry files; no lane cross-import.

### EPUB

- `@pandaqi/pq-webprint/epub` packages books for both sides without a third renderer.
- Reflowable EPUB reuses reader markup adapters; fixed-layout EPUB accepts page images or HTML pages.
- ZIP/XML primitives live in layer 0 so neither lane owns packaging.
- Layer position: level 4.

### Book config and editor

- `@pandaqi/pq-webprint/config` is a book-level orchestrator, not a fourth renderer: PDF goes through the PDF writer/flow renderer, EPUB through the EPUB builders and reader output through reader markup/options.
- Configs merge before resolution (`include`, `extends`, own keys; locales last), then resolve chapters, cover, CSS and hooks into one `ResolvedBook` that every output consumes, keeping setting parity across formats.
- Node-only filesystem loading lives in `/config/node` so the browser entry stays free of Node imports.
- `@pandaqi/pq-webprint/editor` is level 5 like `global`; it imports the config pipeline and mounts only when explicitly imported. The main global bundle omits it; a separate editor bundle adds it.

### PDF writer features

- Vector drawing, standard fonts, TrueType embedding, transparency, PNG passthrough, presets, templates, links, outlines, attachments, JavaScript, AcroForm fields and RC4 encryption stay inside the PDF lane.
- Keeps `/pdf` free of DOM dependencies so it still works headlessly and in scripts.

### Pagination extras

- `:nth()`, bleed/marks, `target-counter()`, custom counters, `@import`, footnotes, multi-column flow and flex/grid row handling stay in the paginate lane.
- Shared paper/unit helpers cover bleed lengths; no PDF dependency is introduced.
- Multi-column, footnotes and flex/grid are tested in the browser with the existing harness.

## Layer map

| Level | Modules |
| --- | --- |
| 0 | `src/shared` (units, paper, bytes, zlib, zip, xml, png, download, reader helpers) |
| 1 | `src/pdf/*`, `src/paginate/css/*`, `src/markup/*` |
| 2 | paginate `types`, `dom`, `split`, `base-css`, `assets` |
| 3 | `src/paginate/flow/*` |
| 4 | `src/paginate/{index,paginate,print}.ts`, `src/pdf/index.ts`, `src/reader/*`, `src/epub/*`, `src/config/*` |
| 5 | `src/index.ts`, `src/global.ts`, `src/editor/*` |

## Consequences

- Users import only the piece they need; minified sizes are in [Benchmarks](/benchmarks).
- Shared primitives stay generic; lane-specific code never belongs in layer 0.
- Public subpaths are additive and keep simple sibling usage unchanged: `printPaged` from `/paginate`, `CanvasPdfBuilder` from `/pdf`.
