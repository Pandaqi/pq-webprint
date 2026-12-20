# Reader

```ts
import { mountReader, defineReaderElement } from "@pandaqi/pq-webprint/reader";
```

`mountReader` turns text, Markdown, HTML, an element, a URL, an EPUB or a PDF into a comfortable reading widget rendered in shadow DOM.

## Quick start

```ts
const reader = mountReader({
    target: "#story",
    source: "# Chapter One\n\nOnce upon a time...",
    format: "markdown",
    title: "My Story",
    author: "Pandaqi",
    theme: "auto",
    persistKey: "my-story",
});
```

## Options

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `target` | `HTMLElement \| string` | required | Host element or selector. |
| `source` | string, Element, URL, bytes/Blob or `{ text, markdown, html, epub, pdf, title?, author? }` | required | Reading content. |
| `format` | `"auto" \| "text" \| "markdown" \| "html"` | `"auto"` | Source conversion. |
| `title`, `author`, `cover` | string | | Header metadata and optional cover URL. |
| `theme` | `"auto" \| "light" \| "dark" \| "sepia"` | `"auto"` | Color theme. |
| `fontSize` | number | responsive clamp | Base reading font size in px. |
| `controls` | boolean | `true` | Show header/footer controls. |
| `progress` | `"scroll" \| "pages" \| "both" \| "none"` | `"scroll"` | Progress display mode. |
| `mode` | `"scroll" \| "paged"` | `"scroll"` | Continuous scroll or page-by-page columns. |
| `fontFamily`, `lineHeight`, `colors` | string, number, `{ text?, background?, accent?, muted? }` | | Reader typography overrides. |
| `persistKey` | string | | Saves theme and active section to `localStorage`. |
| `height` | string | max-height `85vh` | Host height, for example `"70vh"` or `"480px"`. |
| `onProgress` | `(progress: number) => void` | | Called when progress changes. |
| `onSection` | `(section) => void` | | Called when the active section changes. |

## Sources and safety

- Strings with `format: "auto"` detect Markdown or HTML; plain text becomes paragraphs with line breaks and indented code blocks.
- An Element uses its sanitized inner HTML and takes a title from its first `h1`/`h2`.
- URL strings load through `fetch`; Markdown URLs infer Markdown.
- EPUB bytes, `Uint8Array`, `ArrayBuffer`, `Blob`, `{ epub }` or URLs ending in `.epub` are unpacked into chapters with cover, title and author. ZIP bytes are detected automatically.
- PDF bytes, `%PDF` blobs and URLs ending in `.pdf` render in an embedded PDF panel with an open-in-new-tab link. `reader.kind` reports `"text"`, `"epub"` or `"pdf"`.
- HTML passes through the shared sanitizer: scripts, event handlers, unsafe URLs and unsafe CSS are removed.
- Headings `h1`–`h3` become sections with stable ids; without headings the whole content is one "Start" section.

## Reading experience

- Shadow DOM keeps host page styles isolated; themes cover light, dark, sepia and system (`auto`).
- TOC toggle, prev/next buttons, footer actions, TOC links and keyboard navigation (`ArrowLeft`/`PageUp`, `ArrowRight`/`PageDown`/space, `Home`, `End`).
- Paged mode lays content out in fixed columns; `next()`/`previous()` and keys turn whole pages and the header shows `page/total`.
- Progress bar, section counter and read-time estimate; active TOC link updates as you scroll.
- Persisted section/theme restores on the next mount; blocked storage fails silently.
- Print styles hide controls and expand the reading content.

## Methods

`mountReader` returns `{ root, host, shadow, kind, destroy(), setSource(source, format?), goTo(target), next(), previous(), getProgress(), setTheme(theme), getSections() }`.

- `goTo` accepts a section id (with or without `#`), a CSS selector inside the content, or a section index / progress fraction.
- `setSource` replaces content and rebuilds sections/TOC.
- `getSections()` returns `{ id, title, element, index }[]`.
- `destroy()` removes the host and listeners.

## Custom element

```ts
defineReaderElement();
defineReaderElement("my-reader");
```

Attributes: `source`, `format`, `title`, `author`, `cover`, `theme`, `font-size`, `controls="false"`, `progress`, `persist-key`, `height`. Without `source`, the element's text content is the source.

## Next

- [EPUB](/guide/epub)
- [Pagination](/guide/pagination)
- [PDF writing](/guide/pdf)
