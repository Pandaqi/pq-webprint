import type { BookFileValue } from "../config/core/types";
import { configFileNames, fileSize, isConfigFileName } from "./state";

export interface FilesPanelHandlers
{
    onAddFiles(files: File[]): void;
    onRemoveFile(name: string): void;
    onSelectConfig(name: string): void;
}

export interface FilesPanel
{
    element: HTMLElement;
    input: HTMLInputElement;
    render(files: Record<string, BookFileValue>, activeConfigName: string): void;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] =>
{
    const node = document.createElement(tag);
    if(className) { node.className = className; }
    return node;
};

const formatSize = (bytes: number): string =>
{
    if(bytes < 1024) { return `${bytes} B`; }
    if(bytes < 1024 * 1024) { return `${(bytes / 1024).toFixed(1)} KB`; }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const countLabel = (count: number): string =>
{
    if(count === 0) { return "empty"; }
    return count === 1 ? "1 file" : `${count} files`;
};

export const createFilesPanel = (handlers: FilesPanelHandlers): FilesPanel =>
{
    const details = element("details", "panel files-panel");
    details.open = true;
    const summary = element("summary", "panel-title");
    const title = element("span");
    title.textContent = "Book files";
    const count = element("span", "panel-count");
    summary.append(title, count);
    const body = element("div", "panel-body");
    const actions = element("div", "files-actions");
    const uploadLabel = element("label", "button button-subtle upload-button");
    uploadLabel.textContent = "Add files";
    const input = element("input");
    input.type = "file";
    input.multiple = true;
    uploadLabel.append(input);
    const select = element("select", "control files-config-select");
    select.title = "Active printconfig file";
    actions.append(uploadLabel, select);
    const drop = element("div", "files-drop");
    drop.tabIndex = 0;
    drop.textContent = "Drop Markdown, images, CSS or .printconfig files here";
    const list = element("ul", "files-list");
    body.append(actions, drop, list);
    details.append(summary, body);

    input.addEventListener("change", () =>
    {
        const files = Array.from(input.files ?? []);
        input.value = "";
        if(files.length > 0) { handlers.onAddFiles(files); }
    });
    select.addEventListener("change", () =>
    {
        if(select.value) { handlers.onSelectConfig(select.value); }
    });
    drop.addEventListener("dragover", (event) =>
    {
        event.preventDefault();
        drop.classList.add("is-dragging");
    });
    drop.addEventListener("dragleave", () => drop.classList.remove("is-dragging"));
    drop.addEventListener("drop", (event) =>
    {
        event.preventDefault();
        drop.classList.remove("is-dragging");
        const files = Array.from(event.dataTransfer?.files ?? []);
        if(files.length > 0) { handlers.onAddFiles(files); }
    });

    const render = (files: Record<string, BookFileValue>, activeConfigName: string): void =>
    {
        const names = Object.keys(files).sort((a, b) => a.localeCompare(b));
        count.textContent = countLabel(names.length);
        const configs = configFileNames(files);
        select.replaceChildren();
        const configurable = configs.length > 0;
        select.disabled = !configurable;
        if(!configurable)
        {
            const option = element("option");
            option.value = "";
            option.textContent = "No config file";
            select.append(option);
        }
        if(configurable && !configs.includes(activeConfigName))
        {
            const current = element("option");
            current.value = "";
            current.textContent = "Current config (not a file)";
            select.append(current);
        }
        for(const name of configs)
        {
            const option = element("option");
            option.value = name;
            option.textContent = name;
            select.append(option);
        }
        select.value = configurable && configs.includes(activeConfigName) ? activeConfigName : "";
        list.replaceChildren();
        if(names.length === 0)
        {
            const empty = element("li", "files-empty");
            empty.textContent = "No files yet. Add your chapters and a printconfig.";
            list.append(empty);
            return;
        }
        for(const name of names)
        {
            const value = files[name];
            const row = element("li", "file-row");
            const label = element("span", "file-name");
            label.textContent = name;
            label.title = name;
            const size = element("span", "file-size");
            size.textContent = formatSize(fileSize(value));
            const remove = element("button", "file-remove");
            remove.type = "button";
            remove.title = `Remove ${name}`;
            remove.setAttribute("aria-label", `Remove ${name}`);
            remove.textContent = "\u00d7";
            remove.addEventListener("click", () => handlers.onRemoveFile(name));
            row.append(label);
            if(isConfigFileName(name))
            {
                const badge = element("span", "file-badge");
                badge.textContent = "config";
                row.append(badge);
            }
            row.append(size, remove);
            list.append(row);
        }
    };

    return { element: details, input, render };
};
