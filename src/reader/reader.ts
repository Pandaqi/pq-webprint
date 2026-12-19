import { clampProgress, formatReaderClock, isReaderUrlSource } from "../shared/reader-helpers";
import { sanitizeHtml, toSafeHtml, type ContentSourceObject } from "../markup";
import { READER_STYLES } from "./styles";
import type {
    ReaderFormat, ReaderInstance, ReaderOptions, ReaderProgressMode, ReaderSection, ReaderSource, ReaderTheme,
} from "./types";

const THEME_CYCLE: ReaderTheme[] = ["auto", "light", "dark", "sepia"];

const resolveTarget = (target: HTMLElement | string): HTMLElement =>
{
    if(typeof target !== "string") { return target; }
    const found = document.querySelector(target);
    if(!(found instanceof HTMLElement)) { throw new Error(`pq-webprint reader: target not found: ${target}`); }
    return found;
};

const uniqueId = (raw: string, used: Set<string>): string =>
{
    let candidate = raw;
    let counter = 2;
    while(used.has(candidate))
    {
        candidate = `${raw}-${counter}`;
        counter++;
    }
    used.add(candidate);
    return candidate;
};

const assignHeadingIds = (article: HTMLElement): ReaderSection[] =>
{
    const headings = Array.from(article.querySelectorAll<HTMLElement>("h1, h2, h3"));
    const used = new Set<string>();
    const sections: ReaderSection[] = [];
    headings.forEach((heading, index) =>
    {
        const existing = heading.id.trim();
        const id = uniqueId(existing || `reader-section-${index + 1}`, used);
        heading.id = id;
        const title = (heading.textContent ?? "").replace(/\s+/g, " ").trim() || `Section ${index + 1}`;
        sections.push({ id, title, element: heading, index });
    });
    if(sections.length > 0) { return sections; }
    const fallbackId = uniqueId("reader-start", used);
    article.id = fallbackId;
    return [{ id: fallbackId, title: "Start", element: article, index: 0 }];
};

const sourceToHtml = (source: ReaderSource, format: ReaderFormat): { html: string; title?: string; author?: string } =>
{
    if(source instanceof Element)
    {
        const title = source.querySelector("h1, h2")?.textContent?.trim() || undefined;
        return { html: sanitizeHtml(source.innerHTML), title };
    }
    if(typeof source === "string") { return { html: toSafeHtml(source, format).html }; }
    const obj = source as ContentSourceObject & { title?: string; author?: string };
    return { html: toSafeHtml(obj, format).html, title: obj.title, author: obj.author };
};

const parseTheme = (value: string | null): ReaderTheme =>
{
    if(value === "light" || value === "dark" || value === "sepia") { return value; }
    return "auto";
};

const parseProgressMode = (value: string | null): ReaderProgressMode =>
{
    if(value === "pages" || value === "both" || value === "none") { return value; }
    return "scroll";
};

const readPersistedState = (key: string | undefined): { sectionId: string; progress: number } | null =>
{
    if(!key) { return null; }
    try
    {
        const raw = localStorage.getItem(key);
        if(!raw) { return null; }
        const data = JSON.parse(raw) as { sectionId?: string; progress?: number };
        return { sectionId: data.sectionId ?? "", progress: typeof data.progress === "number" ? data.progress : 0 };
    }
    catch
    {
        return null;
    }
};

export interface ReaderElementAttributes
{
    source?: ReaderSource;
    format?: ReaderFormat;
    title?: string;
    author?: string;
    theme?: string | null;
    progress?: string | null;
    persistKey?: string | null;
    controls?: string | null;
    height?: string | null;
    fontSize?: string | null;
    onProgress?: (progress: number) => void;
    onSection?: (section: ReaderSection) => void;
}

const makeButton = (doc: Document, text: string, label: string): HTMLButtonElement =>
{
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    return button;
};

export const mountReader = (options: ReaderOptions): ReaderInstance =>
{
    if(typeof document === "undefined") { throw new Error("pq-webprint reader needs a browser DOM."); }
    const doc = document;
    const target = resolveTarget(options.target);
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
    shell.dataset.theme = options.theme ?? "auto";
    if(options.fontSize !== undefined) { shell.style.setProperty("--pq-font-size", `${options.fontSize}px`); }
    const controlsOn = options.controls !== false;
    const progressMode: ReaderProgressMode = options.progress ?? "scroll";
    const abort = new AbortController();
    let sections: ReaderSection[] = [];
    let activeIndex = -1;
    let destroyed = false;
    let scrollFrame = 0;
    let currentProgress = 0;
    let titleValue = options.title ?? "";
    let authorValue = options.author ?? "";
    let theme: ReaderTheme = options.theme ?? "auto";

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
    const tocButton = makeButton(doc, "Contents", "Toggle table of contents");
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
    if(progressMode === "none") { progressTrack.hidden = true; }
    if(!controlsOn) { controls.hidden = true; }

    const body = doc.createElement("div");
    body.className = "pq-reader-body";
    const toc = doc.createElement("aside");
    toc.className = "pq-reader-toc";
    toc.hidden = true;
    const tocTitle = doc.createElement("h2");
    tocTitle.textContent = "Contents";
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
    if(!options.cover) { cover.hidden = true; }
    else { cover.src = options.cover; }
    viewport.append(cover, article);
    body.append(toc, viewport);
    const actions = doc.createElement("div");
    actions.className = "pq-reader-actions";
    const footerPrev = makeButton(doc, "Previous", "Previous section");
    const footerNext = makeButton(doc, "Next", "Next section");
    actions.append(footerPrev, footerNext);
    if(!controlsOn) { actions.hidden = true; }
    shell.append(header, progressTrack, body, actions);
    shadow.appendChild(shell);

    const setTheme = (next: ReaderTheme): void =>
    {
        theme = next;
        shell.dataset.theme = next;
        themeButton.textContent = `Theme: ${next}`;
        try
        {
            if(options.persistKey) { localStorage.setItem(`${options.persistKey}:theme`, next); }
        }
        catch
        {
            return;
        }
    };

    const saveProgress = (): void =>
    {
        if(!options.persistKey) { return; }
        try
        {
            const section = sections[activeIndex];
            localStorage.setItem(options.persistKey, JSON.stringify({ sectionId: section?.id ?? "", progress: currentProgress }));
        }
        catch
        {
            return;
        }
    };

    const applyProgress = (progress: number): void =>
    {
        currentProgress = clampProgress(progress);
        progressFill.style.width = `${(currentProgress * 100).toFixed(2)}%`;
        progressTrack.setAttribute("aria-valuenow", String(Math.round(currentProgress * 100)));
        const count = sections.length;
        const sectionNumber = count > 0 ? Math.min(count, activeIndex + 1) : 0;
        metaEl.textContent = progressMode === "none" ? "" : `${sectionNumber}/${count} · ${Math.round(currentProgress * 100)}%`;
        if(options.onProgress) { options.onProgress(currentProgress); }
        saveProgress();
    };

    const updateActive = (nextIndex: number): void =>
    {
        if(nextIndex === activeIndex) { return; }
        activeIndex = Math.max(0, Math.min(sections.length - 1, nextIndex));
        for(const anchor of Array.from(tocList.querySelectorAll("a")))
        {
            const active = anchor.dataset.section === sections[activeIndex]?.id;
            if(active) { anchor.setAttribute("aria-current", "true"); continue; }
            anchor.removeAttribute("aria-current");
        }
        if(options.onSection && sections[activeIndex]) { options.onSection(sections[activeIndex]); }
    };

    const computeScrollProgress = (): number =>
    {
        if(progressMode === "pages") { return sections.length > 1 ? activeIndex / (sections.length - 1) : 1; }
        const max = viewport.scrollHeight - viewport.clientHeight;
        if(max <= 0) { return 1; }
        return clampProgress(viewport.scrollTop / max);
    };

    const updateFromScroll = (): void =>
    {
        if(destroyed) { return; }
        const viewportTop = viewport.getBoundingClientRect().top;
        let candidate = 0;
        const threshold = viewport.getBoundingClientRect().height * 0.35;
        sections.forEach((section, index) =>
        {
            const top = section.element.getBoundingClientRect().top - viewportTop;
            if(top <= threshold) { candidate = index; }
        });
        updateActive(candidate);
        applyProgress(computeScrollProgress());
    };

    const scheduleScrollUpdate = (): void =>
    {
        if(scrollFrame) { return; }
        scrollFrame = requestAnimationFrame(() =>
        {
            scrollFrame = 0;
            updateFromScroll();
        });
    };

    const goToSection = (index: number): void =>
    {
        const section = sections[Math.max(0, Math.min(sections.length - 1, index))];
        if(!section) { return; }
        updateActive(section.index);
        saveProgress();
        section.element.scrollIntoView({ behavior: "smooth", block: "start" });
        if(progressMode === "pages") { applyProgress(computeScrollProgress()); }
    };

    const goToNumber = (value: number): boolean =>
    {
        if(Number.isInteger(value) && value >= 0 && value < sections.length)
        {
            goToSection(value);
            return true;
        }
        if(value < 0 || value > 1) { return false; }
        const max = viewport.scrollHeight - viewport.clientHeight;
        viewport.scrollTo({ top: max * value, behavior: "smooth" });
        return true;
    };

    const goTo = (targetValue: string | number): boolean =>
    {
        if(typeof targetValue === "number") { return goToNumber(targetValue); }
        const byId = sections.findIndex((section) => section.id === targetValue.replace(/^#/, ""));
        if(byId >= 0) { goToSection(byId); return true; }
        let found: Element | null = null;
        try { found = article.querySelector(targetValue); }
        catch { found = null; }
        if(!(found instanceof HTMLElement)) { return false; }
        found.scrollIntoView({ behavior: "smooth", block: "start" });
        const index = sections.findIndex((section) => section.element === found || section.element.contains(found));
        if(index >= 0) { updateActive(index); }
        return true;
    };

    const next = (): void =>
    {
        if(activeIndex + 1 < sections.length) { goToSection(activeIndex + 1); return; }
        viewport.scrollBy({ top: viewport.clientHeight * 0.9, behavior: "smooth" });
    };

    const previous = (): void =>
    {
        if(activeIndex > 0) { goToSection(activeIndex - 1); return; }
        viewport.scrollBy({ top: -viewport.clientHeight * 0.9, behavior: "smooth" });
    };

    const renderToc = (): void =>
    {
        tocList.textContent = "";
        for(const section of sections)
        {
            const li = doc.createElement("li");
            const link = doc.createElement("a");
            link.href = `#${section.id}`;
            link.dataset.section = section.id;
            link.textContent = section.title;
            link.addEventListener("click", (event) =>
            {
                event.preventDefault();
                goToSection(section.index);
                viewport.focus();
            }, { signal: abort.signal });
            li.appendChild(link);
            tocList.appendChild(li);
        }
        toc.hidden = sections.length <= 1;
        tocButton.hidden = sections.length <= 1;
    };

    const updateMeta = (): void =>
    {
        titleEl.textContent = titleValue || "Untitled";
        authorEl.textContent = authorValue;
        authorEl.hidden = !authorValue;
        const words = (article.textContent ?? "").trim().split(/\s+/).filter(Boolean).length;
        const minutes = words / 200;
        metaEl.dataset.readTime = formatReaderClock(minutes);
    };

    const loadContent = (source: ReaderSource, format: ReaderFormat = "auto", fetchedText?: string): void =>
    {
        const resolvedSource = fetchedText === undefined ? source : fetchedText;
        const parsed = sourceToHtml(resolvedSource, format);
        article.innerHTML = parsed.html;
        titleValue = options.title ?? parsed.title ?? titleValue ?? "";
        authorValue = options.author ?? parsed.author ?? authorValue ?? "";
        sections = assignHeadingIds(article);
        activeIndex = -1;
        renderToc();
        updateMeta();
        const persisted = readPersistedState(options.persistKey);
        const savedIndex = persisted ? sections.findIndex((section) => section.id === persisted.sectionId) : -1;
        updateActive(savedIndex >= 0 ? savedIndex : 0);
        applyProgress(persisted && savedIndex >= 0 ? persisted.progress : 0);
        viewport.scrollTop = 0;
        if(savedIndex < 0) { return; }
        sections[savedIndex].element.scrollIntoView({ behavior: "auto", block: "start" });
    };

    const setSource = (source: ReaderSource, format: ReaderFormat = "auto"): void =>
    {
        if(typeof source === "string" && isReaderUrlSource(source))
        {
            article.innerHTML = `<p class="pq-reader-loading">Loading...</p>`;
            fetch(source).then((response) =>
            {
                if(!response.ok) { throw new Error(`HTTP ${response.status}`); }
                return response.text();
            }).then((text) =>
            {
                if(destroyed) { return; }
                const inferred: ReaderFormat = format === "auto" && /\.(?:md|markdown)(?:$|[?#])/i.test(source) ? "markdown" : format;
                loadContent(source, inferred, text);
            }).catch(() =>
            {
                if(destroyed) { return; }
                article.innerHTML = `<p class="pq-reader-error">Could not load this source.</p>`;
            });
            return;
        }
        loadContent(source, format);
    };

    tocButton.addEventListener("click", () =>
    {
        toc.hidden = !toc.hidden;
        tocButton.setAttribute("aria-expanded", String(!toc.hidden));
    }, { signal: abort.signal });
    themeButton.addEventListener("click", () =>
    {
        const index = THEME_CYCLE.indexOf(theme);
        setTheme(THEME_CYCLE[(index + 1) % THEME_CYCLE.length]);
    }, { signal: abort.signal });
    prevButton.addEventListener("click", previous, { signal: abort.signal });
    footerPrev.addEventListener("click", previous, { signal: abort.signal });
    nextButton.addEventListener("click", next, { signal: abort.signal });
    footerNext.addEventListener("click", next, { signal: abort.signal });
    viewport.addEventListener("scroll", scheduleScrollUpdate, { passive: true, signal: abort.signal });
    window.addEventListener("resize", scheduleScrollUpdate, { passive: true, signal: abort.signal });
    viewport.addEventListener("keydown", (event) =>
    {
        if(event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); previous(); return; }
        if(event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") { event.preventDefault(); next(); return; }
        if(event.key === "Home") { event.preventDefault(); goToSection(0); return; }
        if(event.key === "End") { event.preventDefault(); goToSection(sections.length - 1); }
    }, { signal: abort.signal });

    try
    {
        const savedTheme = options.persistKey ? localStorage.getItem(`${options.persistKey}:theme`) : null;
        if(savedTheme === "auto" || savedTheme === "light" || savedTheme === "dark" || savedTheme === "sepia") { theme = savedTheme; }
    }
    catch
    {
        theme = options.theme ?? "auto";
    }
    setTheme(theme);
    setSource(options.source, options.format ?? "auto");

    const instance: ReaderInstance = {
        root: shell,
        host,
        shadow,
        destroy: () =>
        {
            if(destroyed) { return; }
            destroyed = true;
            abort.abort();
            if(scrollFrame) { cancelAnimationFrame(scrollFrame); }
            host.remove();
        },
        setSource,
        goTo,
        next,
        previous,
        getProgress: () => currentProgress,
        setTheme,
        getSections: () => sections.map((section) => ({ ...section })),
    };
    return instance;
};

export { parseProgressMode, parseTheme };
