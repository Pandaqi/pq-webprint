export type LengthUnit = "pt" | "in" | "mm" | "px";

export const UNIT_TO_POINTS: Record<LengthUnit, number> =
{
    pt: 1,
    in: 72,
    mm: 72 / 25.4,
    px: 72 / 96,
};

export const toPoints = (value: number, unit: LengthUnit = "pt"): number => value * UNIT_TO_POINTS[unit];

export const UNIT_FACTORS: Record<string, number> =
{
    px: 1,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    q: 96 / 101.6,
    pt: 96 / 72,
    pc: 16,
};

export const parseLength = (value: string, relativeTo?: number): number | null =>
{
    const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-zA-Z%]*)\s*$/.exec(value);
    if(!match) { return null; }
    const amount = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if(unit === "") { return amount === 0 ? 0 : null; }
    if(unit === "%") { return relativeTo === undefined ? null : amount / 100 * relativeTo; }
    if(unit === "em" || unit === "rem") { return amount * 16; }
    const factor = UNIT_FACTORS[unit];
    if(factor === undefined) { return null; }
    return amount * factor;
};
