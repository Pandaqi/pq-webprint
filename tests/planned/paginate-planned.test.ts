import { expect, test } from "bun:test";
import {
    evaluateContent,
    loadStyleSheets,
    parseContent,
    parsePageRules,
    processStyleSheets,
    resolvePageBox,
} from "@pandaqi/pq-webprint/paginate";

test("planned :nth() page selectors resolve page numbers and formulas", () =>
{
    const rules = parsePageRules("@page :nth(2) { margin-top: 10px; } @page :nth(2n+1) { margin-left: 5px; }");
    const second = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
    const third = resolvePageBox(rules, { name: null, pageNumber: 3, isBlank: false });
    expect(second.margins.top).toBe(10);
    expect(second.margins.left).toBe(96);
    expect(third.margins.top).toBe(96);
    expect(third.margins.left).toBe(5);
});

test("planned @page bleed and marks are parsed and exposed on the resolved box", () =>
{
    const rules = parsePageRules("@page { size: 200px 300px; bleed: 3mm; marks: crop cross; }");
    const box = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
    const bleed = Reflect.get(box, "bleed");
    const marks = Reflect.get(box, "marks");
    expect(typeof bleed).toBe("number");
    expect(Number(bleed)).toBeCloseTo(3 * 96 / 25.4, 2);
    expect(Array.isArray(marks)).toBe(true);
    expect(marks).toContain("crop");
    expect(marks).toContain("cross");
});

test("planned target-counter() and leader() content parts are parsed", () =>
{
    const parts = parseContent('target-counter(attr(href), page) leader(". ") "\u2026"');
    const types: string[] = parts.map((part) => String(Reflect.get(part, "type")));
    expect(types).toContain("target-counter");
    expect(types).toContain("leader");
});

test("planned custom counters evaluate through ContentEnv.counters", () =>
{
    const parts = parseContent("counter(chapter)");
    const env = { page: 1, pages: 1, strings: () => "" };
    Reflect.set(env, "counters", { chapter: 3 });
    expect(evaluateContent(parts, env)).toBe("3");
});

test("planned @import resolution inlines imported stylesheets", async () =>
{
    const importedUrl = "data:text/css," + encodeURIComponent(".imported { color: red; }");
    const sheets = await loadStyleSheets([{
        css: `@import url("${importedUrl}"); .keep { color: blue; }`,
        baseUrl: "https://example.test/main.css",
    }]);
    const css = sheets.map((sheet) => sheet.css).join("\n");
    expect(css).not.toContain("@import");
    expect(css).toContain(".imported");
    expect(css).toContain(".keep");
});

test("planned footnote rules and @footnote page area are collected", () =>
{
    const processed = processStyleSheets([{
        css: ".footnote { float: footnote; } @page { @footnote { border-top: 1px solid black; } }",
        baseUrl: "https://example.test/main.css",
    }]);
    const footnoteRules = Reflect.get(processed, "footnoteRules");
    expect(Array.isArray(footnoteRules)).toBe(true);
    const rules: { selector: string }[] = footnoteRules;
    expect(rules.length).toBe(1);
    expect(rules[0].selector).toContain(".footnote");

    expect(processed.pageRules.length).toBe(1);
    const footnoteArea = Reflect.get(processed.pageRules[0], "footnoteArea");
    expect(Array.isArray(footnoteArea)).toBe(true);
    const declarations: unknown[] = footnoteArea;
    expect(declarations.length).toBeGreaterThan(0);
});
