import { formatNumber } from "../../shared/bytes";
import { pdfColorOperators, type PdfColor } from "./text";

export type LineCap = "butt" | "round" | "square";
export type LineJoin = "miter" | "round" | "bevel";

export interface PdfVectorState
{
    fillColor: PdfColor;
    strokeColor: PdfColor;
    lineWidth: number;
    lineCap: LineCap;
    lineJoin: LineJoin;
    dash: number[];
    dashPhase: number;
}

export const createVectorState = (): PdfVectorState =>
{
    return {
        fillColor: [0, 0, 0],
        strokeColor: [0, 0, 0],
        lineWidth: 1,
        lineCap: "butt",
        lineJoin: "miter",
        dash: [],
        dashPhase: 0,
    };
};

const capCode = (cap: LineCap): number =>
{
    if(cap === "round") { return 1; }
    if(cap === "square") { return 2; }
    return 0;
};

const joinCode = (join: LineJoin): number =>
{
    if(join === "round") { return 1; }
    if(join === "bevel") { return 2; }
    return 0;
};

export const lineCapOperator = (cap: LineCap): string => `${capCode(cap)} J`;
export const lineJoinOperator = (join: LineJoin): string => `${joinCode(join)} j`;
export const lineWidthOperator = (width: number): string => `${formatNumber(Math.max(0, width))} w`;
export const dashOperator = (pattern: number[], phase = 0): string =>
{
    const values = pattern.map((value) => formatNumber(Math.max(0, value))).join(" ");
    return `[${values}] ${formatNumber(phase)} d`;
};

export const fillColorOperator = (color: PdfColor): string => pdfColorOperators(color);
export const strokeColorOperator = (color: PdfColor): string => pdfColorOperators(color, true);

export const fillOperator = (rule: "nonzero" | "evenodd" = "nonzero"): string => rule === "evenodd" ? "f*" : "f";
export const fillStrokeOperator = (rule: "nonzero" | "evenodd" = "nonzero"): string => rule === "evenodd" ? "B*" : "B";
export const clipOperator = (rule: "nonzero" | "evenodd" = "nonzero"): string => rule === "evenodd" ? "W* n" : "W n";

export class VectorPath
{
    private readonly pageHeight: number;
    private commands: string[] = [];

    constructor(pageHeight: number)
    {
        this.pageHeight = pageHeight;
    }

    moveTo(x: number, y: number): void
    {
        this.commands.push(`${formatNumber(x)} ${formatNumber(this.pageHeight - y)} m`);
    }

    lineTo(x: number, y: number): void
    {
        this.commands.push(`${formatNumber(x)} ${formatNumber(this.pageHeight - y)} l`);
    }

    curveTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void
    {
        const h = this.pageHeight;
        this.commands.push([
            formatNumber(x1), formatNumber(h - y1), formatNumber(x2), formatNumber(h - y2),
            formatNumber(x3), formatNumber(h - y3), "c",
        ].join(" "));
    }

    closePath(): void
    {
        this.commands.push("h");
    }

    rect(x: number, y: number, width: number, height: number): void
    {
        this.commands.push([
            formatNumber(x), formatNumber(this.pageHeight - y - height),
            formatNumber(width), formatNumber(height), "re",
        ].join(" "));
    }

    roundedRect(x: number, y: number, width: number, height: number, radius: number): void
    {
        const r = Math.max(0, Math.min(Math.abs(radius), Math.abs(width) / 2, Math.abs(height) / 2));
        if(r <= 0) { this.rect(x, y, width, height); return; }
        const h = this.pageHeight;
        const bottom = y + height;
        const k = 0.5522847498307936 * r;
        this.commands.push(`${formatNumber(x + r)} ${formatNumber(h - y)} m`);
        this.commands.push(`${formatNumber(x + width - r)} ${formatNumber(h - y)} l`);
        this.commands.push(`${formatNumber(x + width - r + k)} ${formatNumber(h - y)} ${formatNumber(x + width)} ${formatNumber(h - y - r + k)} ${formatNumber(x + width)} ${formatNumber(h - y - r)} c`);
        this.commands.push(`${formatNumber(x + width)} ${formatNumber(h - bottom + r)} l`);
        this.commands.push(`${formatNumber(x + width)} ${formatNumber(h - bottom + r - k)} ${formatNumber(x + width - r + k)} ${formatNumber(h - bottom)} ${formatNumber(x + width - r)} ${formatNumber(h - bottom)} c`);
        this.commands.push(`${formatNumber(x + r)} ${formatNumber(h - bottom)} l`);
        this.commands.push(`${formatNumber(x + r - k)} ${formatNumber(h - bottom)} ${formatNumber(x)} ${formatNumber(h - bottom + r - k)} ${formatNumber(x)} ${formatNumber(h - bottom + r)} c`);
        this.commands.push(`${formatNumber(x)} ${formatNumber(h - y - r)} l`);
        this.commands.push(`${formatNumber(x)} ${formatNumber(h - y - r + k)} ${formatNumber(x + r - k)} ${formatNumber(h - y)} ${formatNumber(x + r)} ${formatNumber(h - y)} c`);
        this.commands.push("h");
    }

    ellipse(cx: number, cy: number, rx: number, ry: number): void
    {
        const h = this.pageHeight;
        const y = h - cy;
        const kx = 0.5522847498307936 * rx;
        const ky = 0.5522847498307936 * ry;
        this.commands.push(`${formatNumber(cx + rx)} ${formatNumber(y)} m`);
        this.commands.push(`${formatNumber(cx + rx)} ${formatNumber(y + ky)} ${formatNumber(cx + kx)} ${formatNumber(y + ry)} ${formatNumber(cx)} ${formatNumber(y + ry)} c`);
        this.commands.push(`${formatNumber(cx - kx)} ${formatNumber(y + ry)} ${formatNumber(cx - rx)} ${formatNumber(y + ky)} ${formatNumber(cx - rx)} ${formatNumber(y)} c`);
        this.commands.push(`${formatNumber(cx - rx)} ${formatNumber(y - ky)} ${formatNumber(cx - kx)} ${formatNumber(y - ry)} ${formatNumber(cx)} ${formatNumber(y - ry)} c`);
        this.commands.push(`${formatNumber(cx + kx)} ${formatNumber(y - ry)} ${formatNumber(cx + rx)} ${formatNumber(y - ky)} ${formatNumber(cx + rx)} ${formatNumber(y)} c`);
        this.commands.push("h");
    }

    circle(cx: number, cy: number, radius: number): void
    {
        this.ellipse(cx, cy, radius, radius);
    }

    take(): string[]
    {
        const result = this.commands;
        this.commands = [];
        return result;
    }
}
