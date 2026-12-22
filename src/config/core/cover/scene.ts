import { coverDpi, parseTrim, pixelSize, wrapDetails, type PanelFrame, type TrimSize } from "./geometry";
import { bytesToDataUrl, readFontAdvances, readFontCapRatio, readImageSize } from "./image";
import { escapeXml, buildSvgGradient } from "./scene-text";
import { foreignObjectMarkup, htmlTemplateContext, renderElement, type RenderState } from "./scene-layers";
import { asRecord, boolField, buildCoverContext, numField, pickField, readField, renderTemplate, resolveLayerFields, safeAreaIssues, strField } from "./template";
import type {
    AssetInfo, CoverConfig, CoverScene, CoverTextBox, CoverValue, FontInfo, LayerContext, LoadBytes, LoadText, WrapDetails,
} from "./types";
export interface CompileSceneOptions
{
    config: object;
    cover?: CoverConfig;
    locale?: string;
    vars?: CoverConfig;
    pages?: number;
    loadBytes: LoadBytes;
    loadText?: LoadText;
}
const defaultLoadText = async (): Promise<string> =>
{
    throw new Error("This cover config needs a text loader");
};
const wrapMergeKeys = ["editions", "platforms", "paper", "pages", "lossless", "targets", "wrap", "front", "back", "spine", "dpi", "trim"];

const copyMissing = (target: CoverConfig, source: CoverConfig, keys: string[]): void =>
{
    for(const key of keys)
    {
        const value = readField(source, key);
        if(value !== undefined && readField(target, key) === undefined) { target[key] = value; }
    }
};

export const coverBlock = (config: object, extra: CoverConfig | undefined): CoverConfig =>
{
    const base = asRecord(readField(config, "cover")) ?? {};
    const wrap = asRecord(readField(config, "wrap"));
    const merged: CoverConfig = { ...base };
    if(wrap) { copyMissing(merged, wrap, wrapMergeKeys); }
    if(extra)
    {
        for(const key of Object.keys(extra)) { merged[key] = extra[key]; }
    }
    return merged;
};

const panelOf = (cover: CoverConfig, key: string): CoverConfig =>
{
    return asRecord(readField(cover, key)) ?? {};
};

const fontFormatOf = (ref: string): string =>
{
    const lower = ref.toLowerCase().split(/[?#]/)[0];
    if(lower.endsWith(".otf")) { return "opentype"; }
    if(lower.endsWith(".woff2")) { return "woff2"; }
    if(lower.endsWith(".woff")) { return "woff"; }
    return "truetype";
};

const collectPanels = (cover: CoverConfig): CoverConfig[] =>
{
    return [cover, panelOf(cover, "front"), panelOf(cover, "back"), panelOf(cover, "spine")];
};

const parseAssetEntry = (value: CoverValue | undefined): { ref: string; width?: number; height?: number } | undefined =>
{
    if(typeof value === "string") { return value.length > 0 ? { ref: value } : undefined; }
    const record = asRecord(value);
    if(!record) { return undefined; }
    const ref = strField(record, ["path", "file", "src"], "");
    if(!ref) { return undefined; }
    const width = pickField(record, ["width"]);
    const height = pickField(record, ["height"]);
    return {
        ref,
        width: typeof width === "number" ? width : undefined,
        height: typeof height === "number" ? height : undefined,
    };
};

const readAsset = async (name: string, entry: { ref: string; width?: number; height?: number }, loadBytes: LoadBytes): Promise<AssetInfo> =>
{
    let bytes: Uint8Array;
    try { bytes = await loadBytes(entry.ref); }
    catch(error)
    {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not load cover asset '${name}' (${entry.ref}): ${message}`);
    }
    const dataUrl = bytesToDataUrl(bytes);
    if(!dataUrl) { throw new Error(`Unsupported cover asset format for '${name}': ${entry.ref}`); }
    const size = readImageSize(bytes);
    return { ref: entry.ref, bytes, dataUrl, width: entry.width ?? size?.width, height: entry.height ?? size?.height };
};

const loadAssets = async (cover: CoverConfig, loadBytes: LoadBytes): Promise<Record<string, AssetInfo>> =>
{
    const result: Record<string, AssetInfo> = {};
    for(const source of collectPanels(cover))
    {
        const assets = asRecord(pickField(source, ["assets"]));
        if(!assets) { continue; }
        for(const name of Object.keys(assets))
        {
            const entry = parseAssetEntry(readField(assets, name));
            if(!entry) { continue; }
            if(result[name] && result[name].ref === entry.ref) { continue; }
            try { result[name] = await readAsset(name, entry, loadBytes); }
            catch { continue; }
        }
    }
    return result;
};

const parseFontEntry = (name: string, value: CoverValue | undefined): { ref: string; family: string; weight: string; style: string; format: string } | undefined =>
{
    if(typeof value === "string" && value.length > 0) { return { ref: value, family: name, weight: "400", style: "normal", format: "" }; }
    const record = asRecord(value);
    if(!record) { return undefined; }
    const ref = strField(record, ["path", "file", "src"], "");
    if(!ref) { return undefined; }
    const weightValue = pickField(record, ["weight"]);
    const hasWeight = typeof weightValue === "number" || typeof weightValue === "string";
    return {
        ref, family: strField(record, ["family"], name), weight: hasWeight ? String(weightValue) : "400",
        style: strField(record, ["style"], "normal"), format: strField(record, ["format"], ""),
    };
};

const FONT_MIMES: Record<string, string> = { opentype: "font/otf", woff2: "font/woff2", woff: "font/woff", truetype: "font/ttf" };

const loadFonts = async (cover: CoverConfig, loadBytes: LoadBytes): Promise<Record<string, FontInfo>> =>
{
    const result: Record<string, FontInfo> = {};
    for(const source of collectPanels(cover))
    {
        const fonts = asRecord(pickField(source, ["fonts"]));
        if(!fonts) { continue; }
        for(const name of Object.keys(fonts))
        {
            const entry = parseFontEntry(name, readField(fonts, name));
            if(!entry) { continue; }
            const bytes = await loadBytes(entry.ref);
            const format = entry.format || fontFormatOf(entry.ref);
            const dataUrl = bytesToDataUrl(bytes, FONT_MIMES[format] ?? "font/ttf");
            if(!dataUrl) { throw new Error(`Could not load cover font '${name}': ${entry.ref}`); }
            result[name] = { family: entry.family, ref: entry.ref, weight: entry.weight, style: entry.style, format, dataUrl,
                capRatio: readFontCapRatio(bytes), advances: readFontAdvances(bytes) };
        }
    }
    return result;
};

const fontFaceCss = (fonts: Record<string, FontInfo>): string =>
{
    const rules: string[] = [];
    for(const name of Object.keys(fonts))
    {
        const font = fonts[name];
        if(!font.dataUrl) { continue; }
        const family = font.family.replace(/"/g, "").replace(/'/g, "");
        rules.push(`@font-face{font-family:"${family}";src:url("${font.dataUrl}") format("${font.format}");font-weight:${font.weight};font-style:${font.style};}`);
    }
    return rules.join("\n");
};

const unitFactor = (unit: string): number =>
{
    if(unit === "mm") { return 1 / 25.4; }
    if(unit === "cm") { return 1 / 2.54; }
    if(unit === "pt") { return 1 / 72; }
    if(unit === "px") { return 1 / 96; }
    return 1;
};

const pageTrimOf = (page: CoverConfig): TrimSize | undefined =>
{
    const width = pickField(page, ["width"]);
    const height = pickField(page, ["height"]);
    if(typeof width === "number" && typeof height === "number")
    {
        const factor = unitFactor(strField(page, ["unit"], "in"));
        return { widthIn: width * factor, heightIn: height * factor };
    }
    const preset = strField(page, ["preset"], "");
    return preset ? parseTrim(preset) : undefined;
};

const pdfTrimOf = (config: object): TrimSize | undefined =>
{
    const outputs = asRecord(readField(config, "outputs")) ?? {};
    const pdfRecord = asRecord(readField(config, "pdf")) ?? asRecord(readField(outputs, "pdf")) ?? {};
    const trim = pickField(pdfRecord, ["trim"]);
    if(typeof trim === "string" && trim.length > 0) { return parseTrim(trim); }
    const page = asRecord(pickField(pdfRecord, ["page"]));
    return page ? pageTrimOf(page) : undefined;
};

export const trimOf = (config: object, cover: CoverConfig): TrimSize =>
{
    const coverTrim = pickField(cover, ["trim"]);
    if(typeof coverTrim === "string") { return parseTrim(coverTrim); }
    return pdfTrimOf(config) ?? parseTrim("5.5x8.5in");
};

const buildLayerContext = async (options: CompileSceneOptions, cover: CoverConfig, config: object): Promise<{ context: LayerContext; template: CoverConfig }> =>
{
    const metadata = asRecord(readField(config, "metadata")) ?? {};
    const source = asRecord(readField(config, "source")) ?? {};
    const assets = await loadAssets(cover, options.loadBytes);
    const fonts = await loadFonts(cover, options.loadBytes);
    const template = buildCoverContext({ metadata, source, cover, locale: options.locale, vars: options.vars });
    const assetUrls: CoverConfig = {};
    for(const name of Object.keys(assets)) { assetUrls[name] = assets[name].dataUrl ?? ""; }
    template.assets = assetUrls;
    const context: LayerContext = {
        config: cover, panel: {}, template, assets, fonts,
        loadBytes: options.loadBytes, loadText: options.loadText ?? defaultLoadText,
    };
    return { context, template };
};

const baseRect = (frame: PanelFrame, fill: string, extra = ""): string =>
{
    return `<rect x="${frame.panelX}" y="${frame.panelY}" width="${frame.panelW}" height="${frame.panelH}" fill="${escapeXml(fill)}"${extra}/>`;
};

const gradientMarkup = (
    block: CoverConfig, color: string, frame: PanelFrame, defs: string[], counter: { value: number }, prefix: string,
): string =>
{
    const gradient = asRecord(pickField(block, ["gradient"]));
    if(!gradient) { return baseRect(frame, color); }
    const colorsRaw = pickField(gradient, ["colors", "stops"]);
    const colors = Array.isArray(colorsRaw) ? colorsRaw.filter((item) => typeof item === "string") as string[] : [];
    if(colors.length === 0) { return baseRect(frame, color); }
    const id = `${prefix}-bg-${counter.value++}`;
    defs.push(buildSvgGradient(id, {
        colors, direction: strField(gradient, ["direction"], "vertical"),
        x1: frame.panelX, x2: frame.panelX + frame.panelW, y1: frame.panelY, y2: frame.panelY + frame.panelH,
    }));
    return baseRect(frame, `url(#${id})`);
};

const preserveOf = (fit: string): string =>
{
    if(fit === "fill") { return "none"; }
    if(fit === "contain") { return "xMidYMid meet"; }
    return "xMidYMid slice";
};

const backgroundImageMarkup = (block: CoverConfig, frame: PanelFrame, context: LayerContext): string =>
{
    const imageName = strField(block, ["image", "asset"], "");
    if(!imageName) { return ""; }
    const asset = context.assets[imageName];
    if(!asset) { throw new Error(`Unknown cover background asset: ${imageName}`); }
    const preserve = preserveOf(strField(block, ["fit"], "cover"));
    const opacity = numField(block, ["opacity"], 1);
    return `<image href="${asset.dataUrl}" x="${frame.panelX}" y="${frame.panelY}" width="${frame.panelW}" height="${frame.panelH}" preserveAspectRatio="${preserve}"${opacity !== 1 ? ` opacity="${opacity}"` : ""}/>`;
};

const backgroundMarkup = (
    panel: CoverConfig, cover: CoverConfig, frame: PanelFrame, context: LayerContext, defs: string[], counter: { value: number }, prefix: string,
): string =>
{
    const raw = pickField(panel, ["background"]) ?? pickField(cover, ["background"]) ?? "#ffffff";
    if(typeof raw === "string") { return baseRect(frame, raw); }
    const block = asRecord(raw);
    if(!block) { return baseRect(frame, "#ffffff"); }
    const color = strField(block, ["color"], "#ffffff");
    return baseRect(frame, color) + gradientMarkup(block, color, frame, defs, counter, prefix) + backgroundImageMarkup(block, frame, context);
};

const panelLayers = (panel: CoverConfig, cover: CoverConfig, key: string): object[] =>
{
    const raw = pickField(panel, ["layers", "elements"]);
    if(Array.isArray(raw) && raw.length > 0) { return raw.filter((item) => item !== null && typeof item === "object") as object[]; }
    const textColor = strField(panel, ["textColor", "text_color"], "#f6efe0");
    const fonts = asRecord(pickField(cover, ["fonts"])) ?? {};
    const heading = readField(fonts, "heading") !== undefined ? "heading" : "Georgia, 'Times New Roman', serif";
    const body = readField(fonts, "body") !== undefined ? "body" : "Georgia, 'Times New Roman', serif";
    if(key === "front")
    {
        return [
            { type: "text", text: "{{title}}", font: heading, size: 168, fill: textColor, x: 0.5, y: 0.31, anchorX: 0.5, anchorY: 0.5, align: "center" },
            { type: "text", text: "{{subtitle}}", font: body, size: 54, fill: textColor, x: 0.5, y: 0.45, anchorX: 0.5, anchorY: 0.5, align: "center", italic: true },
            { type: "text", text: "{{author}}", font: body, size: 60, fill: textColor, x: 0.5, y: 0.89, anchorX: 0.5, anchorY: 0.5, align: "center" },
        ];
    }
    if(key === "back")
    {
        return [
            { type: "text", text: "{{title}}", font: heading, size: 96, fill: textColor, x: 0.5, y: 0.08, anchorX: 0.5, anchorY: 0.5, align: "center" },
            { type: "text", text: "{{blurb}}", font: body, size: 44, fill: textColor, x: 0.5, y: 0.17, anchorX: 0.5, anchorY: 0, w: 0.78, h: 0.72, wrap: true, lineHeight: 1.35, align: "left" },
            { type: "text", text: "{{author}}", font: body, size: 48, fill: textColor, x: 0.5, y: 0.93, anchorX: 0.5, anchorY: 0.5, align: "center" },
        ];
    }
    return [
        { type: "text", text: "{{title}}", font: heading, size: 72, fill: textColor, x: 0.5, y: 0.4, anchorX: 0.5, anchorY: 0.5, align: "center", rotate: 90 },
        { type: "text", text: "{{author}}", font: body, size: 54, fill: textColor, x: 0.5, y: 0.85, anchorX: 0.5, anchorY: 0.5, align: "center", rotate: 90 },
    ];
};

const layerVisible = (layer: object): boolean =>
{
    const when = pickField(layer, ["when", "if"]);
    if(when === undefined) { return true; }
    const flag = (typeof when === "string" ? when : String(when)).trim().toLowerCase();
    return !["", "false", "0", "no", "off", "null", "undefined"].includes(flag);
};

const panelHtml = async (panel: CoverConfig, context: LayerContext, loadText: LoadText): Promise<string | undefined> =>
{
    const htmlValue = pickField(panel, ["html"]);
    const htmlFile = pickField(panel, ["htmlFile", "html_file"]);
    const templated = boolField(panel, ["template"], true);
    if(typeof htmlFile === "string" && htmlFile.length > 0)
    {
        const source = await loadText(htmlFile);
        return templated ? renderTemplate(source, htmlTemplateContext(context)) : source;
    }
    if(typeof htmlValue === "string" && htmlValue.length > 0)
    {
        return templated ? renderTemplate(htmlValue, htmlTemplateContext(context)) : htmlValue;
    }
    return undefined;
};

const renderPanel = async (
    key: string,
    panel: CoverConfig,
    cover: CoverConfig,
    frame: PanelFrame,
    context: LayerContext,
    defs: string[],
    counter: { value: number },
    prefix: string,
    css: string[],
    loadText: LoadText,
    textBoxes: CoverTextBox[],
): Promise<string> =>
{
    const panelContext: LayerContext = { ...context, panel };
    const body: string[] = [backgroundMarkup(panel, cover, frame, panelContext, defs, counter, prefix)];
    const panelCss = pickField(panel, ["css"]);
    if(typeof panelCss === "string" && panelCss.trim().length > 0) { css.push(panelCss); }
    const rawHtml = await panelHtml(panel, panelContext, loadText);
    if(rawHtml !== undefined)
    {
        const style = "overflow:hidden";
        body.push(`<g style="isolation:isolate">${foreignObjectMarkup({ html: rawHtml, left: frame.panelX, top: frame.panelY, width: frame.panelW, height: frame.panelH, style })}</g>`);
        return `<g clip-path="url(#${prefix}-panel)" style="isolation:isolate">${body.join("")}</g>`;
    }
    const state: RenderState = { frame, context: panelContext, prefix, defs, counter, panel: key, textBoxes };
    for(const rawLayer of panelLayers(panel, cover, key))
    {
        const layer = resolveLayerFields(rawLayer as CoverValue, panelContext.template) as object;
        if(!layerVisible(layer)) { continue; }
        body.push(renderElement(layer, state));
    }
    return `<g clip-path="url(#${prefix}-panel)" style="isolation:isolate">${body.join("")}</g>`;
};

const assembleScene = (input: {
    width: number;
    height: number;
    kind: "front" | "wrap";
    defs: string[];
    fontCss: string;
    css: string[];
    panels: { prefix: string; frame: PanelFrame; body: string }[];
    platform?: string;
    edition?: string;
    paper?: string;
    pages?: number;
}): CoverScene =>
{
    const defs: string[] = [];
    for(const panel of input.panels)
    {
        defs.push(`<clipPath id="${panel.prefix}-panel"><rect x="${panel.frame.panelX}" y="${panel.frame.panelY}" width="${panel.frame.panelW}" height="${panel.frame.panelH}"/></clipPath>`);
    }
    defs.push(...input.defs);
    const style = [input.fontCss, ...input.css].filter((item) => item.length > 0).join("\n");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${input.width}" height="${input.height}" viewBox="0 0 ${input.width} ${input.height}">`
        + `<defs><style>${style}</style>${defs.join("")}</defs>`
        + input.panels.map((panel) => panel.body).join("")
        + `</svg>`;
    return {
        svg, width: input.width, height: input.height, kind: input.kind,
        platform: input.platform, edition: input.edition, paper: input.paper, pages: input.pages,
    };
};

const baseCoverCss = (cover: CoverConfig, css: string[]): void =>
{
    const shared = pickField(cover, ["css"]);
    if(typeof shared === "string" && shared.trim().length > 0) { css.push(shared); }
};

const loadFrontAsset = async (imageName: string, assetName: string, context: LayerContext, options: CompileSceneOptions): Promise<void> =>
{
    if(context.assets[assetName]) { return; }
    const bytes = await options.loadBytes(imageName);
    const dataUrl = bytesToDataUrl(bytes);
    if(!dataUrl) { throw new Error(`Unsupported cover image: ${imageName}`); }
    context.assets[assetName] = { ref: imageName, bytes, dataUrl };
};

const applyFrontImage = async (cover: CoverConfig, context: LayerContext, options: CompileSceneOptions, panel: CoverConfig): Promise<CoverConfig> =>
{
    const imageName = strField(cover, ["image", "sourceImage", "source_image"], "");
    if(imageName.length === 0) { return panel; }
    const source = imageName.startsWith("asset:") ? imageName.slice(6) : undefined;
    const assetName = source ?? "__front_image__";
    await loadFrontAsset(source ?? imageName, assetName, context, options);
    return { background: "#ffffff", layers: [{ type: "image", image: assetName, x: 0.5, y: 0.5, w: 1, h: 1, fit: "fill" }] };
};

export const compileFrontScene = async (options: CompileSceneOptions): Promise<CoverScene> =>
{
    const cover = coverBlock(options.config, options.cover);
    const dpi = coverDpi(cover);
    const trim = trimOf(options.config, cover);
    const { context } = await buildLayerContext(options, cover, options.config);
    const width = pixelSize(trim.widthIn, dpi);
    const height = pixelSize(trim.heightIn, dpi);
    const frame: PanelFrame = {
        panelX: 0, panelY: 0, panelW: width, panelH: height,
        contentX: 0, contentY: 0, contentW: trim.widthIn * dpi, contentH: trim.heightIn * dpi,
        scale: dpi / 300,
    };
    const defs: string[] = [];
    const css: string[] = [];
    const counter = { value: 0 };
    baseCoverCss(cover, css);
    const loadText = options.loadText ?? defaultLoadText;
    const panel = await applyFrontImage(cover, context, options, panelOf(cover, "front"));
    const textBoxes: CoverTextBox[] = [];
    const body = await renderPanel("front", panel, cover, frame, context, defs, counter, "p0", css, loadText, textBoxes);
    const scene = assembleScene({
        width, height, kind: "front", defs, fontCss: fontFaceCss(context.fonts), css,
        panels: [{ prefix: "p0", frame, body }],
    });
    scene.textBoxes = textBoxes;
    return scene;
};

export const compileWrapScene = async (options: CompileSceneOptions & { platform: string; edition: string; paper?: string }): Promise<CoverScene> =>
{
    const cover = coverBlock(options.config, options.cover);
    const dpi = coverDpi(cover);
    const trim = trimOf(options.config, cover);
    const pages = options.pages ?? numField(cover, ["pages"], 0);
    if(!(pages > 0)) { throw new Error("A wraparound needs a page count (cover.pages or the built interior PDF)"); }
    const details: WrapDetails = wrapDetails({ platform: options.platform, edition: options.edition, pages, trim,
        paper: options.paper, cover, config: options.config, locale: options.locale });
    const { context } = await buildLayerContext(options, cover, options.config);
    const width = pixelSize(details.widthIn, dpi);
    const height = pixelSize(details.heightIn, dpi);
    const scale = dpi / 300;
    const panelW = details.panelWidthIn * dpi;
    const spineW = details.spineIn * dpi;
    const contentW = trim.widthIn * dpi;
    const contentH = trim.heightIn * dpi;
    const bleedX = details.bleedXIn * dpi;
    const bleedY = details.bleedYIn * dpi;
    const frontX = panelW + spineW;
    const frontPanelW = Math.max(panelW, width - frontX);
    const frames: Record<string, PanelFrame> = {
        back: { panelX: 0, panelY: 0, panelW, panelH: height, contentX: bleedX, contentY: bleedY, contentW, contentH, scale },
        spine: { panelX: panelW, panelY: 0, panelW: spineW, panelH: height, contentX: panelW, contentY: bleedY, contentW: spineW, contentH, scale },
        front: { panelX: frontX, panelY: 0, panelW: frontPanelW, panelH: height, contentX: frontX, contentY: bleedY, contentW, contentH, scale },
    };
    const defs: string[] = [];
    const css: string[] = [];
    const counter = { value: 0 };
    baseCoverCss(cover, css);
    const loadText = options.loadText ?? defaultLoadText;
    const panels: { prefix: string; frame: PanelFrame; body: string }[] = [];
    const keys: ("back" | "spine" | "front")[] = ["back", "spine", "front"];
    const textBoxes: CoverTextBox[] = [];
    for(let index = 0; index < keys.length; index++)
    {
        const key = keys[index];
        const frame = frames[key];
        const panel = panelOf(cover, key);
        const body = await renderPanel(key, panel, cover, frame, context, defs, counter, `p${index}`, css, loadText, textBoxes);
        panels.push({ prefix: `p${index}`, frame, body });
    }
    const safety = safeAreaIssues(details, textBoxes);
    details.warnings.push(...safety.warnings);
    details.errors.push(...safety.errors);
    const scene = assembleScene({ width, height, kind: "wrap", defs, fontCss: fontFaceCss(context.fonts), css, panels,
        platform: options.platform, edition: options.edition, paper: details.paper, pages });
    return Object.assign(scene, { textBoxes, safety });
};
