# Benchmarks

- 2026-12-19, headless Chrome 159.0.8154.108 (win32), Bun 1.4.4.
- Real browser runs on one machine. Numbers are indicative, not guarantees.
- Each timing is the median of 5 measured runs in fresh browser contexts after one warm-up run per task.
- Reference builds: `references/pagedjs/dist/paged.polyfill.js` (Paged.js 0.4.3) and `references/jspdf/dist/jspdf.umd.min.js` / `jspdf.es.min.js` (jsPDF 4.2.1); see README for setup.

## Shipped size

| Build | Bytes | KB |
| --- | ---: | ---: |
| pq-webprint paginate lane (minified ESM) | 45506 | 44.4 |
| Paged.js 0.4.3 polyfill | 921702 | 900.1 |
| pq-webprint PDF lane (minified ESM) | 11572 | 11.3 |
| jsPDF 4.2.1 UMD min | 420165 | 410.3 |
| jsPDF 4.2.1 ESM min | 343605 | 335.6 |
| pq-webprint global bundle (both lanes) | 57467 | 56.1 |

## Pagination

- Fixture: A4, 16 sections with 3 paragraphs each, running header and page counter, no external assets.
- pq-webprint: `paginate({ waitForAssets: false })`.
- Paged.js: `PagedPolyfill.preview()` from the 0.4.3 polyfill.

| Engine | Pages | Median time (ms) | Runs (ms) |
| --- | ---: | ---: | --- |
| Paged.js 0.4.3 | 7 | 131.9 | 130.4, 129.3, 133.8, 131.9, 132.1 |
| pq-webprint paginate | 7 | 47.2 | 49.0, 46.6, 46.1, 47.2, 49.3 |

- pq-webprint was 2.79x faster than Paged.js on this fixture.

## Canvas to PDF

- Fixture: 8 canvases, 794 x 1123 px each, drawn with text and shapes, JPEG quality MEDIUM.
- pq-webprint: `CanvasPdfBuilder({ unit: "px", compression: "MEDIUM" })`.
- jsPDF: `addImage(canvas, "JPEG", ..., "MEDIUM")` with `compress: true`.

| Builder | Pages | Output KB | Median time (ms) | Runs (ms) |
| --- | ---: | ---: | ---: | --- |
| jsPDF 4.2.1 | 8 | 1560.5 | 268.9 | 277.5, 271.0, 265.5, 268.9, 265.0 |
| pq-webprint CanvasPdfBuilder | 8 | 745.9 | 170.2 | 167.3, 167.4, 190.8, 170.2, 176.3 |

- pq-webprint was 1.58x faster than jsPDF on this fixture.
- Both outputs start with a valid PDF header; output size depends on image content and encoder quality mapping.
