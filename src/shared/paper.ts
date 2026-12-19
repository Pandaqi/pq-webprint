import { parseLength, UNIT_FACTORS } from "./units";

export type PaperOrientation = "portrait" | "landscape";

export interface PageSize
{
    width: number;
    height: number;
}

export const DEFAULT_PAGE_SIZE_PX: PageSize = { width: 8.5 * 96, height: 11 * 96 };

export const PAPER_SIZES_MM: Record<string, [number, number]> =
{
    a3: [297, 420],
    a4: [210, 297],
    a5: [148, 210],
    a6: [105, 148],
    b4: [250, 353],
    b5: [176, 250],
    "jis-b4": [257, 364],
    "jis-b5": [182, 257],
    letter: [215.9, 279.4],
    legal: [215.9, 355.6],
    ledger: [279.4, 431.8],
};

const roundSize = (value: number): number => Math.round(value * 10000) / 10000;

export const paperSizePx = (name: string): PageSize | null =>
{
    const named = PAPER_SIZES_MM[name.toLowerCase()];
    if(!named) { return null; }
    const factor = UNIT_FACTORS.mm;
    return { width: roundSize(named[0] * factor), height: roundSize(named[1] * factor) };
};

const explicitPageSize = (tokens: string[]): PageSize | null =>
{
    if(tokens.length < 2) { return null; }
    const first = parseLength(tokens[0]);
    const second = parseLength(tokens[1]);
    const width = first !== null && first > 0 ? first : DEFAULT_PAGE_SIZE_PX.width;
    const height = second !== null && second > 0 ? second : DEFAULT_PAGE_SIZE_PX.height;
    return { width, height };
};

const orientPageSize = (size: PageSize, orientation: PaperOrientation | null): PageSize =>
{
    const swap = orientation === "landscape" ? size.width < size.height : orientation === "portrait" && size.width > size.height;
    if(!swap) { return size; }
    return { width: size.height, height: size.width };
};

export const pageSizeFromTokens = (rawTokens: string[]): PageSize =>
{
    let orientation: PaperOrientation | null = null;
    const remaining: string[] = [];
    for(const raw of rawTokens)
    {
        const token = raw.toLowerCase();
        if(token === "portrait" || token === "landscape") { orientation = token; continue; }
        if(token !== "auto") { remaining.push(token); }
    }
    const named = remaining.length === 1 ? paperSizePx(remaining[0]) : null;
    const explicit = explicitPageSize(remaining);
    const base = named ?? explicit ?? DEFAULT_PAGE_SIZE_PX;
    return orientPageSize(base, orientation);
};
