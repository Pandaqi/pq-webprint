import { cloneValue, mergeObjects } from "./merge";
import type {
    PrintConfig, PrintConfigChapter, PrintConfigHookRef, PrintConfigLanguage, PrintConfigMetadata,
    PrintConfigSource, PrintConfigSourcePart,
} from "./types";

export const isPlainRecord = (value: object | null | undefined): value is Record<string, object> =>
{
    return value !== null && typeof value === "object" && !Array.isArray(value);
};

const textOf = (record: object | string | undefined, key?: string): string | undefined =>
{
    if(typeof record === "string") { return record.trim().length > 0 ? record : undefined; }
    if(!record || !key) { return undefined; }
    const value = Reflect.get(record, key);
    return typeof value === "string" && value.trim().length > 0 ? value : undefined;
};

export const resolveConfigLocale = (config: PrintConfig, hint?: string): string =>
{
    if(hint) { return hint; }
    const metadata = config.metadata ?? {};
    const firstLanguage = config.languages ? Object.keys(config.languages)[0] : undefined;
    return metadata.language ?? metadata.languages?.[0] ?? firstLanguage ?? "en";
};

export const localeEntryOf = (config: PrintConfig, locale: string): PrintConfigLanguage | undefined =>
{
    if(!config.languages) { return undefined; }
    const entry = Reflect.get(config.languages, locale);
    return isPlainRecord(entry as object) ? entry as PrintConfigLanguage : undefined;
};

export const mergedSourceOf = (config: PrintConfig, locale: string): PrintConfigSource | undefined =>
{
    const base: Record<string, object> = isPlainRecord(config.source as object)
        ? cloneValue(config.source as object) as Record<string, object>
        : {};
    const entry = localeEntryOf(config, locale);
    const languageSource = entry && isPlainRecord(entry.source as object) ? entry.source as object : undefined;
    if(!languageSource && Object.keys(base).length === 0) { return undefined; }
    const merged = languageSource ? mergeObjects(base, languageSource, false) : base;
    return merged as PrintConfigSource;
};

const isAbsoluteRef = (ref: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("/");

const joinRoot = (root: string | undefined, file: string): string =>
{
    if(isAbsoluteRef(file) || !root || root === ".") { return file; }
    return `${root.replace(/\/+$/, "")}/${file.replace(/^\/+/, "")}`;
};

const chapterEntryOf = (entry: object | string, root: string | undefined): PrintConfigChapter | undefined =>
{
    if(typeof entry === "string") { return { file: joinRoot(root, entry) }; }
    if(!isPlainRecord(entry)) { return undefined; }
    const chapter: Record<string, object> = {};
    for(const key of ["id", "title", "format", "markdown", "html", "text"])
    {
        const value = Reflect.get(entry, key);
        if(value !== undefined) { Reflect.set(chapter, key, value); }
    }
    const file = Reflect.get(entry, "file");
    if(typeof file === "string") { Reflect.set(chapter, "file", joinRoot(root, file)); }
    const hasInline = chapter.markdown !== undefined || chapter.html !== undefined || chapter.text !== undefined;
    if(!Reflect.get(chapter, "file") && !hasInline) { return undefined; }
    return chapter as PrintConfigChapter;
};

const entriesOf = (list: object | undefined, root: string | undefined): PrintConfigChapter[] =>
{
    if(!Array.isArray(list)) { return []; }
    const chapters: PrintConfigChapter[] = [];
    for(const item of list)
    {
        const entry = chapterEntryOf(item as object | string, root);
        if(entry) { chapters.push(entry); }
    }
    return chapters;
};

const partsOf = (parts: PrintConfigSourcePart[], root: string | undefined): PrintConfigChapter[] =>
{
    const chapters: PrintConfigChapter[] = [];
    for(const part of parts)
    {
        if(!isPlainRecord(part as object)) { continue; }
        chapters.push(...entriesOf(part.chapters as object | undefined, root));
    }
    return chapters;
};

export const sourceChapters = (source: PrintConfigSource | undefined): PrintConfigChapter[] =>
{
    if(!source) { return []; }
    const root = typeof source.root === "string" ? source.root : undefined;
    if(Array.isArray(source.parts)) { return partsOf(source.parts, root); }
    if(Array.isArray(source.chapters)) { return entriesOf(source.chapters as object, root); }
    return [];
};

const setMissing = (target: Record<string, object>, key: string, value: object | string | undefined): void =>
{
    if(value === undefined || Reflect.get(target, key) !== undefined) { return; }
    Reflect.set(target, key, value);
};

export const metadataBaseOf = (
    config: PrintConfig,
    locale: string,
    source: PrintConfigSource | undefined,
    alreadyLocalized = false,
): PrintConfigMetadata & { title: string } =>
{
    const metadata: Record<string, object> = isPlainRecord(config.metadata as object)
        ? cloneValue(config.metadata as object) as Record<string, object>
        : {};
    const entry = localeEntryOf(config, locale);
    const store = entry && isPlainRecord(entry.store as object) ? entry.store as Record<string, object> : undefined;
    const sourceRecord = isPlainRecord(source as object) ? source as Record<string, object> : undefined;
    const languageTitle = alreadyLocalized ? undefined : textOf(entry as object, "title");
    const languageSubtitle = alreadyLocalized ? undefined : textOf(entry as object, "subtitle");
    if(languageTitle) { Reflect.set(metadata, "title", languageTitle); }
    if(languageSubtitle) { Reflect.set(metadata, "subtitle", languageSubtitle); }
    setMissing(metadata, "title", textOf(sourceRecord, "title"));
    setMissing(metadata, "title", textOf(store, "title"));
    setMissing(metadata, "subtitle", textOf(sourceRecord, "subtitle"));
    setMissing(metadata, "subtitle", textOf(store, "subtitle"));
    setMissing(metadata, "author", textOf(sourceRecord, "author"));
    setMissing(metadata, "author", textOf(store, "author"));
    setMissing(metadata, "author", typeof config.author === "string" ? config.author : undefined);
    setMissing(metadata, "description", textOf(sourceRecord, "blurb"));
    setMissing(metadata, "description", textOf(store, "description"));
    setMissing(metadata, "publisher", textOf(store, "publisher"));
    const keywords = store ? Reflect.get(store, "keywords") : undefined;
    if(Array.isArray(keywords)) { setMissing(metadata, "keywords", keywords); }
    Reflect.set(metadata, "language", locale);
    return { ...metadata, title: typeof metadata.title === "string" ? metadata.title : "" } as PrintConfigMetadata & { title: string };
};

const isJsHook = (ref: string): boolean => /\.(?:m?js|cjs)$/i.test(ref);

const isHookObject = (value: object): boolean =>
{
    return isPlainRecord(value) && ["beforeBuild", "transformChapter", "afterPdfPage", "beforeEpub"]
        .some((key) => typeof Reflect.get(value, key) === "function");
};

const hookRefsOf = (value: object[]): PrintConfigHookRef | undefined =>
{
    const refs = value.filter((item) => typeof item === "string" && isJsHook(item));
    if(refs.length === 0) { return undefined; }
    return refs;
};

const hookObjectOf = (value: object): PrintConfigHookRef | undefined =>
{
    if(!isPlainRecord(value)) { return undefined; }
    if(isHookObject(value)) { return value as PrintConfigHookRef; }
    const moduleRef = Reflect.get(value, "module");
    if(typeof moduleRef === "string" && isJsHook(moduleRef)) { return moduleRef; }
    return undefined;
};

export const normalizeHookValue = (value: object | undefined): PrintConfigHookRef | undefined =>
{
    if(typeof value === "string") { return isJsHook(value) ? value : undefined; }
    if(Array.isArray(value)) { return hookRefsOf(value); }
    return value ? hookObjectOf(value) : undefined;
};
