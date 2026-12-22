export type LayoutPageSize = "a4" | "a5" | "letter" | { widthMm: number; heightMm: number };

export interface LayoutFontFile
{
    role: "sans" | "serif" | "mono";
    bold: boolean;
    bytes: Uint8Array;
}

export interface LayoutColumn
{
    header: string;
    align?: "left" | "right";
    weight?: number;
}

export type LayoutBlock =
    | { type: "heading"; level: 1 | 2 | 3; text: string }
    | { type: "paragraph"; text: string; tone?: "normal" | "muted" | "note"; bold?: boolean }
    | {
        type: "table";
        columns: readonly LayoutColumn[];
        rows: readonly (readonly string[])[];
        footer?: readonly (readonly string[])[];
        emphasiseLastFooterRow?: boolean;
    }
    | { type: "key-value"; entries: readonly { label: string; value: string }[] }
    | { type: "image"; image: { mimeType: "image/png" | "image/jpeg"; bytes: Uint8Array }; fit: "width" | "page"; altText: string }
    | { type: "divider"; rule: boolean };

export interface LayoutDocument
{
    title: string;
    language: string;
    author?: string;
    subject?: string;
    producer?: string;
    pageSize: LayoutPageSize;
    marginMm: number;
    accentColour?: string;
    fonts?: readonly LayoutFontFile[];
    footer?: string;
    pages: readonly { size?: LayoutPageSize; blocks: readonly LayoutBlock[] }[];
}

export interface LayoutResult
{
    bytes: Uint8Array;
    pageCount: number;
    missingCharacters: string[];
}

export type TableBlock = Extract<LayoutBlock, { type: "table" }>;
