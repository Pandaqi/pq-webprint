import { formatNumber } from "../../shared/bytes";
import { renderTextOp } from "../draw/text";
import type { PdfContentOp, PdfFontHandle, PdfImageHandle, PdfPage, PdfTemplateHandle } from "./document";
import { alphaKey, type FontAllocation } from "./writer-helpers";

export interface ResourcePlan
{
    imageNames: Map<PdfImageHandle, string>;
    templateNames: Map<PdfTemplateHandle, string>;
    fontNames: Map<PdfFontHandle, string>;
    alphaNames: Map<string, string>;
    shadingNames: Map<string, string>;
    xobjects: { name: string; id: number }[];
    fonts: { name: string; id: number }[];
    alphas: { name: string; id: number }[];
}

export interface ResourceIds
{
    imageIds: Map<PdfImageHandle, number>;
    templateIds: Map<PdfTemplateHandle, number>;
    alphaIds: Map<string, number>;
    fontIds: Map<PdfFontHandle, FontAllocation>;
}

export const buildResourcePlan = (ops: PdfContentOp[], ids: ResourceIds): ResourcePlan =>
{
    const plan: ResourcePlan = {
        imageNames: new Map(), templateNames: new Map(), fontNames: new Map(), alphaNames: new Map(), shadingNames: new Map(),
        xobjects: [], fonts: [], alphas: [],
    };
    const addImage = (image: PdfImageHandle): void =>
    {
        if(plan.imageNames.has(image)) { return; }
        const name = `Im${plan.imageNames.size}`;
        plan.imageNames.set(image, name);
        plan.xobjects.push({ name, id: ids.imageIds.get(image) as number });
    };
    const addTemplate = (template: PdfTemplateHandle): void =>
    {
        if(plan.templateNames.has(template)) { return; }
        const name = `Tmpl${plan.templateNames.size}`;
        plan.templateNames.set(template, name);
        plan.xobjects.push({ name, id: ids.templateIds.get(template) as number });
    };
    const addFont = (font: PdfFontHandle): void =>
    {
        if(plan.fontNames.has(font)) { return; }
        const name = `F${plan.fontNames.size}`;
        plan.fontNames.set(font, name);
        plan.fonts.push({ name, id: (ids.fontIds.get(font) as FontAllocation).main });
    };
    const addAlpha = (fill: number, stroke: number): void =>
    {
        const key = alphaKey(fill, stroke);
        if(plan.alphaNames.has(key)) { return; }
        const name = `GS${plan.alphaNames.size}`;
        plan.alphaNames.set(key, name);
        plan.alphas.push({ name, id: ids.alphaIds.get(key) as number });
    };
    const addOpacity = (value: number | undefined): void =>
    {
        if(value === undefined) { return; }
        addAlpha(value, value);
    };
    for(const op of ops)
    {
        if(op.type === "alpha") { addAlpha(op.fill, op.stroke); continue; }
        if(op.type === "text") { addFont(op.font); continue; }
        if(op.type === "shading")
        {
            plan.shadingNames.set(op.dict, plan.shadingNames.get(op.dict) ?? `Sh${plan.shadingNames.size}`);
            continue;
        }
        if(op.type === "image")
        {
            addImage(op.image);
            addOpacity(op.opacity);
            continue;
        }
        if(op.type === "template")
        {
            addTemplate(op.template);
            addOpacity(op.opacity);
        }
    }
    return plan;
};

export const resourceDict = (plan: ResourcePlan): string =>
{
    const parts: string[] = [];
    if(plan.xobjects.length > 0)
    {
        const entries = plan.xobjects.map((entry) => `/${entry.name} ${entry.id} 0 R`).join(" ");
        parts.push(`/XObject << ${entries} >>`);
    }
    if(plan.fonts.length > 0)
    {
        const entries = plan.fonts.map((entry) => `/${entry.name} ${entry.id} 0 R`).join(" ");
        parts.push(`/Font << ${entries} >>`);
    }
    if(plan.alphas.length > 0)
    {
        const entries = plan.alphas.map((entry) => `/${entry.name} ${entry.id} 0 R`).join(" ");
        parts.push(`/ExtGState << ${entries} >>`);
    }
    if(plan.shadingNames.size > 0)
    {
        const entries = [...plan.shadingNames].map(([dict, name]) => `/${name} ${dict}`).join(" ");
        parts.push(`/Shading << ${entries} >>`);
    }
    return parts.length > 0 ? `<< ${parts.join(" ")} >>` : "<< >>";
};

export const renderOps = (page: PdfPage, plan: ResourcePlan, ops: PdfContentOp[]): string =>
{
    const lines: string[] = [];
    for(const op of ops)
    {
        if(op.type === "raw") { lines.push(op.content); continue; }
        if(op.type === "shading") { lines.push(`/${plan.shadingNames.get(op.dict) as string} sh`); continue; }
        if(op.type === "alpha")
        {
            lines.push(`/${plan.alphaNames.get(alphaKey(op.fill, op.stroke)) as string} gs`);
            continue;
        }
        if(op.type === "text")
        {
            lines.push(renderTextOp(op, page.height, plan.fontNames.get(op.font) as string));
            continue;
        }
        const parts = ["q"];
        if(op.opacity !== undefined) { parts.push(`/${plan.alphaNames.get(alphaKey(op.opacity, op.opacity)) as string} gs`); }
        if(op.clipX !== undefined && op.clipY !== undefined && op.clipWidth !== undefined && op.clipHeight !== undefined)
        {
            const clipY = page.height - op.clipY - op.clipHeight;
            parts.push(`${formatNumber(op.clipX)} ${formatNumber(clipY)} ${formatNumber(op.clipWidth)} ${formatNumber(op.clipHeight)} re W n`);
        }
        const pdfY = page.height - op.y - op.height;
        const name = op.type === "image" ? plan.imageNames.get(op.image) : plan.templateNames.get(op.template);
        const template = op.type === "template" ? op.template : null;
        const scaleX = template ? op.width / template.width : op.width;
        const scaleY = template ? op.height / template.height : op.height;
        parts.push(`${formatNumber(scaleX)} 0 0 ${formatNumber(scaleY)} ${formatNumber(op.x)} ${formatNumber(pdfY)} cm /${name as string} Do`);
        parts.push("Q");
        lines.push(parts.join(" "));
    }
    return lines.length > 0 ? `${lines.join("\n")}\n` : "";
};
