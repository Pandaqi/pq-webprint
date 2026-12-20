import { scopeEpubCss } from "./epub-source";
import { READER_STYLES } from "./styles";
import type { ReaderColors, ReaderProgressMode, ReaderSection, ReaderTheme } from "./types";

export interface ReaderEpubPresentation
{
    kind: string;
    layout?: "reflowable" | "fixed";
    css?: string;
    pageWidth?: number;
    pageHeight?: number;
}

export interface ReaderDom
{
    host: HTMLDivElement;
    shadow: ShadowRoot;
    shell: HTMLDivElement;
    header: HTMLElement;
    titleEl: HTMLHeadingElement;
    authorEl: HTMLParagraphElement;
    controls: HTMLDivElement;
    tocButton: HTMLButtonElement;
    prevButton: HTMLButtonElement;
    nextButton: HTMLButtonElement;
    themeButton: HTMLButtonElement;
    metaEl: HTMLSpanElement;
    progressTrack: HTMLDivElement;
    progressFill: HTMLDivElement;
    body: HTMLDivElement;
    toc: HTMLElement;
    tocList: HTMLOListElement;
    viewport: HTMLDivElement;
    article: HTMLElement;
    cover: HTMLImageElement;
    pdfPanel: HTMLDivElement;
    pdfEmbed: HTMLEmbedElement;
    pdfLink: HTMLAnchorElement;
    actions: HTMLDivElement;
    footerPrev: HTMLButtonElement;
    footerNext: HTMLButtonElement;
}

export interface ReaderDomOptions
{
    pagedMode: boolean;
    controlsOn: boolean;
    progressMode: ReaderProgressMode;
    theme: ReaderTheme;
    fontSize?: number;
    fontFamily?: string;
    lineHeight?: number;
    colors?: ReaderColors;
    tocTitle?: string;
    height?: string;
}

export interface ReaderDomActions
{
    previous(): void;
    next(): void;
    home(): void;
    end(): void;
    cycleTheme(): void;
}

const resolveTarget = (target: HTMLElement | string): HTMLElement =>
{
    if(typeof target !== "string") { return target; }
    const found = document.querySelector(target);
    if(!(found instanceof HTMLElement)) { throw new Error(`pq-webprint reader: target not found: ${target}`); }
    return found;
};

const makeButton = (doc: Document, text: string, label: string): HTMLButtonElement =>
{
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    return button;
};

export const createReaderDom = (doc: Document, targetInput: HTMLElement | string, options: ReaderDomOptions): ReaderDom =>
{
    const target = resolveTarget(targetInput);
    const host = doc.createElement("div");
    host.className = "pq-reader-host";
    host.style.display = "block";
    if(options.height) { host.style.setProperty("--pq-reader-height", options.height); }
    target.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    const style = doc.createElement("style");
    style.textContent = READER_STYLES;
    shadow.appendChild(style);

    const shell = doc.createElement("div");
    shell.className = "pq-reader";
    shell.dataset.theme = options.theme;
    shell.dataset.mode = options.pagedMode ? "paged" : "scroll";
    if(options.fontSize !== undefined) { shell.style.setProperty("--pq-font-size", `${options.fontSize}px`); }
    if(options.fontFamily) { shell.style.setProperty("--pq-font-family", options.fontFamily); }
    if(options.lineHeight !== undefined) { shell.style.setProperty("--pq-line-height", String(options.lineHeight)); }
    if(options.colors?.background) { shell.style.setProperty("--pq-bg", options.colors.background); }
    if(options.colors?.text) { shell.style.setProperty("--pq-text", options.colors.text); }
    if(options.colors?.accent) { shell.style.setProperty("--pq-accent", options.colors.accent); }
    if(options.colors?.muted) { shell.style.setProperty("--pq-muted", options.colors.muted); }

    const header = doc.createElement("header");
    header.className = "pq-reader-header";
    const headingBox = doc.createElement("div");
    headingBox.className = "pq-reader-heading";
    const titleEl = doc.createElement("h1");
    titleEl.className = "pq-reader-title";
    const authorEl = doc.createElement("p");
    authorEl.className = "pq-reader-author";
    headingBox.append(titleEl, authorEl);
    const controls = doc.createElement("div");
    controls.className = "pq-reader-controls";
    const tocButton = makeButton(doc, options.tocTitle ?? "Contents", "Toggle table of contents");
    const prevButton = makeButton(doc, "Prev", "Previous section");
    const nextButton = makeButton(doc, "Next", "Next section");
    const themeButton = makeButton(doc, "Theme", "Change theme");
    const metaEl = doc.createElement("span");
    metaEl.className = "pq-reader-meta";
    controls.append(tocButton, prevButton, nextButton, themeButton, metaEl);
    header.append(headingBox, controls);

    const progressTrack = doc.createElement("div");
    progressTrack.className = "pq-reader-progress";
    progressTrack.setAttribute("role", "progressbar");
    progressTrack.setAttribute("aria-valuemin", "0");
    progressTrack.setAttribute("aria-valuemax", "100");
    const progressFill = doc.createElement("div");
    progressFill.className = "pq-reader-progress-fill";
    progressTrack.appendChild(progressFill);
    if(options.progressMode === "none") { progressTrack.hidden = true; }
    if(!options.controlsOn) { controls.hidden = true; }

    const body = doc.createElement("div");
    body.className = "pq-reader-body";
    const toc = doc.createElement("aside");
    toc.className = "pq-reader-toc";
    toc.hidden = true;
    const tocTitle = doc.createElement("h2");
    tocTitle.textContent = options.tocTitle ?? "Contents";
    const tocList = doc.createElement("ol");
    toc.append(tocTitle, tocList);
    const viewport = doc.createElement("div");
    viewport.className = "pq-reader-viewport";
    viewport.tabIndex = 0;
    viewport.setAttribute("role", "region");
    viewport.setAttribute("aria-label", "Reading content");
    const article = doc.createElement("article");
    article.className = "pq-reader-content";
    const cover = doc.createElement("img");
    cover.className = "pq-reader-cover";
    cover.alt = "Cover";
    cover.hidden = true;
    viewport.appendChild(article);
    const pdfPanel = doc.createElement("div");
    pdfPanel.className = "pq-reader-pdf";
    pdfPanel.hidden = true;
    const pdfEmbed = doc.createElement("embed");
    pdfEmbed.className = "pq-reader-pdf-frame";
    pdfEmbed.setAttribute("type", "application/pdf");
    const pdfLink = doc.createElement("a");
    pdfLink.className = "pq-reader-pdf-open";
    pdfLink.textContent = "Open PDF in a new tab";
    pdfLink.target = "_blank";
    pdfLink.rel = "noopener";
    pdfPanel.append(pdfEmbed, pdfLink);
    body.append(toc, viewport, pdfPanel);

    const actions = doc.createElement("div");
    actions.className = "pq-reader-actions";
    const footerPrev = makeButton(doc, "Previous", "Previous section");
    const footerNext = makeButton(doc, "Next", "Next section");
    actions.append(footerPrev, footerNext);
    if(!options.controlsOn) { actions.hidden = true; }
    shell.append(header, progressTrack, body, actions);
    shadow.appendChild(shell);

    return {
        host, shadow, shell, header, titleEl, authorEl, controls, tocButton, prevButton, nextButton, themeButton,
        metaEl, progressTrack, progressFill, body, toc, tocList, viewport, article, cover, pdfPanel, pdfEmbed,
        pdfLink, actions, footerPrev, footerNext,
    };
};

export const renderTocList = (
    dom: ReaderDom,
    sections: ReaderSection[],
    onSelect: (section: ReaderSection) => void,
    signal: AbortSignal,
): void =>
{
    dom.tocList.textContent = "";
    for(const section of sections)
    {
        const li = dom.host.ownerDocument.createElement("li");
        const link = dom.host.ownerDocument.createElement("a");
        link.href = `#${section.id}`;
        link.dataset.section = section.id;
        link.textContent = section.title;
        link.addEventListener("click", (event) =>
        {
            event.preventDefault();
            onSelect(section);
        }, { signal });
        li.appendChild(link);
        dom.tocList.appendChild(li);
    }
    dom.toc.hidden = sections.length <= 1;
    dom.tocButton.hidden = sections.length <= 1;
};

export const updateReaderMeta = (dom: ReaderDom, title: string, author: string, article: HTMLElement): void =>
{
    dom.titleEl.textContent = title || "Untitled";
    dom.authorEl.textContent = author;
    dom.authorEl.hidden = !author;
    const words = (article.textContent ?? "").trim().split(/\s+/).filter(Boolean).length;
    dom.metaEl.dataset.readTime = `${Math.max(1, Math.ceil(words / 200))} min read`;
};

export const applyEpubPresentation = (
    doc: Document,
    shell: HTMLElement,
    shadow: ShadowRoot,
    source?: ReaderEpubPresentation,
): void =>
{
    const existing = shadow.querySelector("style[data-epub-style]");
    if(existing) { existing.remove(); }
    shell.removeAttribute("data-epub-layout");
    shell.style.removeProperty("--pq-epub-page-width");
    shell.style.removeProperty("--pq-epub-page-height");
    shell.style.removeProperty("--pq-epub-page-ratio");
    if(!source || source.kind !== "epub") { return; }
    if(source.css && source.css.trim().length > 0)
    {
        const style = doc.createElement("style");
        style.setAttribute("data-epub-style", "");
        style.textContent = scopeEpubCss(source.css);
        shadow.appendChild(style);
    }
    shell.dataset.epubLayout = source.layout ?? "reflowable";
    if(source.layout !== "fixed") { return; }
    if(source.pageWidth) { shell.style.setProperty("--pq-epub-page-width", `${source.pageWidth}px`); }
    if(source.pageHeight) { shell.style.setProperty("--pq-epub-page-height", `${source.pageHeight}px`); }
    if(source.pageWidth && source.pageHeight)
    {
        shell.style.setProperty("--pq-epub-page-ratio", `${source.pageWidth} / ${source.pageHeight}`);
    }
};

export const attachReaderEvents = (dom: ReaderDom, signal: AbortSignal, actions: ReaderDomActions): void =>
{
    dom.tocButton.addEventListener("click", () =>
    {
        dom.toc.hidden = !dom.toc.hidden;
        dom.tocButton.setAttribute("aria-expanded", String(!dom.toc.hidden));
    }, { signal });
    dom.themeButton.addEventListener("click", () => actions.cycleTheme(), { signal });
    dom.prevButton.addEventListener("click", () => actions.previous(), { signal });
    dom.footerPrev.addEventListener("click", () => actions.previous(), { signal });
    dom.nextButton.addEventListener("click", () => actions.next(), { signal });
    dom.footerNext.addEventListener("click", () => actions.next(), { signal });
    dom.viewport.addEventListener("keydown", (event) =>
    {
        if(event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); actions.previous(); return; }
        if(event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") { event.preventDefault(); actions.next(); return; }
        if(event.key === "Home") { event.preventDefault(); actions.home(); return; }
        if(event.key === "End") { event.preventDefault(); actions.end(); }
    }, { signal });
};
