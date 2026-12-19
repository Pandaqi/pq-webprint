/* High-level paginate(): collects CSS, builds the output DOM, runs the engine and returns a handle. */
import { buildBaseCss, markIsolationPath } from "./baseCss";
import { loadStyleSheets } from "./css/collect";
import { processStyleSheets } from "./css/process";
import { PaginationEngine, type PageState } from "./engine";
import { waitForFonts, waitForImages } from "./assets";
import type { Isolation, PagedDocument, PaginateOptions } from "./types";

const STYLE_ATTR = "data-webprint-style";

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

    let mount: HTMLElement;
    if(!options.mount)
    {
        mount = doc.body;
    }
    else if(typeof options.mount === "string")
    {
        const found = doc.querySelector(options.mount);
        if(!found) { throw new Error(`pq-webprint: mount not found: ${options.mount}`); }
        mount = found as HTMLElement;
    }
    else
    {
        mount = options.mount;
    }

    const root = doc.createElement("div");
    root.className = "webprint-output" + (options.className ? ` ${options.className}` : "");
    root.setAttribute("data-webprint", "output");
    // Print rules scoped to the output match body classes through the root's mirrored class list
    // (for example a theme's `body.display-mode-dark` custom properties).
    if(doc.body)
    {
        for(const bodyClass of Array.from(doc.body.classList))
        {
            if(!root.classList.contains(bodyClass)) { root.classList.add(bodyClass); }
        }
    }

    const stage = doc.createElement("div");
    stage.className = "webprint-source-stage";
    root.appendChild(stage);
    mount.appendChild(root);
    const unmarkPath = isolate === "none" ? null : markIsolationPath(root);

    let sourceRoot: Element;
    let restore: (() => void) | null = null;
    const content = options.content;

    if(typeof content === "string")
    {
        sourceRoot = doc.createElement("div");
        sourceRoot.className = "webprint-source-wrapper";
        sourceRoot.innerHTML = content;
        stage.appendChild(sourceRoot);
    }
    else if(content.nodeType === 1)
    {
        const element = content as Element;
        const parent = element.parentNode;
        const next = element.nextSibling;
        stage.appendChild(element);
        sourceRoot = element;
        if(parent)
        {
            restore = () =>
            {
                if(element.parentNode !== parent)
                {
                    const reference = next && next.parentNode === parent ? next : null;
                    parent.insertBefore(element, reference);
                }
            };
        }
    }
    else
    {
        sourceRoot = doc.createElement("div");
        sourceRoot.className = "webprint-source-wrapper";
        sourceRoot.appendChild(content);
        stage.appendChild(sourceRoot);
    }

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

    const engine = new PaginationEngine({ pagesContainer, sourceRoot, processed });
    let pages: PageState[];
    try
    {
        pages = engine.run();
        engine.finalizePages();
    }
    catch(error)
    {
        baseStyle.remove();
        cssStyle.remove();
        restore?.();
        unmarkPath?.();
        root.remove();
        throw error;
    }

    const geometryStyle = doc.createElement("style");
    geometryStyle.setAttribute(STYLE_ATTR, "geometry");
    geometryStyle.textContent = engine.geometryCss();
    doc.head.appendChild(geometryStyle);

    // A live source element stays hidden in the stage until destroy() puts it back.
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
        width: firstBox?.width ?? 0,
        height: firstBox?.height ?? 0,
        destroy,
    };
};
