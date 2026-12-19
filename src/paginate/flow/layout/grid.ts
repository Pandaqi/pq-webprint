interface GridRow
{
    children: Element[];
    track: number | null;
}

interface GridChunk
{
    rows: GridRow[];
    height: number;
}

const trackTokens = (value: string): string[] =>
{
    return value.split(/\s+/).map((part) => part.trim()).filter((part) => part.length > 0 && !part.startsWith("["));
};

const columnCountOf = (element: Element): number =>
{
    const value = getComputedStyle(element).gridTemplateColumns;
    if(!value || value === "none") { return 1; }
    const tokens = trackTokens(value);
    return Math.max(1, tokens.length);
};

const parseTrack = (token: string): number | null =>
{
    const match = /^(-?[\d.]+)px$/.exec(token);
    if(!match) { return null; }
    const value = parseFloat(match[1]);
    return Number.isFinite(value) && value > 0 ? value : null;
};

const rowTracksOf = (element: Element): (number | null)[] =>
{
    const value = getComputedStyle(element).gridTemplateRows;
    if(!value || value === "none") { return []; }
    return trackTokens(value).map(parseTrack);
};

const rowGapOf = (element: Element): number =>
{
    const raw = getComputedStyle(element).rowGap;
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const buildRows = (element: Element, columns: number, tracks: (number | null)[]): GridRow[] =>
{
    const children = Array.from(element.children);
    const rows: GridRow[] = [];
    for(let index = 0; index < children.length; index += columns)
    {
        const rowIndex = index / columns;
        rows.push({ children: children.slice(index, index + columns), track: tracks[rowIndex] ?? null });
    }
    return rows;
};

const chunkRows = (rows: GridRow[], maxHeight: number, gap: number): GridChunk[] =>
{
    const chunks: GridChunk[] = [];
    let current: GridRow[] = [];
    let currentHeight = 0;
    for(const row of rows)
    {
        const estimate = row.track === null ? maxHeight : Math.min(row.track, maxHeight);
        const needed = current.length === 0 ? estimate : currentHeight + gap + estimate;
        if(needed > maxHeight && current.length > 0)
        {
            chunks.push({ rows: current, height: currentHeight });
            current = [row];
            currentHeight = estimate;
            continue;
        }
        current.push(row);
        currentHeight = needed;
    }
    if(current.length > 0) { chunks.push({ rows: current, height: currentHeight }); }
    return chunks;
};

const buildChunkElement = (element: Element, chunk: GridChunk, maxHeight: number): HTMLElement =>
{
    const clone = element.cloneNode(false) as HTMLElement;
    const template = chunk.rows.map((row) => row.track === null ? "auto" : `${Math.min(row.track, maxHeight)}px`).join(" ");
    clone.style.gridTemplateRows = template;
    for(const row of chunk.rows)
    {
        for(const child of row.children) { clone.appendChild(child.cloneNode(true)); }
    }
    return clone;
};

export const buildGridChunks = (element: Element, maxHeight: number): HTMLElement[] =>
{
    if(element.children.length === 0) { return []; }
    const columns = columnCountOf(element);
    const rows = buildRows(element, columns, rowTracksOf(element));
    const chunks = chunkRows(rows, maxHeight, rowGapOf(element));
    return chunks.map((chunk) => buildChunkElement(element, chunk, maxHeight));
};

export interface GridPlacementHost
{
    append(chunk: HTMLElement): void;
    fits(): boolean;
    pageHasContent(): boolean;
    markPageContent(): void;
    markPlaced(): void;
    startNewPage(): void;
}

export const placeGridChunks = (chunks: HTMLElement[], host: GridPlacementHost): void =>
{
    for(const chunk of chunks)
    {
        host.append(chunk);
        if(host.fits()) { host.markPageContent(); continue; }
        chunk.remove();
        if(!host.pageHasContent())
        {
            host.append(chunk);
            host.markPageContent();
            continue;
        }
        host.markPlaced();
        host.startNewPage();
        host.append(chunk);
        host.markPageContent();
    }
};
