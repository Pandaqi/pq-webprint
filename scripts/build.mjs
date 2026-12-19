/* Builds the publishable package.
 *
 *   bun run build
 *
 * The steps are written here (instead of scattered over npm scripts) so `npm publish`, which runs this
 * through `prepublishOnly`, and a local build produce exactly the same tarball:
 *
 *   1. wipe `dist`
 *   2. compile `src/**\/*.ts` to `dist/` as ESM + `.d.ts` (one file per module, so deep imports work)
 *   3. copy what TypeScript cannot compile (none at the moment; every module is plain TS)
 *   4. point every relative import in the compiled files at its real file, so `dist` is valid ES
 *      modules for a plain module loader as well as for a bundler
 *   5. bundle `src/index.ts` once more as an IIFE, for a page that just wants a <script> tag; that
 *      also resolves the whole library once more, so a broken import cannot reach npm unnoticed
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_FILE, STATIC_FILES } from "./manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");


// Under `bun run` this is the bun binary itself; under node, use bun from PATH.
const runtime = process.versions.bun ? process.execPath : "bun";
const run = (args) => execFileSync(runtime, args, { cwd: root, stdio: "inherit" });

const pad = (name) => name.padEnd(44);

const toPackagePath = (absolute) => relative(root, absolute).replace(/\\/g, "/");

const listFiles = (dir) =>
{
    const found = [];
    const walk = (current) =>
    {
        for(const entry of readdirSync(current, { withFileTypes: true }))
        {
            const path = join(current, entry.name);
            if(entry.isDirectory()) { walk(path); }
            else { found.push(toPackagePath(path)); }
        }
    };
    walk(dir);
    return found;
};

/* TypeScript copies import specifiers verbatim, so `import { parse } from "./parser/parser"` stays
 * extensionless in the emitted ESM. Bundlers resolve that; a plain ES module loader does not. Each
 * relative specifier is pointed at the file it already resolves to, which makes `dist` a tree of valid
 * ES modules: the package then works in a bundler, in Bun and from a browser import map alike.
 *
 * Only the compiled files are touched (not the minified vendor bundles copied in below), and a match
 * that sits in a `//` comment — the source has commented-out imports — is left exactly as it is. */
const fixEsmExtensions = (dir) =>
{
    const SPECIFIER = /(from\s*|import\s*\(\s*|import\s+)(["'])(\.{1,2}\/[^"']*)(["'])/g;
    const copied = new Set(STATIC_FILES.map(([, to]) => to));
    const compiled = listFiles(dir).filter((path) => path.endsWith(".js") && !copied.has(path));
    const known = new Set([...compiled, ...copied]);
    const unresolved = [];

    for(const file of compiled)
    {
        const path = join(root, file);
        const source = readFileSync(path, "utf8");
        const fromDir = posix.dirname(file);

        const fixed = source.replace(SPECIFIER, (match, lead, open, specifier, close, offset) =>
        {
            // a commented-out import must stay a comment
            if(source.slice(source.lastIndexOf("\n", offset) + 1, offset).includes("//")) { return match; }

            // `./marked.esm.js`: already a real file, extension included
            if(/\.(m?js|cjs|css|json|svg|png|webp|woff2?)$/i.test(specifier)) { return match; }

            if(known.has(posix.join(fromDir, specifier))) { return match; }
            if(known.has(posix.join(fromDir, `${specifier}.js`))) { return `${lead}${open}${specifier}.js${close}`; }
            if(known.has(posix.join(fromDir, specifier, "index.js"))) { return `${lead}${open}${specifier}/index.js${close}`; }

            unresolved.push(`${file} -> ${specifier}`);
            return match;
        });

        if(fixed !== source) { writeFileSync(path, fixed, "utf8"); }
    }

    if(unresolved.length > 0)
    {
        throw new Error(`these relative imports resolved to nothing, so dist would not be valid ESM:\n  ${unresolved.join("\n  ")}`);
    }
};

console.log(pad("clean") + "dist/");
rmSync(dist, { recursive: true, force: true });

console.log(pad("compile") + "src/**/*.ts -> dist/ (ESM + .d.ts)");
run([join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.build.json"]);

for(const [from, to] of STATIC_FILES)
{
    const source = join(root, from);
    if(!existsSync(source)) { throw new Error(`Missing static asset: ${from}`); }

    const target = join(dist, to);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { recursive: true });
    console.log(pad("copy") + `${from} -> dist/${to}`);
}

console.log(pad("rewrite") + "relative import specifiers -> .js");
fixEsmExtensions(dist);

console.log(pad("bundle") + `dist/${BUNDLE_FILE} (IIFE)`);
run([
    "build", "scripts/global-entry.ts",
    "--outfile", `dist/${BUNDLE_FILE}`,
    "--format", "iife",
    "--target", "browser",
    "--minify",
]);

console.log(pad("verify") + "exports, specifiers, folder subpaths, copied files");
await import("./verify.mjs");

console.log(pad("smoke") + "dist/index.js + the IIFE bundle");
await import("./smoke.mjs");

console.log("\nBuilt @pandaqi/pq-webprint.");
