import { PAPER_SIZES_MM } from "../shared/paper";
import type { EditorFormat } from "./types";

export type EditorFieldType = "text" | "number" | "checkbox" | "select" | "textarea" | "color";

export interface EditorFieldOption
{
    value: string;
    label: string;
}

export interface EditorField
{
    path: string;
    label: string;
    type: EditorFieldType;
    group: string;
    formats?: EditorFormat[];
    options?: EditorFieldOption[];
    min?: number;
    max?: number;
    step?: number;
    placeholder?: string;
    hint?: string;
}

export interface EditorGroup
{
    id: string;
    title: string;
    formats?: EditorFormat[];
    hint?: string;
}

const optionsFrom = (values: string[]): EditorFieldOption[] =>
{
    return values.map((value) => ({ value, label: value }));
};

const paperOptions = (): EditorFieldOption[] =>
{
    return Object.keys(PAPER_SIZES_MM).map((name) => ({ value: name, label: name.toUpperCase() }));
};

export const EDITOR_GROUPS: EditorGroup[] = [
    { id: "book", title: "Book details" },
    { id: "style", title: "Shared style", hint: "Applied to PDF, EPUB and the reader." },
    { id: "features", title: "Features" },
    { id: "decorations", title: "Chapter decorations", hint: "Epitaph above or below each chapter heading, and signoff at chapter end. Chapters can also set epitaph or signoff in frontmatter." },
    { id: "pdf", title: "PDF layout", formats: ["pdf"] },
    { id: "epub", title: "EPUB options", formats: ["epub"] },
    { id: "reader", title: "Reader options", formats: ["reader"] },
    { id: "cover", title: "Cover design", formats: ["cover", "wrap"], hint: "Full layer design lives in cover.layers in Config JSON." },
    { id: "strings", title: "Strings" },
];

export const EDITOR_FIELDS: EditorField[] = [
    { path: "metadata.title", label: "Title", type: "text", group: "book", placeholder: "Book title" },
    { path: "metadata.subtitle", label: "Subtitle", type: "text", group: "book" },
    { path: "metadata.author", label: "Author", type: "text", group: "book" },
    { path: "metadata.language", label: "Language", type: "text", group: "book", placeholder: "en" },
    { path: "metadata.identifier", label: "Identifier", type: "text", group: "book" },
    { path: "metadata.publisher", label: "Publisher", type: "text", group: "book" },
    { path: "metadata.rights", label: "Rights", type: "text", group: "book" },
    { path: "metadata.cover", label: "Cover file", type: "text", group: "book", placeholder: "cover.png" },
    { path: "metadata.description", label: "Description", type: "textarea", group: "book" },

    { path: "style.fontFamily", label: "Font family", type: "text", group: "style", placeholder: "Georgia, serif" },
    { path: "style.fontSize", label: "Base font size", type: "number", group: "style", min: 6, max: 48, step: 0.5, hint: "PDF points; reader pixels." },
    { path: "style.lineHeight", label: "Line height", type: "number", group: "style", min: 0.8, max: 3, step: 0.05 },
    { path: "style.paragraphSpacing", label: "Paragraph spacing", type: "number", group: "style", min: 0, max: 80, step: 1, hint: "PDF points." },
    { path: "style.colors.text", label: "Text color", type: "color", group: "style", placeholder: "#111111" },
    { path: "style.colors.background", label: "Background", type: "color", group: "style", placeholder: "#ffffff" },
    { path: "style.colors.accent", label: "Accent", type: "color", group: "style", placeholder: "#b4532a" },
    { path: "style.colors.muted", label: "Muted text", type: "color", group: "style", placeholder: "#666666" },
    { path: "style.css", label: "Custom CSS", type: "textarea", group: "style", placeholder: "body { letter-spacing: 0.01em; }" },

    { path: "features.cover", label: "Include cover", type: "checkbox", group: "features" },
    { path: "features.toc", label: "Include table of contents", type: "checkbox", group: "features" },
    { path: "features.outline", label: "PDF outline bookmarks", type: "checkbox", group: "features", formats: ["pdf"] },

    { path: "content.epitaph.mode", label: "Epitaph mode", type: "select", group: "decorations", options: optionsFrom(["explicit", "all"]), hint: "explicit uses the chapters that set it; all applies the pattern to every matching chapter." },
    { path: "content.epitaph.placement", label: "Epitaph placement", type: "select", group: "decorations", options: optionsFrom(["below", "above"]) },
    { path: "content.epitaph.layout", label: "Epitaph layout", type: "select", group: "decorations", options: optionsFrom(["stack", "inline"]) },
    { path: "content.epitaph.text", label: "Epitaph text", type: "text", group: "decorations", placeholder: "{{value}}" },
    { path: "content.epitaph.template", label: "Epitaph template", type: "text", group: "decorations", placeholder: "Chapter {{number}}" },
    { path: "content.epitaph.param", label: "Epitaph frontmatter key", type: "text", group: "decorations", placeholder: "badge" },
    { path: "content.epitaph.image", label: "Epitaph image", type: "text", group: "decorations", placeholder: "images/icon.png" },
    { path: "content.epitaph.imageAlt", label: "Epitaph image alt", type: "text", group: "decorations" },
    { path: "content.epitaph.html", label: "Epitaph HTML", type: "textarea", group: "decorations" },
    { path: "content.epitaph.class", label: "Epitaph CSS class", type: "text", group: "decorations" },
    { path: "content.epitaph.values", label: "Epitaph values", type: "textarea", group: "decorations", placeholder: "[\"One\", \"Two\"] or a, b, c" },
    { path: "content.epitaph.chapterNumber", label: "Use chapter number", type: "checkbox", group: "decorations" },
    { path: "content.epitaph.counter", label: "Epitaph counter", type: "text", group: "decorations", placeholder: "true or 1,2" },
    { path: "content.epitaph.style.marginTop", label: "Epitaph top margin", type: "text", group: "decorations", placeholder: "0.35em" },
    { path: "content.epitaph.style.marginBottom", label: "Epitaph bottom margin", type: "text", group: "decorations", placeholder: "1.5em" },
    { path: "content.epitaph.style.imageWidth", label: "Epitaph image width", type: "text", group: "decorations", placeholder: "100%" },
    { path: "content.epitaph.style.gap", label: "Epitaph inline gap", type: "text", group: "decorations", placeholder: "0.5em" },
    { path: "content.epitaph.style.textFontFamily", label: "Epitaph text font", type: "text", group: "decorations" },
    { path: "content.epitaph.style.textFontSize", label: "Epitaph text size", type: "text", group: "decorations", placeholder: "1.25em" },
    { path: "content.epitaph.style.textColor", label: "Epitaph text color", type: "color", group: "decorations" },
    { path: "content.signoff.mode", label: "Signoff mode", type: "select", group: "decorations", options: optionsFrom(["explicit", "all"]) },
    { path: "content.signoff.layout", label: "Signoff layout", type: "select", group: "decorations", options: optionsFrom(["stack", "inline"]) },
    { path: "content.signoff.text", label: "Signoff text", type: "text", group: "decorations", placeholder: "{{value}}" },
    { path: "content.signoff.template", label: "Signoff template", type: "text", group: "decorations" },
    { path: "content.signoff.param", label: "Signoff frontmatter key", type: "text", group: "decorations" },
    { path: "content.signoff.image", label: "Signoff image", type: "text", group: "decorations" },
    { path: "content.signoff.imageAlt", label: "Signoff image alt", type: "text", group: "decorations" },
    { path: "content.signoff.html", label: "Signoff HTML", type: "textarea", group: "decorations" },
    { path: "content.signoff.class", label: "Signoff CSS class", type: "text", group: "decorations" },
    { path: "content.signoff.values", label: "Signoff values", type: "textarea", group: "decorations" },
    { path: "content.signoff.chapterNumber", label: "Use chapter number", type: "checkbox", group: "decorations" },
    { path: "content.signoff.counter", label: "Signoff counter", type: "text", group: "decorations", placeholder: "true or 1,2" },
    { path: "content.signoff.style.marginTop", label: "Signoff top margin", type: "text", group: "decorations" },
    { path: "content.signoff.style.marginBottom", label: "Signoff bottom margin", type: "text", group: "decorations" },
    { path: "content.signoff.style.imageWidth", label: "Signoff image width", type: "text", group: "decorations" },

    { path: "outputs.pdf.page.preset", label: "Page size", type: "select", group: "pdf", options: paperOptions() },
    { path: "outputs.pdf.page.orientation", label: "Orientation", type: "select", group: "pdf", options: optionsFrom(["portrait", "landscape"]) },
    { path: "outputs.pdf.page.margin", label: "Margins", type: "text", group: "pdf", placeholder: "20mm", hint: "Top, right, bottom, left. For example: 20mm or 20mm 15mm." },
    { path: "outputs.pdf.typography.font", label: "PDF font", type: "select", group: "pdf", options: optionsFrom(["Helvetica", "Times-Roman", "Courier"]) },
    { path: "outputs.pdf.typography.fontSize", label: "PDF font size", type: "number", group: "pdf", min: 6, max: 36, step: 0.5 },
    { path: "outputs.pdf.typography.lineHeight", label: "PDF line height", type: "number", group: "pdf", min: 0.8, max: 3, step: 0.05 },
    { path: "outputs.pdf.typography.paragraphSpacing", label: "PDF paragraph spacing", type: "number", group: "pdf", min: 0, max: 60, step: 1 },
    { path: "outputs.pdf.typography.headingScale", label: "Heading scale", type: "number", group: "pdf", min: 0.5, max: 2, step: 0.05 },
    { path: "outputs.pdf.typography.align", label: "Alignment", type: "select", group: "pdf", options: optionsFrom(["left", "center", "right"]) },
    { path: "outputs.pdf.typography.textColor", label: "PDF text color", type: "color", group: "pdf", placeholder: "#111111" },
    { path: "outputs.pdf.typography.headingColor", label: "Heading color", type: "color", group: "pdf", placeholder: "#000000" },
    { path: "outputs.pdf.typography.mutedColor", label: "Muted color", type: "color", group: "pdf", placeholder: "#666666" },
    { path: "outputs.pdf.header.left", label: "Header left", type: "text", group: "pdf", placeholder: "{{title}}" },
    { path: "outputs.pdf.header.center", label: "Header center", type: "text", group: "pdf", placeholder: "{{chapter}}" },
    { path: "outputs.pdf.header.right", label: "Header right", type: "text", group: "pdf" },
    { path: "outputs.pdf.footer.left", label: "Footer left", type: "text", group: "pdf", placeholder: "{{author}}" },
    { path: "outputs.pdf.footer.center", label: "Footer center", type: "text", group: "pdf" },
    { path: "outputs.pdf.footer.right", label: "Footer right", type: "text", group: "pdf", placeholder: "{{page}}" },
    { path: "outputs.pdf.pageNumbers", label: "Page numbers", type: "checkbox", group: "pdf" },
    { path: "outputs.pdf.cover", label: "PDF cover page", type: "checkbox", group: "pdf" },
    { path: "outputs.pdf.toc", label: "PDF contents pages", type: "checkbox", group: "pdf" },
    { path: "outputs.pdf.outline", label: "PDF bookmarks", type: "checkbox", group: "pdf" },
    { path: "outputs.pdf.chapterPageBreaks", label: "New page per chapter", type: "checkbox", group: "pdf" },

    { path: "outputs.epub.layout", label: "Layout", type: "select", group: "epub", options: optionsFrom(["reflowable", "fixed"]) },
    { path: "outputs.epub.identifier", label: "EPUB identifier", type: "text", group: "epub" },
    { path: "outputs.epub.css", label: "EPUB CSS", type: "textarea", group: "epub", placeholder: "p { orphans: 2; }" },
    { path: "outputs.epub.cover", label: "EPUB cover page", type: "checkbox", group: "epub" },
    { path: "outputs.epub.toc", label: "EPUB navigation", type: "checkbox", group: "epub" },
    { path: "outputs.epub.spread", label: "Fixed-layout spread", type: "select", group: "epub", options: optionsFrom(["auto", "none", "landscape", "portrait", "both"]) },
    { path: "outputs.epub.pageWidth", label: "Fixed page width", type: "number", group: "epub", min: 200, max: 4000, step: 50 },
    { path: "outputs.epub.pageHeight", label: "Fixed page height", type: "number", group: "epub", min: 200, max: 4000, step: 50 },

    { path: "outputs.reader.theme", label: "Theme", type: "select", group: "reader", options: optionsFrom(["auto", "light", "dark", "sepia"]) },
    { path: "outputs.reader.fontSize", label: "Reader font size", type: "number", group: "reader", min: 10, max: 36, step: 1 },
    { path: "outputs.reader.mode", label: "Reading mode", type: "select", group: "reader", options: optionsFrom(["scroll", "paged"]) },
    { path: "outputs.reader.progress", label: "Progress display", type: "select", group: "reader", options: optionsFrom(["scroll", "pages", "both", "none"]) },
    { path: "outputs.reader.controls", label: "Show controls", type: "checkbox", group: "reader" },
    { path: "outputs.reader.height", label: "Reader height", type: "text", group: "reader", placeholder: "560px" },
    { path: "outputs.reader.persistKey", label: "Persist key", type: "text", group: "reader", placeholder: "my-book" },

    { path: "cover.trim", label: "Trim size", type: "text", group: "cover", formats: ["cover", "wrap"], placeholder: "5.5x8.5in" },
    { path: "cover.dpi", label: "DPI", type: "number", group: "cover", formats: ["cover", "wrap"], min: 72, max: 600, step: 1 },
    { path: "cover.pages", label: "Page count", type: "number", group: "cover", formats: ["cover", "wrap"], min: 1, max: 3000, step: 1, hint: "Interior pages. Also read from the built PDF for wraps." },
    { path: "cover.image", label: "Front image", type: "text", group: "cover", formats: ["cover", "wrap"], placeholder: "art/painting.webp" },
    { path: "cover.blurb", label: "Back blurb", type: "textarea", group: "cover", formats: ["cover", "wrap"] },
    { path: "cover.lossless", label: "Lossless outputs", type: "checkbox", group: "cover", formats: ["cover", "wrap"] },

    { path: "strings.tocTitle", label: "Contents title", type: "text", group: "strings", placeholder: "Contents" },
];
