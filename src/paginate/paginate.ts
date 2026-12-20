import { buildBaseCss, markIsolationPath } from "./base-css";
import { loadStyleSheets } from "./css/collect";
import { processStyleSheets } from "./css/process";
import { createFootnoteReserve, extractFootnotes, placeFootnotes } from "./flow/layout/footnotes";
import { PaginationEngine, type PageState } from "./flow/pagination-engine";
import { waitForFonts, waitForImages } from "./assets";
import type { Isolation, PagedDocument, PaginateOptions } from "./types";

const STYLE_ATTR = "data-webprint-style";

const findMount = (selector: string, doc: Document): HTMLElement =>
{
    const found = doc.querySelector(selector);
    if(!found) { throw new Error(`pq-webprint: mount not found: ${selector}`); }
    return found as HTMLElement;
};

const resolveMount = (target: HTMLElement | string | undefined, doc: Document): HTMLElement =>
{
    if(target === undefined) { return doc.body; }
    if(typeof target === "string") { return findMount(target, doc); }
    return target;
};

interface MountedSource
{
    sourceRoot: Element;
    restore: (() => void) | null;
}

const createRestore = (element: Element, parent: Node | null, next: ChildNode | null): (() => void) | null =>
{
    if(!parent) { return null; }
    return () =>
    {
        if(element.parentNode === parent) { return; }
        const reference = next && next.parentNode === parent ? next : null;
        parent.insertBefore(element, reference);
    };
};

const wrapSource = (doc: Document): Element =>
{
    const wrapper = doc.createElement("div");
    wrapper.className = "webprint-source-wrapper";
    return wrapper;
};

const mountSourceContent = (content: Element | DocumentFragment | string, doc: Document, stage: HTMLElement): MountedSource =>
{
    if(typeof content === "string")
    {
        const sourceRoot = wrapSource(doc);
        sourceRoot.innerHTML = content;
        stage.appendChild(sourceRoot);
        return { sourceRoot, restore: null };
    }
    if(content.nodeType === 1)
    {
        const element = content as Element;
        const parent = element.parentNode;
        const next = element.nextSibling;
        stage.appendChild(element);
        return { sourceRoot: element, restore: createRestore(element, parent, next) };
    }
    const sourceRoot = wrapSource(doc);
    sourceRoot.appendChild(content);
    stage.appendChild(sourceRoot);
    return { sourceRoot, restore: null };
};

const buildTargetLookup = (pages: PageState[]): Map<string, number> =>
{
    const lookup = new Map<string, number>();
    for(const page of pages)
    {
        for(const element of Array.from(page.element.querySelectorAll("[id]")))
        {
            const id = element.id;
            if(id && !lookup.has(id)) { lookup.set(id, page.number); }
        }
    }
    return lookup;
};

export const paginate = async (options: PaginateOptions): Promise<PagedDocument> =>
{
    if(typeof document === "undefined")
    {
        throw new Error("pq-webprint paginate() needs a browser DOM.");
    }
    const doc = document;
    const isolate: Isolation = options.isolate ?? "print";
    const sheets = await loadStyleSheets(options.css, doc);
    const processed = processStyleSheets(sheets);
    const mount = resolveMount(options.mount, doc);

    const root = doc.createElement("div");
    root.className = "webprint-output" + (options.className ? ` ${options.className}` : "");
    root.setAttribute("data-webprint", "output");
    for(const bodyClass of Array.from(doc.body?.classList ?? [])) { root.classList.add(bodyClass); }

    const stage = doc.createElement("div");
    stage.className = "webprint-source-stage";
    root.appendChild(stage);
    mount.appendChild(root);
    const unmarkPath = isolate === "none" ? null : markIsolationPath(root);
    const mounted = mountSourceContent(options.content, doc, stage);
    const sourceRoot = mounted.sourceRoot;
    const restore = mounted.restore;

    const baseStyle = doc.createElement("style");
    baseStyle.setAttribute(STYLE_ATTR, "engine");
    baseStyle.textContent = buildBaseCss(isolate);
    const cssStyle = doc.createElement("style");
    cssStyle.setAttribute(STYLE_ATTR, "css");
    cssStyle.textContent = processed.injectedCss;
    doc.head.appendChild(baseStyle);
    doc.head.appendChild(cssStyle);

    const pagesContainer = doc.createElement("div");
    pagesContainer.className = "webprint-pages";
    root.appendChild(pagesContainer);

    if(options.waitForAssets !== false)
    {
        await waitForFonts(options.fontTimeout ?? 2000);
        await waitForImages(stage, options.imageTimeout ?? 10000);
    }

    const footnotes = extractFootnotes(sourceRoot, processed.footnoteRules, doc);
    const footnoteReserve = createFootnoteReserve(footnotes, root, doc);
    const engine = new PaginationEngine({
        pagesContainer,
        sourceRoot,
        processed,
        reservedHeight: (page) => footnoteReserve.heightFor(page),
    });
    let pages: PageState[];
    try
    {
        pages = engine.run();
        footnoteReserve.destroy();
        placeFootnotes(pages, footnotes, doc, () => engine.appendContinuationPage());
        const targetLookup = buildTargetLookup(pages);
        engine.finalizePages((target, name) =>
        {
            if(name !== "page") { return undefined; }
            const pageNumber = targetLookup.get(target.replace(/^#/, ""));
            return pageNumber === undefined ? undefined : String(pageNumber);
        });
    }
    catch(error)
    {
        footnoteReserve.destroy();
        baseStyle.remove();
        cssStyle.remove();
        restore?.();
        unmarkPath?.();
        root.remove();
        throw error;
    }

    const geometryCss = engine.geometryCss();
    const geometryStyle = doc.createElement("style");
    geometryStyle.setAttribute(STYLE_ATTR, "geometry");
    geometryStyle.textContent = geometryCss;
    doc.head.appendChild(geometryStyle);
    const stylesheet = `${buildBaseCss("none")}\n${processed.injectedCss}\n${geometryCss}`;

    if(!restore) { stage.remove(); }

    const pageElements = pages.map((page) => page.element);
    const firstBox = pages[0]?.box;
    let destroyed = false;

    const destroy = (): void =>
    {
        if(destroyed) { return; }
        destroyed = true;
        baseStyle.remove();
        cssStyle.remove();
        geometryStyle.remove();
        restore?.();
        unmarkPath?.();
        root.remove();
    };

    return {
        root,
        pages: pageElements,
        pageCount: pageElements.length,
        width: firstBox ? firstBox.width + firstBox.bleed * 2 : 0,
        height: firstBox ? firstBox.height + firstBox.bleed * 2 : 0,
        stylesheet,
        destroy,
    };
};
