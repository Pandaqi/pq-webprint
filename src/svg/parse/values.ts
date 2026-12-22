export type Matrix = [number, number, number, number, number, number];
export type Rgb = [number, number, number];

export interface Color
{
    rgb: Rgb;
    alpha: number;
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export const multiply = (m: Matrix, n: Matrix): Matrix => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

export const invert = (m: Matrix): Matrix | null =>
{
    const det = m[0] * m[3] - m[1] * m[2];
    if(!Number.isFinite(det) || Math.abs(det) < 1e-12) { return null; }
    return [
        m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
        (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det,
    ];
};

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaling = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];

export const numbersIn = (text: string): number[] =>
{
    return (text.match(/[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
};

const transformStep = (name: string, v: number[]): Matrix =>
{
    const angle = (v[0] ?? 0) * Math.PI / 180;
    if(name === "matrix" && v.length === 6) { return [v[0], v[1], v[2], v[3], v[4], v[5]]; }
    if(name === "translate") { return translate(v[0] ?? 0, v[1] ?? 0); }
    if(name === "scale") { return scaling(v[0] ?? 1, v[1] ?? v[0] ?? 1); }
    if(name === "skewX") { return [1, 0, Math.tan(angle), 1, 0, 0]; }
    if(name === "skewY") { return [1, Math.tan(angle), 0, 1, 0, 0]; }
    if(name !== "rotate") { return IDENTITY; }
    const turn: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
    return multiply(translate(v[1] ?? 0, v[2] ?? 0), multiply(turn, translate(-(v[1] ?? 0), -(v[2] ?? 0))));
};

export const parseTransform = (text: string | undefined): Matrix =>
{
    let result = IDENTITY;
    for(const [, name, body] of (text ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g))
    {
        result = multiply(result, transformStep(name, numbersIn(body)));
    }
    return result;
};

const UNITS: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, q: 96 / 101.6 };

export const parseLength = (text: string | undefined, percentOf: number, fontSize: number, fallback: number): number =>
{
    const match = /^\s*([+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|in|mm|cm|q|em|ex|rem|%)?\s*$/i.exec(text ?? "");
    if(!match) { return fallback; }
    const value = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    if(unit === "%") { return value / 100 * percentOf; }
    if(unit === "em") { return value * fontSize; }
    if(unit === "ex") { return value * fontSize / 2; }
    if(unit === "rem") { return value * 16; }
    return value * UNITS[unit];
};

const NAMED = "aliceblue:f0f8ff,antiquewhite:faebd7,aqua:0ff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000,blanchedalmond:ffebcd,blue:00f,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:0ff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:f0f,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:789,lightslategrey:789,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:0f0,limegreen:32cd32,linen:faf0e6,magenta:f0f,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:639,red:f00,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:fff,whitesmoke:f5f5f5,yellow:ff0,yellowgreen:9acd32";

const namedColors = new Map(NAMED.split(",").map((entry) => entry.split(":") as [string, string]));

const fromHex = (hex: string): Color | null =>
{
    const wide = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    if(!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(wide)) { return null; }
    const part = (i: number): number => parseInt(wide.slice(i, i + 2), 16);
    return { rgb: [part(0), part(2), part(4)], alpha: wide.length === 8 ? part(6) / 255 : 1 };
};

const channel = (text: string, scale: number): number =>
{
    const value = parseFloat(text);
    return Math.max(0, Math.min(scale, text.trim().endsWith("%") ? value / 100 * scale : value));
};

const fromHsl = (h: number, s: number, l: number): Rgb =>
{
    const f = (n: number): number =>
    {
        const k = (n + h / 30) % 12;
        return (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
    };
    return [f(0), f(8), f(4)];
};

export const parseColor = (text: string): Color | null =>
{
    const value = text.trim().toLowerCase();
    if(value === "transparent") { return { rgb: [0, 0, 0], alpha: 0 }; }
    if(value.startsWith("#")) { return fromHex(value.slice(1)); }
    const named = namedColors.get(value);
    if(named) { return fromHex(named); }
    const call = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(value);
    if(!call) { return null; }
    const parts = call[2].split(/[\s,/]+/).filter(Boolean);
    if(parts.length < 3) { return null; }
    const alpha = parts[3] === undefined ? 1 : channel(parts[3], 1);
    if(call[1] === "rgb") { return { rgb: [channel(parts[0], 255), channel(parts[1], 255), channel(parts[2], 255)], alpha }; }
    const hue = ((parseFloat(parts[0]) % 360) + 360) % 360;
    return { rgb: fromHsl(hue, channel(parts[1], 1), channel(parts[2], 1)), alpha };
};
