# Editor

`@pandaqi/pq-webprint/editor` mounts a shadow-DOM UI for loading a book's files and config, changing settings and previewing PDF, EPUB and Reader output live.

```ts
import { mountEditor } from "@pandaqi/pq-webprint/editor";

const editor = mountEditor({
    target: "#editor",
    files: {
        "book.printconfig": configText,
        "chapter-1.md": "# One\n\nFirst chapter.",
        "cover.png": coverFile,
    },
    format: "pdf",
});
```

The editor reads the config file from the uploaded files automatically. If a config has no chapters, all uploaded `.md`, `.html`, `.txt` files become chapters in name order; a `cover.*` image fills in a missing cover.

## Options

| Key | Meaning |
| --- | --- |
| `target` | Element or selector that hosts the editor. |
| `config`, `configName` | Initial config object or JSON string and its file name. |
| `files` | `Record<string, string \| Uint8Array \| Blob>`, `File[]` or `FileList`. |
| `locale` | Locale used for loading and building. |
| `format` | Initial preview tab: `"pdf"` (default), `"epub"`, `"reader"`, `"cover"` or `"wrap"`. |
| `autoBuild` | Build a first preview on mount. Default `true`. |
| `buildDelay` | Debounce in ms for automatic rebuilds. Default `300`. |
| `onBuild`, `onError` | Callbacks for finished builds and build errors. |

## Interface

- **Files panel**: drop or upload chapters, CSS, images, hooks and `.printconfig` files; choose the active config file; remove files.
- **Form**: grouped settings for book details, shared style, shared features and the active output. Output-specific groups appear or hide when you switch tabs.
- **Config JSON**: edit and apply the raw config; the form updates to match.
- **Hooks**: write hook JavaScript for the current browser session, for example `return { transformChapter(chapter) { return chapter.html + "<p>Hooked</p>"; } };`.
- **Preview tabs**: `PDF`, `EPUB`, `Reader`, `Cover` and `Wrap`. Each tab rebuilds or shows the matching preview: a PDF iframe, an EPUB rendered by the reader, reader output with its configured options, or live SVG cover/wraparound scenes. The Wrap tab shows every configured platform x edition pair that has a target (custom platforms, editions and file names included), reads `cover.pages` or counts the generated interior PDF, and shows spine details and warnings. A pair without a target is skipped and listed as a warning.
- **Download**: downloads the current PDF, EPUB, front cover JPG, or every wrap PDF for the configured target pairs (with a separate download for each file); hidden on the Reader tab.

Errors from invalid JSON, missing files or hooks show in the status area without breaking the rest of the UI.

## Instance

`mountEditor` returns `{ root, host, shadow, getFormat(), setFormat(format), getConfig(), setConfig(config, configName?), setFiles(files), getFiles(), getResult(), build(format?), download(format?), destroy() }`.

- `build(format?)` rebuilds and returns the `BookBuildResult`; an omitted format uses the active tab.
- `download(format?)` downloads bytes: `pdf`/`epub` as `{slugified-title}.{ext}`, `cover` as `cover.jpg`, `wrap` as one PDF for every configured target pair (with its configured output file name).
- `destroy()` removes the host, preview reader and object URLs.

## Tree-shaking and bundles

The editor is a separate entry that imports the config pipeline. The main entry, `/config` and every other subpath do not import it, so apps that never import `@pandaqi/pq-webprint/editor` ship no editor code.

- `dist/pq-webprint.global.js`: non-editor IIFE exposing `PQ_WEBPRINT` (includes config and reader, not editor).
- `dist/pq-webprint.editor.global.js`: includes everything plus the editor; exposes `PQ_WEBPRINT` and `PQ_WEBPRINT_EDITOR`.

```html
<script src="https://unpkg.com/@pandaqi/pq-webprint/dist/pq-webprint.editor.global.js"></script>
<script>
    PQ_WEBPRINT_EDITOR.mountEditor({ target: "#editor" });
</script>
```

## Next

- [Book config](/guide/config)
- [Reader](/guide/reader)
- [EPUB](/guide/epub)
