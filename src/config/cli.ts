#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validatePrintConfig } from "./core/validate";
import { buildCoverFiles } from "./core/cover/book";
import { createChromeCoverRenderer } from "./core/cover/node";
import { buildBookFromFiles, loadPrintConfigFromFiles } from "./node";
import type { BookOutputFormat, ResolvedPrintConfig } from "./core/types";

interface ParsedArgs
{
    command: string;
    configPath?: string;
    flags: Record<string, string | true>;
}

const BOOLEAN_FLAGS = new Set(["--json", "--help", "-h", "--lossless"]);
const VALID_FORMATS: BookOutputFormat[] = ["pdf", "epub", "reader"];

const HELP_TEXT = `pq-webprint - build PDF, EPUB and reader output from a .printconfig file

Usage:
  pq-webprint validate <config> [--lang CODE]
  pq-webprint plan <config> [--lang CODE] [--json]
  pq-webprint build <config> [--lang CODE] [--out DIR] [--format pdf,epub,reader]
  pq-webprint cover <config> [--out DIR] [--pages N] [--edition LIST] [--platform LIST]
                           [--paper NAME] [--lossless] [--web-size N] [--json]

Options:
  --lang CODE       Language or locale code (default: from config or file name)
  --out DIR         Output directory (default: deliverables next to the config)
  --format LIST     Comma separated formats: pdf, epub, reader (default: enabled formats)
  --pages N         Interior page count for wraparounds (default: cover.pages)
  --edition LIST    Wrap editions to build (comma separated, from cover.editions)
  --platform LIST   Wrap platforms to build (comma separated, from cover.platforms)
  --paper NAME      Wrap paper name from the configured target papers
  --lossless        Also write lossless PNG and PDF files where supported
  --web-size N      Front cover WebP width in pixels (default: 900)
  --json            Print plan or cover summary as JSON
`;

const flagValue = (flags: Record<string, string | true>, ...names: string[]): string | undefined =>
{
    for(const name of names)
    {
        const value = flags[name];
        if(typeof value === "string") { return value; }
    }
    return undefined;
};

const flagEntry = (argv: string[], index: number): { value: string | true; next: number } =>
{
    const token = argv[index];
    const next = argv[index + 1];
    if(BOOLEAN_FLAGS.has(token) || next === undefined || next.startsWith("--")) { return { value: true, next: index + 1 }; }
    return { value: next, next: index + 2 };
};

const parseArgs = (argv: string[]): ParsedArgs =>
{
    const parsed: ParsedArgs = { command: "help", flags: {} };
    const first = argv[0];
    if(first && !first.startsWith("--")) { parsed.command = first; }
    let index = first && !first.startsWith("--") ? 1 : 0;
    while(index < argv.length)
    {
        const token = argv[index];
        if(token.startsWith("--"))
        {
            const entry = flagEntry(argv, index);
            parsed.flags[token] = entry.value;
            index = entry.next;
            continue;
        }
        if(!parsed.configPath) { parsed.configPath = token; }
        index += 1;
    }
    return parsed;
};

const listFlag = (flags: Record<string, string | true>, ...names: string[]): string[] | undefined =>
{
    const raw = flagValue(flags, ...names);
    if(!raw) { return undefined; }
    const values = raw.split(",").map((item) => item.trim().toLowerCase()).filter((item) => item.length > 0);
    return values.length > 0 ? values : undefined;
};

const numberFlag = (flags: Record<string, string | true>, ...names: string[]): number | undefined =>
{
    const raw = flagValue(flags, ...names);
    if(raw === undefined) { return undefined; }
    const value = Number(raw);
    if(!Number.isFinite(value) || value <= 0) { throw new Error(`Invalid number for ${names[0]}: ${raw}`); }
    return value;
};

const requestedLocale = (flags: Record<string, string | true>): string | undefined =>
{
    return flagValue(flags, "--lang", "--locale");
};

const requestedFormats = (flags: Record<string, string | true>): BookOutputFormat[] | "all" =>
{
    const raw = flagValue(flags, "--format");
    if(!raw) { return "all"; }
    const formats: BookOutputFormat[] = [];
    for(const item of raw.split(","))
    {
        const name = item.trim().toLowerCase();
        if(!name) { continue; }
        if(!VALID_FORMATS.includes(name as BookOutputFormat)) { throw new Error(`Unknown format: ${name}`); }
        formats.push(name as BookOutputFormat);
    }
    return formats.length > 0 ? formats : "all";
};

const enabledFormats = (config: ResolvedPrintConfig): BookOutputFormat[] =>
{
    const outputs = config.outputs ?? {};
    const formats: BookOutputFormat[] = [];
    if(outputs.pdf?.enabled !== false) { formats.push("pdf"); }
    if(outputs.epub?.enabled !== false) { formats.push("epub"); }
    if(outputs.reader?.enabled !== false) { formats.push("reader"); }
    return formats;
};

const slugify = (text: string): string =>
{
    const slug = text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return slug || "book";
};

const outputSlug = (config: ResolvedPrintConfig, locale: string): string =>
{
    const language = config.languages?.[locale];
    if(language?.slug) { return language.slug; }
    if(config.id) { return config.id; }
    return slugify(config.metadata?.title ?? "book");
};

const outputBase = (config: ResolvedPrintConfig, locale: string): string =>
{
    const slug = outputSlug(config, locale);
    return slug.endsWith(`-${locale}`) ? slug : `${slug}-${locale}`;
};

const pdfSummary = (config: ResolvedPrintConfig): string =>
{
    const pdf = config.outputs?.pdf ?? {};
    const page = pdf.page ?? {};
    const size = page.preset ?? (page.width && page.height ? `${page.width}x${page.height} ${page.unit ?? "in"}` : "default");
    const toc = pdf.toc === false ? "no toc" : "toc";
    return `pdf: ${size}, ${toc}`;
};

const epubSummary = (config: ResolvedPrintConfig): string =>
{
    const epub = config.outputs?.epub ?? {};
    const layout = epub.layout ?? "reflowable";
    const toc = epub.toc === false ? "no toc" : "toc";
    return `epub: ${layout}, ${toc}`;
};

const requireConfigPath = (parsed: ParsedArgs): string =>
{
    if(!parsed.configPath) { throw new Error("Missing config path. Run pq-webprint --help."); }
    return resolve(parsed.configPath);
};

const runValidate = async (parsed: ParsedArgs): Promise<void> =>
{
    const configPath = requireConfigPath(parsed);
    const config = await loadPrintConfigFromFiles(configPath, {
        baseDir: dirname(resolve(configPath)),
        locale: requestedLocale(parsed.flags),
    });
    const problems = validatePrintConfig(config);
    if(problems.length > 0) { throw new Error(`Invalid printconfig: ${problems.join("; ")}`); }
    console.log(`Valid printconfig: ${config.metadata?.title ?? "(untitled)"}`);
    console.log(`Locale: ${config.locale}`);
    console.log(`Formats: ${enabledFormats(config).join(", ")}`);
};

const runPlan = async (parsed: ParsedArgs): Promise<void> =>
{
    const configPath = requireConfigPath(parsed);
    const config = await loadPrintConfigFromFiles(configPath, {
        baseDir: dirname(resolve(configPath)),
        locale: requestedLocale(parsed.flags),
    });
    const formats = enabledFormats(config);
    if(parsed.flags["--json"])
    {
        console.log(JSON.stringify({
            id: config.id,
            locale: config.locale,
            metadata: config.metadata,
            formats,
            outputs: config.outputs,
        }, null, 2));
        return;
    }
    console.log(`Title: ${config.metadata?.title ?? "(untitled)"}`);
    console.log(`Author: ${config.metadata?.author ?? "(unknown)"}`);
    console.log(`Locale: ${config.locale}`);
    console.log(`Formats: ${formats.join(", ")}`);
    if(formats.includes("pdf")) { console.log(pdfSummary(config)); }
    if(formats.includes("epub")) { console.log(epubSummary(config)); }
    if(formats.includes("reader")) { console.log(`reader: ${config.outputs?.reader?.mode ?? "scroll"}`); }
};

const runBuild = async (parsed: ParsedArgs): Promise<void> =>
{
    const configPath = requireConfigPath(parsed);
    const baseDir = dirname(resolve(configPath));
    const requested = requestedLocale(parsed.flags);
    const config = await loadPrintConfigFromFiles(configPath, { baseDir, locale: requested });
    const locale = config.locale;
    const formats = requestedFormats(parsed.flags);
    const result = await buildBookFromFiles(configPath, { baseDir, locale, outputs: formats });
    const outDir = resolve(flagValue(parsed.flags, "--out") ?? join(baseDir, "deliverables"));
    mkdirSync(outDir, { recursive: true });
    const base = outputBase(config, locale);
    const written: string[] = [];
    if(result.pdf)
    {
        const target = join(outDir, `${base}.pdf`);
        writeFileSync(target, result.pdf);
        written.push(target);
    }
    if(result.epub)
    {
        const target = join(outDir, `${base}.epub`);
        writeFileSync(target, result.epub);
        written.push(target);
    }
    if(result.reader)
    {
        const target = join(outDir, `${base}.reader.json`);
        const payload = { source: result.reader.source, options: result.reader.options };
        writeFileSync(target, JSON.stringify(payload, null, 2));
        written.push(target);
    }
    for(const target of written) { console.log(`Wrote ${target}`); }
};

const fetchCoverRef = async (ref: string): Promise<Uint8Array> =>
{
    const response = await fetch(ref);
    if(!response.ok) { throw new Error(`Could not load ${ref}: HTTP ${response.status}`); }
    return new Uint8Array(await response.arrayBuffer());
};

const readCoverBytes = (baseDir: string) => async (ref: string): Promise<Uint8Array> =>
{
    if(ref.startsWith("file:")) { return new Uint8Array(readFileSync(fileURLToPath(ref))); }
    if(/^https?:/i.test(ref)) { return await fetchCoverRef(ref); }
    const paths = isAbsolute(ref) ? [ref] : [resolve(baseDir, ref), resolve(ref)];
    for(const path of paths)
    {
        try { return new Uint8Array(readFileSync(path)); }
        catch { continue; }
    }
    throw new Error(`Could not load cover file: ${ref}`);
};

const runCover = async (parsed: ParsedArgs): Promise<void> =>
{
    const configPath = requireConfigPath(parsed);
    const baseDir = dirname(resolve(configPath));
    const config = await loadPrintConfigFromFiles(configPath, {
        baseDir,
        locale: requestedLocale(parsed.flags),
    });
    const cover = config.cover;
    if(!cover || typeof cover !== "object" || Array.isArray(cover)) { throw new Error("This config has no cover block or cover sidecar."); }
    const loadBytes = readCoverBytes(baseDir);
    const loadText = async (ref: string): Promise<string> => new TextDecoder().decode(await loadBytes(ref));
    const result = await buildCoverFiles({
        config,
        cover,
        renderer: createChromeCoverRenderer(),
        loadBytes,
        loadText,
        locale: config.locale,
        pages: numberFlag(parsed.flags, "--pages"),
        editions: listFlag(parsed.flags, "--edition", "--editions"),
        platforms: listFlag(parsed.flags, "--platform", "--platforms"),
        paper: flagValue(parsed.flags, "--paper"),
        lossless: parsed.flags["--lossless"] === true || undefined,
        webSize: numberFlag(parsed.flags, "--web-size"),
    });
    const outDir = resolve(flagValue(parsed.flags, "--out") ?? join(baseDir, "deliverables"));
    mkdirSync(outDir, { recursive: true });
    const written: string[] = [];
    for(const file of result.front)
    {
        const target = join(outDir, file.name);
        writeFileSync(target, file.bytes);
        written.push(target);
    }
    for(const wrap of result.wraps)
    {
        for(const file of wrap.files)
        {
            const target = join(outDir, file.name);
            writeFileSync(target, file.bytes);
            written.push(target);
        }
    }
    if(parsed.flags["--json"])
    {
        console.log(JSON.stringify({
            config: config.id,
            scenes: result.scenes.map((scene) => ({
                kind: scene.kind, width: scene.width, height: scene.height,
                platform: scene.platform, edition: scene.edition, paper: scene.paper, pages: scene.pages,
            })),
            wraps: result.wraps.map((wrap) => ({
                platform: wrap.platform, edition: wrap.edition, details: wrap.details,
                files: wrap.files.map((file) => file.name),
            })),
            files: written,
            warnings: result.warnings,
        }, null, 2));
        return;
    }
    for(const target of written) { console.log(`Wrote ${target}`); }
    for(const wrap of result.wraps)
    {
        console.log(`${wrap.details.edition} (${wrap.platform}, ${wrap.details.paper} paper): ${wrap.details.pages} pages, spine ${wrap.details.spineIn} in, cover ${wrap.details.widthIn} x ${wrap.details.heightIn} in`);
    }
    for(const warning of result.warnings) { console.error(`NOTE: ${warning}`); }
};

const main = async (): Promise<void> =>
{
    const parsed = parseArgs(process.argv.slice(2));
    if(parsed.flags["--help"] || parsed.flags["-h"] || parsed.command === "help")
    {
        console.log(HELP_TEXT);
        return;
    }
    if(parsed.command === "validate") { await runValidate(parsed); return; }
    if(parsed.command === "plan") { await runPlan(parsed); return; }
    if(parsed.command === "build") { await runBuild(parsed); return; }
    if(parsed.command === "cover") { await runCover(parsed); return; }
    throw new Error(`Unknown command: ${parsed.command}. Run pq-webprint --help.`);
};

main().catch((error: Error) =>
{
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
