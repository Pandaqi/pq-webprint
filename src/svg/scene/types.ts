import type { CssRule } from "../parse/css";
import type { Segment } from "../parse/path-data";
import type { Matrix, Rgb } from "../parse/values";
import type { XmlElement } from "../parse/xml";
import type { OutlineFont } from "../../shared/font/outline-font";

export interface Stop
{
    offset: number;
    rgb: Rgb;
    alpha: number;
}

export interface SolidPaint
{
    kind: "solid";
    rgb: Rgb;
    alpha: number;
}

export interface GradientPaint
{
    kind: "gradient";
    radial: boolean;
    coords: number[];
    matrix: Matrix;
    spread: string;
    stops: Stop[];
    alpha: number;
}

export type Paint = SolidPaint | GradientPaint;

export interface Stroke
{
    paint: Paint;
    width: number;
    cap: "butt" | "round" | "square";
    join: "miter" | "round" | "bevel";
    miter: number;
    dash: number[];
    dashOffset: number;
}

export type FillRule = "nonzero" | "evenodd";

export interface ShapeItem
{
    kind: "shape";
    path: Segment[];
    matrix: Matrix;
    fill: Paint | null;
    rule: FillRule;
    stroke: Stroke | null;
    strokeFirst: boolean;
}

export interface ImageItem
{
    kind: "image";
    bytes: Uint8Array;
    format: "png" | "jpeg";
    width: number;
    height: number;
    matrix: Matrix;
}

export interface ClipPart
{
    path: Segment[];
    matrix: Matrix;
    rule: FillRule;
}

export interface GroupItem
{
    kind: "group";
    opacity: number;
    clips: ClipPart[][];
    mask: SceneItem[] | null;
    items: SceneItem[];
}

export type SceneItem = ShapeItem | ImageItem | GroupItem;

export interface Scene
{
    width: number;
    height: number;
    items: SceneItem[];
    issues: string[];
}

export interface SvgOptions
{
    fonts?: Uint8Array[];
}

export type Style = Map<string, string>;

export interface BuildContext
{
    ids: Map<string, XmlElement>;
    rules: CssRule[];
    fonts: OutlineFont[];
    issues: Set<string>;
    viewport: [number, number];
    uses: number;
}

export interface Node
{
    element: XmlElement;
    style: Style;
    matrix: Matrix;
}
