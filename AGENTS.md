# Working on pq-webprint

- Run `bun run lint` after every change. It checks kebab-case names, layer imports, file/dir size limits, nesting, nested ifs/ternaries, forbidden casts, and comments.
- Keep source, scripts and tests free of comments. Use clear names and tests instead.
- Layer order: `src/shared` (0) → `src/pdf`, `src/paginate/css` and `src/markup` (1) → paginate base files (2) → `src/paginate/flow` (3) → lane public entry files plus `src/reader` and `src/epub` (4) → `src/index` and `src/global` (5). Shared code must not import up; lanes must not import each other.
- No runtime dependencies. Do not add one without a clear need.
- Build before typechecking or running tests that import `dist`: `bun run build`.
- Standard checks:
  - `bun run lint`
  - `bun run build`
  - `bun run typecheck`
  - `bun run test`
  - `bun run test:browser` (needs Chrome and a fresh build)
  - `bun run benchmark` (needs reference builds and Chrome)
  - `bun run docs:build`
- Do not edit `dist` by hand. Rebuild it.
- When public behavior changes, update `DOCS.md`, `ROADMAP.md`, and `docs/`. Keep Markdown short, warm and bullet-first; no marketing fluff.
- `bun run benchmark` needs `../references/jspdf/dist/jspdf.umd.min.js` and `../references/pagedjs/dist/paged.polyfill.js` (see README for the fetch command).
- Never push or rewrite history unless the user asks.
