import type { BookBuildResult } from "../config/core/types";
import { svgToDataUrl } from "../config/core/cover/render";
import { mountReader, type ReaderInstance } from "../reader";
import type { EditorFormat } from "./types";

export interface PreviewController
{
    element: HTMLElement;
    show(format: EditorFormat, result: BookBuildResult): void;
    showBusy(message?: string): void;
    showError(message: string): void;
    clear(): void;
    destroy(): void;
}

export const createPreviewController = (): PreviewController =>
{
    const element = document.createElement("div");
    element.className = "preview";
    const stage = document.createElement("div");
    stage.className = "preview-stage";
    const content = document.createElement("div");
    content.className = "preview-content";
    const overlay = document.createElement("div");
    overlay.className = "preview-overlay";
    overlay.hidden = true;
    stage.append(content, overlay);
    element.append(stage);

    let reader: ReaderInstance | null = null;
    let objectUrl: string | null = null;

    const clear = (): void =>
    {
        if(reader)
        {
            reader.destroy();
            reader = null;
        }
        if(objectUrl)
        {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
        }
        content.replaceChildren();
        overlay.hidden = true;
        overlay.textContent = "";
        delete overlay.dataset.kind;
    };

    const showOverlay = (message: string, kind: "busy" | "error"): void =>
    {
        clear();
        overlay.textContent = message;
        overlay.dataset.kind = kind;
        overlay.hidden = false;
    };

    const createReaderHost = (kind: "epub" | "reader"): HTMLElement =>
    {
        const host = document.createElement("div");
        host.className = "preview-reader-host";
        host.dataset.readerKind = kind;
        content.append(host);
        return host;
    };

    const showPdf = (result: BookBuildResult): void =>
    {
        const bytes = result.pdf;
        if(!bytes) { showOverlay("PDF output was not built.", "error"); return; }
        const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
        objectUrl = URL.createObjectURL(blob);
        const frame = document.createElement("iframe");
        frame.className = "preview-pdf";
        frame.title = "PDF preview";
        frame.src = `${objectUrl}#navpanes=0&view=FitH`;
        content.append(frame);
    };

    const showEpub = (result: BookBuildResult): void =>
    {
        const bytes = result.epub;
        if(!bytes) { showOverlay("EPUB output was not built.", "error"); return; }
        const host = createReaderHost("epub");
        const options = result.reader?.options ?? {};
        reader = mountReader({
            ...options,
            title: result.metadata.title,
            author: result.metadata.author,
            target: host,
            source: { epub: bytes, title: result.metadata.title, author: result.metadata.author },
        });
    };

    const showReader = (result: BookBuildResult): void =>
    {
        const output = result.reader;
        if(!output) { showOverlay("Reader output was not built.", "error"); return; }
        const host = createReaderHost("reader");
        reader = mountReader({ ...output.options, target: host, source: output.source });
    };

    const showCover = (result: BookBuildResult): void =>
    {
        const preview = result.coverPreview;
        if(!preview)
        {
            showOverlay("Cover output was not built. Add a cover block or cover sidecar to the config.", "error");
            return;
        }
        const warnings = preview.warnings ?? [];
        if(preview.items.length === 0)
        {
            const message = warnings.length > 0 ? warnings.join("\n") : "Cover output was not built. Add a cover block or cover sidecar to the config.";
            showOverlay(message, "error");
            return;
        }
        const list = document.createElement("div");
        list.className = "preview-cover-list";
        if(warnings.length > 0)
        {
            const note = document.createElement("div");
            note.className = "preview-cover-warnings";
            note.textContent = warnings.join(" ");
            list.append(note);
        }
        for(const item of preview.items)
        {
            const figure = document.createElement("figure");
            figure.className = "preview-cover-item";
            const image = document.createElement("img");
            image.src = svgToDataUrl(item.svg);
            image.alt = item.name;
            const caption = document.createElement("figcaption");
            const warnings = item.warnings && item.warnings.length > 0 ? ` \u00b7 ${item.warnings.join("; ")}` : "";
            caption.textContent = `${item.name} \u00b7 ${item.width} \u00d7 ${item.height}${warnings}`;
            figure.append(image, caption);
            list.append(figure);
        }
        content.append(list);
    };

    const show = (format: EditorFormat, result: BookBuildResult): void =>
    {
        clear();
        if(format === "pdf") { showPdf(result); return; }
        if(format === "epub") { showEpub(result); return; }
        if(format === "cover" || format === "wrap") { showCover(result); return; }
        showReader(result);
    };

    const destroy = (): void =>
    {
        clear();
        element.remove();
    };

    return {
        element,
        show,
        showBusy: (message = "Building preview\u2026") => showOverlay(message, "busy"),
        showError: (message: string) => showOverlay(message, "error"),
        clear,
        destroy,
    };
};
