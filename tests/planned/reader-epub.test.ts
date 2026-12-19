import { expect, test } from "bun:test";

const loadModule = async (name: string): Promise<Record<string, unknown>> => await import(name);

const callModuleFunction = async (
    mod: Record<string, unknown>,
    name: string,
    args: unknown[],
): Promise<unknown> =>
{
    const fn = Reflect.get(mod, name);
    if(typeof fn !== "function") { throw new Error(`missing function ${name}`); }
    return await Reflect.apply(fn, mod, args);
};

const checkEpubHeader = (result: unknown): string =>
{
    expect(result instanceof Uint8Array).toBe(true);
    const bytes = result as Uint8Array;
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(bytes[8] | (bytes[9] << 8)).toBe(0);
    const nameLength = bytes[26] | (bytes[27] << 8);
    const extraLength = bytes[28] | (bytes[29] << 8);
    expect(nameLength).toBe(8);
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.slice(30, 38)).toBe("mimetype");
    const dataStart = 30 + nameLength + extraLength;
    expect(text.slice(dataStart, dataStart + 20)).toBe("application/epub+zip");
    return text;
};

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

test("planned reader module exports mountReader", async () =>
{
    const mod = await loadModule("@pandaqi/pq-webprint/reader");
    expect(typeof mod.mountReader).toBe("function");
});

test("planned EPUB module builds a reflowable EPUB archive", async () =>
{
    const mod = await loadModule("@pandaqi/pq-webprint/epub");
    const result = await callModuleFunction(mod, "buildReflowableEpub", [{
        title: "Test Book",
        author: "Pandaqi",
        language: "en",
        identifier: "urn:uuid:test-book",
        chapters: [{ title: "One", html: "<p>Hello reader</p>" }],
    }]);
    const text = checkEpubHeader(result);
    expect(text).toContain("META-INF/container.xml");
    expect(text).toContain("EPUB/package.opf");
    expect(text).toContain("EPUB/nav.xhtml");
    expect(text).toContain("chapter-1.xhtml");
});

test("planned EPUB module builds a fixed-layout EPUB archive from image pages", async () =>
{
    const mod = await loadModule("@pandaqi/pq-webprint/epub");
    const png = Uint8Array.from(atob(PNG_1X1), (char) => char.charCodeAt(0));
    const result = await callModuleFunction(mod, "buildFixedLayoutEpub", [{
        title: "Fixed Book",
        language: "en",
        identifier: "urn:uuid:fixed-book",
        pageWidth: 100,
        pageHeight: 150,
        pages: [{ image: png, alt: "Page one" }],
    }]);
    const text = checkEpubHeader(result);
    expect(text).toContain("META-INF/container.xml");
    expect(text).toContain("EPUB/package.opf");
    expect(text).toContain("EPUB/nav.xhtml");
    expect(text).toContain("page-1.xhtml");
});
