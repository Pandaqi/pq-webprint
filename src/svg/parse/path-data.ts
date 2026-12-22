export type Segment =
    | ["M", number, number]
    | ["L", number, number]
    | ["C", number, number, number, number, number, number]
    | ["Z"];

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUMBER = /^[\s,]*([+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?)/;
const FLAG = /^[\s,]*([01])/;
const MAX_SEGMENTS = 200_000;

export const arcToCurves = (
    x0: number, y0: number, radiusX: number, radiusY: number, degrees: number,
    large: boolean, sweep: boolean, x: number, y: number,
): Segment[] =>
{
    if(x0 === x && y0 === y) { return []; }
    let rx = Math.abs(radiusX);
    let ry = Math.abs(radiusY);
    if(rx === 0 || ry === 0) { return [["L", x, y]]; }
    const phi = degrees * Math.PI / 180;
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const dx = (x0 - x) / 2;
    const dy = (y0 - y) / 2;
    const px = cos * dx + sin * dy;
    const py = -sin * dx + cos * dy;
    const grow = Math.sqrt(Math.max(1, px * px / (rx * rx) + py * py / (ry * ry)));
    rx *= grow;
    ry *= grow;
    const top = rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px;
    const bottom = rx * rx * py * py + ry * ry * px * px;
    const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top / bottom));
    const ccx = factor * rx * py / ry;
    const ccy = -factor * ry * px / rx;
    const cx = cos * ccx - sin * ccy + (x0 + x) / 2;
    const cy = sin * ccx + cos * ccy + (y0 + y) / 2;
    const start = Math.atan2((py - ccy) / ry, (px - ccx) / rx);
    let delta = Math.atan2((-py - ccy) / ry, (-px - ccx) / rx) - start;
    if(!sweep && delta > 0) { delta -= Math.PI * 2; }
    if(sweep && delta < 0) { delta += Math.PI * 2; }
    const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
    const step = delta / count;
    const handle = 4 / 3 * Math.tan(step / 4);
    const point = (u: number, v: number): [number, number] => [cx + cos * rx * u - sin * ry * v, cy + sin * rx * u + cos * ry * v];
    const out: Segment[] = [];
    for(let i = 0; i < count; i++)
    {
        const a = start + i * step;
        const b = a + step;
        const [x1, y1] = point(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a));
        const [x2, y2] = point(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b));
        const [ex, ey] = i === count - 1 ? [x, y] : point(Math.cos(b), Math.sin(b));
        out.push(["C", x1, y1, x2, y2, ex, ey]);
    }
    return out;
};

class PathBuilder
{
    readonly segments: Segment[] = [];
    private x = 0;
    private y = 0;
    private startX = 0;
    private startY = 0;
    private cubic: [number, number] | null = null;
    private quad: [number, number] | null = null;

    private line(x: number, y: number): void
    {
        this.segments.push(["L", x, y]);
        this.x = x;
        this.y = y;
    }

    private curve(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void
    {
        this.segments.push(["C", x1, y1, x2, y2, x, y]);
        this.x = x;
        this.y = y;
    }

    private quadratic(cx: number, cy: number, x: number, y: number): void
    {
        this.curve(this.x + 2 / 3 * (cx - this.x), this.y + 2 / 3 * (cy - this.y), x + 2 / 3 * (cx - x), y + 2 / 3 * (cy - y), x, y);
        this.quad = [cx, cy];
    }

    private mirror(control: [number, number] | null): [number, number]
    {
        return control ? [2 * this.x - control[0], 2 * this.y - control[1]] : [this.x, this.y];
    }

    apply(command: string, a: number[]): void
    {
        const relative = command !== command.toUpperCase();
        const dx = relative ? this.x : 0;
        const dy = relative ? this.y : 0;
        const kind = command.toLowerCase();
        const lastCubic = this.cubic;
        const lastQuad = this.quad;
        this.cubic = null;
        this.quad = null;
        if(kind === "m")
        {
            this.x = this.startX = a[0] + dx;
            this.y = this.startY = a[1] + dy;
            this.segments.push(["M", this.x, this.y]);
            return;
        }
        if(kind === "z")
        {
            this.segments.push(["Z"]);
            this.x = this.startX;
            this.y = this.startY;
            return;
        }
        if(kind === "l") { this.line(a[0] + dx, a[1] + dy); return; }
        if(kind === "h") { this.line(a[0] + dx, this.y); return; }
        if(kind === "v") { this.line(this.x, a[0] + dy); return; }
        if(kind === "c")
        {
            this.cubic = [a[2] + dx, a[3] + dy];
            this.curve(a[0] + dx, a[1] + dy, a[2] + dx, a[3] + dy, a[4] + dx, a[5] + dy);
            return;
        }
        if(kind === "s")
        {
            const [x1, y1] = this.mirror(lastCubic);
            this.cubic = [a[0] + dx, a[1] + dy];
            this.curve(x1, y1, a[0] + dx, a[1] + dy, a[2] + dx, a[3] + dy);
            return;
        }
        if(kind === "q") { this.quadratic(a[0] + dx, a[1] + dy, a[2] + dx, a[3] + dy); return; }
        if(kind === "t")
        {
            const [cx, cy] = this.mirror(lastQuad);
            this.quadratic(cx, cy, a[0] + dx, a[1] + dy);
            return;
        }
        for(const segment of arcToCurves(this.x, this.y, a[0], a[1], a[2], a[3] !== 0, a[4] !== 0, a[5] + dx, a[6] + dy))
        {
            this.segments.push(segment);
        }
        this.x = a[5] + dx;
        this.y = a[6] + dy;
    }
}

const readArgs = (text: string, command: string): { args: number[]; rest: string } | null =>
{
    const kind = command.toLowerCase();
    const args: number[] = [];
    let rest = text;
    for(let i = 0; i < ARGS[kind]; i++)
    {
        const match = (kind === "a" && (i === 3 || i === 4) ? FLAG : NUMBER).exec(rest);
        if(!match) { return null; }
        args.push(Number(match[1]));
        rest = rest.slice(match[0].length);
    }
    return { args, rest };
};

export const parsePath = (data: string): Segment[] =>
{
    const builder = new PathBuilder();
    let rest = data;
    let command = "";
    while(builder.segments.length < MAX_SEGMENTS)
    {
        const letter = /^[\s,]*([a-zA-Z])/.exec(rest);
        if(letter)
        {
            command = letter[1];
            rest = rest.slice(letter[0].length);
        }
        if(!(command.toLowerCase() in ARGS)) { break; }
        if(builder.segments.length === 0 && command.toLowerCase() !== "m") { break; }
        const read = readArgs(rest, command);
        if(!read) { break; }
        builder.apply(command, read.args);
        rest = read.rest;
        if(command === "m") { command = "l"; }
        if(command === "M") { command = "L"; }
        if(command.toLowerCase() === "z") { command = ""; }
    }
    return builder.segments;
};
