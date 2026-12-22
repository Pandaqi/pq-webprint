# Chapter decorations

Chapter decorations add a small line at the start or end of a chapter. Use them for counters, badges, icons, rules, notes or a signoff. They work in PDF, EPUB and reader output.

- `epitaph` sits around the chapter heading. By default it goes below the heading.
- `signoff` sits at the end of the chapter.
- Both use the same fields, tokens and styles.
- Every chapter can define its own decoration in Markdown frontmatter.
- Config, chapter entries and the editor can also set shared decorations.

## Quick start with frontmatter

Add an `epitaph` to a chapter file. This is the fastest way to decorate a chapter while you write it.

```markdown
---
title: A Quiet Morning
epitaph: "Badge: 7"
epitaph-image: images/star.png
epitaph-alt: Star icon
---

The morning fog still held the roofs.
```

What this does:

- Shows the full text `Badge: 7` under the chapter heading.
- Puts the star icon before the text.
- Uses `Star icon` as alt text.
- Leaves every other chapter unchanged.

Image-only, text-only and custom HTML work too:

```markdown
---
title: Text only
epitaph: "A new chapter begins"
---

---
title: Image only
epitaph: images/star.png
epitaph-alt: Star icon
---

---
title: Custom markup
epitaph: "<span class='rule'>* * *</span>"
---
```

The frontmatter parser reads plain values, nested maps, dotted keys and block scalars (`|` and `>`).

```markdown
---
title: Nested map
epitaph:
  text: "Badge: {{value}}"
  image: images/star.png
  imageAlt: Star icon
  style:
    marginBottom: 8mm
---
```

Use `epitaph: false` or `signoff: false` to turn off a decoration for one chapter.

## Text and icon layout

The default layout is `stack`: image above text, or one item by itself. For an icon beside text, set `layout: "inline"` in config.

```json
{
    "content": {
        "epitaph": {
            "layout": "inline",
            "class": "badge-mark",
            "style": {
                "imageWidth": "1.2em",
                "gap": "0.35em",
                "textFontSize": "1.2em",
                "marginTop": "0",
                "marginBottom": "8mm"
            }
        }
    }
}
```

With `layout: "inline"`, the image comes before the text on one line. The chapter text still follows below. The decoration stays below the chapter heading unless you set `placement: "above"`.

The same `layout: "inline"` works for `signoff`.

## Placement: below or above the heading

Placement defaults to `below`. This is the right choice for most books.

- `below` renders the epitaph after the chapter heading and divider, before the body text.
- `above` renders the epitaph before the chapter heading.
- `signoff` always renders at the end of the chapter.

Set placement in config or on a chapter entry.

```json
{
    "content": {
        "epitaph": {
            "placement": "above",
            "text": "Part of the {{title}} cycle"
        }
    }
}
```

Above-heading epitaphs work in the TypeScript PDF renderer, the Python PDF renderer, EPUB and reader output. Their markup carries an extra class so your CSS can style them differently.

## Where decorations can be defined

Decorations resolve in this order, from most local to most shared:

1. Chapter frontmatter keys such as `epitaph`, `epitaph-image`, `epitaph-alt` and `epitaph-style-marginTop`.
2. Chapter entry fields in config, such as `{ "file": "chapter-1.md", "epitaph": "..." }`.
3. Shared `content.epitaph` or `content.signoff` in config.
4. Editor fields in the Chapter decorations group.

A chapter value replaces the shared default for that chapter. Use `mode: "all"` when one shared pattern should decorate many chapters automatically.

### Shared config

```json
{
    "content": {
        "epitaph": {
            "mode": "all",
            "layout": "inline",
            "image": "images/star.png",
            "imageAlt": "Star icon",
            "text": "Badge: {{count}}",
            "style": {
                "imageWidth": "1.2em",
                "gap": "0.35em",
                "marginBottom": "6mm"
            }
        },
        "signoff": {
            "mode": "all",
            "counter": true,
            "text": "End of chapter {{count}}"
        }
    }
}
```

### Chapter entries

```json
{
    "content": {
        "chapters": [
            {
                "id": "chapter-1",
                "file": "chapter-1.md",
                "epitaph": "Badge: {{value}}",
                "epitaph-image": "images/star.png",
                "epitaph-alt": "Star icon"
            }
        ]
    }
}
```

### Editor

The editor has a Chapter decorations group with the common fields. Open it to set shared text, image, placement, layout, automatic values and styles.

## Chapter entries and frontmatter keys

All of these keys work on chapter config entries. In Markdown frontmatter, use the same names or add the `epitaph-` or `signoff-` prefix.

| Key | What it does |
| --- | --- |
| `epitaph`, `signoff` | Main value. Text, image path, Markdown image, HTML string starting with `<`, nested map, or `false`. |
| `epitaph-image`, `signoff-image` | Image path or URL. |
| `epitaph-alt`, `signoff-alt` | Alt text for the image. |
| `epitaph-text`, `signoff-text` | Text content. |
| `epitaph-html`, `signoff-html` | Custom HTML content. |
| `epitaph-placement` | `below` or `above`. Epitaph only. |
| `epitaph-layout`, `signoff-layout` | `stack` or `inline`. |
| `epitaph-class`, `signoff-class` | Extra CSS classes. |
| `epitaph-style-<key>` | Any style key, for example `epitaph-style-marginTop: 4mm`. |

Nested maps in frontmatter work the same way. Dotted keys such as `epitaph.style.marginBottom` also work.

## Automatic values

A decoration can derive a value for each chapter. There are four sources.

- `param`: read a matching frontmatter key. Chapters without the key are skipped.
- `values`: index a list or map by chapter.
- `counter`: count chapters. Accepts `true`, a start number, `{ "start": 2, "step": 2 }` or strings such as `"true"` and `"1,2"`.
- `chapterNumber`: use the 1-based chapter number.

### Read a chapter frontmatter key

```markdown
---
title: The Lantern
chapter_badge: 7
---
```

```json
{
    "content": {
        "epitaph": {
            "mode": "all",
            "param": "chapter_badge",
            "text": "Badge: {{value}}",
            "image": "images/star.png",
            "imageAlt": "Star icon"
        }
    }
}
```

Chapters with an empty `chapter_badge` get no epitaph. A chapter can still override its own `epitaph` directly.

### Use a list or map

```json
{
    "content": {
        "epitaph": {
            "values": ["Start here", "A turn in the road", "The long night"],
            "text": "{{value}}"
        }
    }
}
```

- A list uses the 1-based chapter number.
- A map can use chapter number, `id`, title or index as keys.
- JSON text and comma-separated strings work in editor string fields.

### Count chapters

```json
{
    "content": {
        "epitaph": {
            "mode": "all",
            "counter": { "start": 1, "step": 1 },
            "text": "Badge: {{count}}",
            "image": "images/star.png",
            "imageAlt": "Star icon"
        }
    }
}
```

### Use the chapter number

```json
{
    "content": {
        "epitaph": {
            "mode": "all",
            "chapterNumber": true,
            "text": "Chapter {{number}}"
        }
    }
}
```

## Tokens

Use tokens in `text` and custom HTML templates.

| Token | Value |
| --- | --- |
| <code v-pre>{{value}}</code> | Resolved value from `param`, `values`, `counter` or `chapterNumber`. |
| <code v-pre>{{count}}</code> | Counter value. |
| <code v-pre>{{number}}</code>, <code v-pre>{{chapter}}</code>, <code v-pre>{{index}}</code> | 1-based chapter number. |
| <code v-pre>{{title}}</code> | Chapter title. |
| <code v-pre>{{id}}</code> | Chapter id. |
| <code v-pre>{{param.NAME}}</code>, <code v-pre>{{params.NAME}}</code> | Frontmatter or chapter params value. |
| <code v-pre>{{some_key}}</code> | Direct frontmatter key. |
| `%key%` | Legacy form for the resolved value. |

Text tokens are escaped. Templates in `text` escape values as HTML text. Custom `html` is inserted as written.

## Styling

Set shared style keys in `content.epitaph.style` or `content.signoff.style`. Use chapter fields or editor fields for per-chapter overrides.

Supported keys:

- Box: `marginTop`, `marginBottom`, `marginLeft`, `marginRight`, `padding*`, `width`, `maxWidth`, `minHeight`.
- Text block: `textAlign`, `fontFamily`, `fontSize`, `lineHeight`, `color`, `background`, `border`.
- Flex row: `gap`.
- Image: `imageWidth`, `imageMaxWidth`, `imageHeight`, `imageMargin`, `imageBorderRadius`.
- Text: `textFontFamily`, `textFontSize`, `textColor`, `textLetterSpacing`, `textFontWeight`, `textLineHeight`.

Numeric values are points in PDF output.

The TypeScript PDF renderer applies margins, width, max width, image width, image max width, image height, gap, alignment, text font, text size, text color and line height. It maps decoration font families to standard PDF fonts: Courier, Helvetica and Times.

CSS-only keys such as padding, borders, backgrounds and letter spacing apply to EPUB, reader and the Python PDF renderer.

## Markup and output

Decorations use these CSS classes:

- `.chapter-epitaph` or `.chapter-signoff` on the wrapper.
- `.chapter-epitaph-before-heading` when placement is above.
- `.chapter-epitaph-inline` or `.chapter-signoff-inline` for inline layout.
- Any custom `class` names.

How each output handles decorations:

- **TypeScript PDF**: renders above-heading epitaphs before the heading and below-heading epitaphs after the heading and divider. Images use their width and height styles.
- **Python PDF**: renders the same order with its MuPDF flow renderer and applies all CSS style keys.
- **EPUB**: embeds images as package media with alt text and no figcaption. Above-heading epitaphs move before the chapter heading in the XHTML.
- **Reader**: emits the same markup inside the reader content, so custom classes and reader CSS apply.

## Full config example

```json
{
    "formatVersion": 1,
    "metadata": { "title": "The Moon Garden", "author": "Pandaqi" },
    "content": {
        "chapters": [{ "file": "chapter-1.md" }, { "file": "chapter-2.md" }],
        "epitaph": {
            "mode": "explicit",
            "placement": "below",
            "layout": "inline",
            "class": "badge-mark",
            "style": {
                "imageWidth": "1.2em",
                "gap": "0.35em",
                "textFontFamily": "Georgia, serif",
                "textFontSize": "1.2em",
                "marginTop": "0",
                "marginBottom": "8mm"
            }
        }
    }
}
```

The frontmatter above then supplies the text, image and alt text per chapter. The shared config supplies only layout and style.

## Next

- [Book config](/guide/config)
- [PDF writing](/guide/pdf)
- [EPUB](/guide/epub)
- [Editor](/guide/editor)
