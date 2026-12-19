import { encodeAscii, formatNumber } from "../../shared/bytes";
import { escapePdfLiteralString } from "../draw/standard-fonts";
import type { PdfPage } from "../core/document";
import type { FormFieldEntry, FormGroup, PdfFormField, PdfFormOption } from "./forms";

export interface FormWriteContext
{
    beginObject(id: number): void;
    endObject(): void;
    write(text: string): void;
    writeStream(id: number, prefix: string, data: Uint8Array): void;
    string(value: string, objectNumber: number): string;
    pageIds: Map<PdfPage, number>;
}

const fieldFlags = (field: PdfFormField): number =>
{
    let flags = 0;
    if(field.readOnly) { flags |= 1; }
    if(field.required) { flags |= 2; }
    if(field.type === "text" && field.multiline) { flags |= 1 << 12; }
    if(field.type === "choice") { flags |= 1 << 17; }
    if(field.type === "choice" && field.editable) { flags |= 1 << 18; }
    if(field.type === "radio") { flags |= 1 << 15; }
    if(field.type === "button") { flags |= 1 << 16; }
    return flags;
};

const fieldTypeName = (type: FormGroup["type"]): string =>
{
    if(type === "text") { return "Tx"; }
    if(type === "choice") { return "Ch"; }
    if(type === "signature") { return "Sig"; }
    return "Btn";
};

const safeStateName = (raw: string): string =>
{
    const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, "_");
    return cleaned || "On";
};

const checkboxChecked = (field: PdfFormField): boolean =>
{
    if(typeof field.checked === "boolean") { return field.checked; }
    if(field.value === true || field.defaultValue === true) { return true; }
    return field.value === "true" || field.defaultValue === "true";
};

const radioState = (field: PdfFormField): string => safeStateName(field.exportValue ?? (typeof field.value === "string" ? field.value : "On"));

const radioSelected = (field: PdfFormField): boolean =>
{
    if(typeof field.checked === "boolean") { return field.checked; }
    return field.value === true || field.defaultValue === true;
};

const selectedRadio = (group: FormGroup): FormFieldEntry | undefined =>
{
    return group.entries.find((entry) => radioSelected(entry.field));
};

const optionLabel = (options: PdfFormOption[], value: string): string =>
{
    const found = options.find((option) => option.value === value);
    return found ? found.label : value;
};

const wrapAppearanceText = (text: string, maxChars: number): string[] =>
{
    const lines: string[] = [];
    for(const paragraph of text.split(/\r?\n/))
    {
        let current = "";
        for(const word of paragraph.split(/\s+/))
        {
            if(!word) { continue; }
            const candidate = current ? `${current} ${word}` : word;
            if(current && candidate.length > maxChars)
            {
                lines.push(current);
                current = word;
                continue;
            }
            current = candidate.slice(0, maxChars);
        }
        lines.push(current);
    }
    return lines.length > 0 ? lines : [""];
};

const textOperators = (text: string, width: number, height: number, fontSize: number, multiline: boolean): string =>
{
    const commands: string[] = [];
    const maxChars = Math.max(1, Math.floor((width - 8) / Math.max(1, fontSize * 0.52)));
    const lines = multiline ? wrapAppearanceText(text, maxChars) : [text.replace(/\s+/g, " ").slice(0, maxChars)];
    const lineHeight = fontSize * 1.25;
    const startY = multiline ? Math.max(2, height - fontSize - 2) : Math.max(2, height / 2 - fontSize * 0.32);
    commands.push("BT", `/Helv ${formatNumber(fontSize)} Tf 0 0 0 rg`);
    lines.forEach((line, index) =>
    {
        const y = Math.max(1, startY - index * lineHeight);
        commands.push(`1 0 0 1 4 ${formatNumber(y)} Tm ${escapePdfLiteralString(line)} Tj`);
    });
    commands.push("ET");
    return commands.join("\n");
};

const circleOperators = (cx: number, cy: number, radius: number, fill: boolean): string =>
{
    const k = 0.5522847498307936 * radius;
    const path = [
        `${formatNumber(cx + radius)} ${formatNumber(cy)} m`,
        `${formatNumber(cx + radius)} ${formatNumber(cy + k)} ${formatNumber(cx + k)} ${formatNumber(cy + radius)} ${formatNumber(cx)} ${formatNumber(cy + radius)} c`,
        `${formatNumber(cx - k)} ${formatNumber(cy + radius)} ${formatNumber(cx - radius)} ${formatNumber(cy + k)} ${formatNumber(cx - radius)} ${formatNumber(cy)} c`,
        `${formatNumber(cx - radius)} ${formatNumber(cy - k)} ${formatNumber(cx - k)} ${formatNumber(cy - radius)} ${formatNumber(cx)} ${formatNumber(cy - radius)} c`,
        `${formatNumber(cx + k)} ${formatNumber(cy - radius)} ${formatNumber(cx + radius)} ${formatNumber(cy - k)} ${formatNumber(cx + radius)} ${formatNumber(cy)} c`,
        "h",
        fill ? "f" : "S",
    ];
    return path.join("\n");
};

const borderAndBackground = (width: number, height: number): string[] =>
{
    return [
        "q 1 1 1 rg 0 0 " + formatNumber(width) + " " + formatNumber(height) + " re f Q",
        "q 0.75 w 0 0 0 RG 0.5 0.5 " + formatNumber(Math.max(0, width - 1)) + " " + formatNumber(Math.max(0, height - 1)) + " re S Q",
    ];
};

const defaultAppearance = (fontSize: number): string => `/Helv ${formatNumber(fontSize)} Tf 0 g`;

const fieldText = (field: PdfFormField, group: FormGroup): string =>
{
    const raw = field.value !== undefined ? field.value : field.defaultValue;
    if(typeof raw !== "string") { return ""; }
    return group.type === "choice" ? optionLabel(group.options, raw) : raw;
};

const checkboxContent = (width: number, height: number, on: boolean): string =>
{
    const parts = borderAndBackground(width, height);
    if(!on) { return `${parts.join("\n")}\n`; }
    const inset = Math.min(width, height) * 0.22;
    parts.push(`q 1 w 0 0 0 RG ${formatNumber(inset)} ${formatNumber(inset)} m ${formatNumber(width - inset)} ${formatNumber(height - inset)} l S Q`);
    parts.push(`q 1 w 0 0 0 RG ${formatNumber(inset)} ${formatNumber(height - inset)} m ${formatNumber(width - inset)} ${formatNumber(inset)} l S Q`);
    return `${parts.join("\n")}\n`;
};

const radioContent = (width: number, height: number, on: boolean): string =>
{
    const parts = borderAndBackground(width, height);
    parts.push("q 0.75 w 0 0 0 RG " + circleOperators(width / 2, height / 2, Math.min(width, height) * 0.38, false) + " Q");
    if(on) { parts.push("q 0 0 0 rg " + circleOperators(width / 2, height / 2, Math.min(width, height) * 0.2, true) + " Q"); }
    return `${parts.join("\n")}\n`;
};

const appearanceContent = (group: FormGroup, entry: FormFieldEntry, on: boolean): string =>
{
    const field = entry.field;
    const width = field.width;
    const height = field.height;
    const fontSize = Math.max(6, field.fontSize ?? 12);
    if(group.type === "checkbox") { return checkboxContent(width, height, on); }
    if(group.type === "radio") { return radioContent(width, height, on); }
    const parts = borderAndBackground(width, height);
    const label = group.type === "button" ? (field.label ?? fieldText(field, group)) : fieldText(field, group);
    const text = group.type === "signature" && !label.trim() ? "Signature" : label;
    const ops = textOperators(text, width, height, fontSize, group.type === "text" && Boolean(field.multiline));
    return `${parts.join("\n")}\nq\n${ops}\nQ\n`;
};

const appearancePrefix = (width: number, height: number, fontId: number): string =>
{
    return `<< /Type /XObject /Subtype /Form /FormType 1 /BBox [0 0 ${formatNumber(width)} ${formatNumber(height)}]`
        + ` /Matrix [1 0 0 1 0 0] /Resources << /Font << /Helv ${fontId} 0 R >> >> >>`;
};

const valueTokens = (group: FormGroup, context: FormWriteContext): { fieldValue: string; defaultPart: string } =>
{
    const field = group.entries[0].field;
    if(group.type === "checkbox")
    {
        const checked = group.entries.some((entry) => checkboxChecked(entry.field));
        return { fieldValue: checked ? "/Yes" : "/Off", defaultPart: "" };
    }
    if(group.type === "radio")
    {
        const selected = selectedRadio(group);
        return { fieldValue: selected ? `/${radioState(selected.field)}` : "/Off", defaultPart: "" };
    }
    const raw = field.value !== undefined ? field.value : field.defaultValue;
    if(raw === undefined) { return { fieldValue: "", defaultPart: "" }; }
    const value = typeof raw === "string" ? raw : String(raw);
    const encoded = context.string(value, group.fieldId);
    return { fieldValue: encoded, defaultPart: ` /DV ${encoded}` };
};

const optionArray = (group: FormGroup, context: FormWriteContext): string =>
{
    if(group.options.length === 0) { return ""; }
    const items = group.options.map((option) =>
    {
        if(option.label === option.value) { return context.string(option.value, group.fieldId); }
        return `[${context.string(option.value, group.fieldId)} ${context.string(option.label, group.fieldId)}]`;
    });
    return ` /Opt [${items.join(" ")}]`;
};

const writeWidget = (
    group: FormGroup,
    entry: FormFieldEntry,
    context: FormWriteContext,
    fontId: number,
    checked: boolean,
): void =>
{
    const field = entry.field;
    const pageId = context.pageIds.get(entry.page) as number;
    const y1 = entry.page.height - field.y - field.height;
    const y2 = entry.page.height - field.y;
    const rect = `[${formatNumber(field.x)} ${formatNumber(y1)} ${formatNumber(field.x + field.width)} ${formatNumber(y2)}]`;
    const fontSize = Math.max(6, field.fontSize ?? 12);
    const usesStates = group.type === "checkbox" || group.type === "radio";
    const stateKey = group.type === "checkbox" ? "Yes" : radioState(field);
    const activeKey = checked ? stateKey : "Off";
    const apPart = usesStates
        ? `/AP << /N << /${stateKey} ${entry.onId} 0 R /Off ${entry.offId as number} 0 R >> >> /AS /${activeKey}`
        : `/AP << /N ${entry.onId} 0 R >>`;
    const da = `/DA ${context.string(defaultAppearance(fontSize), entry.widgetId)}`;
    const mk = group.type === "button"
        ? `/MK << /BC [0 0 0] /BG [1 1 1] /CA ${context.string(field.label ?? fieldText(field, group), entry.widgetId)} >>`
        : "/MK << /BC [0 0 0] /BG [1 1 1] >>";
    context.beginObject(entry.widgetId);
    context.write(`<< /Type /Annot /Subtype /Widget /Rect ${rect} /F 4 /P ${pageId} 0 R /Parent ${group.fieldId} 0 R`
        + ` ${apPart} ${da} ${mk} >>\n`);
    context.endObject();
    const prefix = appearancePrefix(field.width, field.height, fontId);
    context.writeStream(entry.onId, prefix, encodeAscii(appearanceContent(group, entry, true)));
    if(usesStates)
    {
        context.writeStream(entry.offId as number, prefix, encodeAscii(appearanceContent(group, entry, false)));
    }
};

const writeGroup = (group: FormGroup, context: FormWriteContext, fontId: number): void =>
{
    const first = group.entries[0].field;
    const flags = fieldFlags(first);
    const value = valueTokens(group, context);
    const selected = group.type === "radio" ? selectedRadio(group) : undefined;
    const kids = group.entries.map((entry) => `${entry.widgetId} 0 R`).join(" ");
    const tooltip = first.tooltip ? ` /TU ${context.string(first.tooltip, group.fieldId)}` : "";
    const maxLength = group.type === "text" && first.maxLength !== undefined ? ` /MaxLen ${Math.max(0, Math.floor(first.maxLength))}` : "";
    const defaultPart = group.type === "text" || group.type === "choice" ? value.defaultPart : "";
    const valuePart = value.fieldValue ? ` /V ${value.fieldValue}` : "";
    const da = context.string(defaultAppearance(Math.max(6, first.fontSize ?? 12)), group.fieldId);
    const fieldDict = `<< /FT /${fieldTypeName(group.type)} /T ${context.string(group.name, group.fieldId)} /Ff ${flags}`
        + `${tooltip}${maxLength}${optionArray(group, context)} /Kids [${kids}]${valuePart}${defaultPart}`
        + ` /DA ${da} >>`;
    context.beginObject(group.fieldId);
    context.write(`${fieldDict}\n`);
    context.endObject();
    group.entries.forEach((entry) =>
    {
        let checked = true;
        if(group.type === "radio") { checked = entry === selected; }
        if(group.type === "checkbox") { checked = checkboxChecked(entry.field); }
        writeWidget(group, entry, context, fontId, checked);
    });
};

export const acroFormPart = (groups: FormGroup[], fontId: number, stringAt: (value: string, objectNumber: number) => string): string =>
{
    if(groups.length === 0) { return ""; }
    const fields = groups.map((group) => `${group.fieldId} 0 R`).join(" ");
    return `/AcroForm << /Fields [${fields}] /DR << /Font << /Helv ${fontId} 0 R >> >> /DA ${stringAt(defaultAppearance(0), 1)} /NeedAppearances false >>`;
};

export const writeFormObjects = (groups: FormGroup[], fontId: number, context: FormWriteContext): void =>
{
    if(groups.length === 0) { return; }
    for(const group of groups) { writeGroup(group, context, fontId); }
    context.beginObject(fontId);
    context.write("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n");
    context.endObject();
};
