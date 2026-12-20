export interface PagedMetrics
{
    pageWidth: number;
    pageHeight: number;
    pageCount: number;
}

const paddingOf = (viewport: HTMLElement): { x: number; y: number } =>
{
    const style = getComputedStyle(viewport);
    const x = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const y = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    return { x, y };
};

export const measurePagedLayout = (article: HTMLElement, viewport: HTMLElement): PagedMetrics =>
{
    const padding = paddingOf(viewport);
    const pageWidth = Math.max(1, viewport.clientWidth - padding.x);
    const pageHeight = Math.max(1, viewport.clientHeight - padding.y);
    article.style.width = `${pageWidth}px`;
    article.style.height = `${pageHeight}px`;
    article.style.columnWidth = `${pageWidth}px`;
    article.style.columnGap = "0px";
    article.style.columnFill = "auto";
    let extent = article.scrollWidth;
    for(const child of Array.from(article.children))
    {
        extent = Math.max(extent, child.getBoundingClientRect().right - article.getBoundingClientRect().left);
    }
    const pageCount = Math.max(1, Math.ceil((extent - 1) / pageWidth));
    return { pageWidth, pageHeight, pageCount };
};

export const clearPagedLayout = (article: HTMLElement): void =>
{
    article.style.removeProperty("width");
    article.style.removeProperty("height");
    article.style.removeProperty("column-width");
    article.style.removeProperty("column-gap");
    article.style.removeProperty("column-fill");
};

export const pageForElement = (article: HTMLElement, element: Element, pageWidth: number): number =>
{
    const offset = element.getBoundingClientRect().left - article.getBoundingClientRect().left;
    return Math.max(0, Math.floor((offset + 1) / pageWidth));
};

export const pageForScroll = (viewport: HTMLElement, pageWidth: number, pageCount: number): number =>
{
    const current = Math.round(viewport.scrollLeft / Math.max(1, pageWidth));
    return Math.max(0, Math.min(pageCount - 1, current));
};

export const pagedProgress = (page: number, pageCount: number): number =>
{
    return pageCount > 1 ? page / (pageCount - 1) : 1;
};
