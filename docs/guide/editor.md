# Editor

`@pandaqi/pq-webprint/editor` mounts a shadow-DOM UI for loading book files and config, changing settings and previewing PDF, EPUB, reader, cover and wrap output live.

![The browser editor with a live reader preview](/screenshots/editor.png)

## Quick start

```ts
import { mountEditor } from "@pandaqi/pq-webprint/editor"

const editor = mountEditor({
    target: "#editor",
    files: {
        "book.printconfig": configText,
        "chapter-1.md": "# One\n\nFirst chapter.",
        "cover.png": coverFile,
    },
    format: "pdf",
})
```

The editor finds the config file in the uploaded files automatically. If a config has no chapters, all uploaded `.md`, `.html` and `.txt` files become chapters in name order. A `cover.*` image fills in a missing cover.

## Options

| Key | Meaning |
| --- | --- |
| `target` | Element or selector that hosts the editor. |
| `config`, `configName` | Initial config object or JSON string and its file name. |
| `files` | `Record<string, string \| Uint8Array \| Blob>`, `File[]` or `FileList`. |
| `locale` | Locale used for loading and building. |
| `format` | Initial preview tab: `pdf` (default), `epub`, `reader`, `cover` or `wrap`. |
| `autoBuild` | Build a first preview on mount. Default `true`. |
| `buildDelay` | Debounce in ms for automatic rebuilds. Default `300`. |
| `onBuild`, `onError` | Callbacks for finished builds and build errors. |

## Interface

### Files panel

- Drop or upload chapters, CSS, images, hooks and `.printconfig` files.
- Choose the active config file.
- Remove files.
- See file sizes and a config badge.

### Form and JSON

- The form groups settings for book details, shared style, features and the active output.
- Output-specific groups appear only on their tab.
- The Chapter decorations group edits shared epitaph and signoff fields.
- The Config JSON panel edits the raw config. Apply it and the form updates to match.

### Hooks

Write hook JavaScript for the current browser session. For example:

```js
return {
    transformChapter(chapter) {
        return chapter.html + "<p>Hooked</p>"
    },
}
```

### Preview tabs

- `PDF`: builds the PDF and shows it in an iframe.
- `EPUB`: builds an EPUB and renders it with the reader.
- `Reader`: builds reader output with your configured reader options.
- `Cover`: shows a live SVG front cover at trim size.
- `Wrap`: shows each configured platform and edition pair that has a target. It reads `cover.pages` or counts the generated interior PDF. It shows spine details and warnings. Pairs without a target are skipped and listed as warnings.

Custom platforms, editions and file names work in the editor too.

### Download

- `PDF` and `EPUB`: downloads the built file.
- `Cover`: downloads the front JPG.
- `Wrap`: downloads one PDF for every configured target pair, using configured file names.
- The download button is hidden on the `Reader` tab.

Errors from invalid JSON, missing files or hooks show in the status area. The rest of the UI keeps working.

## Instance

`mountEditor` returns:

```ts
{
    root,
    host,
    shadow,
    getFormat,
    setFormat,
    getConfig,
    setConfig,
    setFiles,
    getFiles,
    getResult,
    build,
    download,
    destroy,
}
```

- `build(format?)` rebuilds and returns the `BookBuildResult`. An omitted format uses the active tab.
- `download(format?)` downloads output bytes. `pdf` and `epub` use `{slugified-title}.{ext}`. Cover uses `cover.jpg`. Wrap downloads every configured target PDF.
- `setConfig(config, configName?)` replaces the config and updates the form and files list.
- `setFiles(files)` replaces the file set.
- `getResult()` returns the last `BookBuildResult` or `undefined`.
- `destroy()` removes the host, preview reader and object URLs.

## Bundles and tree-shaking

The editor is a separate entry that imports the config pipeline. The main entry, `/config` and every other subpath do not import it. Apps that never import `@pandaqi/pq-webprint/editor` ship no editor code.

- `dist/pq-webprint.global.js`: non-editor IIFE with `PQ_WEBPRINT`. It includes config and reader, not the editor.
- `dist/pq-webprint.editor.global.js`: everything plus the editor. It exposes `PQ_WEBPRINT` and `PQ_WEBPRINT_EDITOR`.

```html
<script src="https://unpkg.com/@pandaqi/pq-webprint/dist/pq-webprint.editor.global.js"></script>
<script>
    PQ_WEBPRINT_EDITOR.mountEditor({ target: "#editor" })
</script>
```

## Schema exports

Alongside `mountEditor`, the editor entry exports:

- `EDITOR_FIELDS` and `EDITOR_GROUPS`: form schema metadata.
- `evaluateHooksSource(source)`: evaluates hook JavaScript for a browser session.

## Next

- [Book config](/guide/config)
- [Chapter decorations](/guide/decorations)
- [Covers and wraparounds](/guide/covers)
- [API reference](/guide/api)
