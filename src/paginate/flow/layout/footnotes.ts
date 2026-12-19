import type { FootnoteRule } from "../../css/process";
import { pageContentHeightOf } from "../page-geometry";
import type { PageState } from "../types";

export interface FootnoteData
{
    id: number;
    element: HTMLElement;
}

interface FootnoteReserve
{
    heightFor(page: PageState): number;
    destroy(): void;
}

const maxAreaHeight = (page: PageState): number =>
{
    return Math.max(24, Math.round(pageContentHeightOf(page.box) * 0.45));
};

const footnoteElements = (root: Element, rules: FootnoteRule[]): Element[] =>
{
    const found = new Set<Element>();
    for(const rule of rules)
    {
        try
        {
            for(const element of Array.from(root.querySelectorAll(rule.selector))) { found.add(element); }
        }
        catch
        {
            continue;
        }
    }
    return Array.from(found).sort((a, b) =>
    {
        if(a === b) { return 0; }
        return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
};

export const extractFootnotes = (sourceRoot: Element, rules: FootnoteRule[], doc: Document): FootnoteData[] =>
{
    if(rules.length === 0) { return []; }
    const elements = footnoteElements(sourceRoot, rules);
    const notes: FootnoteData[] = [];
    elements.forEach((element, index) =>
    {
        const id = index + 1;
        const call = doc.createElement("sup");
        call.className = "webprint-footnote-call";
        call.dataset.footnote = String(id);
        call.textContent = String(id);
        const note = doc.createElement("div");
        note.className = "webprint-footnote";
        note.dataset.footnote = String(id);
        const marker = doc.createElement("span");
        marker.className = "webprint-footnote-marker";
        marker.textContent = `${id}. `;
        note.appendChild(marker);
        for(const child of Array.from(element.childNodes)) { note.appendChild(child.cloneNode(true)); }
        element.replaceWith(call);
        notes.push({ id, element: note });
    });
    return notes;
};

const applyAreaStyle = (area: HTMLElement, declarations: Record<string, string>): void =>
{
    area.style.boxSizing = "border-box";
    for(const [prop, value] of Object.entries(declarations)) { area.style.setProperty(prop, value); }
};

const footnoteTextNodes = (note: HTMLElement): Text[] =>
{
    const nodes: Text[] = [];
    const isMarker = (node: Node): boolean =>
    {
        return node.nodeType === Node.ELEMENT_NODE && (node as Element).classList.contains("webprint-footnote-marker");
    };
    const collect = (node: Node): void =>
    {
        for(const child of Array.from(node.childNodes))
        {
            const text = child.nodeType === Node.TEXT_NODE && (child as Text).data.trim();
            if(text) { nodes.push(child as Text); }
            else if(child.nodeType === Node.ELEMENT_NODE && !isMarker(child)) { collect(child); }
        }
    };
    collect(note);
    return nodes;
};

const trimTextNode = (node: Text, area: HTMLElement, maxHeight: number): string =>
{
    const full = node.data;
    const fits = (length: number): boolean =>
    {
        node.data = full.slice(0, length);
        return area.getBoundingClientRect().height <= maxHeight + 0.5;
    };
    if(fits(full.length)) { return ""; }
    let low = 0;
    let high = full.length;
    while(low < high)
    {
        const mid = Math.ceil((low + high) / 2);
        if(fits(mid)) { low = mid; }
        else { high = mid - 1; }
    }
    if(low === 0 && !fits(0)) { node.data = full; return ""; }
    if(low > 0 && low < full.length)
    {
        const boundary = Math.max(full.lastIndexOf(" ", low), full.lastIndexOf("\n", low));
        low = boundary > 0 ? boundary + 1 : low;
    }
    node.data = full.slice(0, low);
    if(low === 0) { node.remove(); }
    return full.slice(low);
};

const trimNoteToFit = (candidate: HTMLElement, area: HTMLElement, maxHeight: number): string =>
{
    let moved = "";
    const nodes = footnoteTextNodes(candidate);
    for(let i = nodes.length - 1; i >= 0; i--)
    {
        if(area.getBoundingClientRect().height <= maxHeight + 0.5) { break; }
        const piece = trimTextNode(nodes[i], area, maxHeight);
        if(piece) { moved = piece + moved; }
    }
    return moved;
};

const makeContinuation = (note: FootnoteData, text: string, doc: Document): FootnoteData =>
{
    const element = doc.createElement("div");
    element.className = "webprint-footnote webprint-footnote-continued";
    element.dataset.footnote = String(note.id);
    element.textContent = text.trim();
    return { id: note.id, element };
};

const appendNotes = (
    page: PageState,
    notes: FootnoteData[],
    queue: FootnoteData[],
    doc: Document,
): void =>
{
    if(notes.length === 0) { return; }
    const area = doc.createElement("div");
    area.className = "webprint-footnote-area";
    applyAreaStyle(area, page.box.footnoteArea);
    page.content.appendChild(area);
    const maxHeight = maxAreaHeight(page);
    for(const note of notes)
    {
        const candidate = note.element.cloneNode(true) as HTMLElement;
        area.appendChild(candidate);
        if(area.getBoundingClientRect().height <= maxHeight + 0.5) { continue; }
        if(area.children.length > 1)
        {
            candidate.remove();
            queue.push(note);
            continue;
        }
        const moved = trimNoteToFit(candidate, area, maxHeight);
        if(!moved.trim()) { continue; }
        if(footnoteTextNodes(candidate).length > 0)
        {
            queue.push(makeContinuation(note, moved, doc));
            continue;
        }
        candidate.replaceWith(note.element.cloneNode(true));
    }
    area.style.maxHeight = `${maxHeight}px`;
};

const pageNoteQueue = (page: PageState, byId: Map<number, FootnoteData>, placed: Set<number>): FootnoteData[] =>
{
    const notes: FootnoteData[] = [];
    const markers = Array.from(page.flow.querySelectorAll<HTMLElement>(".webprint-footnote-call"));
    for(const marker of markers)
    {
        const id = Number(marker.dataset.footnote);
        const note = byId.get(id);
        if(!note || placed.has(id)) { continue; }
        placed.add(id);
        notes.push(note);
    }
    return notes;
};

export const createFootnoteReserve = (footnotes: FootnoteData[], root: HTMLElement, doc: Document): FootnoteReserve =>
{
    if(footnotes.length === 0) { return { heightFor: () => 0, destroy: () => undefined }; }
    const byId = new Map(footnotes.map((note) => [note.id, note]));
    const measurer = doc.createElement("div");
    measurer.className = "webprint-footnote-area";
    root.appendChild(measurer);
    const cache = new Map<string, number>();
    return {
        heightFor: (page) =>
        {
            const ids: number[] = [];
            const calls = Array.from(page.flow.querySelectorAll<HTMLElement>(".webprint-footnote-call"));
            for(const call of calls)
            {
                const id = Number(call.dataset.footnote);
                if(!byId.has(id) || ids.includes(id)) { continue; }
                ids.push(id);
            }
            if(ids.length === 0) { return 0; }
            const width = Math.max(0, page.box.width - page.box.margins.left - page.box.margins.right);
            const styleKey = Object.entries(page.box.footnoteArea).map(([name, value]) => `${name}:${value}`).join(";");
            const key = `${width}|${styleKey}|${ids.join(",")}`;
            const cached = cache.get(key);
            if(cached !== undefined) { return cached; }
            measurer.style.cssText = "position:absolute; left:-100000px; top:0; visibility:hidden; pointer-events:none; box-sizing:border-box;";
            measurer.style.width = `${width}px`;
            for(const [name, value] of Object.entries(page.box.footnoteArea)) { measurer.style.setProperty(name, value); }
            measurer.replaceChildren();
            for(const id of ids)
            {
                const note = byId.get(id);
                if(note) { measurer.appendChild(note.element.cloneNode(true)); }
            }
            const reserved = Math.min(measurer.getBoundingClientRect().height, maxAreaHeight(page));
            cache.set(key, reserved);
            return reserved;
        },
        destroy: () => { measurer.remove(); },
    };
};

export const placeFootnotes = (
    pages: PageState[],
    footnotes: FootnoteData[],
    doc: Document,
    createPage: () => PageState,
): void =>
{
    if(footnotes.length === 0) { return; }
    const byId = new Map(footnotes.map((note) => [note.id, note]));
    const placed = new Set<number>();
    let queue: FootnoteData[] = [];
    for(const page of pages)
    {
        const notes = pageNoteQueue(page, byId, placed);
        appendNotes(page, notes, queue, doc);
    }
    while(queue.length > 0)
    {
        const page = createPage();
        const notes = queue;
        queue = [];
        appendNotes(page, notes, queue, doc);
    }
};
