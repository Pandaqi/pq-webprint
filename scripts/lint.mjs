import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lintCodeFile } from "./lint/code.mjs";
import { lintFanout, lintLineCounts, lintNames, listCodeFiles, walkRepo } from "./lint/files.mjs";
import { lintLayers } from "./lint/layers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entries = walkRepo(root);
const codeFiles = listCodeFiles(root, entries);

const errors = [
    ...lintNames(root, entries),
    ...lintFanout(root, entries),
    ...lintLineCounts(root, entries),
    ...lintLayers(root, codeFiles),
    ...codeFiles.flatMap(({ file, text }) => lintCodeFile(file, text)),
];

const fail = (problems) =>
{
    console.error(`lint: ${problems.length} problem(s)`);
    for(const error of problems.slice(0, 200)) { console.error(`  ${error}`); }
    if(problems.length > 200) { console.error(`  ... ${problems.length - 200} more`); }
    process.exit(1);
};

if(errors.length > 0) { fail(errors); }
console.log(`lint: ok (${entries.files.length} files, ${codeFiles.length} code files)`);
