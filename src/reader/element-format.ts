import type { ReaderFormat, ReaderMode } from "./types";

export const parseFormat = (value: string | null): ReaderFormat =>
{
    if(value === "text" || value === "markdown" || value === "html") { return value; }
    return "auto";
};

export const parseMode = (value: string | null): ReaderMode =>
{
    if(value === "paged") { return "paged"; }
    return "scroll";
};

export const parseFontSize = (value: string | null): number | undefined =>
{
    if(!value) { return undefined; }
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};
