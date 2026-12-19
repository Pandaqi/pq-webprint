import type { PdfDocument, PdfPage } from "../core/document";

export type PdfFormFieldType = "text" | "checkbox" | "choice" | "radio" | "button" | "signature";

export interface PdfFormOption
{
    label: string;
    value: string;
}

export interface PdfFormFieldOptions
{
    type: PdfFormFieldType;
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    value?: string | boolean;
    defaultValue?: string | boolean;
    fontSize?: number;
    multiline?: boolean;
    readOnly?: boolean;
    required?: boolean;
    maxLength?: number;
    options?: Array<string | PdfFormOption>;
    editable?: boolean;
    checked?: boolean;
    exportValue?: string;
    group?: string;
    label?: string;
    tooltip?: string;
}

export interface PdfFormField extends Omit<PdfFormFieldOptions, "options">
{
    pageIndex: number;
    options?: PdfFormOption[];
}

export interface FormFieldEntry
{
    field: PdfFormField;
    page: PdfPage;
    pageIndex: number;
    widgetId: number;
    onId: number;
    offId?: number;
}

export interface FormGroup
{
    type: PdfFormFieldType;
    name: string;
    fieldId: number;
    options: PdfFormOption[];
    entries: FormFieldEntry[];
}

const ensureGroup = (
    groups: FormGroup[],
    radioGroups: Map<string, FormGroup>,
    field: PdfFormField,
): FormGroup =>
{
    if(field.type !== "radio")
    {
        const group: FormGroup = {
            type: field.type,
            name: field.name,
            fieldId: 0,
            options: field.options ?? [],
            entries: [],
        };
        groups.push(group);
        return group;
    }
    const key = field.group ?? field.name;
    const existing = radioGroups.get(key);
    if(existing) { return existing; }
    const group: FormGroup = { type: "radio", name: field.name, fieldId: 0, options: [], entries: [] };
    radioGroups.set(key, group);
    groups.push(group);
    return group;
};

export const allocateFormGroups = (doc: PdfDocument, nextId: { value: number }): FormGroup[] =>
{
    const groups: FormGroup[] = [];
    const radioGroups = new Map<string, FormGroup>();
    doc.pages.forEach((page, pageIndex) =>
    {
        for(const field of page.formFields)
        {
            const group = ensureGroup(groups, radioGroups, field);
            group.entries.push({ field, page, pageIndex, widgetId: 0, onId: 0 });
        }
    });
    for(const group of groups)
    {
        group.fieldId = nextId.value++;
        for(const entry of group.entries)
        {
            entry.widgetId = nextId.value++;
            entry.onId = nextId.value++;
            if(group.type === "checkbox" || group.type === "radio") { entry.offId = nextId.value++; }
        }
    }
    return groups;
};

export const formWidgetIdsByPage = (groups: FormGroup[]): Map<PdfPage, number[]> =>
{
    const map = new Map<PdfPage, number[]>();
    for(const group of groups)
    {
        for(const entry of group.entries)
        {
            const list = map.get(entry.page) ?? [];
            list.push(entry.widgetId);
            map.set(entry.page, list);
        }
    }
    return map;
};
