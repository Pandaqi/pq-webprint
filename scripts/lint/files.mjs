import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import {
    CODE_EXTENSIONS, DOC_DIRS, FANOUT_LIMIT, KEBAB, LINE_LIMIT,
    ROOT_ALLOWED, ROOT_MARKDOWN, SOURCE_DIRS,
} from "./config.mjs";

const toPosix = (value) => value.split(sep).join("/");

export const walkRepo = (root) =>
{
    const files = [];
    const dirs = [];
    const visit = (dir) =>
    {
        for(const entry of readdirSync(dir, { withFileTypes: true }))
        {
            if(entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") { continue; }
            const full = join(dir, entry.name);
            if(!entry.isDirectory())
            {
                files.push(toPosix(relative(root, full)));
                continue;
            }
            if(entry.name === "cache") { continue; }
            const rel = toPosix(relative(root, full));
            if(rel.startsWith("docs/.vitepress/")) { continue; }
            dirs.push(rel);
            visit(full);
        }
    };
    visit(root);
    return { files, dirs };
};

const isKebabName = (name) =>
{
    if(name.startsWith(".")) { return true; }
    if(ROOT_ALLOWED.has(name) || ROOT_MARKDOWN.includes(name)) { return true; }
    const stripped = name.replace(/\.(test|spec)\.(ts|js|mjs)$/, "").replace(/\.(ts|js|mjs|mts|md|css|html|png|jpg|jpeg|webp|svg)$/, "");
    return KEBAB.test(stripped);
};

export const lintNames = (root, entries) =>
{
    const errors = [];
    const scoped = entries.files.filter((file) => [...SOURCE_DIRS, ...DOC_DIRS].some((dir) => file.startsWith(`${dir}/`)) || !file.includes("/"));
    for(const file of scoped)
    {
        const name = file.split("/").pop();
        if(!isKebabName(name)) { errors.push(`${file}: file name is not kebab-case`); }
    }
    for(const dir of entries.dirs)
    {
        const inScope = [...SOURCE_DIRS, ...DOC_DIRS].some((prefix) => dir === prefix || dir.startsWith(`${prefix}/`));
        if(!inScope) { continue; }
        const name = dir.split("/").pop();
        if(!isKebabName(name)) { errors.push(`${dir}/: folder name is not kebab-case`); }
    }
    for(const name of readdirSync(root))
    {
        if(!ROOT_ALLOWED.has(name) && !ROOT_MARKDOWN.includes(name) && !isKebabName(name))
        {
            errors.push(`${name}: root entry is not kebab-case`);
        }
    }
    return errors;
};

export const lintLineCounts = (root, entries) =>
{
    const errors = [];
    const candidates = entries.files.filter((file) =>
        !/\.(png|jpg|jpeg|webp|gif|ico|woff2?|ttf|otf)$/i.test(file)
        && ([...SOURCE_DIRS, ...DOC_DIRS].some((dir) => file.startsWith(`${dir}/`)) || ROOT_MARKDOWN.includes(file)));
    for(const file of candidates)
    {
        const full = join(root, file);
        if(!existsSync(full)) { continue; }
        const lines = readFileSync(full, "utf8").split(/\r?\n/).length;
        if(lines > LINE_LIMIT) { errors.push(`${file}: ${lines} lines exceeds ${LINE_LIMIT}`); }
    }
    return errors;
};

export const lintFanout = (root, entries) =>
{
    const errors = [];
    const scopedDirs = entries.dirs.filter((dir) =>
        [...SOURCE_DIRS, ...DOC_DIRS].some((prefix) => dir === prefix || dir.startsWith(`${prefix}/`)));
    for(const dir of scopedDirs)
    {
        const count = readdirSync(join(root, dir)).length;
        if(count > FANOUT_LIMIT) { errors.push(`${dir}/: ${count} entries exceeds ${FANOUT_LIMIT}`); }
    }
    return errors;
};

export const listCodeFiles = (root, entries) =>
{
    return entries.files.filter((file) =>
    {
        const inScope = [...SOURCE_DIRS].some((dir) => file.startsWith(`${dir}/`));
        if(!inScope) { return false; }
        const dot = file.lastIndexOf(".");
        if(dot < 0) { return false; }
        return CODE_EXTENSIONS.has(file.slice(dot));
    }).map((file) => ({ file, full: join(root, file), text: readFileSync(join(root, file), "utf8") }));
};
