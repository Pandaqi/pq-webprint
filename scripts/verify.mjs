import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPPED_FILES } from "./manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const resolveOwn = (specifier) =>
{
    try { return fileURLToPath(import.meta.resolve(specifier)); }
    catch { return null; }
};

const withoutStar = Object.entries(pkg.exports).filter(([key]) => !key.includes("*"));
const problems = [];

for(const [key, value] of withoutStar)
{
    if(key === "./package.json") { continue; }
    for(const target of typeof value === "string" ? [value] : Object.values(value))
    {
        if(!existsSync(join(root, target))) { problems.push(`${key} -> ${target} (not built)`); }
    }
}

for(const [key] of withoutStar)
{
    if(key === "./package.json") { continue; }
    const specifier = key === "." ? pkg.name : `${pkg.name}${key.slice(1)}`;
    const path = resolveOwn(specifier);
    if(!path) { problems.push(`${specifier} (does not resolve)`); }
    else if(!existsSync(path)) { problems.push(`${specifier} -> ${path} (missing)`); }
}

const checkShippedResolution = (file) =>
{
    const specifier = `${pkg.name}/${file}`;
    const path = resolveOwn(specifier);
    if(!path) { problems.push(`${specifier} (does not resolve)`); return; }
    if(!existsSync(path)) { problems.push(`${specifier} -> ${path} (missing)`); }
};

const checkShippedFile = (file) =>
{
    if(/\.(mjs|cjs|js)$/.test(file)) { checkShippedResolution(file); return; }
    if(!existsSync(join(dist, file))) { problems.push(`dist/${file} (not copied)`); }
};

for(const file of SHIPPED_FILES) { checkShippedFile(file); }

const foldersWithIndex = [];
const walk = (dir, prefix) =>
{
    for(const entry of readdirSync(dir, { withFileTypes: true }))
    {
        if(!entry.isDirectory()) { continue; }
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if(readdirSync(join(dir, entry.name)).includes("index.js")) { foldersWithIndex.push(rel); }
        walk(join(dir, entry.name), rel);
    }
};
walk(dist, "");

for(const dir of foldersWithIndex)
{
    if(!pkg.exports[`./${dir}`]) { problems.push(`./${dir} (folder has an index.js but no exports entry)`); }
}

assert.deepEqual(problems, [], `the package does not match what it will be imported by:\n  ${problems.join("\n  ")}`);

console.log(`verify: ${withoutStar.length} export keys, ${foldersWithIndex.length} folder subpaths, ${SHIPPED_FILES.length} copied or bundled files`);
