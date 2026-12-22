import { formatNumber } from "../../shared/bytes";
import { layoutPdfText, type PdfColor, type PdfTextOptions, type PdfTextResult, type PdfTextOp } from "../draw/text";
import type { PdfFontHandle, PdfFontInput } from "../draw/font-types";
import { resolveStandardFontName } from "../draw/standard-fonts";
import {
    VectorPath, fillOperator, fillStrokeOperator, clipOperator, fillColorOperator, strokeColorOperator,
    lineWidthOperator, lineCapOperator, lineJoinOperator, dashOperator, type LineCap, type LineJoin,
} from "../draw/vector";
import type { PdfFormField, PdfFormFieldOptions } from "../features/forms";
import type {
    PdfContentOp, PdfImageHandle, PdfImagePlacement, PdfLinkAnnotation, PdfTemplateHandle,
} from "./types";

export interface PagePlacement
{
    image: PdfImageHandle;
    x: number;
    y: number;
    width: number;
    height: number;
}

interface ResolvedPlacement
{
    x: number;
    y: number;
    width: number;
    height: number;
    clipX?: number;
    clipY?: number;
    clipWidth?: number;
    clipHeight?: number;
}

export interface PageOwner
{
    pages: PdfPage[];
    resolveFont(input?: PdfFontInput): PdfFontHandle;
}

const fitPlacement = (
    imageWidth: number,
    imageHeight: number,
    box: { x: number; y: number; width: number; height: number },
    fit: "fill" | "contain" | "cover",
): ResolvedPlacement =>
{
    if(fit === "fill" || imageWidth <= 0 || imageHeight <= 0)
    {
        return { x: box.x, y: box.y, width: box.width, height: box.height };
    }
    const scale = fit === "cover"
        ? Math.max(box.width / imageWidth, box.height / imageHeight)
        : Math.min(box.width / imageWidth, box.height / imageHeight);
    const width = imageWidth * scale;
    const height = imageHeight * scale;
    const x = box.x + (box.width - width) / 2;
    const y = box.y + (box.height - height) / 2;
    if(fit === "cover")
    {
        return { x, y, width, height, clipX: box.x, clipY: box.y, clipWidth: box.width, clipHeight: box.height };
    }
    return { x, y, width, height };
};

const clampUnit = (value: number): number => Math.max(0, Math.min(1, value));

const normalizeColor = (color: PdfColor | number, green?: number, blue?: number): PdfColor =>
{
    if(typeof color === "number") { return [color, green ?? 0, blue ?? 0]; }
    return color;
};

const FORM_TYPES = ["text", "checkbox", "choice", "radio", "button", "signature"];

const normalizeFormField = (field: PdfFormFieldOptions, pageIndex: number): PdfFormField =>
{
    if(!field.name.trim()) { throw new Error("Form field needs a name"); }
    if(!FORM_TYPES.includes(field.type)) { throw new Error(`Unsupported form field type: ${field.type}`); }
    const finiteBox = [field.x, field.y, field.width, field.height].every((value) => Number.isFinite(value));
    if(!finiteBox || field.width <= 0 || field.height <= 0) { throw new Error("Form field needs a finite box with positive width and height"); }
    const { options, ...rest } = field;
    const normalized: PdfFormField = { ...rest, pageIndex };
    if(options)
    {
        normalized.options = options.map((option) => typeof option === "string"
            ? { label: option, value: option }
            : { label: option.label, value: option.value });
    }
    return normalized;
};

export class PdfPage
{
    readonly width: number;
    readonly height: number;
    readonly placements: PagePlacement[] = [];
    readonly ops: PdfContentOp[] = [];
    readonly links: PdfLinkAnnotation[] = [];
    readonly formFields: PdfFormField[] = [];
    readonly owner?: PageOwner;

    constructor(width: number, height: number, owner?: PageOwner)
    {
        this.width = width;
        this.height = height;
        this.owner = owner;
    }

    private pushRaw(content: string): this
    {
        return this.raw(content);
    }

    raw(content: string): this
    {
        this.ops.push({ type: "raw", content });
        return this;
    }

    drawShading(dict: string): this
    {
        this.ops.push({ type: "shading", dict });
        return this;
    }

    private pushVector(build: (path: VectorPath) => void): this
    {
        const path = new VectorPath(this.height);
        build(path);
        for(const command of path.take()) { this.pushRaw(command); }
        return this;
    }

    setFillColor(color: PdfColor | number, green?: number, blue?: number): this
    {
        return this.pushRaw(fillColorOperator(normalizeColor(color, green, blue)));
    }

    setStrokeColor(color: PdfColor | number, green?: number, blue?: number): this
    {
        return this.pushRaw(strokeColorOperator(normalizeColor(color, green, blue)));
    }
    setLineWidth(width: number): this { return this.pushRaw(lineWidthOperator(width)); }
    setLineCap(cap: LineCap): this { return this.pushRaw(lineCapOperator(cap)); }
    setLineJoin(join: LineJoin): this { return this.pushRaw(lineJoinOperator(join)); }
    setDash(pattern: number[], phase = 0): this { return this.pushRaw(dashOperator(pattern, phase)); }

    save(): this { return this.pushRaw("q"); }
    restore(): this { return this.pushRaw("Q"); }

    translate(dx: number, dy: number): this
    {
        return this.pushRaw(`1 0 0 1 ${formatNumber(dx)} ${formatNumber(-dy)} cm`);
    }

    scale(sx: number, sy = sx): this
    {
        return this.pushRaw(`${formatNumber(sx)} 0 0 ${formatNumber(sy)} 0 0 cm`);
    }

    rotate(degrees: number): this
    {
        const radians = degrees * Math.PI / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        return this.pushRaw(`${formatNumber(cos)} ${formatNumber(sin)} ${formatNumber(-sin)} ${formatNumber(cos)} 0 0 cm`);
    }

    moveTo(x: number, y: number): this { return this.pushVector((path) => path.moveTo(x, y)); }
    lineTo(x: number, y: number): this { return this.pushVector((path) => path.lineTo(x, y)); }

    curveTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): this
    {
        return this.pushVector((path) => path.curveTo(x1, y1, x2, y2, x3, y3));
    }

    closePath(): this { return this.pushVector((path) => path.closePath()); }
    rect(x: number, y: number, width: number, height: number): this { return this.pushVector((path) => path.rect(x, y, width, height)); }

    roundedRect(x: number, y: number, width: number, height: number, radius: number): this
    {
        return this.pushVector((path) => path.roundedRect(x, y, width, height, radius));
    }

    circle(cx: number, cy: number, radius: number): this { return this.pushVector((path) => path.circle(cx, cy, radius)); }
    ellipse(cx: number, cy: number, rx: number, ry: number): this { return this.pushVector((path) => path.ellipse(cx, cy, rx, ry)); }

    fill(rule: "nonzero" | "evenodd" = "nonzero"): this { return this.pushRaw(fillOperator(rule)); }
    stroke(): this { return this.pushRaw("S"); }
    fillAndStroke(rule: "nonzero" | "evenodd" = "nonzero"): this { return this.pushRaw(fillStrokeOperator(rule)); }
    clip(rule: "nonzero" | "evenodd" = "nonzero"): this { return this.pushRaw(clipOperator(rule)); }

    setAlpha(alpha: number, strokeAlpha = alpha): this
    {
        this.ops.push({ type: "alpha", fill: clampUnit(alpha), stroke: clampUnit(strokeAlpha) });
        return this;
    }

    drawImage(image: PdfImageHandle, placement: PdfImagePlacement = {}): this
    {
        const box = {
            x: placement.x ?? 0,
            y: placement.y ?? 0,
            width: placement.width ?? this.width,
            height: placement.height ?? this.height,
        };
        const resolved = fitPlacement(image.width, image.height, box, placement.fit ?? "fill");
        this.placements.push({ image, x: box.x, y: box.y, width: box.width, height: box.height });
        const opacity = placement.opacity === undefined ? undefined : clampUnit(placement.opacity);
        this.ops.push({
            type: "image", image, x: resolved.x, y: resolved.y, width: resolved.width, height: resolved.height,
            clipX: resolved.clipX, clipY: resolved.clipY, clipWidth: resolved.clipWidth, clipHeight: resolved.clipHeight,
            opacity,
        });
        return this;
    }

    drawTemplate(template: PdfTemplateHandle, placement: PdfImagePlacement = {}): this
    {
        const box = {
            x: placement.x ?? 0,
            y: placement.y ?? 0,
            width: placement.width ?? template.width,
            height: placement.height ?? template.height,
        };
        const resolved = fitPlacement(template.width, template.height, box, placement.fit ?? "fill");
        const opacity = placement.opacity === undefined ? undefined : clampUnit(placement.opacity);
        this.ops.push({
            type: "template", template, x: resolved.x, y: resolved.y, width: resolved.width, height: resolved.height,
            clipX: resolved.clipX, clipY: resolved.clipY, clipWidth: resolved.clipWidth, clipHeight: resolved.clipHeight,
            opacity,
        });
        return this;
    }

    drawText(text: string, options: PdfTextOptions = {}): PdfTextResult
    {
        const font = this.resolveFont(options.font);
        const layout = layoutPdfText(text, font, options);
        const op: PdfTextOp = {
            type: "text",
            font,
            size: layout.size,
            color: options.color ?? [0, 0, 0],
            lines: layout.lines,
        };
        this.ops.push(op);
        return layout;
    }

    addLinkAnnotation(annotation: PdfLinkAnnotation): this
    {
        if(!(annotation.width > 0) || !(annotation.height > 0))
        {
            throw new Error("Invalid link annotation rectangle");
        }
        this.links.push(annotation);
        return this;
    }

    addFormField(field: PdfFormFieldOptions): this
    {
        const pageIndex = this.owner ? this.owner.pages.indexOf(this) : 0;
        this.formFields.push(normalizeFormField(field, pageIndex));
        return this;
    }

    private resolveFont(input?: PdfFontInput): PdfFontHandle
    {
        if(this.owner) { return this.owner.resolveFont(input); }
        const raw = typeof input === "string" ? input : "Helvetica";
        const standard = resolveStandardFontName(raw);
        if(!standard) { throw new Error(`Unknown standard font: ${raw}`); }
        return { id: 0, kind: "standard", baseName: standard, standardName: standard, usedGlyphs: new Map() };
    }
}
