import { asRecord, numField, pickField, readField, strField } from "./template";
import type { CoverConfig, CoverTargetTable, CoverValue, WrapDetails } from "./types";

export interface TrimSize
{
    widthIn: number;
    heightIn: number;
}

const TRIMS: Record<string, TrimSize> = {
    "5.5x8.5in": { widthIn: 5.5, heightIn: 8.5 },
    "half-letter": { widthIn: 5.5, heightIn: 8.5 },
    "6x9in": { widthIn: 6, heightIn: 9 },
    "letter": { widthIn: 8.5, heightIn: 11 },
    "a4": { widthIn: 210 / 25.4, heightIn: 297 / 25.4 },
    "a5": { widthIn: 148 / 25.4, heightIn: 210 / 25.4 },
};

const PAPER_ALIASES: Record<string, string> = { white: "white", cream: "cream", groundwood: "groundwood", "ground wood": "groundwood" };

const TARGET_FIELDS = [
    "spinePerPage", "spine_per_page", "spineExtra", "spine_extra", "bleed", "bleedX", "bleed_x", "bleedY", "bleed_y",
    "minPages", "min_pages", "maxPages", "max_pages", "spineTextMinPages", "spine_text_min_pages", "papers",
    "defaultPaper", "default_paper", "safe", "spineMargin", "spine_margin", "wrap", "hinge", "strict",
    "barcode", "fileName", "file_name", "fileKey", "file_key",
];

export const parseTrim = (value: string | undefined): TrimSize =>
{
    const raw = (value ?? "5.5x8.5in").trim().toLowerCase().replace(/\s+/g, "");
    const named = TRIMS[raw];
    if(named) { return { ...named }; }
    const match = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:in)?$/.exec(raw);
    if(match) { return { widthIn: parseFloat(match[1]), heightIn: parseFloat(match[2]) }; }
    throw new Error(`Unknown cover trim: ${value}`);
};

const BASE_TARGETS: Record<string, Record<string, CoverTargetTable>> = {
    kdp: {
        paperback: {
            spinePerPage: { white: 0.002252, cream: 0.0025, groundwood: 0.00235 },
            spineExtra: 0,
            bleedX: 0.125,
            bleedY: 0.125,
            minPages: 24,
            maxPages: { white: 828, cream: 776, groundwood: 812 },
            spineTextMinPages: 80,
            papers: ["white", "cream", "groundwood"],
            safe: 0.125,
            spineMargin: 0.0625,
            wrap: 0,
            hinge: 0,
            strict: true,
            barcode: { width: 2.0, height: 1.2, fromBottom: 0.25, fromTrimRight: 0.25 },
            defaultPaper: "groundwood",
        },
        hardcover: {
            spinePerPage: { white: 0.002252, cream: 0.0025 },
            spineExtra: 0.189,
            bleedX: 0.788,
            bleedY: 0.709,
            minPages: 75,
            maxPages: { white: 550, cream: 550 },
            spineTextMinPages: 80,
            papers: ["white", "cream"],
            safe: 0.125,
            spineMargin: 0.0625,
            wrap: 0.591,
            hinge: 0.4,
            strict: true,
            barcode: { width: 2.0, height: 1.2, fromBottom: 0.76, fromTrimRight: 0.25 },
            defaultPaper: "white",
        },
    },
    d2d: {
        paperback: {
            spinePerPage: { white: 1 / 450, cream: 1 / 450 },
            spineExtra: 0.02,
            bleedX: 0.125,
            bleedY: 0.125,
            minPages: 32,
            maxPages: { white: 1050, cream: 1050 },
            spineTextMinPages: 80,
            papers: ["white", "cream"],
            safe: 0.25,
            spineMargin: 0.0625,
            wrap: 0,
            hinge: 0,
            strict: false,
            barcode: { width: 1.75, height: 1.0, fromBottom: 0.25, fromTrimRight: 0.25 },
            defaultPaper: "cream",
        },
    },
};

const genericTarget = (): CoverTargetTable => ({
    spinePerPage: {}, spineExtra: 0, bleedX: 0.125, bleedY: 0.125, minPages: 0, maxPages: {}, spineTextMinPages: 0,
    papers: ["white", "cream"], safe: 0.25, spineMargin: 0.0625, wrap: 0, hinge: 0, strict: false,
    barcode: { width: 2, height: 1.2, fromBottom: 0.25, fromTrimRight: 0.25 }, defaultPaper: "white",
});

const numberMap = (value: CoverValue | undefined): Record<string, number> | undefined =>
{
    if(typeof value === "number") { return { white: value, cream: value, groundwood: value }; }
    const record = asRecord(value);
    if(!record) { return undefined; }
    const result: Record<string, number> = {};
    for(const key of Object.keys(record))
    {
        const item = readField(record, key);
        if(typeof item === "number") { result[key] = item; }
    }
    return result;
};

const mergeNumberMap = (base: number | Record<string, number>, extra: Record<string, number>): Record<string, number> =>
{
    return { ...(typeof base === "number" ? {} : base), ...extra };
};

const setNumber = (target: Record<string, number>, key: string, value: CoverValue | undefined): void =>
{
    if(typeof value === "number") { target[key] = value; }
};

const applySpine = (result: CoverTargetTable, record: CoverConfig): void =>
{
    const perPage = numberMap(pickField(record, ["spinePerPage", "spine_per_page"]));
    if(perPage) { result.spinePerPage = mergeNumberMap(result.spinePerPage, perPage); }
    const extra = pickField(record, ["spineExtra", "spine_extra"]);
    if(typeof extra === "number") { result.spineExtra = extra; }
};

const applyBleed = (result: CoverTargetTable, record: CoverConfig): void =>
{
    const bleed = pickField(record, ["bleed"]);
    if(typeof bleed === "number") { result.bleedX = bleed; result.bleedY = bleed; }
    const bleedX = pickField(record, ["bleedX", "bleed_x"]);
    if(typeof bleedX === "number") { result.bleedX = bleedX; }
    const bleedY = pickField(record, ["bleedY", "bleed_y"]);
    if(typeof bleedY === "number") { result.bleedY = bleedY; }
};

const applyLimits = (result: CoverTargetTable, record: CoverConfig): void =>
{
    const minPages = pickField(record, ["minPages", "min_pages"]);
    if(typeof minPages === "number") { result.minPages = minPages; }
    const maxPages = numberMap(pickField(record, ["maxPages", "max_pages"]));
    if(maxPages) { result.maxPages = mergeNumberMap(result.maxPages, maxPages); }
    const spineText = pickField(record, ["spineTextMinPages", "spine_text_min_pages"]);
    if(typeof spineText === "number") { result.spineTextMinPages = spineText; }
    const safe = pickField(record, ["safe"]);
    if(typeof safe === "number") { result.safe = safe; }
    const spineMargin = pickField(record, ["spineMargin", "spine_margin"]);
    if(typeof spineMargin === "number") { result.spineMargin = spineMargin; }
    const wrap = pickField(record, ["wrap"]);
    if(typeof wrap === "number") { result.wrap = wrap; }
    const hinge = pickField(record, ["hinge"]);
    if(typeof hinge === "number") { result.hinge = hinge; }
    const strict = pickField(record, ["strict"]);
    if(typeof strict === "boolean") { result.strict = strict; }
};

const applyMeta = (result: CoverTargetTable, record: CoverConfig): void =>
{
    const papers = pickField(record, ["papers"]);
    if(Array.isArray(papers)) { result.papers = papers.filter((item) => typeof item === "string") as string[]; }
    const defaultPaper = pickField(record, ["defaultPaper", "default_paper"]);
    if(typeof defaultPaper === "string") { result.defaultPaper = defaultPaper; }
    const fileName = pickField(record, ["fileName", "file_name"]);
    if(typeof fileName === "string" && fileName.trim().length > 0) { result.fileName = fileName.trim(); }
    const fileKey = pickField(record, ["fileKey", "file_key"]);
    if(typeof fileKey === "string" && fileKey.trim().length > 0) { result.fileKey = fileKey.trim(); }
    const barcode = asRecord(pickField(record, ["barcode"]));
    if(!barcode) { return; }
    assignBarcode(result.barcode, barcode);
};

const assignBarcode = (barcode: CoverTargetTable["barcode"], record: CoverConfig): void =>
{
    setNumber(barcode, "width", pickField(record, ["width"]));
    setNumber(barcode, "height", pickField(record, ["height"]));
    const fromBottom = pickField(record, ["fromBottom", "from_bottom"]);
    if(typeof fromBottom === "number") { barcode.fromBottom = fromBottom; }
    const fromTrimRight = pickField(record, ["fromTrimRight", "from_trim_right"]);
    if(typeof fromTrimRight === "number") { barcode.fromTrimRight = fromTrimRight; }
};

const applyOverride = (table: CoverTargetTable, raw: CoverConfig | undefined): CoverTargetTable =>
{
    if(!raw) { return table; }
    const result: CoverTargetTable = { ...table, barcode: { ...table.barcode } };
    if(typeof result.spinePerPage === "object") { result.spinePerPage = { ...result.spinePerPage }; }
    if(typeof result.maxPages === "object") { result.maxPages = { ...result.maxPages }; }
    result.papers = [...table.papers];
    applySpine(result, raw);
    applyBleed(result, raw);
    applyLimits(result, raw);
    applyMeta(result, raw);
    return result;
};

const findTable = (platform: string, edition: string): CoverTargetTable | undefined =>
{
    const byPlatform = BASE_TARGETS[platform];
    if(!byPlatform) { return undefined; }
    return byPlatform[edition];
};

const platformOverrideTable = (cover: CoverConfig | undefined): CoverConfig | undefined =>
{
    if(!cover) { return undefined; }
    const targets = asRecord(pickField(cover, ["targets"]));
    if(targets) { return targets; }
    const wrap = asRecord(pickField(cover, ["wrap"]));
    return wrap ? asRecord(pickField(wrap, ["targets"])) : undefined;
};

const platformOverride = (selected: CoverConfig, platform: string, edition: string): CoverConfig | undefined =>
{
    const platformBlock = asRecord(readField(selected, platform));
    if(!platformBlock) { return undefined; }
    const entry = asRecord(readField(platformBlock, edition)) ?? asRecord(readField(platformBlock, "all"));
    if(entry) { return entry; }
    return TARGET_FIELDS.some((key) => readField(platformBlock, key) !== undefined) ? platformBlock : undefined;
};

export const targetOverrides = (cover: CoverConfig | undefined, platform: string, edition: string): CoverConfig | undefined =>
{
    const selected = platformOverrideTable(cover);
    if(!selected) { return undefined; }
    const direct = platformOverride(selected, platform, edition);
    if(direct) { return direct; }
    return asRecord(readField(selected, `${platform}.${edition}`)) ?? asRecord(readField(selected, `${platform}.all`));
};

export const paperKey = (paper: string | undefined, table: CoverTargetTable): string =>
{
    const raw = String(paper ?? "").trim().toLowerCase();
    const name = PAPER_ALIASES[raw] ?? raw;
    return table.papers.includes(name) ? name : table.defaultPaper;
};

const pagesOf = (value: number | Record<string, number>, paper: string): number =>
{
    if(typeof value === "number") { return value; }
    return value[paper] ?? value.white ?? Object.values(value)[0] ?? 0;
};

const perPageOf = (table: CoverTargetTable, paper: string): number =>
{
    if(typeof table.spinePerPage === "number") { return table.spinePerPage; }
    return table.spinePerPage[paper] ?? table.spinePerPage.white ?? 0;
};

export const targetTable = (cover: CoverConfig | undefined, platform: string, edition: string): CoverTargetTable | undefined =>
{
    const base = findTable(platform, edition);
    const override = targetOverrides(cover, platform, edition);
    if(!base && !override) { return undefined; }
    let table = applyOverride(base ?? genericTarget(), override);
    const wrap = cover ? asRecord(pickField(cover, ["wrap"])) : undefined;
    if(wrap) { table = applyOverride(table, wrap); }
    return table;
};

export const targetAvailable = (cover: CoverConfig | undefined, platform: string, edition: string): boolean =>
{
    return targetTable(cover, platform, edition) !== undefined;
};

const forcedSpineOf = (cover: CoverConfig | undefined): number | undefined =>
{
    if(!cover) { return undefined; }
    const value = pickField(cover, ["spineWidth", "spineWidthIn", "forcedSpineSize"]);
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

const pageWarnings = (table: CoverTargetTable, pages: number, paper: string): string[] =>
{
    const warnings: string[] = [];
    if(pages < table.minPages) { warnings.push(`${pages} pages is below the minimum of ${table.minPages}`); }
    const maximum = pagesOf(table.maxPages, paper);
    if(maximum > 0 && pages > maximum) { warnings.push(`${pages} pages is above the maximum of ${maximum} for ${paper} paper`); }
    if(pages < table.spineTextMinPages) { warnings.push(`spine text is not allowed below ${table.spineTextMinPages} pages`); }
    return warnings;
};

const round4 = (value: number): number => Math.floor(value * 10000 + 0.5) / 10000;

const capitalize = (value: string): string => value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;

const printPaperRecord = (config: object | undefined, locale: string | undefined): CoverConfig =>
{
    const languages = config ? asRecord(readField(config, "languages")) : undefined;
    if(!languages) { return {}; }
    const baseStore = asRecord(readField(asRecord(readField(languages, "en")) ?? {}, "store"));
    const basePrint = baseStore ? asRecord(readField(baseStore, "print")) : undefined;
    const entry = locale ? asRecord(readField(languages, locale)) : undefined;
    const store = entry ? asRecord(readField(entry, "store")) : undefined;
    const print = store ? asRecord(readField(store, "print")) : undefined;
    return { ...(basePrint ?? {}), ...(print ?? {}) };
};

const savedPaperOf = (options: {
    platform: string; edition: string; paper?: string; cover?: CoverConfig; config?: object; locale?: string;
}): string =>
{
    if(options.paper) { return options.paper; }
    const fromCover = strField(options.cover ?? {}, ["paper"], "");
    if(fromCover.length > 0) { return fromCover; }
    const print = printPaperRecord(options.config, options.locale);
    const customKey = strField(options.cover ?? {}, ["storePaperKey", "store_paper_key"], "");
    const keys: string[] = [];
    if(customKey.length > 0) { keys.push(customKey); }
    keys.push(`paper${capitalize(options.edition)}`, `paper${capitalize(options.platform)}`, "paper");
    return strField(print, keys, "");
};

const cleanFilePart = (value: string): string =>
{
    const base = String(value).trim().replace(/\\/g, "/").split("/").pop() ?? "";
    return base.replace(/\.(?:pdf|png)$/i, "").trim();
};

const cleanFileKey = (value: string): string => String(value).trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");

const cleanedFileName = (value: string | undefined): string | undefined =>
{
    if(!value) { return undefined; }
    const cleaned = cleanFilePart(value);
    return cleaned.length > 0 ? cleaned : undefined;
};

const cleanedFileKey = (value: string | undefined): string | undefined =>
{
    if(!value) { return undefined; }
    const cleaned = cleanFileKey(value);
    return cleaned.length > 0 ? cleaned : undefined;
};

export const wrapFileBase = (platform: string, edition: string, table?: CoverTargetTable): string =>
{
    const custom = cleanedFileName(table?.fileName);
    if(custom) { return custom; }
    const base = `${edition}-wraparound`;
    return platform === "kdp" ? base : `${base}-${platform}`;
};

export const wrapFileKey = (platform: string, edition: string, table?: CoverTargetTable): string =>
{
    const custom = cleanedFileKey(table?.fileKey);
    if(custom) { return custom; }
    return platform === "kdp" ? `${edition}_wraparound` : `${platform}_${edition}_wraparound`;
};

export const wrapFileName = (platform: string, edition: string, extension: string, table?: CoverTargetTable): string =>
{
    return `${wrapFileBase(platform, edition, table)}.${extension}`;
};

export const wrapDetails = (options: {
    platform: string;
    edition: string;
    pages: number;
    trim: TrimSize;
    paper?: string;
    cover?: CoverConfig;
    config?: object;
    locale?: string;
    forcedSpineIn?: number;
}): WrapDetails =>
{
    const table = targetTable(options.cover, options.platform, options.edition);
    if(!table) { throw new Error(`No cover target for ${options.platform} ${options.edition}`); }
    const saved = savedPaperOf(options);
    const paper = paperKey(saved.length > 0 ? saved : undefined, table);
    const forced = options.forcedSpineIn ?? forcedSpineOf(options.cover);
    const spine = forced !== undefined ? forced : options.pages * perPageOf(table, paper) + table.spineExtra;
    const panelWidth = options.trim.widthIn + table.bleedX;
    const panelHeight = options.trim.heightIn + 2 * table.bleedY;
    const width = 2 * panelWidth + spine;
    return {
        platform: options.platform, edition: options.edition, paper, pages: options.pages,
        spineIn: round4(spine), widthIn: round4(width), heightIn: round4(panelHeight),
        bleedXIn: round4(table.bleedX), bleedYIn: round4(table.bleedY),
        panelWidthIn: round4(panelWidth), panelHeightIn: round4(panelHeight),
        safeIn: table.safe, spineMarginIn: table.spineMargin, wrapIn: table.wrap, hingeIn: table.hinge,
        strict: table.strict, warnings: pageWarnings(table, options.pages, paper), errors: [],
    };
};

export const pixelSize = (inches: number, dpi: number): number =>
{
    return Math.max(1, Math.ceil(inches * dpi - 1e-6));
};

export const coverDpi = (config: CoverConfig | undefined): number =>
{
    return config ? numField(config, ["dpi"], 300) : 300;
};

export interface PanelFrame
{
    panelX: number;
    panelY: number;
    panelW: number;
    panelH: number;
    contentX: number;
    contentY: number;
    contentW: number;
    contentH: number;
    scale: number;
}

export interface AnchorPoint
{
    x: number;
    y: number;
}

export const anchorPoint = (layer: object, frame: PanelFrame, defaultX: number, defaultY: number): AnchorPoint =>
{
    const panelSpace = pickField(layer, ["space"]) === "panel";
    const originX = panelSpace ? frame.panelX : frame.contentX;
    const originY = panelSpace ? frame.panelY : frame.contentY;
    const width = panelSpace ? frame.panelW : frame.contentW;
    const height = panelSpace ? frame.panelH : frame.contentH;
    const x = numField(layer, ["x"], defaultX);
    const y = numField(layer, ["y"], defaultY);
    const dx = numField(layer, ["dx"], 0);
    const dy = numField(layer, ["dy"], 0);
    return { x: originX + x * width + dx * frame.scale, y: originY + y * height + dy * frame.scale };
};

export const anchorRatio = (layer: object, defaults: AnchorPoint): AnchorPoint =>
{
    return {
        x: numField(layer, ["anchorX", "anchor_x"], defaults.x),
        y: numField(layer, ["anchorY", "anchor_y"], defaults.y),
    };
};

export const spaceBox = (layer: object, frame: PanelFrame): { x: number; y: number; w: number; h: number } =>
{
    if(pickField(layer, ["space"]) === "panel") { return { x: frame.panelX, y: frame.panelY, w: frame.panelW, h: frame.panelH }; }
    return { x: frame.contentX, y: frame.contentY, w: frame.contentW, h: frame.contentH };
};

export const dimension = (layer: object, keys: [string, string, string], spaceWidth: number, scale: number): number | undefined =>
{
    const fraction = pickField(layer, [keys[0], keys[1]]);
    if(typeof fraction === "number" && Number.isFinite(fraction)) { return fraction * spaceWidth; }
    const pixels = pickField(layer, [keys[2]]);
    if(typeof pixels === "number" && Number.isFinite(pixels)) { return pixels * scale; }
    if(typeof pixels === "string" && Number.isFinite(Number(pixels))) { return Number(pixels) * scale; }
    return undefined;
};

const BLEND_MODES: Record<string, string> = {
    "source-over": "normal", "normal": "normal", "multiply": "multiply", "screen": "screen",
    "overlay": "overlay", "darken": "darken", "lighten": "lighten", "color-dodge": "color-dodge",
    "color-burn": "color-burn", "hard-light": "hard-light", "soft-light": "soft-light",
    "difference": "difference", "exclusion": "exclusion", "hue": "hue", "saturation": "saturation",
    "color": "color", "luminosity": "luminosity",
};

export const blendModeOf = (layer: object): string | undefined =>
{
    const raw = pickField(layer, ["blendMode", "blend_mode", "composite"]);
    if(typeof raw !== "string") { return undefined; }
    const mapped = BLEND_MODES[raw];
    return mapped && mapped !== "normal" ? mapped : undefined;
};

const glowParts = (layer: object): { blur: number; color: string } =>
{
    const raw = pickField(layer, ["glow"]);
    if(typeof raw === "number") { return { blur: raw, color: "#FFFFFF" }; }
    const record = raw === undefined || raw === false || raw === true ? undefined : asRecord(raw);
    if(!record) { return { blur: 24, color: "#FFFFFF" }; }
    const colorValue = pickField(record, ["color"]);
    return {
        blur: numField(record, ["blur", "radius", "blurRadius"], 24),
        color: typeof colorValue === "string" ? colorValue : "#FFFFFF",
    };
};

export const glowFilter = (layer: object, scale: number): string | undefined =>
{
    const raw = pickField(layer, ["glow"]);
    if(raw === undefined || raw === false) { return undefined; }
    const parts = glowParts(layer);
    const base = `drop-shadow(0px 0px ${Math.round(parts.blur * scale * 100) / 100}px ${parts.color})`;
    const css = pickField(layer, ["filter"]);
    return typeof css === "string" && css.length > 0 ? `${base} ${css}` : base;
};
