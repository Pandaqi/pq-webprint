import { PAPER_SIZES_MM, type PageSize, type PaperOrientation } from "../../shared/paper";
import { UNIT_TO_POINTS } from "../../shared/units";

export interface PdfPagePreset
{
    width: number;
    height: number;
    unit: "pt";
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

export const pdfPagePreset = (name: string, orientation: PaperOrientation = "portrait"): PdfPagePreset =>
{
    const key = name.trim().toLowerCase();
    const size = PAPER_SIZES_MM[key];
    if(!size) { throw new Error(`Unknown PDF page preset: ${name}`); }
    const width = size[0] * UNIT_TO_POINTS.mm;
    const height = size[1] * UNIT_TO_POINTS.mm;
    const swap = orientation === "landscape" ? width < height : width > height;
    return swap
        ? { width: round(height), height: round(width), unit: "pt" }
        : { width: round(width), height: round(height), unit: "pt" };
};

export const isPaperOrientation = (value: string): value is PaperOrientation =>
{
    return value === "portrait" || value === "landscape";
};

export const resolvePagePresetSize = (value: string | undefined): PageSize | null =>
{
    if(!value) { return null; }
    const tokens = value.trim().split(/\s+/);
    const name = tokens[0];
    const orientation = tokens[1] && isPaperOrientation(tokens[1]) ? tokens[1] : "portrait";
    const preset = pdfPagePreset(name, orientation);
    return { width: preset.width, height: preset.height };
};
