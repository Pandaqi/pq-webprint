import { describe, expect, test } from "bun:test";
import { parseLength } from "@pandaqi/pq-webprint/paginate";
import {
    UNIT_TO_POINTS,
    concatBytes,
    encodeAscii,
    encodeUtf8,
    formatNumber,
    toPoints,
} from "@pandaqi/pq-webprint/pdf";

describe("shared layer", () =>
{
    test("CSS length parsing and PDF point conversion agree", () =>
    {
        const cssPx = parseLength("25.4mm");
        expect(cssPx).toBeCloseTo(96, 6);
        expect(toPoints(cssPx ?? 0, "px")).toBeCloseTo(toPoints(25.4, "mm"), 6);
        expect(UNIT_TO_POINTS.mm).toBeCloseTo(72 / 25.4, 8);
        expect(UNIT_TO_POINTS.in).toBe(72);
        expect(UNIT_TO_POINTS.pt).toBe(1);
        expect(UNIT_TO_POINTS.px).toBe(0.75);
    });

    test("shared byte helpers encode ASCII, UTF-8 and concatenate", () =>
    {
        expect(Array.from(encodeAscii("AB"))).toEqual([65, 66]);
        expect(Array.from(encodeUtf8("\u00e9"))).toEqual([195, 169]);
        expect(Array.from(concatBytes([encodeAscii("A"), encodeUtf8("\u00e9"), new Uint8Array()]))).toEqual([65, 195, 169]);
        expect(formatNumber(12.5)).toBe("12.5");
    });
});
