# Reader

`mountReader` turns text, Markdown, HTML, an element, a URL, an EPUB or a PDF into a comfortable reading widget. It renders in shadow DOM, so host page styles stay out.

![The reader with sepia theme and table of contents](/screenshots/reader.png)

```ts
import { mountReader, defineReaderElement, parseEpub } from "@pandaqi/pq-webprint/reader"
```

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
})
```

## Options

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `target` | `HTMLElement \| string` | required | Host element or selector. |
| `source` | string, Element, URL, bytes, Blob or object | required | Reading content. |
| `format` | `"auto" \| "text" \| "markdown" \| "html"` | `"auto"` | Source conversion. |
| `title`, `author`, `cover` | string | | Header metadata and optional cover URL. |
| `theme` | `"auto" \| "light" \| "dark" \| "sepia"` | `"auto"` | Color theme. |
| `fontSize` | number | responsive clamp | Base reading size in px. |
| `controls` | boolean | `true` | Show header and footer controls. |
| `progress` | `"scroll" \| "pages" \| "both" \| "none"` | `"scroll"` | Progress display mode. |
| `mode` | `"scroll" \| "paged"` | `"scroll"` | Continuous scroll or page columns. |
| `fontFamily`, `lineHeight`, `colors` | string, number, object | | Typography overrides. |
| `colors` | `{ text?, background?, accent?, muted? }` | | Custom colors. |
| `persistKey` | string | | Saves theme and active section to `localStorage`. |
| `height` | string | max-height `85vh` | Host height, for example `"70vh"` or `"480px"`. |
| `onProgress` | `(progress: number) => void` | | Called when progress changes. |
| `onSection` | `(section) => void` | | Called when the active section changes. |

## Sources

The `source` option accepts several shapes:

- A plain string with `format` set to `text`, `markdown` or `html`.
- A string with `format: "auto"`. Markdown or HTML is detected. Plain text becomes paragraphs with line breaks and indented code blocks.
- An `Element`. The reader uses its sanitized inner HTML and takes a title from its first `h1` or `h2`.
- A URL string. The reader loads it through `fetch` and detects Markdown from the URL.
- EPUB bytes, `Uint8Array`, `ArrayBuffer`, `Blob`, `{ epub }` or URLs ending in `.epub`. The reader unpacks chapters, cover, title and author. ZIP bytes are detected automatically.
- PDF bytes, `%PDF` blobs, `{ pdf }` or URLs ending in `.pdf`. The reader shows an embedded PDF panel with an open-in-new-tab link.
- `{ text, markdown, html, epub, pdf, title?, author? }`.

`reader.kind` reports `"text"`, `"epub"` or `"pdf"`.

## Safety

- HTML passes through the shared sanitizer. Scripts, event handlers, unsafe URLs and unsafe CSS are removed.
- EPUB and PDF sources open inside the reader shell. PDF bytes render in an embedded panel.
- Blocked `localStorage` fails silently. Saved theme and section still work for the current mount.
- Shadow DOM keeps host page CSS out. The reader ships its own scoped styles.

## Reading experience

- Themes cover light, dark, sepia and system (`auto`).
- TOC toggle, previous and next buttons, footer actions and TOC links.
- Keyboard navigation: `ArrowLeft` and `PageUp` go back. `ArrowRight`, `PageDown` and space go forward. `Home` and `End` jump to the edges.
- Paged mode lays content out in fixed columns. `next()` and `previous()` turn whole pages. The header shows `page/total`.
- Progress bar, section counter and read-time estimate.
- The active TOC link updates as you scroll.
- Saved section and theme restore on the next mount.
- Print styles hide controls and expand the reading content.
- Headings `h1` to `h3` become sections with stable ids. Without headings, the whole content is one `Start` section.

## Methods

`mountReader` returns:

```ts
{
    root,
    host,
    shadow,
    kind,
    destroy,
    setSource,
    goTo,
    next,
    previous,
    getProgress,
    setTheme,
    getSections,
}
```

- `goTo(target)` accepts a section id with or without `#`, a CSS selector inside the content, or a section index or progress fraction.
- `setSource(source, format?)` replaces content and rebuilds sections and the TOC.
- `getSections()` returns `{ id, title, element, index }[]`.
- `setTheme(theme)` switches the theme live.
- `getProgress()` returns a value from 0 to 1.
- `destroy()` removes the host and listeners.

## Custom element

```ts
defineReaderElement()
defineReaderElement("my-reader")
```

This registers `<pq-reader>` with these attributes:

- `source`, `src` (alias), `format`, `title`, `author`, `cover`
- `theme`, `font-size`, `controls`, `progress`, `mode`
- `persist-key`, `height`

Set `controls="false"` to hide controls. Without `source`, the element's text content is the source.

```html
<pq-reader
    title="My Story"
    theme="sepia"
    persist-key="my-story"
>
# Chapter One

Once upon a time...
</pq-reader>
```

## Parse an EPUB directly

Use `parseEpub(bytes)` when you need the content without mounting a reader.

```ts
const book = await parseEpub(epubBytes)
console.log(book.title, book.chapterCount, book.layout)
```

It returns `{ title?, author?, language?, layout, html, cover?, chapterCount, css?, pageWidth?, pageHeight? }`. `layout` is `reflowable` or `fixed`. Fixed-layout books include `pageWidth` and `pageHeight`.

## Reader options in book config

A `.printconfig` can carry reader settings under `reader`:

```json
{
    "reader": {
        "theme": "sepia",
        "fontSize": 19,
        "controls": true,
        "progress": "both",
        "mode": "paged",
        "height": "70vh",
        "persistKey": "moon-garden"
    }
}
```

`buildBook` returns `reader` output with these resolved options. The editor uses the same options for its Reader preview.

## Next

- [EPUB](/guide/epub)
- [Book config](/guide/config)
- [Pagination](/guide/pagination)
- [API reference](/guide/api)
