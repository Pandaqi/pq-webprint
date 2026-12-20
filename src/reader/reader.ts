import { clampProgress } from "../shared/reader-helpers";
import {
    assignHeadingIds, loadReaderSource, parseProgressMode, parseTheme, persistReaderState, persistReaderTheme,
    readPersistedState, readerSourceTitleFromUrl, type LoadedPdfSource, type LoadedReaderSource, type LoadedSource,
} from "./reader-source";
import { clearPagedLayout, measurePagedLayout, pageForElement, pageForScroll, pagedProgress, type PagedMetrics } from "./paged-mode";
import { applyEpubPresentation, attachReaderEvents, createReaderDom, renderTocList, updateReaderMeta } from "./reader-dom";
import type {
    ReaderFormat, ReaderInstance, ReaderKind, ReaderOptions, ReaderProgressMode, ReaderSection, ReaderSource, ReaderTheme,
} from "./types";

const THEME_CYCLE: ReaderTheme[] = ["auto", "light", "dark", "sepia"];

export const mountReader = (options: ReaderOptions): ReaderInstance =>
{
    if(typeof document === "undefined") { throw new Error("pq-webprint reader needs a browser DOM."); }
    const pagedMode = options.mode === "paged";
    const controlsOn = options.controls !== false;
    const progressMode: ReaderProgressMode = options.progress ?? "scroll";
    const dom = createReaderDom(document, options.target, {
        pagedMode, controlsOn, progressMode, theme: options.theme ?? "auto", fontSize: options.fontSize, height: options.height,
        fontFamily: options.fontFamily, lineHeight: options.lineHeight, colors: options.colors, tocTitle: options.tocTitle,
    });
    const {
        host, shadow, shell, controls, metaEl, progressTrack, progressFill, toc, tocList, viewport, article, cover,
        pdfPanel, pdfEmbed, pdfLink, actions,
    } = dom;
    const abort = new AbortController();
    let sections: ReaderSection[] = [];
    let activeIndex = -1;
    let destroyed = false;
    let scrollFrame = 0;
    let layoutFrame = 0;
    let currentProgress = 0;
    let titleValue = options.title ?? "";
    let authorValue = options.author ?? "";
    let theme: ReaderTheme = options.theme ?? "auto";
    let kindValue: ReaderKind = "text";
    let loadToken = 0;
    let sectionObserver: IntersectionObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let revokePdf: (() => void) | null = null;
    let coverSource = options.cover ?? "";
    let pagedPage = 0;
    let pagedMetrics: PagedMetrics = { pageWidth: 1, pageHeight: 1, pageCount: 1 };

    const setTheme = (next: ReaderTheme): void =>
    {
        theme = next;
        shell.dataset.theme = next;
        dom.themeButton.textContent = `Theme: ${next}`;
        persistReaderTheme(options.persistKey, next);
    };

    const saveProgress = (): void =>
    {
        persistReaderState(options.persistKey, sections[activeIndex]?.id ?? "", currentProgress);
    };

    const applyProgress = (progress: number): void =>
    {
        currentProgress = clampProgress(progress);
        progressFill.style.width = `${(currentProgress * 100).toFixed(2)}%`;
        progressTrack.setAttribute("aria-valuenow", String(Math.round(currentProgress * 100)));
        const percent = Math.round(currentProgress * 100);
        const sectionNumber = sections.length > 0 ? Math.min(sections.length, activeIndex + 1) : 0;
        const label = pagedMode ? `${pagedPage + 1}/${pagedMetrics.pageCount} · ${percent}%` : `${sectionNumber}/${sections.length} · ${percent}%`;
        metaEl.textContent = progressMode === "none" ? "" : label;
        if(options.onProgress) { options.onProgress(currentProgress); }
        saveProgress();
    };

    const updateActive = (nextIndex: number): void =>
    {
        if(nextIndex === activeIndex) { return; }
        activeIndex = sections.length > 0 ? Math.max(0, Math.min(sections.length - 1, nextIndex)) : -1;
        for(const anchor of Array.from(tocList.querySelectorAll("a")))
        {
            const active = anchor.dataset.section === sections[activeIndex]?.id;
            if(active) { anchor.setAttribute("aria-current", "true"); continue; }
            anchor.removeAttribute("aria-current");
        }
        if(options.onSection && sections[activeIndex]) { options.onSection(sections[activeIndex]); }
    };

    const activeIndexForPage = (page: number): number =>
    {
        let candidate = 0;
        sections.forEach((section, index) =>
        {
            if(pageForElement(article, section.element, pagedMetrics.pageWidth) <= page) { candidate = index; }
        });
        return candidate;
    };

    const activeIndexFromLayout = (): number =>
    {
        if(sections.length === 0) { return -1; }
        if(pagedMode)
        {
            return activeIndexForPage(pageForScroll(viewport, pagedMetrics.pageWidth, pagedMetrics.pageCount));
        }
        const viewportTop = viewport.getBoundingClientRect().top;
        const threshold = viewport.getBoundingClientRect().height * 0.35;
        let candidate = 0;
        sections.forEach((section, index) =>
        {
            const top = section.element.getBoundingClientRect().top - viewportTop;
            if(top <= threshold) { candidate = index; }
        });
        return candidate;
    };

    const computeScrollProgress = (): number =>
    {
        if(pagedMode) { return pagedProgress(pagedPage, pagedMetrics.pageCount); }
        if(progressMode === "pages") { return sections.length > 1 ? activeIndex / (sections.length - 1) : 1; }
        const max = viewport.scrollHeight - viewport.clientHeight;
        if(max <= 0) { return 1; }
        return clampProgress(viewport.scrollTop / max);
    };

    const disconnectSections = (): void =>
    {
        sectionObserver?.disconnect();
        sectionObserver = null;
    };

    const observeSections = (): void =>
    {
        disconnectSections();
        if(typeof IntersectionObserver === "undefined" || sections.length === 0) { return; }
        sectionObserver = new IntersectionObserver(() =>
        {
            if(destroyed || kindValue === "pdf") { return; }
            updateActive(activeIndexFromLayout());
        }, { root: viewport, threshold: [0, 0.25, 0.5, 0.75] });
        for(const section of sections) { sectionObserver.observe(section.element); }
    };

    const applyPagedScrollState = (): void =>
    {
        if(!pagedMode || kindValue === "pdf") { return; }
        pagedPage = pageForScroll(viewport, pagedMetrics.pageWidth, pagedMetrics.pageCount);
        updateActive(activeIndexForPage(pagedPage));
        applyProgress(computeScrollProgress());
    };

    const scheduleScrollUpdate = (): void =>
    {
        if(scrollFrame) { return; }
        scrollFrame = requestAnimationFrame(() =>
        {
            scrollFrame = 0;
            if(pagedMode)
            {
                applyPagedScrollState();
                return;
            }
            if(!sectionObserver) { updateActive(activeIndexFromLayout()); }
            applyProgress(computeScrollProgress());
        });
    };

    const layoutPaged = (): void =>
    {
        if(!pagedMode || kindValue === "pdf") { return; }
        clearPagedLayout(article);
        pagedMetrics = measurePagedLayout(article, viewport);
        pagedPage = Math.max(0, Math.min(pagedMetrics.pageCount - 1, pagedPage));
        viewport.scrollLeft = pagedPage * pagedMetrics.pageWidth;
        updateActive(activeIndexForPage(pagedPage));
        applyProgress(computeScrollProgress());
    };

    const scheduleResize = (): void =>
    {
        if(layoutFrame) { return; }
        layoutFrame = requestAnimationFrame(() =>
        {
            layoutFrame = 0;
            if(pagedMode)
            {
                layoutPaged();
                return;
            }
            scheduleScrollUpdate();
        });
    };

    const goToPage = (page: number): void =>
    {
        if(!pagedMode) { return; }
        const target = Math.max(0, Math.min(pagedMetrics.pageCount - 1, page));
        pagedPage = target;
        viewport.scrollLeft = target * pagedMetrics.pageWidth;
        updateActive(activeIndexForPage(target));
        applyProgress(computeScrollProgress());
    };

    const goToSection = (index: number): void =>
    {
        const section = sections[Math.max(0, Math.min(sections.length - 1, index))];
        if(!section) { return; }
        updateActive(section.index);
        if(pagedMode)
        {
            goToPage(pageForElement(article, section.element, pagedMetrics.pageWidth));
            return;
        }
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
        if(pagedMode)
        {
            goToPage(Math.round((pagedMetrics.pageCount - 1) * value));
            return true;
        }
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
        const index = sections.findIndex((section) => section.element === found || section.element.contains(found));
        if(pagedMode)
        {
            goToPage(pageForElement(article, found, pagedMetrics.pageWidth));
            updateActive(index >= 0 ? index : activeIndex);
            return true;
        }
        found.scrollIntoView({ behavior: "smooth", block: "start" });
        if(index >= 0) { updateActive(index); }
        return true;
    };

    const next = (): void =>
    {
        if(pagedMode)
        {
            goToPage(pagedPage + 1);
            return;
        }
        if(activeIndex + 1 < sections.length) { goToSection(activeIndex + 1); return; }
        viewport.scrollBy({ top: viewport.clientHeight * 0.9, behavior: "smooth" });
    };

    const previous = (): void =>
    {
        if(pagedMode)
        {
            goToPage(pagedPage - 1);
            return;
        }
        if(activeIndex > 0) { goToSection(activeIndex - 1); return; }
        viewport.scrollBy({ top: -viewport.clientHeight * 0.9, behavior: "smooth" });
    };

    const renderToc = (): void =>
    {
        renderTocList(dom, sections, (section) =>
        {
            goToSection(section.index);
            viewport.focus();
        }, abort.signal);
    };

    const updateMeta = (): void =>
    {
        updateReaderMeta(dom, titleValue, authorValue, article);
    };

    const restoreTextMode = (): void =>
    {
        shell.classList.remove("pq-reader-pdf-mode");
        viewport.hidden = false;
        pdfPanel.hidden = true;
        progressTrack.hidden = progressMode === "none";
        controls.hidden = !controlsOn;
        actions.hidden = !controlsOn;
        pdfEmbed.removeAttribute("src");
        pdfLink.removeAttribute("href");
        if(revokePdf) { revokePdf(); revokePdf = null; }
        kindValue = "text";
    };

    const showPdf = (loaded: LoadedPdfSource): void =>
    {
        if(revokePdf) { revokePdf(); }
        applyEpubPresentation(document, shell, shadow);
        disconnectSections();
        kindValue = "pdf";
        revokePdf = loaded.revoke ?? null;
        shell.classList.add("pq-reader-pdf-mode");
        viewport.hidden = true;
        toc.hidden = true;
        progressTrack.hidden = true;
        controls.hidden = true;
        actions.hidden = true;
        pdfPanel.hidden = false;
        pdfEmbed.src = loaded.url;
        pdfEmbed.setAttribute("title", titleValue || "PDF document");
        pdfLink.href = loaded.url;
        const derived = loaded.url.startsWith("blob:") ? undefined : readerSourceTitleFromUrl(loaded.url);
        titleValue = options.title ?? loaded.title ?? derived ?? titleValue ?? "";
        authorValue = options.author ?? loaded.author ?? authorValue ?? "";
        sections = [];
        activeIndex = -1;
        updateActive(-1);
        updateMeta();
        currentProgress = 0;
        progressFill.style.width = "0%";
        progressTrack.setAttribute("aria-valuenow", "0");
        metaEl.textContent = "PDF";
        instance.kind = "pdf";
    };

    const loadContent = (loaded: LoadedReaderSource): void =>
    {
        const wasPdf = shell.classList.contains("pq-reader-pdf-mode");
        if(wasPdf) { restoreTextMode(); }
        kindValue = loaded.kind;
        instance.kind = loaded.kind;
        applyEpubPresentation(document, shell, shadow, loaded);
        const resolvedCover = options.cover ?? loaded.cover ?? coverSource;
        coverSource = resolvedCover ?? "";
        cover.hidden = !resolvedCover;
        if(resolvedCover) { cover.src = resolvedCover; }
        article.textContent = "";
        article.innerHTML = loaded.html;
        if(!cover.hidden) { article.prepend(cover); }
        titleValue = options.title ?? loaded.title ?? titleValue ?? "";
        authorValue = options.author ?? loaded.author ?? authorValue ?? "";
        sections = assignHeadingIds(article);
        activeIndex = -1;
        renderToc();
        updateMeta();
        const persisted = readPersistedState(options.persistKey);
        const savedIndex = persisted ? sections.findIndex((section) => section.id === persisted.sectionId) : -1;
        updateActive(savedIndex >= 0 ? savedIndex : 0);
        if(pagedMode)
        {
            viewport.scrollLeft = 0;
            clearPagedLayout(article);
            pagedMetrics = measurePagedLayout(article, viewport);
            pagedPage = savedIndex >= 0
                ? pageForElement(article, sections[savedIndex].element, pagedMetrics.pageWidth)
                : 0;
            pagedPage = Math.max(0, Math.min(pagedMetrics.pageCount - 1, pagedPage));
            viewport.scrollLeft = pagedPage * pagedMetrics.pageWidth;
            applyProgress(computeScrollProgress());
            observeSections();
            return;
        }
        applyProgress(persisted && savedIndex >= 0 ? persisted.progress : 0);
        viewport.scrollTop = 0;
        observeSections();
        if(savedIndex < 0) { return; }
        sections[savedIndex].element.scrollIntoView({ behavior: "auto", block: "start" });
    };

    const showError = (): void =>
    {
        restoreTextMode();
        applyEpubPresentation(document, shell, shadow);
        disconnectSections();
        instance.kind = "text";
        sections = [];
        activeIndex = -1;
        renderToc();
        article.innerHTML = `<p class="pq-reader-error">Could not load this source.</p>`;
    };

    const applyLoaded = (loaded: LoadedSource): void =>
    {
        if(loaded.kind === "pdf") { showPdf(loaded); return; }
        loadContent(loaded);
    };

    const showLoading = (): void =>
    {
        const wasPdf = shell.classList.contains("pq-reader-pdf-mode");
        if(wasPdf) { restoreTextMode(); }
        applyEpubPresentation(document, shell, shadow);
        disconnectSections();
        sections = [];
        activeIndex = -1;
        renderToc();
        article.innerHTML = `<p class="pq-reader-loading">Loading...</p>`;
    };

    const setSource = (source: ReaderSource, format: ReaderFormat = "auto"): void =>
    {
        loadToken++;
        const token = loadToken;
        let loaded: LoadedSource | Promise<LoadedSource>;
        try
        {
            loaded = loadReaderSource(source, format);
        }
        catch
        {
            showError();
            return;
        }
        if(!(loaded instanceof Promise))
        {
            applyLoaded(loaded);
            return;
        }
        showLoading();
        loaded.then((result) =>
        {
            if(destroyed || token !== loadToken) { return; }
            applyLoaded(result);
        }).catch(() =>
        {
            if(destroyed || token !== loadToken) { return; }
            showError();
        });
    };

    const instance: ReaderInstance = {
        root: shell,
        host,
        shadow,
        kind: "text",
        destroy: () =>
        {
            if(destroyed) { return; }
            destroyed = true;
            loadToken++;
            abort.abort();
            disconnectSections();
            resizeObserver?.disconnect();
            resizeObserver = null;
            if(scrollFrame) { cancelAnimationFrame(scrollFrame); }
            if(layoutFrame) { cancelAnimationFrame(layoutFrame); }
            if(revokePdf) { revokePdf(); }
            revokePdf = null;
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

    viewport.addEventListener("scroll", scheduleScrollUpdate, { passive: true, signal: abort.signal });
    window.addEventListener("resize", scheduleResize, { passive: true, signal: abort.signal });
    if(typeof ResizeObserver !== "undefined")
    {
        resizeObserver = new ResizeObserver(scheduleResize);
        resizeObserver.observe(viewport);
    }
    attachReaderEvents(dom, abort.signal, {
        previous,
        next,
        home: () => { if(pagedMode) { goToPage(0); return; } goToSection(0); },
        end: () => { if(pagedMode) { goToPage(pagedMetrics.pageCount - 1); return; } goToSection(sections.length - 1); },
        cycleTheme: () => setTheme(THEME_CYCLE[(THEME_CYCLE.indexOf(theme) + 1) % THEME_CYCLE.length]),
    });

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
    return instance;
};

export { parseProgressMode, parseTheme };
