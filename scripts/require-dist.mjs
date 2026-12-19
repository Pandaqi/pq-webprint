/* The tests import the package by name, which resolves through `exports` to `dist/`. On a fresh clone
 * that directory does not exist yet. This runs first (`pretest`) and says what to do instead.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

if(!existsSync(join(root, "dist", "index.js")))
{
    console.error(`\ndist/ has not been built yet, and the tests import the package by name.

    bun run build      # writes dist/ (ESM + .d.ts and the IIFE bundle)
`);
    process.exit(1);
}
