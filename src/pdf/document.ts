import { concatBytes, encodeAscii, formatNumber, pdfTextString } from "./bytes";
import { toPoints, type LengthUnit } from "../shared/units";
import type { EncodedImage, EncodedImageFormat } from "./encode";

export type PdfUnit = LengthUnit;
export { UNIT_TO_POINTS, toPoints } from "../shared/units";

export interface PdfMetadata
{
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string;
    creator?: string;
    producer?: string;
}

export interface PdfImageInput extends EncodedImage
{
    key?: string;
    colorSpace?: "DeviceRGB" | "DeviceGray";
}

export interface PdfImageHandle
{
    readonly id: number;
    readonly width: number;
    readonly height: number;
    readonly key?: string;
    readonly format: EncodedImageFormat;
    readonly data: Uint8Array;
    readonly decodeParms?: string;
    readonly colorSpace: "DeviceRGB" | "DeviceGray";
}

export interface PdfPageOptions
{
    width: number;
    height: number;
    unit?: PdfUnit;
}

export interface PdfImagePlacement
{
    x?: number;
    y?: number;
    width?: number;
    height?: number;
}

const imageFilter = (format: EncodedImageFormat): string | null =>
{
    if(format === "jpeg") { return "DCTDecode"; }
    if(format === "flate") { return "FlateDecode"; }
    return null;
};

interface PagePlacement
{
    image: PdfImageHandle;
    x: number;
    y: number;
    width: number;
    height: number;
}

export class PdfPage
{
    readonly width: number;
    readonly height: number;
    readonly placements: PagePlacement[] = [];

    constructor(width: number, height: number)
    {
        this.width = width;
        this.height = height;
    }

    drawImage(image: PdfImageHandle, placement: PdfImagePlacement = {}): this
    {
        this.placements.push({
            image,
            x: placement.x ?? 0,
            y: placement.y ?? 0,
            width: placement.width ?? this.width,
            height: placement.height ?? this.height,
        });
        return this;
    }
}

export class PdfDocument
{
    readonly metadata: PdfMetadata;
    readonly pages: PdfPage[] = [];

    private readonly images: PdfImageHandle[] = [];
    private readonly imagesByKey = new Map<string, PdfImageHandle>();
    private nextImageID = 1;

    constructor(metadata: PdfMetadata = {})
    {
        this.metadata = metadata;
    }

    get pageCount(): number { return this.pages.length; }

    addPage(options: PdfPageOptions): PdfPage
    {
        const width = toPoints(options.width, options.unit ?? "pt");
        const height = toPoints(options.height, options.unit ?? "pt");
        if(!(width > 0) || !(height > 0))
        {
            throw new Error(`Invalid PDF page size: ${options.width} x ${options.height}`);
        }
        const page = new PdfPage(width, height);
        this.pages.push(page);
        return page;
    }

    addImage(input: PdfImageInput): PdfImageHandle
    {
        const existing = input.key ? this.imagesByKey.get(input.key) : undefined;
        if(existing) { return existing; }
        if(!(input.width > 0) || !(input.height > 0))
        {
            throw new Error(`Invalid PDF image size: ${input.width} x ${input.height}`);
        }
        const handle: PdfImageHandle = {
            id: this.nextImageID++,
            width: Math.round(input.width),
            height: Math.round(input.height),
            key: input.key,
            format: input.format,
            data: input.data,
            decodeParms: input.decodeParms,
            colorSpace: input.colorSpace ?? "DeviceRGB",
        };
        this.images.push(handle);
        if(input.key) { this.imagesByKey.set(input.key, handle); }
        return handle;
    }

    addImagePage(image: PdfImageInput, page: { width: number; height: number; unit?: PdfUnit }): PdfPage
    {
        const handle = this.addImage(image);
        const created = this.addPage(page);
        created.drawImage(handle);
        return created;
    }

    toBlob(): Blob
    {
        return new Blob([this.toBytes() as BlobPart], { type: "application/pdf" });
    }

    toBytes(): Uint8Array
    {
        const pages = this.pages;

        const usedImages: PdfImageHandle[] = [];
        const usedImageSet = new Set<PdfImageHandle>();
        for(const page of pages)
        {
            for(const placement of page.placements)
            {
                if(usedImageSet.has(placement.image)) { continue; }
                usedImageSet.add(placement.image);
                usedImages.push(placement.image);
            }
        }

        const imageObjectIDs = new Map<PdfImageHandle, number>();
        let nextObjectID = 4;
        for(const image of usedImages) { imageObjectIDs.set(image, nextObjectID++); }

        const pageObjectIDs: number[] = [];
        const contentObjectIDs: number[] = [];
        for(let i = 0; i < pages.length; i++)
        {
            pageObjectIDs.push(nextObjectID++);
            contentObjectIDs.push(nextObjectID++);
        }
        const totalObjects = nextObjectID - 1;

        const chunks: Uint8Array[] = [];
        let byteLength = 0;
        const pushBytes = (bytes: Uint8Array): void => { chunks.push(bytes); byteLength += bytes.length; };
        const write = (text: string): void => { pushBytes(encodeAscii(text)); };
        const offsets = new Array<number>(totalObjects + 1).fill(0);
        const beginObject = (id: number): void => { offsets[id] = byteLength; write(`${id} 0 obj\n`); };
        const endObject = (): void => { write("endobj\n"); };

        write("%PDF-1.4\n");
        pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); 

        beginObject(1);
        write("<< /Type /Catalog /Pages 2 0 R >>\n");
        endObject();

        beginObject(2);
        const kids = pageObjectIDs.map((id) => `${id} 0 R`).join(" ");
        write(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`);
        endObject();

        beginObject(3);
        const infoParts: string[] = [];
        const meta = this.metadata;
        infoParts.push(`/Producer ${pdfTextString(meta.producer ?? "pq-webprint")}`);
        if(meta.creator) { infoParts.push(`/Creator ${pdfTextString(meta.creator)}`); }
        if(meta.title) { infoParts.push(`/Title ${pdfTextString(meta.title)}`); }
        if(meta.author) { infoParts.push(`/Author ${pdfTextString(meta.author)}`); }
        if(meta.subject) { infoParts.push(`/Subject ${pdfTextString(meta.subject)}`); }
        if(meta.keywords) { infoParts.push(`/Keywords ${pdfTextString(meta.keywords)}`); }
        write(`<< ${infoParts.join(" ")} >>\n`);
        endObject();

        for(const image of usedImages)
        {
            const id = imageObjectIDs.get(image) as number;
            beginObject(id);
            const filter = imageFilter(image.format);
            let dict = `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height}`
                + ` /ColorSpace /${image.colorSpace} /BitsPerComponent 8`;
            if(filter) { dict += ` /Filter /${filter}`; }
            if(filter === "FlateDecode" && image.decodeParms) { dict += ` /DecodeParms << ${image.decodeParms} >>`; }
            dict += ` /Length ${image.data.length} >>\n`;
            write(dict);
            write("stream\n");
            pushBytes(image.data);
            write("\nendstream\n");
            endObject();
        }

        for(let i = 0; i < pages.length; i++)
        {
            const page = pages[i];
            const pageID = pageObjectIDs[i];
            const contentID = contentObjectIDs[i];

            const resourceNames = new Map<PdfImageHandle, string>();
            let resourceDict = "<< >>";
            const operators: string[] = [];
            for(const placement of page.placements)
            {
                let name = resourceNames.get(placement.image);
                if(!name)
                {
                    name = `Im${resourceNames.size}`;
                    resourceNames.set(placement.image, name);
                }
                const pdfY = page.height - placement.y - placement.height;
                operators.push(`q ${formatNumber(placement.width)} 0 0 ${formatNumber(placement.height)}`
                    + ` ${formatNumber(placement.x)} ${formatNumber(pdfY)} cm /${name} Do Q`);
            }
            if(resourceNames.size > 0)
            {
                const entries: string[] = [];
                for(const [image, name] of resourceNames)
                {
                    entries.push(`/${name} ${imageObjectIDs.get(image) as number} 0 R`);
                }
                resourceDict = `<< /XObject << ${entries.join(" ")} >> >>`;
            }
            const content = operators.length > 0 ? `${operators.join("\n")}\n` : "";

            beginObject(pageID);
            write(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatNumber(page.width)} ${formatNumber(page.height)}]`
                + ` /Resources ${resourceDict} /Contents ${contentID} 0 R >>\n`);
            endObject();

            beginObject(contentID);
            write(`<< /Length ${content.length} >>\nstream\n${content}endstream\n`);
            endObject();
        }

        const xrefOffset = byteLength;
        write(`xref\n0 ${totalObjects + 1}\n`);
        write("0000000000 65535 f \n");
        for(let id = 1; id <= totalObjects; id++)
        {
            write(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
        }
        write(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

        return concatBytes(chunks);
    }
}
