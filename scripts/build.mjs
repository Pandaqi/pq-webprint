import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_FILE, EDITOR_BUNDLE_FILE, STATIC_FILES } from "./manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");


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
            if(source.slice(source.lastIndexOf("\n", offset) + 1, offset).includes("//")) { return match; }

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

console.log(pad("bundle") + `dist/${BUNDLE_FILE} (IIFE, no editor)`);
run([
    "build", "scripts/global-entry.ts",
    "--outfile", `dist/${BUNDLE_FILE}`,
    "--format", "iife",
    "--target", "browser",
    "--minify",
]);

console.log(pad("bundle") + `dist/${EDITOR_BUNDLE_FILE} (IIFE, with editor)`);
run([
    "build", "scripts/editor-entry.ts",
    "--outfile", `dist/${EDITOR_BUNDLE_FILE}`,
    "--format", "iife",
    "--target", "browser",
    "--minify",
]);

console.log(pad("verify") + "exports, specifiers, folder subpaths, copied files");
await import("./verify.mjs");

console.log(pad("smoke") + "dist/index.js + the IIFE bundle");
await import("./smoke.mjs");

console.log("\nBuilt @pandaqi/pq-webprint.");
