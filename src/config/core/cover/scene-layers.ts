import {
    anchorPoint, anchorRatio, blendModeOf, dimension, glowFilter, spaceBox, type PanelFrame,
} from "./geometry";
import { asRecord, boolField, numField, pickField, renderTemplate, strField } from "./template";
import { buildSvgGradient, escapeXml, renderTextLayer } from "./scene-text";
import type { AssetInfo, CoverConfig, CoverTextBox, LayerContext } from "./types";

const round = (value: number): number => Math.round(value * 100) / 100;

export interface RenderState
{
    frame: PanelFrame;
    context: LayerContext;
    prefix: string;
    defs: string[];
    counter: { value: number };
    panel: string;
    textBoxes: CoverTextBox[];
}

const assetOf = (context: LayerContext, name: string): AssetInfo =>
{
    const asset = context.assets[name];
    if(!asset || !asset.dataUrl)
    {
        throw new Error(`Unknown cover asset: ${name}`);
    }
    return asset;
};

const transformOf = (layer: object, point: { x: number; y: number }): string | undefined =>
{
    const parts: string[] = [];
    const flipX = boolField(layer, ["flipX", "flip_x"], false);
    const flipY = boolField(layer, ["flipY", "flip_y"], false);
    const rotate = numField(layer, ["rotate", "rotation"], 0);
    if(flipX || flipY)
    {
        parts.push(`translate(${round(point.x)} ${round(point.y)})`);
        parts.push(`scale(${flipX ? -1 : 1} ${flipY ? -1 : 1})`);
        parts.push(`translate(${round(-point.x)} ${round(-point.y)})`);
    }
    if(Number.isFinite(rotate) && rotate !== 0)
    {
        parts.push(`rotate(${round(rotate)} ${round(point.x)} ${round(point.y)})`);
    }
    return parts.length > 0 ? parts.join(" ") : undefined;
};

const styleOf = (layer: object, frame: PanelFrame, extra: string[] = []): string =>
{
    const parts: string[] = [];
    const opacity = numField(layer, ["opacity"], 1);
    if(opacity !== 1) { parts.push(`opacity:${opacity}`); }
    const blend = blendModeOf(layer);
    if(blend) { parts.push(`mix-blend-mode:${blend}`); }
    const filter = glowFilter(layer, frame.scale);
    if(filter) { parts.push(`filter:${filter}`); }
    parts.push(...extra);
    return parts.length > 0 ? ` style="${escapeXml(parts.join(";"))}"` : "";
};

const clipFor = (layer: object, state: RenderState, point: { x: number; y: number }, box: { w: number; h: number }): { id: string; width: number; height: number } | undefined =>
{
    const clip = asRecord(pickField(layer, ["clip"]));
    if(!clip) { return undefined; }
    const width = dimension(clip, ["w", "width", "wPx"], box.w, state.frame.scale);
    const height = dimension(clip, ["h", "height", "hPx"], box.h, state.frame.scale);
    if(width === undefined || height === undefined) { return undefined; }
    const ratio = anchorRatio(clip, { x: 0.5, y: 0.5 });
    const dx = numField(clip, ["dx"], 0) * state.frame.scale;
    const dy = numField(clip, ["dy"], 0) * state.frame.scale;
    const left = point.x + dx - ratio.x * width;
    const top = point.y + dy - ratio.y * height;
    const id = `${state.prefix}-clip-${state.counter.value++}`;
    state.defs.push(`<clipPath id="${id}"><rect x="${round(left)}" y="${round(top)}" width="${round(width)}" height="${round(height)}"/></clipPath>`);
    return { id, width, height };
};

const fitRect = (imageW: number, imageH: number, boxW: number, boxH: number, fit: string): { x: number; y: number; w: number; h: number; clip: boolean } =>
{
    if(fit === "fill" || imageW <= 0 || imageH <= 0) { return { x: 0, y: 0, w: boxW, h: boxH, clip: false }; }
    const imageRatio = imageW / imageH;
    const boxRatio = boxW / boxH;
    if(fit === "cover")
    {
        const scale = boxRatio > imageRatio ? boxW / imageW : boxH / imageH;
        const w = imageW * scale;
        const h = imageH * scale;
        return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h, clip: true };
    }
    const scale = boxRatio > imageRatio ? boxH / imageH : boxW / imageW;
    const w = imageW * scale;
    const h = imageH * scale;
    return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h, clip: false };
};

const renderImage = (layer: object, state: RenderState): string =>
{
    const { frame, context } = state;
    const name = strField(layer, ["image", "src", "asset"], "");
    const asset = assetOf(context, name);
    const box = spaceBox(layer, frame);
    const point = anchorPoint(layer, frame, 0.5, 0.5);
    const ratio = anchorRatio(layer, { x: 0.5, y: 0.5 });
    const assetW = asset.width ?? 1;
    const assetH = asset.height ?? 1;
    const multiplier = numField(layer, ["scale"], 1) * frame.scale;
    const explicitW = dimension(layer, ["w", "width", "wPx"], box.w, frame.scale);
    const explicitH = dimension(layer, ["h", "height", "hPx"], box.h, frame.scale);
    let width = explicitW;
    let height = explicitH;
    if(width === undefined && height === undefined)
    {
        width = assetW * multiplier;
        height = assetH * multiplier;
    }
    else if(width === undefined && height !== undefined)
    {
        width = height * (assetW / assetH);
    }
    else if(height === undefined && width !== undefined)
    {
        height = width * (assetH / assetW);
    }
    const w = width ?? assetW * multiplier;
    const h = height ?? assetH * multiplier;
    const left = point.x - ratio.x * w;
    const top = point.y - ratio.y * h;
    const fit = strField(layer, ["fit"], "fill");
    const fitted = fitRect(assetW, assetH, w, h, fit);
    const clips: string[] = [];
    if(fitted.clip)
    {
        const id = `${state.prefix}-fit-${state.counter.value++}`;
        state.defs.push(`<clipPath id="${id}"><rect x="${round(left)}" y="${round(top)}" width="${round(w)}" height="${round(h)}"/></clipPath>`);
        clips.push(id);
    }
    const userClip = clipFor(layer, state, point, box);
    if(userClip) { clips.push(userClip.id); }
    const image = `<image href="${asset.dataUrl}" x="${round(left + fitted.x)}" y="${round(top + fitted.y)}" width="${round(fitted.w)}" height="${round(fitted.h)}" preserveAspectRatio="none"/>`;
    const clipAttr = clips.length > 0 ? ` clip-path="url(#${clips[clips.length - 1]})"` : "";
    const transform = transformOf(layer, point);
    const transformAttr = transform ? ` transform="${transform}"` : "";
    return `<g${styleOf(layer, frame)}${transformAttr}${clipAttr}>${image}</g>`;
};

const renderRect = (layer: object, state: RenderState): string =>
{
    const { frame, defs } = state;
    const box = spaceBox(layer, frame);
    const point = anchorPoint(layer, frame, 0.5, 0.5);
    const ratio = anchorRatio(layer, { x: 0.5, y: 0.5 });
    const w = dimension(layer, ["w", "width", "wPx"], box.w, frame.scale) ?? box.w;
    const h = dimension(layer, ["h", "height", "hPx"], box.h, frame.scale) ?? box.h;
    const left = point.x - ratio.x * w;
    const top = point.y - ratio.y * h;
    const radius = numField(layer, ["radius", "rx"], 0) * frame.scale;
    const gradientRaw = asRecord(pickField(layer, ["fillGradient", "fill_gradient", "gradient"]));
    const colorsRaw = gradientRaw ? pickField(gradientRaw, ["colors", "stops"]) : undefined;
    const colors: string[] = Array.isArray(colorsRaw) ? colorsRaw.filter((item) => typeof item === "string") as string[] : [];
    let fill = strField(layer, ["fill", "color"], "#000000");
    if(colors.length > 0)
    {
        const id = `${state.prefix}-rectgrad-${state.counter.value++}`;
        const direction = gradientRaw ? strField(gradientRaw, ["direction"], "vertical") : "vertical";
        defs.push(buildSvgGradient(id, { colors, direction, x1: left, x2: left + w, y1: top, y2: top + h }));
        fill = `url(#${id})`;
    }
    const stroke = strField(layer, ["stroke"], "");
    const strokeWidth = numField(layer, ["strokeWidth", "stroke_width"], 0) * frame.scale;
    const attrs = [`x="${round(left)}"`, `y="${round(top)}"`, `width="${round(w)}"`, `height="${round(h)}"`, `fill="${escapeXml(fill)}"`];
    if(radius > 0) { attrs.push(`rx="${round(radius)}"`); }
    if(stroke && strokeWidth > 0)
    {
        const align = strField(layer, ["strokeAlign", "stroke_align"], "center");
        attrs.push(`stroke="${escapeXml(stroke)}"`);
        attrs.push(`stroke-width="${round(align === "outside" ? strokeWidth * 2 : strokeWidth)}"`);
    }
    const transform = transformOf(layer, point);
    const transformAttr = transform ? ` transform="${transform}"` : "";
    return `<g${styleOf(layer, frame)}${transformAttr}><rect ${attrs.join(" ")}/></g>`;
};

export interface RawHtmlBox
{
    html: string;
    left: number;
    top: number;
    width: number;
    height: number;
    style?: string;
}

export const foreignObjectMarkup = (box: RawHtmlBox): string =>
{
    const style = box.style && box.style.length > 0 ? escapeXml(box.style) : "";
    return `<foreignObject x="${round(box.left)}" y="${round(box.top)}" width="${round(box.width)}" height="${round(box.height)}"${style ? ` style="${style}"` : ""}>`
        + `<div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;margin:0;padding:0;box-sizing:border-box;overflow:hidden">${box.html}</div>`
        + `</foreignObject>`;
};

export const htmlTemplateContext = (context: LayerContext): CoverConfig =>
{
    const assets: CoverConfig = {};
    for(const name of Object.keys(context.assets))
    {
        const asset = context.assets[name];
        assets[name] = asset.dataUrl ?? "";
    }
    return { ...context.template, assets };
};

export const detectLayerType = (layer: object): string =>
{
    const explicit = strField(layer, ["type"], "");
    if(explicit.length > 0) { return explicit; }
    if(pickField(layer, ["image", "src", "asset"]) !== undefined) { return "image"; }
    if(pickField(layer, ["text", "value"]) !== undefined) { return "text"; }
    if(pickField(layer, ["html"]) !== undefined) { return "html"; }
    if(Array.isArray(pickField(layer, ["children", "layers", "elements"]))) { return "group"; }
    return "rect";
};

export const renderElement = (layer: object, state: RenderState): string =>
{
    const type = detectLayerType(layer);
    if(type === "image") { return renderImage(layer, state); }
    if(type === "text")
    {
        return renderTextLayer({ layer, frame: state.frame, context: state.context, prefix: state.prefix, defs: state.defs, panel: state.panel, textBoxes: state.textBoxes });
    }
    if(type === "rect" || type === "shape") { return renderRect(layer, state); }
    if(type === "html" || type === "rawHtml" || type === "rawhtml")
    {
        const html = strField(layer, ["html"], "");
        const box = spaceBox(layer, state.frame);
        const point = anchorPoint(layer, state.frame, 0.5, 0.5);
        const ratio = anchorRatio(layer, { x: 0.5, y: 0.5 });
        const w = dimension(layer, ["w", "width", "wPx"], box.w, state.frame.scale) ?? box.w;
        const h = dimension(layer, ["h", "height", "hPx"], box.h, state.frame.scale) ?? box.h;
        const rendered = boolField(layer, ["template"], true) ? renderTemplate(html, htmlTemplateContext(state.context)) : html;
        const style = [numField(layer, ["opacity"], 1) !== 1 ? `opacity:${numField(layer, ["opacity"], 1)}` : ""].filter((item) => item.length > 0).join(";");
        return `<g>${foreignObjectMarkup({ html: rendered, left: point.x - ratio.x * w, top: point.y - ratio.y * h, width: w, height: h, style })}</g>`;
    }
    if(type === "group")
    {
        const children = pickField(layer, ["children", "layers", "elements"]);
        const list = Array.isArray(children) ? children.filter((item) => item !== null && typeof item === "object") as object[] : [];
        const body = list.map((child) => renderElement(child, state)).join("");
        const point = anchorPoint(layer, state.frame, 0.5, 0.5);
        const transform = transformOf(layer, point);
        const transformAttr = transform ? ` transform="${transform}"` : "";
        return `<g${styleOf(layer, state.frame)}${transformAttr}>${body}</g>`;
    }
    return "";
};
