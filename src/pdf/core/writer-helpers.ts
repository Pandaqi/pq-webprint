import { encodeAscii, encodeUtf8, formatNumber } from "../../shared/bytes";
import { pdfTextString } from "../bytes";
import { hexFromBytes } from "../draw/standard-fonts";
import type { PreparedEncryption } from "../features/security";
import type { PdfDocument, PdfFontHandle, PdfImageHandle, PdfOutlineEntry, PdfPage, PdfTemplateHandle } from "./document";

export interface AlphaState
{
    key: string;
    fill: number;
    stroke: number;
}

export interface OutlineNode
{
    entry: PdfOutlineEntry;
    children: OutlineNode[];
    parent: OutlineNode | null;
    id: number;
}

export interface UsedResources
{
    images: PdfImageHandle[];
    fonts: PdfFontHandle[];
    alphas: AlphaState[];
    templates: PdfTemplateHandle[];
}

export interface FontAllocation
{
    main: number;
    cid?: number;
    descriptor?: number;
    file?: number;
    unicode?: number;
}

export interface WriterContext
{
    beginObject(id: number): void;
    endObject(): void;
    write(text: string): void;
    pushBytes(bytes: Uint8Array): void;
    string(value: string, objectNumber: number): string;
}

export const alphaKey = (fill: number, stroke: number): string =>
{
    return `${formatNumber(fill)}|${formatNumber(stroke)}`;
};

export const collectResources = (doc: PdfDocument): UsedResources =>
{
    const images: PdfImageHandle[] = [];
    const fonts: PdfFontHandle[] = [];
    const alphas: AlphaState[] = [];
    const templates: PdfTemplateHandle[] = [];
    const imageSet = new Set<PdfImageHandle>();
    const fontSet = new Set<PdfFontHandle>();
    const alphaSet = new Set<string>();
    const templateSet = new Set<PdfTemplateHandle>();
    const scanned = new Set<PdfPage>();

    const addImage = (image: PdfImageHandle): void =>
    {
        if(imageSet.has(image)) { return; }
        imageSet.add(image);
        images.push(image);
    };
    const addFont = (font: PdfFontHandle): void =>
    {
        if(fontSet.has(font)) { return; }
        fontSet.add(font);
        fonts.push(font);
    };
    const addAlpha = (fill: number, stroke: number): void =>
    {
        const key = alphaKey(fill, stroke);
        if(alphaSet.has(key)) { return; }
        alphaSet.add(key);
        alphas.push({ key, fill, stroke });
    };
    const addOpacity = (value: number | undefined): void =>
    {
        if(value === undefined) { return; }
        addAlpha(value, value);
    };
    const scanPage = (page: PdfPage): void =>
    {
        if(scanned.has(page)) { return; }
        scanned.add(page);
        for(const op of page.ops)
        {
            if(op.type === "raw" || op.type === "shading") { continue; }
            if(op.type === "alpha") { addAlpha(op.fill, op.stroke); continue; }
            if(op.type === "text") { addFont(op.font); continue; }
            if(op.type === "image")
            {
                addImage(op.image);
                addOpacity(op.opacity);
                continue;
            }
            if(op.type === "template")
            {
                addTemplatePage(op.template);
                addOpacity(op.opacity);
            }
        }
    };
    const addTemplatePage = (template: PdfTemplateHandle): void =>
    {
        if(templateSet.has(template)) { return; }
        templateSet.add(template);
        templates.push(template);
        scanPage(template.page);
    };
    for(const page of doc.pages) { scanPage(page); }
    return { images, fonts, alphas, templates };
};

export const buildOutlineTree = (entries: PdfOutlineEntry[], pageCount: number): OutlineNode[] =>
{
    const roots: OutlineNode[] = [];
    const stack: OutlineNode[] = [];
    for(const entry of entries)
    {
        if(entry.pageIndex >= pageCount) { throw new Error(`Outline page index out of range: ${entry.pageIndex}`); }
        const node: OutlineNode = { entry, children: [], parent: null, id: 0 };
        while(stack.length > 0 && (stack[stack.length - 1].entry.level ?? 0) >= (entry.level ?? 0)) { stack.pop(); }
        const parent = stack[stack.length - 1] ?? null;
        if(parent)
        {
            parent.children.push(node);
            node.parent = parent;
        }
        else { roots.push(node); }
        stack.push(node);
    }
    return roots;
};

export const countDescendants = (node: OutlineNode): number =>
{
    let count = 0;
    for(const child of node.children) { count += 1 + countDescendants(child); }
    return count;
};

export const allocateOutlineIds = (nodes: OutlineNode[], nextId: { value: number }): void =>
{
    for(const node of nodes)
    {
        node.id = nextId.value++;
        allocateOutlineIds(node.children, nextId);
    }
};

export const allocateFontIds = (fonts: PdfFontHandle[], nextId: { value: number }): Map<PdfFontHandle, FontAllocation> =>
{
    const allocations = new Map<PdfFontHandle, FontAllocation>();
    for(const font of fonts)
    {
        if(font.kind === "standard")
        {
            allocations.set(font, { main: nextId.value++ });
            continue;
        }
        allocations.set(font, {
            main: nextId.value++,
            cid: nextId.value++,
            descriptor: nextId.value++,
            file: nextId.value++,
            unicode: nextId.value++,
        });
    }
    return allocations;
};

const encodePdfStringBytes = (value: string): Uint8Array =>
{
    let ascii = true;
    for(let i = 0; i < value.length; i++)
    {
        const code = value.charCodeAt(i);
        if(code < 32 || code > 126) { ascii = false; break; }
    }
    if(ascii) { return encodeAscii(value); }
    const out = new Uint8Array(2 + value.length * 2);
    out[0] = 0xfe;
    out[1] = 0xff;
    for(let i = 0; i < value.length; i++)
    {
        const code = value.charCodeAt(i);
        out[2 + i * 2] = (code >> 8) & 0xff;
        out[3 + i * 2] = code & 0xff;
    }
    return out;
};

export const stringToken = (value: string, objectNumber: number, encryption: PreparedEncryption | null): string =>
{
    if(!encryption) { return pdfTextString(value); }
    const encrypted = encryption.encryptObject(objectNumber, encodePdfStringBytes(value));
    return `<${hexFromBytes(encrypted).toUpperCase()}>`;
};

export const hexId = (bytes: Uint8Array): string => `<${hexFromBytes(bytes).toUpperCase()}>`;

export const pdfDate = (value: string | undefined, fallback: string): string =>
{
    if(!value) { return fallback; }
    if(value.startsWith("D:")) { return value.slice(2); }
    return value.replace(/[^0-9Z+\-:]/g, "");
};

export const pdfNamePart = (value: string): string =>
{
    let out = "";
    for(const char of value)
    {
        if(/[A-Za-z0-9._-]/.test(char)) { out += char; continue; }
        out += `#${char.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`;
    }
    return out || "application#2Foctet-stream";
};

export const writeOutlineNode = (
    node: OutlineNode,
    siblings: OutlineNode[],
    parentId: number,
    pageIds: number[],
    pages: PdfPage[],
    writer: WriterContext,
): void =>
{
    const index = siblings.indexOf(node);
    const prev = index > 0 ? siblings[index - 1] : null;
    const next = index < siblings.length - 1 ? siblings[index + 1] : null;
    const firstChild = node.children[0] ?? null;
    const lastChild = node.children[node.children.length - 1] ?? null;
    const parts = [
        `/Title ${writer.string(node.entry.title, node.id)}`,
        `/Parent ${parentId} 0 R`,
    ];
    if(prev) { parts.push(`/Prev ${prev.id} 0 R`); }
    if(next) { parts.push(`/Next ${next.id} 0 R`); }
    if(firstChild) { parts.push(`/First ${firstChild.id} 0 R`); }
    if(lastChild) { parts.push(`/Last ${lastChild.id} 0 R`); }
    if(node.children.length > 0) { parts.push(`/Count ${countDescendants(node)}`); }
    const targetIndex = Math.max(0, Math.min(pages.length - 1, node.entry.pageIndex));
    const target = pages[targetIndex];
    const top = target.height - (node.entry.y ?? 0);
    parts.push(`/Dest [${pageIds[targetIndex]} 0 R /XYZ 0 ${formatNumber(top)} null]`);
    writer.beginObject(node.id);
    writer.write(`<< ${parts.join(" ")} >>\n`);
    writer.endObject();
    for(const child of node.children) { writeOutlineNode(child, node.children, node.id, pageIds, pages, writer); }
};

export const seedForEncryption = (doc: PdfDocument): Uint8Array =>
{
    const text = `${doc.metadata.title ?? ""}|${doc.metadata.author ?? ""}|${doc.pages.length}|${doc.pages[0]?.width ?? 0}x${doc.pages[0]?.height ?? 0}`;
    return encodeUtf8(text);
};
