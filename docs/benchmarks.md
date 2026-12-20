# Benchmarks

- 2026-12-19, headless Chrome 159.0.8154.108 (win32), Bun 1.4.4.
- Real browser runs on one machine. Numbers are indicative, not guarantees.
- Each timing is the median of 5 measured runs in fresh browser contexts after one warm-up run per task.

## Shipped size

| Build | Bytes | KB |
| --- | ---: | ---: |
| pq-webprint paginate lane (minified ESM) | 61173 | 59.7 |
| Paged.js 0.4.3 polyfill | 921702 | 900.1 |
| pq-webprint PDF lane (minified ESM) | 64655 | 63.1 |
| pq-webprint reader (minified ESM) | 39073 | 38.2 |
| pq-webprint EPUB (minified ESM) | 23818 | 23.3 |
| pq-webprint markup (minified ESM) | 9297 | 9.1 |
| jsPDF 4.2.1 UMD min | 420165 | 410.3 |
| jsPDF 4.2.1 ESM min | 343605 | 335.6 |
| pq-webprint global bundle (all modules) | 214923 | 209.9 |

## Pagination

- Fixture: A4, 16 sections with 3 paragraphs each, running header and page counter, no external assets.
- pq-webprint: `paginate({ waitForAssets: false })`.
- Paged.js: `PagedPolyfill.preview()` from the 0.4.3 polyfill.

| Engine | Pages | Median time (ms) | Runs (ms) |
| --- | ---: | ---: | --- |
| Paged.js 0.4.3 | 7 | 130.5 | 128.0, 148.9, 130.5, 134.4, 118.9 |
| pq-webprint paginate | 7 | 46.3 | 46.3, 47.0, 46.0, 46.1, 47.4 |

- pq-webprint was 2.82x faster than Paged.js on this fixture.

## Canvas to PDF

- Fixture: 8 canvases, 794 x 1123 px each, drawn with text and shapes, JPEG quality MEDIUM.
- pq-webprint: `CanvasPdfBuilder({ unit: "px", compression: "MEDIUM" })`.
- jsPDF: `addImage(canvas, "JPEG", ..., "MEDIUM")` with `compress: true`.

| Builder | Pages | Output KB | Median time (ms) | Runs (ms) |
| --- | ---: | ---: | ---: | --- |
| jsPDF 4.2.1 | 8 | 1560.5 | 253.7 | 259.5, 252.3, 253.6, 253.7, 255.2 |
| pq-webprint CanvasPdfBuilder | 8 | 746.0 | 171.7 | 192.6, 171.7, 193.9, 171.4, 170.9 |

- pq-webprint was 1.48x faster than jsPDF on this fixture.
- Both outputs start with a valid PDF header; output size depends on image content and encoder quality mapping.
