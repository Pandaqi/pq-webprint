/* Checks the built package against what its consumers ask of it. `bun run build` calls this before
 * `smoke.mjs`, so a package that packs but cannot be reached never reaches npm.
 *
 * Everything it looks for compiles and bundles cleanly, which is why it is checked against the built
 * tree instead: a module specifier that resolves to nothing, an `exports` target that was never
 * emitted, a folder with an `index.js` and no entry, and a file the build should have copied into
 * `dist`.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPPED_FILES } from "./manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

/* Resolving the package by its own name is a self-reference, so it goes through `exports` exactly like
 * a consumer's import does. */
const resolveOwn = (specifier) =>
{
    try { return fileURLToPath(import.meta.resolve(specifier)); }
    catch { return null; }
};

const withoutStar = Object.entries(pkg.exports).filter(([key]) => !key.includes("*"));
const problems = [];

// Every fixed export key has to map to a file that exists (this is the only check that sees `.d.ts`).
for(const [key, value] of withoutStar)
{
    if(key === "./package.json") { continue; }
    for(const target of typeof value === "string" ? [value] : Object.values(value))
    {
        if(!existsSync(join(root, target))) { problems.push(`${key} -> ${target} (not built)`); }
    }
}

// And every one of them, plus every file the build copies in, has to resolve as a module specifier.
for(const [key] of withoutStar)
{
    if(key === "./package.json") { continue; }
    const specifier = key === "." ? pkg.name : `${pkg.name}${key.slice(1)}`;
    const path = resolveOwn(specifier);
    if(!path) { problems.push(`${specifier} (does not resolve)`); }
    else if(!existsSync(path)) { problems.push(`${specifier} -> ${path} (missing)`); }
}

for(const file of SHIPPED_FILES)
{
    // a stylesheet or a folder is served as it is, not imported
    if(!/\.(mjs|cjs|js)$/.test(file))
    {
        if(!existsSync(join(dist, file))) { problems.push(`dist/${file} (not copied)`); }
        continue;
    }

    const specifier = `${pkg.name}/${file}`;
    const path = resolveOwn(specifier);
    if(!path) { problems.push(`${specifier} (does not resolve)`); }
    else if(!existsSync(path)) { problems.push(`${specifier} -> ${path} (missing)`); }
}

// A folder with an index has to be importable as a subpath too, or code that used to deep-import from
// the source tree silently loses its entry point.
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
