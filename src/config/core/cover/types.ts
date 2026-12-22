export type CoverValue = object | string | number | boolean;
export type CoverConfig = Record<string, CoverValue>;
export type CoverRecord = Record<string, CoverValue | undefined>;
export type LoadBytes = (ref: string) => Promise<Uint8Array>;
export type LoadText = (ref: string) => Promise<string>;
export type CoverRenderFormat = "png" | "jpeg" | "webp";

export interface CoverRenderer
{
    render(svg: string, width: number, height: number, format: CoverRenderFormat): Promise<Uint8Array>;
}

export interface CoverScene
{
    svg: string;
    width: number;
    height: number;
    kind: "front" | "wrap";
    platform?: string;
    edition?: string;
    paper?: string;
    pages?: number;
    textBoxes?: CoverTextBox[];
    safety?: CoverSafety;
}

export interface CoverTargetOverride
{
    spinePerPage?: number | Record<string, number>;
    spineExtra?: number;
    bleed?: number;
    bleedX?: number;
    bleedY?: number;
    minPages?: number;
    maxPages?: number | Record<string, number>;
    spineTextMinPages?: number;
    papers?: string[];
    safe?: number;
    spineMargin?: number;
    wrap?: number;
    hinge?: number;
    strict?: boolean;
    barcode?: { width: number; height: number; fromBottom: number; fromTrimRight: number };
    defaultPaper?: string;
    fileName?: string;
    fileKey?: string;
}

export interface CoverTargetTable
{
    spinePerPage: number | Record<string, number>;
    spineExtra: number;
    bleedX: number;
    bleedY: number;
    minPages: number;
    maxPages: number | Record<string, number>;
    spineTextMinPages: number;
    papers: string[];
    safe: number;
    spineMargin: number;
    wrap: number;
    hinge: number;
    strict: boolean;
    barcode: { width: number; height: number; fromBottom: number; fromTrimRight: number };
    defaultPaper: string;
    fileName?: string;
    fileKey?: string;
}

export interface WrapDetails
{
    platform: string;
    edition: string;
    paper: string;
    pages: number;
    spineIn: number;
    widthIn: number;
    heightIn: number;
    bleedXIn: number;
    bleedYIn: number;
    panelWidthIn: number;
    panelHeightIn: number;
    safeIn: number;
    spineMarginIn: number;
    wrapIn: number;
    hingeIn: number;
    strict: boolean;
    warnings: string[];
    errors: string[];
}

export interface CoverTextBox
{
    panel: string;
    text: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}

export interface CoverSafety
{
    warnings: string[];
    errors: string[];
}

export interface CoverBuildFile
{
    name: string;
    bytes: Uint8Array;
}

export interface CoverContextInput
{
    metadata?: CoverConfig;
    source?: CoverConfig;
    cover?: CoverConfig;
    locale?: string;
    vars?: CoverConfig;
}

export interface WrapSceneResult
{
    platform: string;
    edition: string;
    details: WrapDetails;
    files: CoverBuildFile[];
}

export interface AssetInfo
{
    ref: string;
    width?: number;
    height?: number;
    bytes?: Uint8Array;
    dataUrl?: string;
    mime?: string;
}

export interface FontInfo
{
    family: string;
    ref: string;
    weight: string;
    style: string;
    format: string;
    dataUrl: string;
    capRatio: number;
    advances?: number[];
}

export interface LayerContext
{
    config: CoverConfig;
    panel: CoverConfig;
    template: CoverConfig;
    assets: Record<string, AssetInfo>;
    fonts: Record<string, FontInfo>;
    loadBytes: LoadBytes;
    loadText: LoadText;
}
