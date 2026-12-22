import type { PaperOrientation } from "../../shared/paper";
import type { LengthUnit } from "../../shared/units";
import type { EncodedImage, EncodedImageFormat } from "../encode";
import type { PdfTextOp } from "../draw/text";
import type { PdfEncryptionOptions } from "../features/security";
import type { PdfPage } from "./page";

export type PdfUnit = LengthUnit;

export interface PdfMetadata
{
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string;
    creator?: string;
    producer?: string;
    creationDate?: string;
}

export interface PdfImageSoftMask
{
    width: number;
    height: number;
    data: Uint8Array;
    format: EncodedImageFormat;
    decodeParms?: string;
}

export interface PdfImageInput extends EncodedImage
{
    key?: string;
    colorSpace?: "DeviceRGB" | "DeviceGray";
    softMask?: PdfImageSoftMask;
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
    readonly softMask?: PdfImageSoftMask;
}

export interface PdfPageOptions
{
    width?: number;
    height?: number;
    unit?: PdfUnit;
    preset?: string;
    orientation?: PaperOrientation;
}

export interface PdfImagePlacement
{
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fit?: "fill" | "contain" | "cover";
    opacity?: number;
}

export interface PdfLinkPageTarget
{
    pageIndex: number;
    y?: number;
}

export interface PdfLinkUrlTarget
{
    url: string;
}

export type PdfLinkTarget = PdfLinkPageTarget | PdfLinkUrlTarget;

export interface PdfLinkAnnotation
{
    x: number;
    y: number;
    width: number;
    height: number;
    target: PdfLinkTarget;
}

export interface PdfOutlineEntry
{
    title: string;
    pageIndex: number;
    y?: number;
    level?: number;
}

export interface PdfTemplateHandle
{
    readonly width: number;
    readonly height: number;
    readonly page: PdfPage;
    readonly group?: boolean;
}

export interface PdfAttachment
{
    fileName: string;
    data: Uint8Array;
    description?: string;
    mimeType?: string;
    created?: string;
    modified?: string;
}

export interface PdfJavaScript
{
    name: string;
    script: string;
    autoRun?: boolean;
}

export interface PdfDocumentOptions
{
    encryption?: PdfEncryptionOptions;
}

export type PdfContentOp =
    | { type: "raw"; content: string }
    | { type: "shading"; dict: string }
    | { type: "alpha"; fill: number; stroke: number }
    | { type: "image"; image: PdfImageHandle; x: number; y: number; width: number; height: number; clipX?: number; clipY?: number; clipWidth?: number; clipHeight?: number; opacity?: number }
    | { type: "template"; template: PdfTemplateHandle; x: number; y: number; width: number; height: number; clipX?: number; clipY?: number; clipWidth?: number; clipHeight?: number; opacity?: number }
    | PdfTextOp;
