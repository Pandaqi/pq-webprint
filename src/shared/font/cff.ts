import type { OutlineSink } from "./types";

const MAX_CALL_DEPTH = 10;

interface CffIndex
{
    items: Uint8Array[];
    end: number;
}

export interface CffFont
{
    charStrings: Uint8Array[];
    globalSubrs: Uint8Array[];
    localSubrsFor(glyph: number): Uint8Array[];
}

const readIndex = (bytes: Uint8Array, start: number): CffIndex =>
{
    const count = (bytes[start] << 8) | bytes[start + 1];
    if(count === 0) { return { items: [], end: start + 2 }; }
    const size = bytes[start + 2];
    const offsetAt = (i: number): number =>
    {
        let value = 0;
        for(let k = 0; k < size; k++) { value = value * 256 + bytes[start + 3 + i * size + k]; }
        return value;
    };
    const base = start + 2 + (count + 1) * size;
    const items: Uint8Array[] = [];
    for(let i = 0; i < count; i++) { items.push(bytes.subarray(base + offsetAt(i), base + offsetAt(i + 1))); }
    return { items, end: base + offsetAt(count) };
};

const readNumber = (bytes: Uint8Array, at: number): { value: number; next: number } =>
{
    const b = bytes[at];
    if(b >= 32 && b <= 246) { return { value: b - 139, next: at + 1 }; }
    if(b >= 247 && b <= 250) { return { value: (b - 247) * 256 + bytes[at + 1] + 108, next: at + 2 }; }
    if(b >= 251 && b <= 254) { return { value: -(b - 251) * 256 - bytes[at + 1] - 108, next: at + 2 }; }
    if(b === 28) { return { value: ((bytes[at + 1] << 24) | (bytes[at + 2] << 16)) >> 16, next: at + 3 }; }
    return { value: (bytes[at + 1] << 24) | (bytes[at + 2] << 16) | (bytes[at + 3] << 8) | bytes[at + 4], next: at + 5 };
};

const skipReal = (bytes: Uint8Array, at: number): number =>
{
    let i = at + 1;
    while(i < bytes.length && (bytes[i] & 0x0f) !== 0x0f && (bytes[i] >> 4) !== 0x0f) { i++; }
    return i + 1;
};

const readDict = (bytes: Uint8Array): Map<number, number[]> =>
{
    const entries = new Map<number, number[]>();
    let operands: number[] = [];
    let i = 0;
    while(i < bytes.length)
    {
        const b = bytes[i];
        if(b === 30)
        {
            operands.push(0);
            i = skipReal(bytes, i);
            continue;
        }
        if(b > 21)
        {
            const number = readNumber(bytes, i);
            operands.push(number.value);
            i = number.next;
            continue;
        }
        const key = b === 12 ? 1200 + bytes[i + 1] : b;
        entries.set(key, operands);
        operands = [];
        i += b === 12 ? 2 : 1;
    }
    return entries;
};

const localSubrs = (bytes: Uint8Array, dict: Map<number, number[]>): Uint8Array[] =>
{
    const [size, offset] = dict.get(18) ?? [];
    if(size === undefined || offset === undefined) { return []; }
    const priv = readDict(bytes.subarray(offset, offset + size));
    const at = priv.get(19)?.[0];
    return at === undefined ? [] : readIndex(bytes, offset + at).items;
};

const fontDictSelect = (bytes: Uint8Array, start: number, count: number): number[] =>
{
    const format = bytes[start];
    if(format === 0) { return Array.from(bytes.subarray(start + 1, start + 1 + count)); }
    const ranges = (bytes[start + 1] << 8) | bytes[start + 2];
    const out: number[] = [];
    for(let r = 0; r < ranges; r++)
    {
        const at = start + 3 + r * 3;
        const fd = bytes[at + 2];
        const next = (bytes[at + 3] << 8) | bytes[at + 4];
        while(out.length < next && out.length < count) { out.push(fd); }
    }
    return out;
};

export const parseCff = (bytes: Uint8Array): CffFont =>
{
    const names = readIndex(bytes, bytes[2]);
    const tops = readIndex(bytes, names.end);
    const strings = readIndex(bytes, tops.end);
    const globals = readIndex(bytes, strings.end);
    const top = readDict(tops.items[0]);
    const charStringsAt = top.get(17)?.[0];
    if(charStringsAt === undefined) { throw new Error("Invalid CFF font: no glyphs"); }
    const charStrings = readIndex(bytes, charStringsAt).items;
    const arrayAt = top.get(1236)?.[0];
    const selectAt = top.get(1237)?.[0];
    const single = localSubrs(bytes, top);
    const perDict = arrayAt === undefined ? [] : readIndex(bytes, arrayAt).items.map((item) => localSubrs(bytes, readDict(item)));
    const select = selectAt === undefined ? [] : fontDictSelect(bytes, selectAt, charStrings.length);
    return {
        charStrings,
        globalSubrs: globals.items,
        localSubrsFor: (glyph) => arrayAt === undefined ? single : perDict[select[glyph] ?? 0] ?? [],
    };
};

const bias = (subrs: Uint8Array[]): number =>
{
    if(subrs.length < 1240) { return 107; }
    return subrs.length < 33900 ? 1131 : 32768;
};

class CharString
{
    private stack: number[] = [];
    private x = 0;
    private y = 0;
    private stems = 0;
    private open = false;
    private seenWidth = false;
    done = false;

    constructor(private readonly sink: OutlineSink, private readonly globals: Uint8Array[], private readonly locals: Uint8Array[]) {}

    private width(expected: number): void
    {
        if(!this.seenWidth && this.stack.length > expected) { this.stack.shift(); }
        this.seenWidth = true;
    }

    private moveBy(dx: number, dy: number): void
    {
        this.finish();
        this.x += dx;
        this.y += dy;
        this.sink.move(this.x, this.y);
        this.open = true;
    }

    private lineBy(dx: number, dy: number): void
    {
        this.x += dx;
        this.y += dy;
        this.sink.line(this.x, this.y);
    }

    private curveBy(a: number, b: number, c: number, d: number, e: number, f: number): void
    {
        const x1 = this.x + a;
        const y1 = this.y + b;
        const x2 = x1 + c;
        const y2 = y1 + d;
        this.x = x2 + e;
        this.y = y2 + f;
        this.sink.curve(x1, y1, x2, y2, this.x, this.y);
    }

    finish(): void
    {
        if(this.open) { this.sink.close(); }
        this.open = false;
    }

    private alternatingLines(horizontal: boolean): void
    {
        this.stack.forEach((value, i) =>
        {
            const flat = (i % 2 === 0) === horizontal;
            this.lineBy(flat ? value : 0, flat ? 0 : value);
        });
    }

    private alternatingCurves(startHorizontal: boolean): void
    {
        const s = this.stack;
        let horizontal = startHorizontal;
        for(let i = 0; i + 3 < s.length; i += 4)
        {
            const last = i + 5 === s.length ? s[i + 4] : 0;
            if(horizontal) { this.curveBy(s[i], 0, s[i + 1], s[i + 2], last, s[i + 3]); }
            else { this.curveBy(0, s[i], s[i + 1], s[i + 2], s[i + 3], last); }
            horizontal = !horizontal;
        }
    }

    private sameCurves(vertical: boolean): void
    {
        const s = this.stack;
        let i = s.length % 4 === 1 ? 1 : 0;
        let extra = i === 1 ? s[0] : 0;
        for(; i + 3 < s.length; i += 4)
        {
            if(vertical) { this.curveBy(extra, s[i], s[i + 1], s[i + 2], 0, s[i + 3]); }
            else { this.curveBy(s[i], extra, s[i + 1], s[i + 2], s[i + 3], 0); }
            extra = 0;
        }
    }

    private curves(from: number, to: number): void
    {
        const s = this.stack;
        for(let i = from; i + 5 < to; i += 6) { this.curveBy(s[i], s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5]); }
    }

    private lines(from: number, to: number): void
    {
        for(let i = from; i + 1 < to; i += 2) { this.lineBy(this.stack[i], this.stack[i + 1]); }
    }

    private flex(op: number): void
    {
        const s = this.stack;
        if(op === 35) { this.curves(0, 12); return; }
        if(op === 34)
        {
            this.curveBy(s[0], 0, s[1], s[2], s[3], 0);
            this.curveBy(s[4], 0, s[5], -s[2], s[6], 0);
            return;
        }
        if(op === 36)
        {
            this.curveBy(s[0], s[1], s[2], s[3], s[4], 0);
            this.curveBy(s[5], 0, s[6], s[7], s[8], -(s[1] + s[3] + s[7]));
            return;
        }
        const dx = s[0] + s[2] + s[4] + s[6] + s[8];
        const dy = s[1] + s[3] + s[5] + s[7] + s[9];
        const flat = Math.abs(dx) > Math.abs(dy);
        this.curveBy(s[0], s[1], s[2], s[3], s[4], s[5]);
        this.curveBy(s[6], s[7], s[8], s[9], flat ? s[10] : -dx, flat ? -dy : s[10]);
    }

    private paint(op: number): void
    {
        const s = this.stack;
        if(op === 21) { this.width(2); this.moveBy(s[0] ?? 0, s[1] ?? 0); return; }
        if(op === 22) { this.width(1); this.moveBy(s[0] ?? 0, 0); return; }
        if(op === 4) { this.width(1); this.moveBy(0, s[0] ?? 0); return; }
        if(op === 5) { this.lines(0, s.length); return; }
        if(op === 6 || op === 7) { this.alternatingLines(op === 6); return; }
        if(op === 8) { this.curves(0, s.length); return; }
        if(op === 30 || op === 31) { this.alternatingCurves(op === 31); return; }
        if(op === 26 || op === 27) { this.sameCurves(op === 26); return; }
        if(op === 24)
        {
            this.curves(0, s.length - 2);
            this.lines(s.length - 2, s.length);
            return;
        }
        if(op === 25)
        {
            this.lines(0, s.length - 6);
            this.curves(s.length - 6, s.length);
        }
    }

    private call(subrs: Uint8Array[], depth: number): void
    {
        const index = (this.stack.pop() ?? 0) + bias(subrs);
        const code = subrs[index];
        if(code) { this.run(code, depth + 1); }
    }

    run(code: Uint8Array, depth = 0): void
    {
        let i = 0;
        while(i < code.length && !this.done && depth <= MAX_CALL_DEPTH)
        {
            const b = code[i];
            if(b === 28 || b >= 32)
            {
                const number = readNumber(code, i);
                this.stack.push(b === 255 ? number.value / 65536 : number.value);
                i = number.next;
                continue;
            }
            i++;
            if(b === 11) { return; }
            if(b === 10) { this.call(this.locals, depth); continue; }
            if(b === 29) { this.call(this.globals, depth); continue; }
            if(b === 12) { this.flex(code[i++]); this.stack = []; continue; }
            if(b === 14) { this.width(0); this.finish(); this.done = true; return; }
            if(b === 1 || b === 3 || b === 18 || b === 23 || b === 19 || b === 20)
            {
                this.width(this.stack.length - (this.stack.length % 2));
                this.stems += this.stack.length >> 1;
                i += b === 19 || b === 20 ? (this.stems + 7) >> 3 : 0;
                this.stack = [];
                continue;
            }
            this.paint(b);
            this.stack = [];
        }
    }
}

export const emitCff = (font: CffFont, glyph: number, sink: OutlineSink): void =>
{
    const code = font.charStrings[glyph];
    if(!code) { return; }
    const runner = new CharString(sink, font.globalSubrs, font.localSubrsFor(glyph));
    runner.run(code);
    runner.finish();
};
