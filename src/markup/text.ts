import { escapeHtmlText } from "./sanitize";

const CODE_START = /^(?: {4}|\t)/;

export const textToHtml = (text: string): string =>
{
    const normalized = text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
    const blocks = normalized.split(/\n[ \t]*\n+/).map((block) => block.replace(/^\n+|\n+$/g, "")).filter((block) => block.length > 0);
    const out: string[] = [];
    for(const block of blocks)
    {
        const lines = block.split("\n");
        if(lines.every((line) => CODE_START.test(line) || line.trim().length === 0))
        {
            const code = lines.map((line) => line.replace(/^(?: {4}|\t)/, "")).join("\n");
            out.push(`<pre><code>${escapeHtmlText(code)}</code></pre>`);
            continue;
        }
        const content = lines.map((line) => escapeHtmlText(line)).join("<br>");
        out.push(`<p>${content}</p>`);
    }
    return out.join("\n");
};
