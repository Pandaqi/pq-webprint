import { readJpegInfo } from "../../shared/codec/jpeg-decode";
import { readPngSize } from "../../shared/codec/png-decode";
import { multiply, type Matrix } from "../parse/values";
import { lengthOf, rectPath, viewBoxMatrix } from "./shapes";
import { hrefOf } from "./paint";
import type { BuildContext, Node, SceneItem } from "./types";

const MAX_IMAGE_PIXELS = 50_000_000;

const fromBase64 = (text: string): Uint8Array =>
{
    const binary = atob(text.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for(let i = 0; i < binary.length; i++) { bytes[i] = binary.charCodeAt(i); }
    return bytes;
};

const sniff = (bytes: Uint8Array): "png" | "jpeg" | null =>
{
    if(bytes[0] === 0x89 && bytes[1] === 0x50) { return "png"; }
    if(bytes[0] === 0xff && bytes[1] === 0xd8) { return "jpeg"; }
    return null;
};

export const imageItem = (node: Node, context: BuildContext): SceneItem | null =>
{
    const href = hrefOf(node.element);
    if(href === "") { return null; }
    const data = /^data:[^;,]*;base64,(.*)$/s.exec(href)?.[1];
    if(data === undefined) { context.issues.add("external image (only data: URIs are drawn)"); return null; }
    const bytes = fromBase64(data);
    const format = sniff(bytes);
    if(!format) { context.issues.add("image format (only PNG and JPEG are drawn)"); return null; }
    const size = format === "png" ? readPngSize(bytes) : readJpegInfo(bytes);
    if(size.width * size.height > MAX_IMAGE_PIXELS) { context.issues.add("image larger than 50 megapixels"); return null; }
    const [vw, vh] = context.viewport;
    const x = lengthOf(node.element, "x", vw, 16);
    const y = lengthOf(node.element, "y", vh, 16);
    const width = lengthOf(node.element, "width", vw, 16, size.width);
    const height = lengthOf(node.element, "height", vh, 16, size.height);
    if(width <= 0 || height <= 0) { return null; }
    const preserve = node.element.attrs.get("preserveAspectRatio");
    const fit = viewBoxMatrix(`0 0 ${size.width} ${size.height}`, preserve, width, height) as Matrix;
    const matrix = multiply(node.matrix, multiply([1, 0, 0, 1, x, y], multiply(fit, [size.width, 0, 0, size.height, 0, 0])));
    const item: SceneItem = { kind: "image", bytes, format, width: size.width, height: size.height, matrix };
    if(!preserve?.includes("slice")) { return item; }
    const clip = [{ path: rectPath(x, y, width, height), matrix: node.matrix, rule: "nonzero" as const }];
    return { kind: "group", opacity: 1, clips: [clip], mask: null, items: [item] };
};
