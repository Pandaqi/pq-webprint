import { describe, expect, test } from "bun:test";
import {
    absolutizeCssUrls,
    classifyMedia,
    evaluateContent,
    evaluateStringSet,
    formatCounter,
    mediaMatchesPrint,
    parseContent,
    parseDeclarations,
    parseLength,
    parsePageBody,
    parsePageRules,
    parsePageSelectors,
    parsePageSize,
    parseStringSet,
    parseStylesheet,
    processStyleSheets,
    resolvePageBox,
    scopeSelectorList,
    selectorMatches,
    splitTopLevel,
    splitWhitespaceTopLevel,
    type ResolvedStyleSheet,
} from "@pandaqi/pq-webprint/paginate";

describe("CSS parser", () =>
{
    test("parses rules and at-rules, skipping comments and strings with braces", () =>
    {
        const css = `
            /* comment { } */
            .a { content: "}"; color: red; }
            @media print {
                .b { color: blue; }
            }
            @page :first { size: A4; @top-left { content: "x;{"; } }
            @charset "utf-8";
        `;
        const nodes = parseStylesheet(css);
        expect(nodes.map((node) => node.type === "rule" ? "rule" : `at:${node.name}`)).toEqual([
            "rule", "at:media", "at:page", "at:charset",
        ]);
        const rule = nodes[0];
        expect(rule.type).toBe("rule");
        if(rule.type === "rule")
        {
            expect(rule.prelude).toBe(".a");
            expect(parseDeclarations(rule.body)).toEqual([["content", "\"}\""], ["color", "red"]]);
        }
        const page = nodes[2];
        expect(page.type).toBe("at");
        if(page.type === "at")
        {
            expect(page.prelude).toBe(":first");
            const body = parsePageBody(page.body ?? "");
            expect(body.declarations).toEqual([["size", "A4"]]);
            expect(body.marginBoxes.length).toBe(1);
            expect(body.marginBoxes[0].name).toBe("top-left");
            expect(body.marginBoxes[0].declarations).toEqual([["content", "\"x;{\""]]);
        }
    });

    test("parseDeclarations handles !important, colons in values and missing semicolons", () =>
    {
        const declarations = parseDeclarations("background: url(data:image/png;base64,AAA); color: red !important; --x: y");
        expect(declarations).toEqual([
            ["background", "url(data:image/png;base64,AAA)"],
            ["color", "red"],
            ["--x", "y"],
        ]);
    });

    test("splits on top-level separators only", () =>
    {
        expect(splitTopLevel("a, b(x, y), 'c,d'", ",")).toEqual(["a", " b(x, y)", " 'c,d'"]);
        expect(splitWhitespaceTopLevel("10mm 20mm calc(1px + 2px) 'a b'")).toEqual(["10mm", "20mm", "calc(1px + 2px)", "'a b'"]);
    });

    test("stripComments preserves strings", () =>
    {
        const css = parseStylesheet(`.a { content: "/* not a comment */"; /* yes */ color: red; }`);
        const rule = css[0];
        expect(rule.type).toBe("rule");
        if(rule.type === "rule")
        {
            const declarations = parseDeclarations(rule.body);
            expect(declarations[0][1]).toBe("\"/* not a comment */\"");
            expect(declarations[1]).toEqual(["color", "red"]);
        }
    });
});

describe("media queries", () =>
{
    test("classifyMedia unwraps only print-only queries", () =>
    {
        expect(classifyMedia(undefined)).toBe("print");
        expect(classifyMedia("all")).toBe("print");
        expect(classifyMedia("print")).toBe("print");
        expect(classifyMedia("only print")).toBe("print");
        expect(classifyMedia("not screen")).toBe("print");
        expect(classifyMedia("screen")).toBe("screen");
        expect(classifyMedia("not print")).toBe("screen");
        expect(classifyMedia("(max-width: 600px)")).toBe("conditional");
        expect(classifyMedia("print and (color)")).toBe("conditional");
        expect(classifyMedia("print, screen")).toBe("conditional");
    });

    test("mediaMatchesPrint evaluates print and screen types", () =>
    {
        expect(mediaMatchesPrint("print")).toBe(true);
        expect(mediaMatchesPrint("screen")).toBe(false);
        expect(mediaMatchesPrint("screen, print")).toBe(true);
        expect(mediaMatchesPrint("not print")).toBe(false);
        expect(mediaMatchesPrint("not screen")).toBe(true);
        expect(mediaMatchesPrint("")).toBe(true);
    });
});

describe("lengths and page sizes", () =>
{
    test("parseLength converts units and percentages", () =>
    {
        expect(parseLength("96px")).toBe(96);
        expect(parseLength("1in")).toBe(96);
        expect(parseLength("25.4mm")).toBeCloseTo(96, 6);
        expect(parseLength("2.54cm")).toBeCloseTo(96, 6);
        expect(parseLength("72pt")).toBe(96);
        expect(parseLength("1pc")).toBe(16);
        expect(parseLength("50%", 200)).toBe(100);
        expect(parseLength("0")).toBe(0);
        expect(parseLength("10")).toBeNull();
        expect(parseLength("50%")).toBeNull();
        expect(parseLength("calc(1px)")).toBeNull();
    });

    test("parsePageSize handles named sizes, orientation and explicit lengths", () =>
    {
        const a4 = parsePageSize("A4");
        expect(a4.width).toBeCloseTo(210 * 96 / 25.4, 4);
        expect(a4.height).toBeCloseTo(297 * 96 / 25.4, 4);
        const landscape = parsePageSize("A4 landscape");
        expect(landscape.width).toBeCloseTo(a4.height, 4);
        expect(landscape.height).toBeCloseTo(a4.width, 4);
        const portrait = parsePageSize("landscape portrait 100px 200px");
        expect(portrait).toEqual({ width: 100, height: 200 });
        const explicit = parsePageSize("200px 100px landscape");
        expect(explicit).toEqual({ width: 200, height: 100 });
        const letter = parsePageSize("letter");
        expect(letter).toEqual({ width: 816, height: 1056 });
        const fallback = parsePageSize(undefined);
        expect(fallback).toEqual({ width: 816, height: 1056 });
    });
});

describe("@page rules", () =>
{
    const css = `
        @page {
            size: A4;
            margin: 20mm 15mm 20mm 15mm;
            @top-left { content: string(title); font-size: 9pt; }
            @bottom-right { content: counter(page) " / " counter(pages); }
        }
        @page :first { margin-top: 40mm; @top-left { content: "Cover"; } }
        @page :left { margin-left: 25mm; }
        @page :right { margin-right: 25mm; }
        @page wide { size: A4 landscape; }
        @page wide :first { margin-top: 10mm; }
        @page :blank { @top-left { content: none; } }
    `;

    test("parses selectors with names and pseudo-classes", () =>
    {
        expect(parsePageSelectors("")).toEqual([{ name: null, pseudos: [], specificity: 0 }]);
        expect(parsePageSelectors(":first")).toEqual([{ name: null, pseudos: ["first"], specificity: 1 }]);
        expect(parsePageSelectors("wide :first")).toEqual([{ name: "wide", pseudos: ["first"], specificity: 2 }]);
        expect(parsePageSelectors(":left, :right").length).toBe(2);
    });

    test("selectorMatches applies first, left, right, blank and name", () =>
    {
        const first = parsePageSelectors(":first")[0];
        expect(selectorMatches(first, { name: null, pageNumber: 1, isBlank: false })).toBe(true);
        expect(selectorMatches(first, { name: null, pageNumber: 2, isBlank: false })).toBe(false);

        const left = parsePageSelectors(":left")[0];
        expect(selectorMatches(left, { name: null, pageNumber: 2, isBlank: false })).toBe(true);
        expect(selectorMatches(left, { name: null, pageNumber: 3, isBlank: false })).toBe(false);

        const right = parsePageSelectors(":right")[0];
        expect(selectorMatches(right, { name: null, pageNumber: 1, isBlank: false })).toBe(true);
        expect(selectorMatches(right, { name: null, pageNumber: 2, isBlank: false })).toBe(false);

        const blank = parsePageSelectors(":blank")[0];
        expect(selectorMatches(blank, { name: null, pageNumber: 2, isBlank: true })).toBe(true);
        expect(selectorMatches(blank, { name: null, pageNumber: 2, isBlank: false })).toBe(false);

        const named = parsePageSelectors("wide")[0];
        expect(selectorMatches(named, { name: "wide", pageNumber: 4, isBlank: false })).toBe(true);
        expect(selectorMatches(named, { name: null, pageNumber: 4, isBlank: false })).toBe(false);

        const wideFirst = parsePageSelectors("wide :first")[0];
        expect(selectorMatches(wideFirst, { name: "wide", pageNumber: 1, isBlank: false })).toBe(true);
        expect(selectorMatches(wideFirst, { name: "wide", pageNumber: 2, isBlank: false })).toBe(false);
    });

    test("resolvePageBox applies cascade order, specificity and margin shorthands", () =>
    {
        const rules = parsePageRules(css);
        const page2 = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
        const a4 = parsePageSize("A4");
        expect(page2.width).toBeCloseTo(a4.width, 3);
        expect(page2.height).toBeCloseTo(a4.height, 3);
        // page 2 is a left page: base 15mm + :left 25mm; right stays 15mm; top 20mm
        expect(page2.margins.left).toBeCloseTo(25 * 96 / 25.4, 3);
        expect(page2.margins.right).toBeCloseTo(15 * 96 / 25.4, 3);
        expect(page2.margins.top).toBeCloseTo(20 * 96 / 25.4, 3);
        expect(page2.marginBoxes["top-left"]).toEqual({ content: "string(title)", "font-size": "9pt" });
        expect(page2.marginBoxes["bottom-right"]).toEqual({ content: "counter(page) \" / \" counter(pages)" });

        // page 1: :first overrides margin-top (more specific than bare @page) and top-left content
        const page1 = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
        expect(page1.margins.top).toBeCloseTo(40 * 96 / 25.4, 3);
        expect(page1.marginBoxes["top-left"]?.content).toBe("\"Cover\"");

        // named landscape page, first page of that name: wide + :first both apply
        const wide = resolvePageBox(rules, { name: "wide", pageNumber: 1, isBlank: false });
        expect(wide.width).toBeCloseTo(a4.height, 3);
        expect(wide.height).toBeCloseTo(a4.width, 3);
        expect(wide.margins.top).toBeCloseTo(10 * 96 / 25.4, 3);
        expect(wide.marginBoxes["top-left"]?.content).toBe("\"Cover\"");

        // blank page overrides the top-left content; other declarations from the base rule remain
        const blank = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: true });
        expect(blank.marginBoxes["top-left"]?.content).toBe("none");
    });

    test("resolvePageBox handles shorthand then longhand order and defaults", () =>
    {
        const rules = parsePageRules(`
            @page { margin: 10px 20px; margin-left: 30px; size: 500px 800px; }
            @page :first { margin: 5px; margin-bottom: 15px; }
        `);
        const second = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
        expect(second.margins).toEqual({ top: 10, right: 20, bottom: 10, left: 30 });
        const first = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
        expect(first.margins).toEqual({ top: 5, right: 5, bottom: 15, left: 5 });

        const defaultBox = resolvePageBox([], { name: null, pageNumber: 1, isBlank: false });
        expect(defaultBox.width).toBe(816);
        expect(defaultBox.height).toBe(1056);
        expect(defaultBox.margins).toEqual({ top: 96, right: 96, bottom: 96, left: 96 });
    });

    test("parsePageRules ignores screen-only media blocks", () =>
    {
        const rules = parsePageRules(`
            @media screen { @page { size: 100px 100px; } }
            @media print { @page { size: 200px 200px; } }
        `);
        expect(rules.length).toBe(1);
        expect(parsePageSize(rules[0].declarations[0][1])).toEqual({ width: 200, height: 200 });
    });
});

describe("content and string-set", () =>
{
    test("parseContent + evaluateContent handle counters, strings, attr and quotes", () =>
    {
        const parts = parseContent(`"Page " counter(page) " of " counter(pages, lower-roman) " - " string(section, last) " " attr(data-x) " " open-quote "q" close-quote`);
        expect(parts[0]).toEqual({ type: "text", value: "Page " });
        const env = {
            page: 4,
            pages: 12,
            strings: (name: string, policy: string) =>
            {
                expect(name).toBe("section");
                expect(policy).toBe("last");
                return "Setup";
            },
            element: { getAttribute: (name: string) => name === "data-x" ? "X" : null } as unknown as Element,
        };
        expect(evaluateContent(parts, env)).toBe("Page 4 of xii - Setup X \u201Cq\u201D");
    });

    test("parseContent returns nothing for none/normal and formatCounter styles work", () =>
    {
        expect(parseContent("none")).toEqual([]);
        expect(parseContent("normal")).toEqual([]);
        expect(formatCounter(9)).toBe("9");
        expect(formatCounter(9, "lower-roman")).toBe("ix");
        expect(formatCounter(1994, "upper-roman")).toBe("MCMXCIV");
        expect(formatCounter(1, "lower-alpha")).toBe("a");
        expect(formatCounter(27, "upper-alpha")).toBe("AA");
    });

    test("parseStringSet + evaluateStringSet support attr() and content()", () =>
    {
        const assignments = parseStringSet(`chapter attr(data-chapter), title content(text), fixed "Literal"`);
        expect(assignments.map((a) => a.name)).toEqual(["chapter", "title", "fixed"]);
        const element = {
            getAttribute: (name: string) => name === "data-chapter" ? "Chapter 2" : null,
            textContent: "  Hello   World \n",
        } as unknown as Element;
        expect(evaluateStringSet(assignments[0].parts, element)).toBe("Chapter 2");
        expect(evaluateStringSet(assignments[1].parts, element)).toBe("Hello World");
        expect(evaluateStringSet(assignments[2].parts, element)).toBe("Literal");
        expect(parseStringSet("none")).toEqual([]);
    });
});

describe("style processing and collection helpers", () =>
{
    const sheets: ResolvedStyleSheet[] = [
        {
            css: `
                @charset "utf-8";
                @import url("other.css");
                body { color: black; }
                @media print {
                    .no-print { display: none; }
                    @page { size: 300px 400px; }
                }
                @media screen { .only-screen { color: red; } }
                @media (max-width: 600px) { .responsive { color: blue; } }
                h2 { string-set: section attr(data-title); }
                @page { margin: 10px; @top-left { content: string(section); } }
                @page named { size: 400px 300px; }
                .landscape { page: named; break-before: page; }
            `,
            baseUrl: "https://example.com/styles/main.css",
        },
    ];

    test("processStyleSheets keeps print rules for print, scopes a preview copy and collects rules", () =>
    {
        const processed = processStyleSheets(sheets);
        expect(processed.injectedCss).toContain("body { color: black; }");
        // Original print block (minus @page) for real printing, plus a scoped copy for screen preview/measurement.
        expect(processed.injectedCss).toContain("@media print {");
        expect(processed.injectedCss).toContain(".webprint-output .no-print, .webprint-output.no-print { display: none; }");
        expect(processed.injectedCss).toContain("@media screen { .only-screen { color: red; } }");
        expect(processed.injectedCss).toContain("@media (max-width: 600px) { .responsive { color: blue; } }");
        expect(processed.injectedCss).not.toContain("@page");
        expect(processed.injectedCss).not.toContain("@import");
        expect(processed.injectedCss).not.toContain("@charset");

        expect(processed.pageRules.length).toBe(3);
        expect(processed.pageRules.map((rule) => rule.order)).toEqual([0, 1, 2]);
        expect(processed.stringSetRules).toEqual([
            { selector: "h2", name: "section", parts: [{ type: "attr", name: "data-title" }], order: 0 },
        ]);
        expect(processed.pageNameRules).toEqual([{ selector: ".landscape", name: "named", order: 0 }]);
    });

    test("scopeSelectorList maps html/body/:root onto the output and mirrors body-class rules", () =>
    {
        expect(scopeSelectorList("body")).toBe(".webprint-output");
        expect(scopeSelectorList("html")).toBe(".webprint-output");
        expect(scopeSelectorList(":root")).toBe(".webprint-output");
        expect(scopeSelectorList("body.dark > .x, html body .y")).toBe(".webprint-output.dark > .x, .webprint-output .y");
        expect(scopeSelectorList(":root body .a")).toBe(".webprint-output .a");
        expect(scopeSelectorList("html > .a")).toBe(".webprint-output > .a");
        expect(scopeSelectorList(".display-mode-dark, section .tile")).toBe(
            ".webprint-output .display-mode-dark, .webprint-output.display-mode-dark, .webprint-output section .tile",
        );
        expect(scopeSelectorList("a:hover, :is(.a, .b)")).toBe(".webprint-output a:hover, .webprint-output :is(.a, .b)");

        const processed = processStyleSheets([{
            css: `
                @media print {
                    body { background: rgb(9, 9, 9); font-size: 10pt; }
                    #live { display: none !important; }
                    .card > p { color: red; }
                    @page { size: A5; }
                }
                @media all { .global { color: green; } }
            `,
            baseUrl: "https://example.com/test.css",
        }]);
        expect(processed.injectedCss).toContain(".webprint-output { background: rgb(9, 9, 9); font-size: 10pt; }");
        expect(processed.injectedCss).toContain(".webprint-output #live { display: none !important; }");
        expect(processed.injectedCss).toContain(".webprint-output .card > p, .webprint-output.card > p { color: red; }");
        expect(processed.injectedCss).toContain("@media all { .global { color: green; } }");
        expect(processed.injectedCss).not.toContain("@page");
    });

    test("absolutizeCssUrls rewrites relative URLs and leaves absolute/data URLs alone", () =>
    {
        const css = `
            .a { background: url(../img/a.png); }
            .b { background: url("/root/b.png"); }
            .c { background: url("data:image/png;base64,AAA"); }
            .d { background: url(https://cdn.example.com/d.png); }
            .e { content: "url(not-a-url)"; }
        `;
        const result = absolutizeCssUrls(css, "https://example.com/styles/print/main.css");
        expect(result).toContain('url("https://example.com/styles/img/a.png")');
        expect(result).toContain('url("https://example.com/root/b.png")');
        expect(result).toContain('url("data:image/png;base64,AAA")');
        expect(result).toContain("url(https://cdn.example.com/d.png)");
        expect(result).toContain('content: "url(not-a-url)"');
    });
});
