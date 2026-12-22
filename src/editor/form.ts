import type { PrintConfig } from "../config/core/types";
import { EDITOR_FIELDS, EDITOR_GROUPS, type EditorField } from "./schema";
import { getAtPath, type EditorFieldValue } from "./state";
import type { EditorFormat } from "./types";

const createElement = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] =>
{
    const element = document.createElement(tag);
    if(className) { element.className = className; }
    return element;
};

const supportsFormat = (formats: EditorFormat[] | undefined, format: EditorFormat): boolean =>
{
    return !formats || formats.includes(format);
};

const toInputValue = (value: object | string | number | boolean | null | undefined): string =>
{
    if(value === undefined || value === null) { return ""; }
    return String(value);
};

const parseNumberInput = (raw: string): number | undefined =>
{
    if(raw.trim() === "") { return undefined; }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
};

const applyNumberValue = (
    field: EditorField,
    raw: string,
    onFieldChange: (path: string, value: EditorFieldValue) => void,
): void =>
{
    if(raw.trim() === "") { onFieldChange(field.path, undefined); return; }
    const parsed = parseNumberInput(raw);
    if(parsed !== undefined) { onFieldChange(field.path, parsed); }
};

const applyFieldValue = (
    field: EditorField,
    input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    onFieldChange: (path: string, value: EditorFieldValue) => void,
): void =>
{
    if(field.type === "checkbox")
    {
        onFieldChange(field.path, (input as HTMLInputElement).checked);
        return;
    }
    if(field.type === "number") { applyNumberValue(field, input.value, onFieldChange); return; }
    onFieldChange(field.path, input.value === "" ? undefined : input.value);
};

const createTextControl = (field: EditorField, value: string): HTMLInputElement | HTMLTextAreaElement =>
{
    if(field.type === "textarea")
    {
        const textarea = createElement("textarea", "control control-textarea");
        textarea.value = value;
        textarea.rows = 4;
        textarea.spellcheck = false;
        textarea.placeholder = field.placeholder ?? "";
        return textarea;
    }
    const input = createElement("input", "control");
    input.type = field.type === "number" ? "number" : "text";
    input.value = value;
    if(field.placeholder) { input.placeholder = field.placeholder; }
    if(field.min !== undefined) { input.min = String(field.min); }
    if(field.max !== undefined) { input.max = String(field.max); }
    if(field.step !== undefined) { input.step = String(field.step); }
    if(field.type === "number") { input.inputMode = "decimal"; }
    return input;
};

const createSelectControl = (field: EditorField, value: string): HTMLSelectElement =>
{
    const select = createElement("select", "control control-select");
    const blank = createElement("option");
    blank.value = "";
    blank.textContent = "Default";
    select.append(blank);
    const options = field.options ?? [];
    for(const option of options)
    {
        const element = createElement("option");
        element.value = option.value;
        element.textContent = option.label;
        select.append(element);
    }
    if(value && !options.some((option) => option.value === value))
    {
        const custom = createElement("option");
        custom.value = value;
        custom.textContent = value;
        select.append(custom);
    }
    select.value = value;
    return select;
};

const createColorControl = (field: EditorField, value: string): HTMLElement =>
{
    const wrap = createElement("div", "color-control");
    const input = createElement("input", "control control-color");
    input.type = "color";
    const fallback = field.placeholder && /^#[0-9a-f]{6}$/i.test(field.placeholder) ? field.placeholder : "#000000";
    input.value = /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    const label = createElement("span", "color-value");
    label.textContent = value || "default";
    wrap.append(input, label);
    return wrap;
};

const updateColorLabel = (color: HTMLElement, value: string): void =>
{
    const text = color.querySelector(".color-value");
    if(text) { text.textContent = value; }
};

const createColorRow = (
    field: EditorField,
    value: string,
    onFieldChange: (path: string, value: EditorFieldValue) => void,
): HTMLElement =>
{
    const row = createElement("label", "field");
    const label = createElement("span", "field-label");
    label.textContent = field.label;
    const color = createColorControl(field, value);
    const input = color.querySelector("input");
    row.append(label, color);
    if(!input) { return row; }
    input.addEventListener("change", () =>
    {
        onFieldChange(field.path, input.value);
        updateColorLabel(color, input.value);
    });
    return row;
};

const createCheckboxRow = (
    field: EditorField,
    checked: boolean,
    onFieldChange: (path: string, value: EditorFieldValue) => void,
): HTMLElement =>
{
    const row = createElement("label", "field field-checkbox");
    const input = createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    const text = createElement("span", "field-label");
    text.textContent = field.label;
    row.append(input, text);
    row.title = field.hint ?? "";
    input.addEventListener("change", () => applyFieldValue(field, input, onFieldChange));
    return row;
};

const createFieldRow = (
    field: EditorField,
    config: PrintConfig,
    onFieldChange: (path: string, value: EditorFieldValue) => void,
): HTMLElement =>
{
    const raw = getAtPath(config, field.path);
    const value = toInputValue(raw);
    if(field.type === "checkbox") { return createCheckboxRow(field, raw === true, onFieldChange); }
    if(field.type === "color") { return createColorRow(field, value, onFieldChange); }
    const row = createElement("label", "field");
    const label = createElement("span", "field-label");
    label.textContent = field.label;
    row.append(label);
    if(field.type === "select")
    {
        const select = createSelectControl(field, value);
        row.append(select);
        select.title = field.hint ?? "";
        select.addEventListener("change", () => applyFieldValue(field, select, onFieldChange));
        return row;
    }
    const control = createTextControl(field, value);
    row.append(control);
    control.title = field.hint ?? "";
    control.addEventListener("input", () => applyFieldValue(field, control, onFieldChange));
    return row;
};

export const renderEditorForm = (
    container: HTMLElement,
    config: PrintConfig,
    format: EditorFormat,
    onFieldChange: (path: string, value: EditorFieldValue) => void,
): void =>
{
    const openBefore = new Map(Array.from(container.querySelectorAll("details.group"), (node) =>
        [node.getAttribute("data-group"), (node as HTMLDetailsElement).open] as const));
    container.replaceChildren();
    for(const group of EDITOR_GROUPS)
    {
        if(!supportsFormat(group.formats, format)) { continue; }
        const fields = EDITOR_FIELDS.filter((field) => field.group === group.id && supportsFormat(field.formats, format));
        if(fields.length === 0) { continue; }
        const details = createElement("details", "group");
        details.setAttribute("data-group", group.id);
        details.open = openBefore.get(group.id) ?? (group.id === "book" || group.formats !== undefined);
        const summary = createElement("summary", "group-title");
        summary.textContent = group.title;
        details.append(summary);
        const body = createElement("div", "group-body");
        if(group.hint)
        {
            const hint = createElement("p", "group-hint");
            hint.textContent = group.hint;
            body.append(hint);
        }
        const grid = createElement("div", "field-grid");
        for(const field of fields) { grid.append(createFieldRow(field, config, onFieldChange)); }
        body.append(grid);
        details.append(body);
        container.append(details);
    }
};
