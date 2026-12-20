import type { EditorFormat } from "./types";

export interface EditorLayout
{
    root: HTMLElement;
    tabs: Record<EditorFormat, HTMLButtonElement>;
    status: HTMLElement;
    downloadButton: HTMLButtonElement;
    filesSlot: HTMLElement;
    formArea: HTMLElement;
    hooksTextarea: HTMLTextAreaElement;
    jsonTextarea: HTMLTextAreaElement;
    jsonApplyButton: HTMLButtonElement;
    jsonError: HTMLElement;
    previewLabel: HTMLElement;
    previewMeta: HTMLElement;
    previewColumn: HTMLElement;
}

const FORMATS: EditorFormat[] = ["pdf", "epub", "reader", "cover", "wrap"];

export const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] =>
{
    const node = document.createElement(tag);
    if(className) { node.className = className; }
    if(text !== undefined) { node.textContent = text; }
    return node;
};

const formatLabel = (format: EditorFormat): string =>
{
    if(format === "pdf") { return "PDF"; }
    if(format === "epub") { return "EPUB"; }
    if(format === "cover") { return "Cover"; }
    if(format === "wrap") { return "Wrap"; }
    return "Reader";
};

const createTab = (format: EditorFormat): HTMLButtonElement =>
{
    const tab = make("button", "tab", formatLabel(format));
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", "false");
    tab.dataset.format = format;
    return tab;
};

const buildPanel = (title: string, body: HTMLElement, className: string): HTMLDetailsElement =>
{
    const details = make("details", `panel ${className}`);
    const summary = make("summary", "panel-title", title);
    details.append(summary, body);
    return details;
};

export const createLayout = (): EditorLayout =>
{
    const root = make("div", "editor");
    const topbar = make("div", "topbar");
    const brand = make("div", "brand");
    const mark = make("div", "brand-mark", "PQ");
    const brandText = make("div", "brand-text");
    const brandTitle = make("p", "brand-title", "Webprint Editor");
    const brandSubtitle = make("span", "brand-subtitle", "Shape one book into PDF, EPUB and reader previews.");
    brandText.append(brandTitle, brandSubtitle);
    brand.append(mark, brandText);
    const tabsWrap = make("div", "tabs");
    tabsWrap.setAttribute("role", "tablist");
    const tabs = {
        pdf: createTab("pdf"), epub: createTab("epub"), reader: createTab("reader"),
        cover: createTab("cover"), wrap: createTab("wrap"),
    };
    for(const format of FORMATS) { tabsWrap.append(tabs[format]); }
    const actions = make("div", "actions");
    const status = make("span", "status", "Ready");
    status.dataset.state = "idle";
    const downloadButton = make("button", "button button-primary", "Download PDF");
    downloadButton.type = "button";
    actions.append(status, downloadButton);
    topbar.append(brand, tabsWrap, actions);

    const workspace = make("div", "workspace");
    const sidebar = make("aside", "sidebar");
    const filesSlot = make("div", "files-slot");
    const formArea = make("div", "form-area");

    const hooksTextarea = make("textarea", "code-area");
    hooksTextarea.rows = 6;
    hooksTextarea.spellcheck = false;
    hooksTextarea.placeholder = "return { transformChapter(chapter) { return chapter.html.replace(\"TODO\", \"Done\"); } };";
    const hooksBody = make("div", "panel-body");
    const hooksHint = make("p", "hint", "Optional JavaScript hooks. Return an object with beforeBuild, transformChapter, afterPdfPage or beforeEpub.");
    hooksBody.append(hooksTextarea, hooksHint);

    const jsonTextarea = make("textarea", "code-area");
    jsonTextarea.rows = 10;
    jsonTextarea.spellcheck = false;
    jsonTextarea.setAttribute("aria-label", "Config JSON");
    const jsonActions = make("div", "json-actions");
    const jsonApplyButton = make("button", "button button-subtle", "Apply JSON");
    jsonApplyButton.type = "button";
    const jsonError = make("span", "json-error");
    jsonActions.append(jsonApplyButton, jsonError);
    const jsonBody = make("div", "panel-body");
    const jsonHint = make("p", "hint", "Edit the full book config here. Changes apply to the active config.");
    jsonBody.append(jsonTextarea, jsonActions, jsonHint);

    sidebar.append(filesSlot, formArea, buildPanel("Hooks", hooksBody, "hooks-panel"), buildPanel("Config JSON", jsonBody, "json-panel"));
    workspace.append(sidebar);

    const previewColumn = make("main", "preview-column");
    const previewToolbar = make("div", "preview-toolbar");
    const previewLabel = make("span", "preview-label", "PDF preview");
    const previewMeta = make("span", "preview-meta");
    previewToolbar.append(previewLabel, previewMeta);
    previewColumn.append(previewToolbar);
    workspace.append(previewColumn);
    root.append(topbar, workspace);
    return {
        root, tabs, status, downloadButton, filesSlot, formArea, hooksTextarea, jsonTextarea, jsonApplyButton,
        jsonError, previewLabel, previewMeta, previewColumn,
    };
};
