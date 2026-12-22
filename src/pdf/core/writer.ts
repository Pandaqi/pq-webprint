import { concatBytes, encodeAscii, formatNumber } from "../../shared/bytes";
import { zlibCompress } from "../../shared/codec/deflate";
import { subsetTrueType } from "../../shared/font/subset";
import { buildToUnicodeCMap, trueTypeGlyphWidth } from "../../shared/font/ttf";
import { prepareEncryption } from "../features/security";
import { allocateFormGroups, formWidgetIdsByPage } from "../features/forms";
import { acroFormPart, writeFormObjects } from "../features/forms-writer";
import type { PdfDocument, PdfFontHandle, PdfImageHandle } from "./document";
import type { PdfPage } from "./page";
import type { PdfLinkAnnotation, PdfTemplateHandle } from "./types";
import {
    allocateFontIds, allocateOutlineIds, buildOutlineTree, collectResources, countDescendants, hexId, pdfDate,
    pdfNamePart, seedForEncryption, stringToken, writeOutlineNode, type FontAllocation, type WriterContext,
} from "./writer-helpers";
import { buildResourcePlan, renderOps, resourceDict, type ResourceIds } from "./writer-render";

const imageFilter = (image: PdfImageHandle): string | null =>
{
    if(image.format === "jpeg") { return "DCTDecode"; }
    if(image.format === "flate") { return "FlateDecode"; }
    return null;
};

const softMaskPrefix = (mask: NonNullable<PdfImageHandle["softMask"]>): string =>
{
    const parts = [
        `<< /Type /XObject /Subtype /Image /Width ${mask.width} /Height ${mask.height}`,
        "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
    ];
    if(mask.decodeParms) { parts.push(`/DecodeParms << ${mask.decodeParms} >>`); }
    return parts.join(" ");
};

const catalogNamesPart = (
    attachments: { attachment: { fileName: string }; specId: number }[],
    scripts: { script: { name: string }; actionId: number }[],
    writer: WriterContext,
): string | null =>
{
    const nameParts: string[] = [];
    if(attachments.length > 0)
    {
        const sorted = [...attachments].sort((a, b) => a.attachment.fileName.localeCompare(b.attachment.fileName));
        const pairs = sorted.map((entry) => `${writer.string(entry.attachment.fileName, 1)} ${entry.specId} 0 R`);
        nameParts.push(`/EmbeddedFiles << /Names [${pairs.join(" ")}] >>`);
    }
    if(scripts.length > 0)
    {
        const pairs = scripts.map((entry) => `${writer.string(entry.script.name, 1)} ${entry.actionId} 0 R`);
        nameParts.push(`/JavaScript << /Names [${pairs.join(" ")}] >>`);
    }
    if(nameParts.length === 0) { return null; }
    return `/Names << ${nameParts.join(" ")} >>`;
};

const linkTargetPart = (
    doc: PdfDocument,
    pageIds: number[],
    annotation: PdfLinkAnnotation,
    objectNumber: number,
    writer: WriterContext,
): string =>
{
    if("url" in annotation.target)
    {
        return `/A << /S /URI /URI ${writer.string(annotation.target.url, objectNumber)} >>`;
    }
    if(annotation.target.pageIndex < 0 || annotation.target.pageIndex >= doc.pages.length)
    {
        throw new Error(`Link page index out of range: ${annotation.target.pageIndex}`);
    }
    const targetPage = doc.pages[annotation.target.pageIndex];
    const top = targetPage.height - (annotation.target.y ?? 0);
    return `/Dest [${pageIds[annotation.target.pageIndex]} 0 R /XYZ 0 ${formatNumber(top)} null]`;
};

export const serializePdfDocument = (doc: PdfDocument): Uint8Array =>
{
    const used = collectResources(doc);
    const encryption = doc.options.encryption ? prepareEncryption(doc.options.encryption, seedForEncryption(doc)) : null;
    const nextId = { value: 4 };
    const imageIds = new Map<PdfImageHandle, number>();
    for(const image of used.images) { imageIds.set(image, nextId.value++); }
    const softMaskIds = new Map<PdfImageHandle, number>();
    for(const image of used.images)
    {
        if(image.softMask) { softMaskIds.set(image, nextId.value++); }
    }
    const pageIds: number[] = [];
    const contentIds: number[] = [];
    for(let i = 0; i < doc.pages.length; i++)
    {
        pageIds.push(nextId.value++);
        contentIds.push(nextId.value++);
    }
    const templateIds = new Map<PdfTemplateHandle, number>();
    for(const template of used.templates) { templateIds.set(template, nextId.value++); }
    const alphaIds = new Map<string, number>();
    for(const alpha of used.alphas) { alphaIds.set(alpha.key, nextId.value++); }
    const fontIds = allocateFontIds(used.fonts, nextId);
    const pageAnnots = new Map<PdfPage, number[]>();
    const linkIds: { page: PdfPage; annotation: PdfLinkAnnotation; id: number }[] = [];
    for(const page of doc.pages)
    {
        const ids: number[] = [];
        for(const annotation of page.links)
        {
            const id = nextId.value++;
            ids.push(id);
            linkIds.push({ page, annotation, id });
        }
        pageAnnots.set(page, ids);
    }
    const outlineRoots = buildOutlineTree(doc.outlines, doc.pages.length);
    let outlineRootId = 0;
    if(outlineRoots.length > 0)
    {
        outlineRootId = nextId.value++;
        allocateOutlineIds(outlineRoots, nextId);
    }
    const attachmentObjects = doc.attachments.map((attachment) => ({
        attachment, streamId: nextId.value++, specId: nextId.value++,
    }));
    const scriptObjects = doc.scripts.map((script) => ({ script, actionId: nextId.value++ }));
    const formGroups = allocateFormGroups(doc, nextId);
    const formFontId = formGroups.length > 0 ? nextId.value++ : 0;
    const formWidgets = formWidgetIdsByPage(formGroups);
    const encryptId = encryption ? nextId.value++ : 0;
    const totalObjects = nextId.value - 1;

    const chunks: Uint8Array[] = [];
    let byteLength = 0;
    const pushBytes = (bytes: Uint8Array): void => { chunks.push(bytes); byteLength += bytes.length; };
    const write = (text: string): void => { pushBytes(encodeAscii(text)); };
    const offsets = new Array<number>(totalObjects + 1).fill(0);
    const beginObject = (id: number): void => { offsets[id] = byteLength; write(`${id} 0 obj\n`); };
    const endObject = (): void => { write("endobj\n"); };
    const writer: WriterContext = {
        beginObject, endObject, write, pushBytes,
        string: (value, objectNumber) => stringToken(value, objectNumber, encryption),
    };
    const writeStream = (id: number, prefix: string, data: Uint8Array): void =>
    {
        const payload = encryption ? encryption.encryptObject(id, data) : data;
        beginObject(id);
        write(`${prefix} /Length ${payload.length} >>\nstream\n`);
        pushBytes(payload);
        write("\nendstream\n");
        endObject();
    };

    write("%PDF-1.4\n");
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const catalogParts = ["/Type /Catalog /Pages 2 0 R"];
    if(outlineRoots.length > 0) { catalogParts.push(`/Outlines ${outlineRootId} 0 R /PageMode /UseOutlines`); }
    const namesPart = catalogNamesPart(attachmentObjects, scriptObjects, writer);
    if(namesPart) { catalogParts.push(namesPart); }
    const autoRun = [...scriptObjects].reverse().find((entry) => entry.script.autoRun);
    if(autoRun) { catalogParts.push(`/OpenAction ${autoRun.actionId} 0 R`); }
    if(formGroups.length > 0) { catalogParts.push(acroFormPart(formGroups, formFontId, writer.string)); }

    beginObject(1);
    write(`<< ${catalogParts.join(" ")} >>\n`);
    endObject();

    beginObject(2);
    const kids = pageIds.map((id) => `${id} 0 R`).join(" ");
    write(`<< /Type /Pages /Kids [${kids}] /Count ${doc.pages.length} >>\n`);
    endObject();

    beginObject(3);
    const infoParts = [`/Producer ${writer.string(doc.metadata.producer ?? "pq-webprint", 3)}`];
    if(doc.metadata.creator) { infoParts.push(`/Creator ${writer.string(doc.metadata.creator, 3)}`); }
    if(doc.metadata.title) { infoParts.push(`/Title ${writer.string(doc.metadata.title, 3)}`); }
    if(doc.metadata.author) { infoParts.push(`/Author ${writer.string(doc.metadata.author, 3)}`); }
    if(doc.metadata.subject) { infoParts.push(`/Subject ${writer.string(doc.metadata.subject, 3)}`); }
    if(doc.metadata.keywords) { infoParts.push(`/Keywords ${writer.string(doc.metadata.keywords, 3)}`); }
    if(doc.metadata.creationDate)
    {
        const stamp = doc.metadata.creationDate.replace(/-/g, "");
        infoParts.push(`/CreationDate ${writer.string(`D:${stamp}000000Z`, 3)}`);
    }
    write(`<< ${infoParts.join(" ")} >>\n`);
    endObject();

    for(const image of used.images)
    {
        const id = imageIds.get(image) as number;
        const filter = imageFilter(image);
        const parts = [
            `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height}`,
            `/ColorSpace /${image.colorSpace} /BitsPerComponent 8`,
        ];
        if(filter) { parts.push(`/Filter /${filter}`); }
        if(filter === "FlateDecode" && image.decodeParms) { parts.push(`/DecodeParms << ${image.decodeParms} >>`); }
        if(image.softMask) { parts.push(`/SMask ${softMaskIds.get(image) as number} 0 R`); }
        writeStream(id, parts.join(" "), image.data);
        if(image.softMask)
        {
            writeStream(softMaskIds.get(image) as number, softMaskPrefix(image.softMask), image.softMask.data);
        }
    }

    const resourceIds: ResourceIds = { imageIds, templateIds, alphaIds, fontIds };
    for(let i = 0; i < doc.pages.length; i++)
    {
        const page = doc.pages[i];
        const plan = buildResourcePlan(page.ops, resourceIds);
        const content = renderOps(page, plan, page.ops);
        beginObject(pageIds[i]);
        const annotIds = [...(pageAnnots.get(page) ?? []), ...(formWidgets.get(page) ?? [])];
        const annotPart = annotIds.length > 0 ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(" ")}]` : "";
        write(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatNumber(page.width)} ${formatNumber(page.height)}]`
            + ` /Resources ${resourceDict(plan)} /Contents ${contentIds[i]} 0 R${annotPart} >>\n`);
        endObject();
        writeStream(contentIds[i], "<<", encodeAscii(content));
    }

    for(const template of used.templates)
    {
        const id = templateIds.get(template) as number;
        const plan = buildResourcePlan(template.page.ops, resourceIds);
        const content = renderOps(template.page, plan, template.page.ops);
        const prefix = `<< /Type /XObject /Subtype /Form /FormType 1 /BBox [0 0 ${formatNumber(template.width)} ${formatNumber(template.height)}]`
            + ` /Matrix [1 0 0 1 0 0] /Resources ${resourceDict(plan)}`
            + (template.group ? " /Group << /S /Transparency >>" : "");
        writeStream(id, prefix, encodeAscii(content));
    }

    for(const alpha of used.alphas)
    {
        const id = alphaIds.get(alpha.key) as number;
        beginObject(id);
        write(`<< /Type /ExtGState /CA ${formatNumber(alpha.stroke)} /ca ${formatNumber(alpha.fill)} >>\n`);
        endObject();
    }

    for(const entry of linkIds)
    {
        const annotation = entry.annotation;
        const page = entry.page;
        const y1 = page.height - annotation.y - annotation.height;
        const y2 = page.height - annotation.y;
        const rect = `[${formatNumber(annotation.x)} ${formatNumber(y1)} ${formatNumber(annotation.x + annotation.width)} ${formatNumber(y2)}]`;
        const targetPart = linkTargetPart(doc, pageIds, annotation, entry.id, writer);
        beginObject(entry.id);
        write(`<< /Type /Annot /Subtype /Link /Rect ${rect} /Border [0 0 0] ${targetPart} >>\n`);
        endObject();
    }

    if(outlineRoots.length > 0)
    {
        beginObject(outlineRootId);
        const first = outlineRoots[0];
        const last = outlineRoots[outlineRoots.length - 1];
        const totalOutlineItems = outlineRoots.reduce((total, node) => total + 1 + countDescendants(node), 0);
        write(`<< /Type /Outlines /First ${first.id} 0 R /Last ${last.id} 0 R /Count ${totalOutlineItems} >>\n`);
        endObject();
        for(const node of outlineRoots) { writeOutlineNode(node, outlineRoots, outlineRootId, pageIds, doc.pages, writer); }
    }

    for(const entry of attachmentObjects)
    {
        const attachment = entry.attachment;
        const modified = pdfDate(attachment.modified ?? attachment.created, "20200101000000Z");
        const created = attachment.created ? ` /CreationDate ${writer.string(`D:${pdfDate(attachment.created, modified)}`, entry.streamId)}` : "";
        const subtype = pdfNamePart(attachment.mimeType ?? "application/octet-stream");
        const prefix = `<< /Type /EmbeddedFile /Subtype /${subtype}`
            + ` /Params << /Size ${attachment.data.length} /ModDate ${writer.string(`D:${modified}`, entry.streamId)}${created} >> /Filter /FlateDecode`;
        writeStream(entry.streamId, prefix, zlibCompress(attachment.data));
        const specParts = [
            "/Type /Filespec",
            `/F ${writer.string(attachment.fileName, entry.specId)}`,
            `/UF ${writer.string(attachment.fileName, entry.specId)}`,
            `/EF << /F ${entry.streamId} 0 R /UF ${entry.streamId} 0 R >>`,
        ];
        if(attachment.description) { specParts.push(`/Desc ${writer.string(attachment.description, entry.specId)}`); }
        beginObject(entry.specId);
        write(`<< ${specParts.join(" ")} >>\n`);
        endObject();
    }

    for(const entry of scriptObjects)
    {
        beginObject(entry.actionId);
        write(`<< /Type /Action /S /JavaScript /JS ${writer.string(entry.script.script, entry.actionId)} >>\n`);
        endObject();
    }

    writeFonts(used.fonts, fontIds, writeStream, beginObject, write, endObject, writer);
    writeFormObjects(formGroups, formFontId, {
        beginObject, endObject, write, writeStream,
        string: (value, objectNumber) => stringToken(value, objectNumber, encryption),
        pageIds: new Map(doc.pages.map((page, index) => [page, pageIds[index]])),
    });

    if(encryption && encryptId > 0)
    {
        beginObject(encryptId);
        const lengthPart = encryption.revision >= 3 ? ` /Length ${encryption.keyLengthBytes * 8}` : "";
        write(`<< /Filter /Standard /V ${encryption.version} /R ${encryption.revision}${lengthPart}`
            + ` /O <${hexFromBytes(encryption.o)}> /U <${hexFromBytes(encryption.u)}> /P ${encryption.p} >>\n`);
        endObject();
    }

    const xrefOffset = byteLength;
    write(`xref\n0 ${totalObjects + 1}\n`);
    write("0000000000 65535 f \n");
    for(let id = 1; id <= totalObjects; id++)
    {
        write(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
    }
    const encryptPart = encryption && encryptId > 0
        ? ` /Encrypt ${encryptId} 0 R /ID [${hexId(encryption.fileId)} ${hexId(encryption.fileId)}]`
        : "";
    write(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R${encryptPart} >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    return concatBytes(chunks);
};

const hexFromBytes = (bytes: Uint8Array): string =>
{
    let out = "";
    for(const byte of bytes) { out += byte.toString(16).padStart(2, "0").toUpperCase(); }
    return out;
};

const writeFonts = (
    fonts: PdfFontHandle[],
    fontIds: Map<PdfFontHandle, FontAllocation>,
    writeStream: (id: number, prefix: string, data: Uint8Array) => void,
    beginObject: (id: number) => void,
    write: (text: string) => void,
    endObject: () => void,
    writer: WriterContext,
): void =>
{
    for(const font of fonts)
    {
        const allocation = fontIds.get(font) as FontAllocation;
        if(font.kind === "standard" || !font.trueType)
        {
            const encoding = font.baseName === "Symbol" || font.baseName === "ZapfDingbats" ? "" : " /Encoding /WinAnsiEncoding";
            beginObject(allocation.main);
            write(`<< /Type /Font /Subtype /Type1 /BaseFont /${font.baseName}${encoding} >>\n`);
            endObject();
            continue;
        }
        const ttf = font.trueType;
        const scale = 1000 / ttf.unitsPerEm;
        const fontName = font.embeddedName ?? `PQFont${font.id}`;
        const usedGlyphs = new Map(font.usedGlyphs);
        if(usedGlyphs.size === 0) { usedGlyphs.set(0, 0x20); }
        const widths = [...usedGlyphs.keys()].sort((a, b) => a - b)
            .map((gid) => `${gid} [${trueTypeGlyphWidth(ttf, gid)}]`).join(" ");
        const bbox = ttf.bbox.map((value) => Math.round(value * scale)).join(" ");
        const unicode = buildToUnicodeCMap(usedGlyphs);
        beginObject(allocation.main as number);
        write(`<< /Type /Font /Subtype /Type0 /BaseFont /${fontName} /Encoding /Identity-H /DescendantFonts [${allocation.cid} 0 R] /ToUnicode ${allocation.unicode} 0 R >>\n`);
        endObject();
        beginObject(allocation.cid as number);
        const cidId = allocation.cid as number;
        write(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${fontName} /CIDSystemInfo << /Registry ${writer.string("Adobe", cidId)} /Ordering ${writer.string("Identity", cidId)} /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${allocation.descriptor} 0 R /DW 1000 /W [${widths}] >>\n`);
        endObject();
        beginObject(allocation.descriptor as number);
        write(`<< /Type /FontDescriptor /FontName /${fontName} /Flags 32 /FontBBox [${bbox}] /ItalicAngle ${formatNumber(ttf.italicAngle)}`
            + ` /Ascent ${Math.round(ttf.ascent * scale)} /Descent ${Math.round(ttf.descent * scale)} /CapHeight ${Math.round(ttf.capHeight * scale)}`
            + ` /StemV ${ttf.stemV} /FontFile2 ${allocation.file} 0 R >>\n`);
        endObject();
        const program = subsetTrueType(ttf.data, usedGlyphs.keys());
        writeStream(allocation.file as number, `<< /Length1 ${program.length} /Filter /FlateDecode`, zlibCompress(program));
        writeStream(allocation.unicode as number, "<<", encodeAscii(unicode));
    }
};
