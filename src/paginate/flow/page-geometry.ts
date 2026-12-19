import type { MarginBoxName } from "../css/parser";
import type { ResolvedPageBox } from "../css/page-rule";

export const marginPositions = (box: ResolvedPageBox): Record<MarginBoxName, [number, number, number, number]> =>
{
    const { width: W, height: H, margins: m } = box;
    const cw = Math.max(0, W - m.left - m.right);
    const ch = Math.max(0, H - m.top - m.bottom);
    const thirdW = cw / 3;
    const thirdH = ch / 3;
    return {
        "top-left-corner": [0, 0, m.left, m.top],
        "top-left": [m.left, 0, thirdW, m.top],
        "top-center": [m.left + thirdW, 0, thirdW, m.top],
        "top-right": [m.left + 2 * thirdW, 0, thirdW, m.top],
        "top-right-corner": [m.left + cw, 0, m.right, m.top],
        "right-top": [m.left + cw, m.top, m.right, thirdH],
        "right-middle": [m.left + cw, m.top + thirdH, m.right, thirdH],
        "right-bottom": [m.left + cw, m.top + 2 * thirdH, m.right, thirdH],
        "bottom-right-corner": [m.left + cw, m.top + ch, m.right, m.bottom],
        "bottom-right": [m.left + 2 * thirdW, m.top + ch, thirdW, m.bottom],
        "bottom-center": [m.left + thirdW, m.top + ch, thirdW, m.bottom],
        "bottom-left": [m.left, m.top + ch, thirdW, m.bottom],
        "bottom-left-corner": [0, m.top + ch, m.left, m.bottom],
        "left-bottom": [0, m.top + 2 * thirdH, m.left, thirdH],
        "left-middle": [0, m.top + thirdH, m.left, thirdH],
        "left-top": [0, m.top, m.left, thirdH],
    };
};

export const pageContentHeightOf = (box: ResolvedPageBox): number =>
{
    return Math.max(0, box.height - box.margins.top - box.margins.bottom);
};
