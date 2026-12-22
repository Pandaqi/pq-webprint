import type { Flow, TextStyle } from "./flow";
import type { LayoutColumn, TableBlock } from "./types";

const SIZE = 9.5;
const STEP = SIZE * 1.3;
const PAD = 4;

interface Cell
{
    text: string;
    x: number;
    width: number;
    right: boolean;
}

const columnsOf = (flow: Flow, columns: readonly LayoutColumn[]): { x: number; width: number }[] =>
{
    const total = columns.reduce((sum, column) => sum + (column.weight ?? 1), 0);
    let x = flow.margin;
    return columns.map((column) =>
    {
        const width = flow.width * (column.weight ?? 1) / total;
        const at = x;
        x += width;
        return { x: at, width };
    });
};

const drawRow = (flow: Flow, cells: Cell[], style: TextStyle, onBreak: () => void): void =>
{
    const wrapped = cells.map((cell) => flow.wrap(cell.text, style, cell.width - PAD * 2));
    const height = Math.max(1, ...wrapped.map((lines) => lines.length)) * STEP + PAD;
    if(flow.need(height)) { onBreak(); }
    cells.forEach((cell, i) =>
    {
        wrapped[i].forEach((line, row) =>
        {
            const x = cell.right ? cell.x + cell.width - PAD - flow.measure(line, style) : cell.x + PAD;
            flow.line(line, x, flow.y + PAD / 2 + row * STEP, style);
        });
    });
    flow.y += height;
};

export const drawTable = (flow: Flow, table: TableBlock): void =>
{
    if(table.columns.length === 0) { return; }
    const spans = columnsOf(flow, table.columns);
    const cellsOf = (values: readonly string[]): Cell[] => table.columns.map((column, i) =>
        ({ ...spans[i], text: values[i] ?? "", right: column.align === "right" }));
    const header = (): void =>
    {
        drawRow(flow, cellsOf(table.columns.map((column) => column.header)), { size: SIZE, bold: true }, () => undefined);
        flow.rule(flow.y, 60);
        flow.y += 2;
    };
    flow.need(STEP * 3);
    header();
    for(const row of table.rows)
    {
        drawRow(flow, cellsOf(row), { size: SIZE }, header);
        flow.rule(flow.y, 210);
    }
    const footer = table.footer ?? [];
    const last = spans[spans.length - 1];
    footer.forEach((row, index) =>
    {
        const bold = table.emphasiseLastFooterRow === true && index === footer.length - 1;
        const label = row.slice(0, -1).join(" ");
        const cells: Cell[] = [
            { x: flow.margin, width: last.x - flow.margin, text: label, right: true },
            { ...last, text: row[row.length - 1] ?? "", right: true },
        ];
        drawRow(flow, cells, { size: SIZE, bold }, () => undefined);
    });
    flow.y += 8;
};
