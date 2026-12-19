export type LayoutMode = "block" | "flex" | "grid" | "multicol";

export const layoutModeOf = (element: Element): LayoutMode =>
{
    try
    {
        const style = getComputedStyle(element);
        const display = style.display;
        if((display === "flex" || display === "inline-flex") && style.flexDirection.startsWith("row")) { return "flex"; }
        if(display === "grid" || display === "inline-grid") { return "grid"; }
        const columns = parseInt(style.columnCount || "1", 10);
        if(Number.isFinite(columns) && columns >= 2) { return "multicol"; }
    }
    catch
    {
        return "block";
    }
    return "block";
};
