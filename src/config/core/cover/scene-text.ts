import {
    anchorPoint, anchorRatio, blendModeOf, dimension, glowFilter, spaceBox, type PanelFrame,
} from "./geometry";
import { asRecord, boolField, estimateMetricLineWidth, estimateWrappedLines, numField, pickField, renderTemplate, smallCapsSegments, strField } from "./template";
import type { CoverConfig, CoverTextBox, LayerContext } from "./types";

export const escapeXml = (text: string): string =>
{
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
};

const round = (value: number): number => Math.round(value * 100) / 100;

interface GradientRequest
{
    colors: string[];
    direction: string;
    y1: number;
    y2: number;
    x1: number;
    x2: number;
}

const gradientCoords = (request: GradientRequest): string =>
{
    const middleY = round((request.y1 + request.y2) / 2);
    const middleX = round((request.x1 + request.x2) / 2);
    if(request.direction === "horizontal")
    {
        return `x1="${round(request.x1)}" y1="${middleY}" x2="${round(request.x2)}" y2="${middleY}"`;
    }
    if(request.direction === "diagonal")
    {
        return `x1="${round(request.x1)}" y1="${round(request.y1)}" x2="${round(request.x2)}" y2="${round(request.y2)}"`;
    }
    return `x1="${middleX}" y1="${round(request.y1)}" x2="${middleX}" y2="${round(request.y2)}"`;
};

export const buildSvgGradient = (id: string, request: GradientRequest): string =>
{
    const colors = request.colors.length > 0 ? request.colors : ["#000000", "#000000"];
    const stops: string[] = [];
    for(let index = 0; index < colors.length; index++)
    {
        const offset = colors.length === 1 ? 0 : (index / (colors.length - 1)) * 100;
        stops.push(`<stop offset="${round(offset)}%" stop-color="${escapeXml(colors[index])}"/>`);
    }
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${gradientCoords(request)}>${stops.join("")}</linearGradient>`;
};

const resolveFontStyle = (raw: unknown, fallback: string): string =>
{
    return typeof raw === "string" ? raw : fallback;
};

const fontInfoFor = (context: LayerContext, layer: object): { family: string; weight: string; style: string; capRatio: number; advances?: number[] } =>
{
    const raw = pickField(layer, ["font", "fontFamily", "font_family"]);
    const name = typeof raw === "string" && raw.length > 0 ? raw : "Karla";
    const font = context.fonts[name];
    const family = font ? font.family : name;
    const weightRaw = pickField(layer, ["weight", "fontWeight", "font_weight"]);
    const fallbackWeight = font ? font.weight : "400";
    const fallbackStyle = font ? font.style : "normal";
    const styleRaw = pickField(layer, ["fontStyle", "font_style"]);
    const italic = boolField(layer, ["italic"], false);
    const style = italic ? "italic" : resolveFontStyle(styleRaw, fallbackStyle);
    const capRatio = font ? font.capRatio : 0.7;
    const advances = font ? font.advances : undefined;
    return { family, weight: weightRaw !== undefined ? String(weightRaw) : fallbackWeight, style, capRatio, advances };
};

const rotationTransform = (layer: object, frame: PanelFrame): string | undefined =>
{
    const rotate = numField(layer, ["rotate", "rotation"], 0);
    if(!Number.isFinite(rotate) || rotate === 0) { return undefined; }
    const point = anchorPoint(layer, frame, 0.5, 0.5);
    return `rotate(${round(rotate)} ${round(point.x)} ${round(point.y)})`;
};

export interface TextLayerContext
{
    layer: object;
    frame: PanelFrame;
    context: LayerContext;
    prefix: string;
    defs: string[];
    panel?: string;
    textBoxes?: CoverTextBox[];
}

const hasDescender = (text: string): boolean => /[gjpqy]/.test(text);

const rotateBox = (x0: number, y0: number, x1: number, y1: number, px: number, py: number, angle: number): number[] =>
{
    if(!angle) { return [x0, y0, x1, y1]; }
    const radians = angle * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    const points = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const rotated = points.map(([x, y]) => [px + (x - px) * cosine - (y - py) * sine, py + (x - px) * sine + (y - py) * cosine]);
    return [Math.min(...rotated.map((point) => point[0])), Math.min(...rotated.map((point) => point[1])),
        Math.max(...rotated.map((point) => point[0])), Math.max(...rotated.map((point) => point[1]))];
};

const addTextBox = (input: TextLayerContext, text: string, x0: number, y0: number, x1: number, y1: number): void =>
{
    if(!input.textBoxes) { return; }
    const dpi = 300 * input.frame.scale;
    input.textBoxes.push({ panel: input.panel ?? "", text, x0: x0 / dpi, y0: y0 / dpi, x1: x1 / dpi, y1: y1 / dpi });
};

const recordWrappedBox = (input: TextLayerContext, text: string, left: number, top: number,
    width: number, height: number, align: string, size: number): void =>
{
    const { layer, frame } = input;
    const lineHeight = numField(layer, ["lineHeight", "line_height"], 1.2);
    const strokeWidth = numField(layer, ["strokeWidth", "stroke_width"], 0) * frame.scale;
    const stroke = strField(layer, ["stroke"], "");
    const pad = stroke && strokeWidth > 0 ? strokeWidth / 2 : 0;
    const stats = estimateWrappedLines(text, size, Math.max(1, width - pad * 2));
    const contentH = Math.min(height, stats.lines * lineHeight * size);
    let x0 = left;
    let x1 = left + stats.widest;
    if(align === "right") { x0 = left + width - stats.widest; x1 = left + width; }
    else if(align === "center") { const middle = left + width / 2; x0 = middle - stats.widest / 2; x1 = middle + stats.widest / 2; }
    addTextBox(input, text, Math.max(left, x0) - pad, top - pad, Math.min(left + width, x1) + pad, top + contentH + pad);
};

const recordSvgBox = (input: TextLayerContext, text: string, px: number, py: number, size: number,
    font: { capRatio: number; advances?: number[] }, lines: { text: string; height: number }[], smallCapsScale: number | undefined,
    anchor: string, centered: boolean, top: number): void =>
{
    const { layer, frame } = input;
    const strokeWidth = numField(layer, ["strokeWidth", "stroke_width"], 0) * frame.scale;
    const stroke = strField(layer, ["stroke"], "");
    let pad = 0;
    if(stroke && strokeWidth > 0)
    {
        const strokeAlign = strField(layer, ["strokeAlign", "stroke_align"], "outside");
        pad = strokeAlign === "center" ? strokeWidth / 2 : strokeWidth;
    }
    const letterSpacing = numField(layer, ["letterSpacing", "letter_spacing"], 0) * frame.scale;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let cursor = 0;
    for(const line of lines)
    {
        const width = estimateMetricLineWidth(line.text, size, smallCapsScale, font.advances) + letterSpacing * Math.max(0, line.text.length - 1);
        let lineX0 = px - width / 2;
        let lineX1 = px + width / 2;
        if(anchor === "start") { lineX0 = px; lineX1 = px + width; }
        else if(anchor === "end") { lineX0 = px - width; lineX1 = px; }
        let lineY0: number;
        let lineY1: number;
        if(centered)
        {
            const capFactor = centeredCapFactor(line.text, smallCapsScale);
            const baseline = py + size * font.capRatio * capFactor * 0.5;
            lineY0 = baseline - size * font.capRatio * capFactor;
            const descender = smallCapsScale !== undefined || !hasDescender(text) ? 0 : 0.22 * size;
            lineY1 = baseline + descender;
        }
        else
        {
            const lineY = top + cursor;
            const scale = smallCapsScale !== undefined ? Math.max(1, smallCapsScale) : 1;
            lineY0 = lineY - 0.02 * size;
            lineY1 = lineY + size * scale;
        }
        x0 = Math.min(x0, lineX0);
        y0 = Math.min(y0, lineY0);
        x1 = Math.max(x1, lineX1);
        y1 = Math.max(y1, lineY1);
        cursor += line.height;
    }
    const angle = numField(layer, ["rotate", "rotation"], 0);
    const box = rotateBox(x0 - pad, y0 - pad, x1 + pad, y1 + pad, px, py, angle);
    addTextBox(input, text, box[0], box[1], box[2], box[3]);
};

const defaultAlign = (ratioX: number): string =>
{
    if(ratioX <= 0.25) { return "left"; }
    if(ratioX >= 0.75) { return "right"; }
    return "center";
};

const cssAlign = (raw: string, ratioX: number): string =>
{
    const value = raw.length > 0 ? raw : defaultAlign(ratioX);
    if(value === "left" || value === "start") { return "left"; }
    if(value === "right" || value === "end") { return "right"; }
    return "center";
};

const svgAnchor = (raw: string, ratioX: number): string =>
{
    const value = raw.length > 0 ? raw : defaultAlign(ratioX);
    if(value === "left" || value === "start") { return "start"; }
    if(value === "right" || value === "end") { return "end"; }
    return "middle";
};

const wrapperStyle = (layer: object, scale: number): string =>
{
    const opacity = numField(layer, ["opacity"], 1);
    const blend = blendModeOf(layer);
    const filter = glowFilter(layer, scale);
    const parts = ["overflow:hidden"];
    if(opacity !== 1) { parts.push(`opacity:${opacity}`); }
    if(blend) { parts.push(`mix-blend-mode:${blend}`); }
    if(filter) { parts.push(`filter:${filter}`); }
    return parts.join(";");
};

const paragraphStyle = (input: TextLayerContext, font: { family: string; weight: string; style: string }, align: string): string =>
{
    const { layer, frame } = input;
    const size = numField(layer, ["size", "fontSize", "font_size"], 32) * frame.scale;
    const fill = strField(layer, ["fill", "color"], "#FFFFFF");
    const lineHeight = numField(layer, ["lineHeight", "line_height"], 1.2);
    const letterSpacing = numField(layer, ["letterSpacing", "letter_spacing"], 0);
    const stroke = strField(layer, ["stroke"], "");
    const strokeWidth = numField(layer, ["strokeWidth", "stroke_width"], 0) * frame.scale;
    const styles: string[] = [
        `font-family:'${font.family.replace(/'/g, "")}'`,
        `font-size:${round(size)}px`,
        `font-weight:${font.weight}`,
        `font-style:${font.style}`,
        `line-height:${lineHeight}`,
        `color:${fill}`,
        `text-align:${align}`,
        "margin:0", "padding:0", "white-space:pre-wrap", "overflow-wrap:break-word", "box-sizing:border-box",
    ];
    if(letterSpacing) { styles.push(`letter-spacing:${round(letterSpacing * frame.scale)}px`); }
    if(stroke && strokeWidth > 0)
    {
        styles.push(`-webkit-text-stroke:${round(strokeWidth)}px ${stroke}`);
        styles.push("paint-order:stroke fill");
    }
    return styles.join(";");
};

const renderWrappedText = (input: TextLayerContext, text: string): string =>
{
    const { layer, frame, context, prefix } = input;
    const box = spaceBox(layer, frame);
    const font = fontInfoFor(context, layer);
    const point = anchorPoint(layer, frame, 0.5, 0.5);
    const ratio = anchorRatio(layer, { x: 0.5, y: 0 });
    const width = dimension(layer, ["w", "width", "wPx"], box.w, frame.scale) ?? box.w;
    const height = Math.max(0, dimension(layer, ["h", "height", "hPx"], box.h, frame.scale) ?? frame.contentH);
    const left = point.x - ratio.x * width;
    const top = point.y - ratio.y * height;
    const align = cssAlign(strField(layer, ["align"], ""), ratio.x);
    const style = paragraphStyle(input, font, align);
    const paragraphs = text.split(/\n{2,}/).map((part) => escapeXml(part).replace(/\n/g, "<br/>"));
    const paragraphHtml = paragraphs.map((part) => `<p style="${style}">${part}</p>`).join("");
    const size = numField(layer, ["size", "fontSize", "font_size"], 32) * frame.scale;
    recordWrappedBox(input, text, left, top, width, height, align, size);
    const styleAttr = wrapperStyle(layer, frame.scale);
    return `<g id="${prefix}-wrap"><foreignObject x="${round(left)}" y="${round(top)}" width="${round(width)}" height="${round(height)}" style="${escapeXml(styleAttr)}">`
        + `<div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;margin:0;padding:0;overflow:hidden">${paragraphHtml}</div>`
        + `</foreignObject></g>`;
};

const smallCapsInner = (line: string, scale: number): string =>
{
    const words = line.split(" ");
    const parts: string[] = [];
    for(let index = 0; index < words.length; index++)
    {
        if(index > 0) { parts.push(" "); }
        for(const segment of smallCapsSegments(words[index], scale))
        {
            const sizePart = segment.scale !== 1 ? ` font-size="${Math.round(segment.scale * 1000) / 1000}em"` : "";
            parts.push(`<tspan${sizePart}>${escapeXml(segment.text)}</tspan>`);
        }
    }
    return parts.join("");
};

const lineSvg = (options: {
    line: string;
    x: number;
    y: number;
    baseline: string;
    anchor: string;
    gradientId?: string;
    smallCapsScale?: number;
}): string =>
{
    const { line, x, y, baseline, anchor, gradientId, smallCapsScale } = options;
    const inner = smallCapsScale !== undefined ? smallCapsInner(line, smallCapsScale) : escapeXml(line);
    const attrs: string[] = [`x="${round(x)}"`, `y="${round(y)}"`, `text-anchor="${anchor}"`, `dominant-baseline="${baseline}"`, 'xml:space="preserve"'];
    if(gradientId) { attrs.push(`fill="url(#${gradientId})"`); }
    return `<text ${attrs.join(" ")}>${inner}</text>`;
};

const centeredCapFactor = (line: string, smallCapsScale: number | undefined): number =>
{
    if(smallCapsScale === undefined) { return 1; }
    if(!/\p{Ll}/u.test(line)) { return 1; }
    return /\p{Lu}/u.test(line) ? Math.max(1, smallCapsScale) : smallCapsScale;
};

const smallCapsOption = (layer: object): number | undefined =>
{
    const raw = pickField(layer, ["smallCaps", "small_caps"]);
    if(raw === true) { return 1.215; }
    const record = asRecord(raw);
    return record ? numField(record, ["scale"], 1.215) : undefined;
};

const splitTextLines = (text: string, options: { splitWords: boolean; size: number; lineHeight: number; lineHeightLow: number }): { text: string; height: number }[] =>
{
    if(options.splitWords)
    {
        return text.split(/\s+/).filter((word) => word.length > 0).map((word) =>
        {
            const first = word.slice(0, 1);
            const capital = first.length > 0 && first !== first.toLowerCase();
            return { text: word, height: (capital ? options.lineHeight : options.lineHeightLow) * options.size };
        });
    }
    return text.split("\n").map((line) => ({ text: line, height: options.lineHeight * options.size }));
};

const textStrokeAttrs = (layer: object, frame: PanelFrame): string[] =>
{
    const stroke = strField(layer, ["stroke"], "");
    const strokeWidth = numField(layer, ["strokeWidth", "stroke_width"], 0) * frame.scale;
    if(!stroke || strokeWidth <= 0) { return []; }
    const align = strField(layer, ["strokeAlign", "stroke_align"], "outside");
    const width = align === "center" ? strokeWidth : strokeWidth * 2;
    return [
        `stroke="${escapeXml(stroke)}"`, `stroke-width="${round(width)}"`,
        'stroke-linejoin="round"', 'stroke-linecap="round"', 'paint-order="stroke fill"',
    ];
};

const baseTextAttrs = (input: TextLayerContext, font: { family: string; weight: string; style: string }, size: number, hasGradient: boolean, fill: string): string[] =>
{
    const attrs: string[] = [
        `font-family="${escapeXml(font.family)}"`, `font-size="${round(size)}"`, `font-weight="${escapeXml(font.weight)}"`,
    ];
    if(font.style !== "normal") { attrs.push(`font-style="${escapeXml(font.style)}"`); }
    if(!hasGradient) { attrs.push(`fill="${escapeXml(fill)}"`); }
    attrs.push(...textStrokeAttrs(input.layer, input.frame));
    const letterSpacing = numField(input.layer, ["letterSpacing", "letter_spacing"], 0);
    if(letterSpacing) { attrs.push(`letter-spacing="${round(letterSpacing * input.frame.scale)}"`); }
    return attrs;
};

const svgTextStyle = (layer: object, scale: number): string =>
{
    const opacity = numField(layer, ["opacity"], 1);
    const blend = blendModeOf(layer);
    const filter = glowFilter(layer, scale);
    const parts = ["white-space:pre"];
    if(opacity !== 1) { parts.push(`opacity:${opacity}`); }
    if(blend) { parts.push(`mix-blend-mode:${blend}`); }
    if(filter) { parts.push(`filter:${filter}`); }
    return parts.join(";");
};

const gradientColorsOf = (layer: object): { colors: string[]; direction: string; height: number } =>
{
    const gradientRaw = asRecord(pickField(layer, ["fillGradient", "fill_gradient", "gradient"]));
    if(!gradientRaw) { return { colors: [], direction: "vertical", height: 0 }; }
    const raw = pickField(gradientRaw, ["colors", "stops"]);
    const colors = Array.isArray(raw) ? raw.filter((item) => typeof item === "string") as string[] : [];
    return {
        colors, direction: strField(gradientRaw, ["direction"], "vertical"),
        height: numField(layer, ["gradientHeight", "gradient_height"], 0),
    };
};

const autoSizeSpec = (layer: object): { sizes: number[]; maxWidth: number } | undefined =>
{
    const raw = pickField(layer, ["autoSize", "auto_size"]);
    const record = asRecord(raw);
    let list: unknown = raw;
    if(!Array.isArray(raw)) { list = record ? pickField(record, ["sizes", "steps"]) : undefined; }
    if(!Array.isArray(list)) { return undefined; }
    const sizes: number[] = [];
    for(const item of list)
    {
        if(typeof item === "number" && item > 0) { sizes.push(item); }
    }
    if(sizes.length === 0) { return undefined; }
    const maxWidth = record ? numField(record, ["maxWidth", "max_width"], 1) : 1;
    return { sizes: Array.from(new Set(sizes)).sort((a, b) => b - a), maxWidth: maxWidth > 0 ? maxWidth : 1 };
};

const fittedSvgSize = (input: TextLayerContext, text: string, baseSize: number,
    options: { splitWords: boolean; lineHeight: number; lineHeightLow: number; smallCapsScale: number | undefined; advances?: number[] }): number =>
{
    const spec = autoSizeSpec(input.layer);
    if(!spec) { return baseSize; }
    const boxW = pickField(input.layer, ["space"]) === "panel" ? input.frame.panelW : input.frame.contentW;
    const limit = boxW * spec.maxWidth;
    for(const candidate of spec.sizes)
    {
        const size = candidate * input.frame.scale;
        const lines = splitTextLines(text, { splitWords: options.splitWords, size,
            lineHeight: options.lineHeight, lineHeightLow: options.lineHeightLow });
        const widest = lines.reduce((max, line) => Math.max(max, estimateMetricLineWidth(line.text, size, options.smallCapsScale, options.advances)), 0);
        if(widest <= limit + 1e-6) { return size; }
    }
    return spec.sizes[spec.sizes.length - 1] * input.frame.scale;
};

const renderSvgText = (input: TextLayerContext, text: string): string =>
{
    const { layer, frame, context, prefix, defs } = input;
    const baseSize = numField(layer, ["size", "fontSize", "font_size"], 32) * frame.scale;
    const font = fontInfoFor(context, layer);
    const fill = strField(layer, ["fill", "color"], "#FFFFFF");
    const point = anchorPoint(layer, frame, 0.5, 0.5);
    const ratio = anchorRatio(layer, { x: 0.5, y: 0 });
    const lineHeight = numField(layer, ["lineHeight", "line_height"], 1.2);
    const lineHeightLow = numField(layer, ["lineHeightLowercase", "line_height_lowercase"], lineHeight);
    const splitWords = boolField(layer, ["splitWords", "split_words"], false);
    const smallCapsScale = smallCapsOption(layer);
    const size = fittedSvgSize(input, text, baseSize, { splitWords, lineHeight, lineHeightLow, smallCapsScale, advances: font.advances });
    const anchor = svgAnchor(strField(layer, ["align"], ""), ratio.x);
    const transform = rotationTransform(layer, frame);
    const lines = splitTextLines(text, { splitWords, size, lineHeight, lineHeightLow });
    const total = lines.reduce((sum, line) => sum + line.height, 0);
    const centered = lines.length === 1 && ratio.y > 0.25 && ratio.y < 0.75;
    const top = centered ? point.y : point.y - ratio.y * total;
    recordSvgBox(input, text, point.x, point.y, size, font, lines, smallCapsScale, anchor, centered, top);
    const gradient = gradientColorsOf(layer);
    const body: string[] = [];
    let cursor = 0;
    for(let index = 0; index < lines.length; index++)
    {
        const line = lines[index];
        const capFactor = centered ? centeredCapFactor(line.text, smallCapsScale) : 1;
        body.push(lineSvg({
            line: line.text, x: point.x, y: centered ? point.y + size * font.capRatio * capFactor * 0.5 : top + cursor,
            baseline: centered ? "alphabetic" : "text-before-edge",
            anchor, smallCapsScale, gradientId: gradient.colors.length > 0 ? `${prefix}-grad-${index}` : undefined,
        }));
        if(gradient.colors.length > 0)
        {
            defs.push(buildSvgGradient(`${prefix}-grad-${index}`, {
                colors: gradient.colors, direction: gradient.direction,
                x1: point.x - 150 * frame.scale, x2: point.x + 150 * frame.scale,
                y1: top + cursor, y2: top + cursor + (gradient.height > 0 ? gradient.height * frame.scale : line.height),
            }));
        }
        cursor += line.height;
    }
    const attrs = baseTextAttrs(input, font, size, gradient.colors.length > 0, fill);
    const transformAttr = transform ? ` transform="${transform}"` : "";
    return `<g style="${escapeXml(svgTextStyle(layer, frame.scale))}"${transformAttr}><g ${attrs.join(" ")}>${body.join("")}</g></g>`;
};

export const renderTextLayer = (input: TextLayerContext): string =>
{
    const rawText = pickField(input.layer, ["text", "value"]);
    let text = typeof rawText === "string" ? rawText : "";
    if(boolField(input.layer, ["template"], true)) { text = renderTemplate(text, input.context.template); }
    const transformCase = strField(input.layer, ["textTransform", "text_transform"], "");
    if(transformCase === "uppercase") { text = text.toUpperCase(); }
    if(transformCase === "lowercase") { text = text.toLowerCase(); }
    if(boolField(input.layer, ["wrap"], false)) { return renderWrappedText(input, text); }
    return renderSvgText(input, text);
};

export type { CoverConfig };
