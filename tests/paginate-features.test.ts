import { expect, test } from "bun:test";
import {
    buildPrintGeometryCss,
    evaluateContent,
    loadStyleSheets,
    parseContent,
    parsePageRules,
    processStyleSheets,
    resolvePageBox,
} from "@pandaqi/pq-webprint/paginate";

test(":nth() page selectors resolve page numbers and formulas", () =>
{
    const rules = parsePageRules("@page :nth(2) { margin-top: 10px; } @page :nth(2n+1) { margin-left: 5px; }");
    const second = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
    const third = resolvePageBox(rules, { name: null, pageNumber: 3, isBlank: false });
    expect(second.margins.top).toBe(10);
    expect(second.margins.left).toBe(96);
    expect(third.margins.top).toBe(96);
    expect(third.margins.left).toBe(5);
});

test(":nth() supports odd, even, negative and offset formulas", () =>
{
    const rules = parsePageRules("@page :nth(odd) { margin-top: 1px; } @page :nth(even) { margin-bottom: 2px; } @page :nth(-n+3) { margin-left: 3px; } @page :nth(3n-1) { margin-right: 4px; }");
    const first = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
    const second = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
    const fourth = resolvePageBox(rules, { name: null, pageNumber: 4, isBlank: false });
    const fifth = resolvePageBox(rules, { name: null, pageNumber: 5, isBlank: false });
    expect(first.margins.top).toBe(1);
    expect(first.margins.left).toBe(3);
    expect(second.margins.bottom).toBe(2);
    expect(second.margins.left).toBe(3);
    expect(second.margins.right).toBe(4);
    expect(fourth.margins.left).toBe(96);
    expect(fourth.margins.right).toBe(96);
    expect(fifth.margins.left).toBe(96);
    expect(fifth.margins.right).toBe(4);
});

test("@page bleed and marks are parsed and exposed on the resolved box", () =>
{
    const rules = parsePageRules("@page { size: 200px 300px; bleed: 3mm; marks: crop cross; }");
    const box = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
    expect(box.bleed).toBeCloseTo(3 * 96 / 25.4, 2);
    expect(box.marks).toContain("crop");
    expect(box.marks).toContain("cross");
    const geometry = buildPrintGeometryCss([box]);
    expect(geometry).toContain(`size: ${Math.round((200 + box.bleed * 2) * 1000) / 1000}px`);
});

test("@page bleed and marks default to zero and empty", () =>
{
    const box = resolvePageBox(parsePageRules("@page { margin: 10px; }"), { name: null, pageNumber: 1, isBlank: false });
    expect(box.bleed).toBe(0);
    expect(box.marks).toEqual([]);
    expect(box.footnoteArea).toEqual({});
});

test("target-counter() and leader() content parts are parsed and evaluated", () =>
{
    const parts = parseContent('target-counter("#chapter-2", page) leader(". ") "…"');
    const types: string[] = parts.map((part) => String(Reflect.get(part, "type")));
    expect(types).toContain("target-counter");
    expect(types).toContain("leader");
    const env = {
        page: 1, pages: 3, strings: () => "",
        targetCounters: (target: string, name: string) => target === "#chapter-2" && name === "page" ? "7" : undefined,
    };
    expect(evaluateContent(parts, env)).toBe("7. \u2026");
});

test("custom counters evaluate through ContentEnv.counters", () =>
{
    const parts = parseContent("counter(chapter) counter(chapter, upper-roman)");
    const env = { page: 1, pages: 1, strings: () => "" };
    Reflect.set(env, "counters", { chapter: 3 });
    expect(evaluateContent(parts, env)).toBe("3III");
    expect(evaluateContent(parseContent("counter(missing)"), env)).toBe("");
});

test("@import resolution inlines imported stylesheets and removes @import", async () =>
{
    const deepUrl = "data:text/css," + encodeURIComponent(".deep { margin: 0; }");
    const middleCss = `@import url("${deepUrl}"); .middle { color: green; }`;
    const importedUrl = "data:text/css," + encodeURIComponent(middleCss);
    const sheets = await loadStyleSheets([{
        css: `@import url("${importedUrl}"); @import "data:text/css,.quoted%7Bcolor%3Ared%7D" print; .keep { color: blue; }`,
        baseUrl: "https://example.test/main.css",
    }]);
    const css = sheets.map((sheet) => sheet.css).join("\n");
    expect(css).not.toContain("@import");
    expect(css).toContain(".deep");
    expect(css).toContain(".middle");
    expect(css).toContain(".keep");
    expect(css).toContain("@media print");
});

test("@import cycles and failures do not hang or crash", async () =>
{
    const selfUrl = "data:text/css," + encodeURIComponent('@import url("SELF"); .loop { color: red; }');
    const replaced = selfUrl;
    const sheets = await loadStyleSheets([{ css: `@import url("${replaced}"); .after { color: black; }`, baseUrl: "https://example.test/main.css" }]);
    const css = sheets.map((sheet) => sheet.css).join("\n");
    expect(css).toContain(".loop");
    expect(css).toContain(".after");
    expect(css).not.toContain("@import");
});

test("footnote rules and @footnote page area are collected", () =>
{
    const processed = processStyleSheets([{
        css: ".footnote { float: footnote; } .other { color: red; } @page { @footnote { border-top: 1px solid black; padding-top: 4px; } }",
        baseUrl: "https://example.test/main.css",
    }]);
    expect(processed.footnoteRules.length).toBe(1);
    expect(processed.footnoteRules[0].selector).toContain(".footnote");
    expect(processed.pageRules.length).toBe(1);
    expect(processed.pageRules[0].footnoteArea.length).toBe(2);
    expect(processed.pageRules[0].footnoteArea.map(([prop]) => prop)).toEqual(["border-top", "padding-top"]);
});
