# Architecture decision

## Decision

Ship one package with two independent lanes and a small shared core:

- **Paginate lane** keeps HTML, CSS and browser DOM layout.
- **PDF lane** turns images/canvases into PDF bytes without needing a DOM.
- **Shared layer 0** holds units, paper sizes, byte formatting and downloads. Later EPUB work adds ZIP/XML helpers here.
- No lane imports the other; the linter enforces the layers.

## Options considered

### One framework: HTML/CSS to PDF for everything

- Pros: one mental model; all documents get print CSS, selectable text and vector output.
- Cons: canvas/card/board documents are forced through HTML layout.
- Cons: PDF byte writing still needs its own image, vector and text code.
- Cons: a DOM-dependent pipeline cannot write PDFs in workers or simple scripts.
- Cons: one bundle ships everything; the benchmark shows Paged.js is 900 KB versus 44 KB for our paginate lane and 11 KB for our PDF lane.
- Rejected: wrong fit for half the use case, larger runtime, and a hard DOM dependency for PDF output.

### One framework: pagination emits direct PDF drawing commands

- Pros: one output format; no browser print path.
- Cons: we would reimplement line breaking, font shaping, CSS cascade and layout.
- Cons: we would lose native browser printing and CSS fidelity.
- Cons: far more code and surface area than the current browser-measured approach.
- Rejected: too large, and it discards the browser's layout engine, which is the main strength of the paginate lane.

### Two frameworks in one package (chosen)

- Paginate lane: HTML/CSS measurement, page elements and printing.
- PDF lane: direct byte writer and canvas/image builder.
- Shared core avoids duplicating units, paper sizes, bytes and download code without coupling layout to PDF bytes.
- Tree-shakeable subpath imports keep each lane small; a global bundle still exists for script tags.
- Each lane has its own tests: unit tests for pure parsers/writers, real Chrome checks for DOM/canvas behavior.

## Roadmap fit

### Reader mode

- New `@pandaqi/pq-webprint/reader` module belongs to the paginate side.
- It reuses DOM/CSS helpers and a shared HTML sanitizer; it does not import `/pdf`.
- Layer position: above paginate base/css helpers (planned layer 4), with no lane cross-import.
- Keeping it out of `/pdf` keeps the PDF lane DOM-free.

### EPUB export

- New `@pandaqi/pq-webprint/epub` module packages books for both lanes.
- Reflowable EPUB reuses reader normalization and paginate style helpers.
- Fixed-layout EPUB builds from paginate pages (XHTML per `.webprint-page`) or PDF/canvas page images (reusing existing encoders).
- Shared ZIP/XML primitives go in layer 0 so neither lane owns packaging.
- If EPUB needs more pure image helpers from `/pdf`, move only those pure helpers to `src/shared`; do not make paginate import `/pdf`.
- Planned RED tests check `mountReader`, `buildReflowableEpub` and `buildFixedLayoutEpub`, including ZIP/mimetype headers and required archive paths.

### PDF vector/text/transparency/PNG work

- Stays inside the PDF lane; paginate lane is untouched.
- Shares paper presets and number formatting from the shared layer.
- Keeps `/pdf` free of DOM dependencies so it still works headlessly.

### Pagination extras

- `:nth()`, bleed/marks, `target-counter()`, `leader()`, custom counters, `@import`, footnotes and multi-column flow stay in the paginate lane.
- Shared paper/unit helpers cover bleed lengths; no PDF dependency is introduced.
- Multi-column and footnotes are tested in the browser with the existing harness.
- Planned unit tests check the future parsing/collection contracts first.

## Layer map

| Level | Modules |
| --- | --- |
| 0 | `src/shared` (units, paper, bytes, download; future zip/xml) |
| 1 | `src/pdf/*`, `src/paginate/css/*` |
| 2 | paginate `types`, `dom`, `split`, `base-css`, `assets` |
| 3 | `src/paginate/flow/*` |
| 4 | `src/paginate/{index,paginate,print}.ts`, `src/pdf/index.ts`; planned `src/reader`, `src/epub` (layer entries already in `scripts/lint/config.mjs`) |
| 5 | `src/index.ts`, `src/global.ts` |

## Consequences

- Users import only the lane they need; tree-shaking numbers are in [Benchmarks](/benchmarks).
- Two sets of tests and two API surfaces to document.
- Shared primitives must stay generic; lane-specific code never belongs in layer 0.
- Upcoming work is additive: no big-bang rewrite and no third-party runtime dependency.
