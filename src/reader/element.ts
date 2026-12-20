import { mountReader } from "./reader";
import { parseFontSize, parseFormat, parseMode } from "./element-format";
import { parseProgressMode, parseTheme } from "./reader-source";
import type { ReaderInstance, ReaderOptions, ReaderSource, ReaderTheme } from "./types";

export const defineReaderElement = (tagName = "pq-reader"): boolean =>
{
    if(typeof customElements === "undefined" || typeof HTMLElement === "undefined") { return false; }
    if(customElements.get(tagName)) { return false; }
    class PqReaderElement extends HTMLElement
    {
        private instance: ReaderInstance | null = null;
        connectedCallback(): void
        {
            if(this.instance) { return; }
            const sourceAttr = this.getAttribute("source") ?? this.getAttribute("src");
            const source: ReaderSource = sourceAttr && sourceAttr.length > 0 ? sourceAttr : { text: this.textContent ?? "" };
            const options: ReaderOptions = {
                target: this,
                source,
                format: parseFormat(this.getAttribute("format")),
                title: this.getAttribute("title") ?? undefined,
                author: this.getAttribute("author") ?? undefined,
                cover: this.getAttribute("cover") ?? undefined,
                theme: parseTheme(this.getAttribute("theme")) as ReaderTheme,
                fontSize: parseFontSize(this.getAttribute("font-size")),
                controls: this.getAttribute("controls") !== "false",
                progress: parseProgressMode(this.getAttribute("progress")),
                mode: parseMode(this.getAttribute("mode")),
                persistKey: this.getAttribute("persist-key") ?? undefined,
                height: this.getAttribute("height") ?? undefined,
            };
            this.instance = mountReader(options);
        }
        disconnectedCallback(): void
        {
            this.instance?.destroy();
            this.instance = null;
        }
    }
    customElements.define(tagName, PqReaderElement);
    return true;
};
