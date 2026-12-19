import { MARGIN_BOX_NAMES, type MarginBoxName } from "../css/parser";
import type { ResolvedPageBox } from "../css/page-rule";
import { marginPositions, pageContentHeightOf } from "./page-geometry";
import type { PageState } from "./types";

const buildMarginElements = (
    doc: Document,
    pagebox: HTMLElement,
    box: ResolvedPageBox,
): Map<MarginBoxName, HTMLElement> =>
{
    const marginElements = new Map<MarginBoxName, HTMLElement>();
    const positions = marginPositions(box);
    for(const marginName of MARGIN_BOX_NAMES)
    {
        const element = doc.createElement("div");
        element.className = `webprint-margin webprint-margin-${marginName}`;
        const [left, top, width, height] = positions[marginName];
        element.style.left = `${left}px`;
        element.style.top = `${top}px`;
        element.style.width = `${width}px`;
        element.style.height = `${height}px`;
        marginElements.set(marginName, element);
        pagebox.appendChild(element);
    }
    return marginElements;
};

const buildPageElement = (doc: Document, box: ResolvedPageBox, name: string | null, number: number, isBlank: boolean): HTMLElement =>
{
    const pageElement = doc.createElement("div");
    pageElement.className = isBlank ? "webprint-page webprint-blank-page" : "webprint-page";
    pageElement.dataset.pageNumber = String(number);
    if(name)
    {
        pageElement.dataset.pageName = name;
        pageElement.style.setProperty("page", name);
    }
    pageElement.style.width = `${box.width}px`;
    pageElement.style.height = `${box.height}px`;
    return pageElement;
};

export const createPageState = (
    doc: Document,
    pagesContainer: HTMLElement,
    box: ResolvedPageBox,
    name: string | null,
    isBlank: boolean,
    number: number,
    runningStrings: Record<string, string>,
): PageState =>
{
    const pageElement = buildPageElement(doc, box, name, number, isBlank);

    const pagebox = doc.createElement("div");
    pagebox.className = "webprint-pagebox";
    pagebox.style.width = `${box.width}px`;
    pagebox.style.height = `${box.height}px`;
    const marginElements = buildMarginElements(doc, pagebox, box);

    const content = doc.createElement("div");
    content.className = "webprint-content";
    content.style.left = `${box.margins.left}px`;
    content.style.top = `${box.margins.top}px`;
    content.style.width = `${Math.max(0, box.width - box.margins.left - box.margins.right)}px`;
    content.style.height = `${pageContentHeightOf(box)}px`;

    const flow = doc.createElement("div");
    flow.className = "webprint-flow";
    content.appendChild(flow);
    pagebox.appendChild(content);
    pageElement.appendChild(pagebox);
    pagesContainer.appendChild(pageElement);

    return {
        number,
        element: pageElement,
        pagebox,
        content,
        flow,
        box,
        pageName: name,
        isBlank,
        hasContent: false,
        itemsPlaced: 0,
        marginElements,
        stringsStart: { ...runningStrings },
        stringsFirst: {},
        stringsLast: {},
    };
};
