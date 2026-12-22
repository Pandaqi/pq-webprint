import { readJpegInfo } from "../../shared/codec/jpeg-decode";
import type { PdfImageHandle } from "../core/types";
import { Flow, pointsOfSize } from "./flow";
import { drawTable } from "./table";
import type { LayoutBlock, LayoutDocument, LayoutResult } from "./types";

export type * from "./types";

const HEADING_SIZES = { 1: 18, 2: 13, 3: 11 };
const TONE_GRAY = { normal: 0, muted: 90, note: 110 };

type ImageBlock = Extract<LayoutBlock, { type: "image" }>;

const embed = (flow: Flow, block: ImageBlock): PdfImageHandle =>
{
    const { mimeType, bytes } = block.image;
    if(mimeType === "image/png") { return flow.document.addPng(bytes); }
    const info = readJpegInfo(bytes);
    if(info.components === 4) { throw new Error("CMYK JPEG pictures are not supported"); }
    return flow.document.addImage({
        width: info.width, height: info.height, format: "jpeg", data: bytes,
        colorSpace: info.components === 1 ? "DeviceGray" : "DeviceRGB",
    });
};

const drawImageBlock = (flow: Flow, block: ImageBlock): void =>
{
    const image = embed(flow, block);
    if(block.fit === "page")
    {
        flow.freshPage();
        flow.page.drawImage(image, { fit: "contain" });
        flow.used = true;
        flow.y = flow.page.height;
        return;
    }
    const natural = flow.width * image.height / image.width;
    const tallest = flow.bottom - flow.margin;
    const height = Math.min(natural, tallest);
    flow.need(height);
    const width = height * image.width / image.height;
    flow.page.drawImage(image, { x: flow.margin, y: flow.y, width, height });
    flow.used = true;
    flow.y += height + 8;
};

const drawEntries = (flow: Flow, entries: readonly { label: string; value: string }[]): void =>
{
    const style = { size: 9.5 };
    const widest = Math.max(0, ...entries.map((entry) => flow.measure(entry.label, style)));
    const column = Math.min(flow.width * 0.4, widest + 12);
    for(const entry of entries)
    {
        const lines = flow.wrap(entry.value, style, flow.width - column);
        flow.need(lines.length * 13);
        flow.line(entry.label, flow.margin, flow.y, { size: 9.5, color: [90, 90, 90] });
        for(const line of lines)
        {
            flow.line(line, flow.margin + column, flow.y, style);
            flow.y += 13;
        }
    }
    flow.y += 8;
};

const drawBlock = (flow: Flow, block: LayoutBlock): void =>
{
    if(block.type === "heading")
    {
        const size = HEADING_SIZES[block.level];
        flow.need(size * 3);
        flow.text(block.text, { size, bold: true, color: flow.accent }, size / 2);
        return;
    }
    if(block.type === "paragraph")
    {
        const tone = block.tone ?? "normal";
        const gray = TONE_GRAY[tone];
        flow.text(block.text, { size: tone === "note" ? 8.5 : 10, bold: block.bold, color: [gray, gray, gray] }, 6);
        return;
    }
    if(block.type === "table") { drawTable(flow, block); return; }
    if(block.type === "key-value") { drawEntries(flow, block.entries); return; }
    if(block.type === "image") { drawImageBlock(flow, block); return; }
    if(block.rule) { flow.rule(flow.y + 4, 170); }
    flow.y += 10;
};

export const renderDocument = (spec: LayoutDocument): LayoutResult =>
{
    if(spec.pages.length === 0) { throw new Error("A document needs at least one page"); }
    const flow = new Flow(spec);
    spec.pages.forEach((page, index) =>
    {
        const size = page.size ? pointsOfSize(page.size) : pointsOfSize(spec.pageSize);
        if(index > 0 || page.size) { flow.startPage(size); }
        for(const block of page.blocks) { drawBlock(flow, block); }
        flow.used = true;
    });
    flow.footers(spec.footer);
    return { bytes: flow.document.toBytes(), pageCount: flow.document.pageCount, missingCharacters: [...flow.missing] };
};
