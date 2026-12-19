import { expect, test } from "bun:test";

const loadModule = async (name: string): Promise<Record<string, unknown>> => await import(name);

test("planned reader module exports mountReader", async () =>
{
    const mod = await loadModule("@pandaqi/pq-webprint/reader");
    expect(typeof mod.mountReader).toBe("function");
});

test("planned EPUB module exports reflowable and fixed-layout builders", async () =>
{
    const mod = await loadModule("@pandaqi/pq-webprint/epub");
    expect(typeof mod.buildReflowableEpub).toBe("function");
    expect(typeof mod.buildFixedLayoutEpub).toBe("function");
});
