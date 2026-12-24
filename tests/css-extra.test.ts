import { describe, expect, test } from "bun:test";
import {
    absolutizeCssUrls,
    buildPrintGeometryCss,
    classifyMedia,
    evaluateContent,
    evaluateStringSet,
    formatCounter,
    loadStyleSheets,
    mediaMatchesPrint,
    parseContent,
    parsePageBody,
    parseLength,
    parsePageRules,
    parsePageSelectors,
    parsePageSize,
    parseStringSet,
    parseStylesheet,
    processStyleSheets,
    resolvePageBox,
    scopeSelectorList,
    selectorMatches,
} from "@pandaqi/pq-webprint/paginate";

describe("CSS parser edge cases", () =>
{
    test("parses nested at-rules and a final rule without trailing newline", () =>
    {
        const nodes = parseStylesheet('@supports (display: grid) { @media print { .a { color: red; } } } .b {} .c { color: blue }');
        expect(nodes.map((node) => node.type === "rule" ? "rule" : `at:${node.name}`)).toEqual([
            "at:supports", "rule", "rule",
        ]);
        const first = nodes[0];
        expect(first.type).toBe("at");
        if(first.type === "at")
        {
            expect(first.prelude).toBe("(display: grid)");
            expect(parseStylesheet(first.body ?? "").map((node) => node.type === "rule" ? "rule" : node.name)).toEqual(["media"]);
        }
        const last = nodes[2];
        expect(last.type).toBe("rule");
        if(last.type === "rule") { expect(last.body.trim()).toBe("color: blue"); }
    });

    test("parsePageBody skips unknown at-rules and keeps declarations around stray semicolons", () =>
    {
        const body = parsePageBody('size: 120px 80px; ; color: red; @top-left { content: "a;b"; } @bogus { content: "ignored"; } @bottom-right { content: counter(page); }');
        expect(body.declarations).toEqual([["size", "120px 80px"], ["color", "red"]]);
        expect(body.marginBoxes.map((box) => box.name)).toEqual(["top-left", "bottom-right"]);
        expect(body.marginBoxes[0].declarations).toEqual([["content", "\"a;b\""]]);
        expect(body.marginBoxes[1].declarations).toEqual([["content", "counter(page)"]]);
    });

    test("parseDeclarations ignores empty entries and trims property names and values", () =>
    {
        expect(parsePageBody("  ;;  margin-top : 4px ;  ").declarations).toEqual([["margin-top", "4px"]]);
    });

    test("parseLength supports q, pc, pt, em and rem", () =>
    {
        expect(parseLength("4q")).toBeCloseTo(4 * 96 / 101.6, 6);
        expect(parseLength("2pc")).toBe(32);
        expect(parseLength("9pt")).toBe(12);
        expect(parseLength("2em")).toBe(32);
        expect(parseLength("1.5rem")).toBe(24);
    });
});

describe("page size edge cases", () =>
{
    test("supports all named paper sizes", () =>
    {
        const cases = [
            { name: "a3", width: 297, height: 420 },
            { name: "a5", width: 148, height: 210 },
            { name: "a6", width: 105, height: 148 },
            { name: "b4", width: 250, height: 353 },
            { name: "b5", width: 176, height: 250 },
            { name: "jis-b4", width: 257, height: 364 },
            { name: "jis-b5", width: 182, height: 257 },
            { name: "legal", width: 215.9, height: 355.6 },
            { name: "ledger", width: 279.4, height: 431.8 },
        ];
        for(const item of cases)
        {
            const size = parsePageSize(item.name);
            expect(size.width).toBeCloseTo(item.width * 96 / 25.4, 2);
            expect(size.height).toBeCloseTo(item.height * 96 / 25.4, 2);
        }
    });

    test("handles orientation, auto, invalid names and invalid explicit dimensions", () =>
    {
        expect(parsePageSize("letter landscape")).toEqual({ width: 1056, height: 816 });
        expect(parsePageSize("landscape auto")).toEqual({ width: 1056, height: 816 });
        expect(parsePageSize("auto")).toEqual({ width: 816, height: 1056 });
        expect(parsePageSize("unknown")).toEqual({ width: 816, height: 1056 });
        expect(parsePageSize("200px 100px portrait")).toEqual({ width: 100, height: 200 });
        expect(parsePageSize("0px 300px")).toEqual({ width: 816, height: 300 });
    });
});

describe("page rules edge cases", () =>
{
    test("resolves percentage margins and clamps oversized margins", () =>
    {
        const rules = parsePageRules(`
            @page { size: 100px 200px; margin: 10% 40% 20% 40%; }
            @page :first { size: 100px 200px; margin: 200px; }
        `);
        const percent = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
        expect(percent.margins).toEqual({ top: 20, right: 40, bottom: 40, left: 40 });
        const clamped = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
        expect(clamped.margins).toEqual({ top: 80, right: 40, bottom: 80, left: 40 });
    });

    test("cascades margin boxes across specificity and order", () =>
    {
        const rules = parsePageRules(`
            @page { size: 120px 160px; margin: 10px 20px 30px; @top-left { content: "base"; color: black; } }
            @page :first { @top-left { content: "first"; } }
            @page wide { @top-left { content: "wide"; } }
        `);
        const second = resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false });
        expect(second.margins).toEqual({ top: 10, right: 20, bottom: 30, left: 20 });
        expect(second.marginBoxes["top-left"]).toEqual({ content: "\"base\"", color: "black" });

        const first = resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false });
        expect(first.marginBoxes["top-left"]?.content).toBe("\"first\"");
        expect(first.marginBoxes["top-left"]?.color).toBe("black");

        const wideFirst = resolvePageBox(rules, { name: "wide", pageNumber: 1, isBlank: false });
        expect(wideFirst.marginBoxes["top-left"]?.content).toBe("\"wide\"");
        const wideSecond = resolvePageBox(rules, { name: "wide", pageNumber: 2, isBlank: false });
        expect(wideSecond.marginBoxes["top-left"]?.content).toBe("\"wide\"");
    });

    test("selectorMatches handles multiple pseudos and unqualified selectors", () =>
    {
        const selectors = parsePageSelectors(":first, :blank");
        expect(selectors.length).toBe(2);
        const unqualified = parsePageSelectors("")[0];
        expect(selectorMatches(unqualified, { name: "wide", pageNumber: 5, isBlank: false })).toBe(true);
        const combo = parsePageSelectors("wide :first")[0];
        expect(selectorMatches(combo, { name: "other", pageNumber: 1, isBlank: false })).toBe(false);
        expect(selectorMatches(combo, { name: "wide", pageNumber: 2, isBlank: false })).toBe(false);
    });

    test("collects rules in order across media blocks and arrays, ignoring screen blocks", () =>
    {
        const rules = parsePageRules([
            "@page { margin: 1px; }",
            "@media screen { @page { size: 1px 1px; } } @media print { @page :first { margin: 2px; } }",
            "@page wide { size: 90px 50px; }",
        ]);
        expect(rules.map((rule) => rule.order)).toEqual([0, 1, 2]);
        expect(rules[1].selectors[0].pseudos).toEqual(["first"]);
    });

    test("buildPrintGeometryCss covers base and pseudo-class page rules per distinct page name", () =>
    {
        const rules = parsePageRules(`
            @page { size: 120px 200px; margin: 5px; }
            @page wide { size: 400px 200px; }
        `);
        const boxes = [
            resolvePageBox(rules, { name: null, pageNumber: 1, isBlank: false }),
            resolvePageBox(rules, { name: null, pageNumber: 2, isBlank: false }),
            resolvePageBox(rules, { name: "wide", pageNumber: 1, isBlank: false }),
        ];
        const pseudos = ["", " :first", " :left", " :right", " :blank"];
        const expected = [
            ...pseudos.map((pseudo) => `@page${pseudo} { size: 120px 200px; margin: 0; }`),
            ...pseudos.map((pseudo) => `@page wide${pseudo} { size: 400px 200px; margin: 0; }`),
        ].join("\n");
        expect(buildPrintGeometryCss(boxes)).toBe(expected);
    });
});

describe("media query edge cases", () =>
{
    test("classifies speech, negations, feature-only and comma lists", () =>
    {
        expect(classifyMedia("only screen")).toBe("screen");
        expect(classifyMedia("screen and (color)")).toBe("screen");
        expect(classifyMedia("speech")).toBe("screen");
        expect(classifyMedia("not speech")).toBe("print");
        expect(classifyMedia("(color)")).toBe("conditional");
        expect(classifyMedia("print, not screen")).toBe("print");
        expect(classifyMedia("print, speech")).toBe("conditional");
    });

    test("mediaMatchesPrint handles screen-only and alternative queries", () =>
    {
        expect(mediaMatchesPrint("only screen")).toBe(false);
        expect(mediaMatchesPrint("speech")).toBe(false);
        expect(mediaMatchesPrint("screen, print")).toBe(true);
        expect(mediaMatchesPrint("print and (color)")).toBe(true);
        expect(mediaMatchesPrint("(max-width: 1px)")).toBe(true);
    });
});

describe("content edge cases", () =>
{
    test("parses escapes, quotes, ignored tokens and empty functions", () =>
    {
        const parts = parseContent(String.raw`"a\"b" "line\nend" "x\\y" open-quote close-quote`);
        expect(parts).toEqual([
            { type: "text", value: "a\"b" },
            { type: "text", value: "line\nend" },
            { type: "text", value: "x\\y" },
            { type: "text", value: "\u201C" },
            { type: "text", value: "\u201D" },
        ]);
        expect(parseContent('bogus-fn(1) "kept" other')).toEqual([{ type: "text", value: "kept" }]);
        expect(parseContent("counter()")).toEqual([]);
    });

    test("evaluates content() text, missing attributes and absent elements", () =>
    {
        const env = {
            page: 2,
            pages: 5,
            strings: () => "S",
            element: { getAttribute: () => null, textContent: "  Hello \n world " },
        };
        expect(evaluateContent(parseContent('content() " " content(before) attr(missing) counter(unknown)'), env)).toBe(
            "Hello world Hello world",
        );
        const bare = { page: 1, pages: 1, strings: () => "" };
        expect(evaluateContent(parseContent('"x" open-quote attr(missing)'), bare)).toBe("x\u201C");
    });

    test("formats out-of-range and unknown counter styles", () =>
    {
        expect(formatCounter(0, "lower-roman")).toBe("0");
        expect(formatCounter(-2, "upper-alpha")).toBe("-2");
        expect(formatCounter(7, "bogus")).toBe("7");
        expect(formatCounter(52, "lower-alpha")).toBe("az");
        expect(formatCounter(26, "upper-alpha")).toBe("Z");
    });

    test("parseStringSet skips invalid entries and evaluates missing attributes", () =>
    {
        expect(parseStringSet("initial, inherit, none")).toEqual([]);
        expect(parseStringSet('none, "bad" x, head "Part " content(text)').map((assignment) => assignment.name)).toEqual(["head"]);
        const assignments = parseStringSet('head "Part " attr(data-n)');
        expect(assignments.length).toBe(1);
        const element = { getAttribute: () => null, textContent: "Ignored" };
        expect(evaluateStringSet(assignments[0].parts, element)).toBe("Part ");
    });
});

describe("style processing and collection edge cases", () =>
{
    test("scopes wrapper at-rules and preserves unscoped print at-rules", () =>
    {
        const processed = processStyleSheets([{
            css: `
                @supports (display: grid) { .a { color: red; } }
                @layer base { .b { color: blue; } }
                @container card (min-width: 100px) { .c { color: green; } }
                @font-face { font-family: Test; src: url(font.woff2); }
                @keyframes spin { from { opacity: 0; } to { opacity: 1; } }
                @property --x { syntax: "<color>"; inherits: false; initial-value: red; }
                @media print { @supports (display: grid) { .nested { color: pink; } } }
                @media screen { @page { size: 10px 10px; } }
            `,
            baseUrl: "https://example.test/styles/a.css",
        }]);
        expect(processed.injectedCss).toContain("@supports (display: grid) { .a { color: red; } }");
        expect(processed.injectedCss).toContain("@layer base { .b { color: blue; } }");
        expect(processed.injectedCss).toContain("@container card (min-width: 100px) { .c { color: green; } }");
        expect(processed.injectedCss).toContain("@supports (display: grid) { .webprint-output .nested");
        expect(processed.injectedCss).toContain("@font-face {");
        expect(processed.injectedCss).toContain("@keyframes spin {");
        expect(processed.injectedCss).toContain("@property --x {");
        expect(processed.injectedCss).toContain("@media screen { @page { size: 10px 10px; } }");
    });

    test("collects string-set and page names from print media across sheets in order", () =>
    {
        const processed = processStyleSheets([
            {
                css: `
                    @media screen { h2 { string-set: nope attr(x); } }
                    @media print { h2 { string-set: a attr(x), b content(text); page: wide; } }
                    .odd { page: wide; string-set: c "C"; }
                    @page { @top-left { content: string(a); } }
                `,
                baseUrl: "https://example.test/a.css",
            },
            { css: ".later { page: wide; }", baseUrl: "https://example.test/b.css" },
        ]);
        expect(processed.pageNameRules).toEqual([
            { selector: "h2", name: "wide", order: 0 },
            { selector: ".odd", name: "wide", order: 1 },
            { selector: ".later", name: "wide", order: 2 },
        ]);
        expect(processed.stringSetRules.map((rule) => [rule.selector, rule.name, rule.order])).toEqual([
            ["h2", "a", 0],
            ["h2", "b", 1],
            [".odd", "c", 2],
        ]);
    });

    test("scopeSelectorList handles combinators and duplicate selectors", () =>
    {
        expect(scopeSelectorList("section + p")).toBe(".webprint-output section + p");
        expect(scopeSelectorList("html > body > .a")).toBe(".webprint-output > .a");
        expect(scopeSelectorList(".a, .a")).toBe(".webprint-output .a, .webprint-output.a");
        expect(scopeSelectorList(".display-mode-dark > .x")).toBe(
            ".webprint-output .display-mode-dark > .x, .webprint-output.display-mode-dark > .x",
        );
    });

    test("absolutizeCssUrls rewrites uppercase URL(), quoted URLs and keeps comments", () =>
    {
        const css = `
            @import URL("../x.css");
            .a { background: url( 'img.png' ); }
            /* url(comment.png) */
            .b { background: URL(//cdn.test/a.png); }
        `;
        const result = absolutizeCssUrls(css, "https://example.test/a/b/main.css");
        expect(result).toContain('url("https://example.test/a/x.css")');
        expect(result).toContain('url("https://example.test/a/b/img.png")');
        expect(result).toContain("/* url(comment.png) */");
        expect(result).toContain("URL(//cdn.test/a.png)");
    });

    test("loadStyleSheets resolves explicit inputs, media wrappers and remote data URLs", async () =>
    {
        const remoteCss = ".remote { color: teal; background: url(img.png); }";
        const dataUrl = "data:text/css," + encodeURIComponent(remoteCss);
        const sheets = await loadStyleSheets([
            { css: ".local { background: url(images/a.png); }", media: "print", baseUrl: "https://example.test/styles/main.css" },
            ".plain { color: red; }",
            { url: dataUrl },
        ]);
        expect(sheets.length).toBe(3);
        expect(sheets[0].css).toBe('@media print {\n.local { background: url("https://example.test/styles/images/a.png"); }\n}');
        expect(sheets[0].baseUrl).toBe("https://example.test/styles/main.css");
        expect(sheets[1].css).toBe(".plain { color: red; }");
        expect(sheets[2].source).toBe(dataUrl);
        expect(sheets[2].baseUrl).toBe(dataUrl);
        expect(sheets[2].css).toContain(".remote");
        expect(await loadStyleSheets([])).toEqual([]);
        expect(await loadStyleSheets({ css: "   " })).toEqual([]);
        expect(await loadStyleSheets(undefined, undefined)).toEqual([]);
    });
});
