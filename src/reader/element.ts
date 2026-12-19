import { mountReader, parseProgressMode, parseTheme } from "./reader";
import type { ReaderFormat, ReaderInstance, ReaderOptions, ReaderSource, ReaderTheme } from "./types";

const parseFormat = (value: string | null): ReaderFormat =>
{
    if(value === "text" || value === "markdown" || value === "html") { return value; }
    return "auto";
};

const parseFontSize = (value: string | null): number | undefined =>
{
    if(!value) { return undefined; }
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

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
            const sourceAttr = this.getAttribute("source");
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
