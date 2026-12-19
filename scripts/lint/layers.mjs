import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { LAYERS } from "./config.mjs";
import { importsOf, parseCode } from "./code.mjs";

const toPosix = (value) => value.split("\\").join("/");

export const layerOf = (file) =>
{
    const rule = LAYERS.find((entry) => entry.matches(file));
    return rule ? rule.level : null;
};

const resolveRelative = (root, fromFile, specifier) =>
{
    const base = toPosix(normalize(join(dirname(fromFile), specifier)));
    const candidates = [`${base}.ts`, `${base}/index.ts`, base];
    return candidates.find((candidate) => existsSync(join(root, candidate))) ?? null;
};

export const lintLayers = (root, codeFiles) =>
{
    const errors = [];
    for(const { file, text } of codeFiles)
    {
        if(!file.startsWith("src/")) { continue; }
        const sourceLayer = layerOf(file);
        if(sourceLayer === null)
        {
            errors.push(`${file}: no layer is assigned to this source file`);
            continue;
        }
        const sf = parseCode(file, text);
        for(const entry of importsOf(sf))
        {
            const target = resolveRelative(root, file, entry.specifier);
            if(!target) { continue; }
            if(!target.startsWith("src/"))
            {
                errors.push(`${file}: imports from outside src: ${entry.specifier}`);
                continue;
            }
            const targetLayer = layerOf(target);
            if(targetLayer === null)
            {
                errors.push(`${file}: imports a file without a layer: ${target}`);
                continue;
            }
            if(targetLayer > sourceLayer)
            {
                errors.push(`${file} (layer ${sourceLayer}) imports ${target} (layer ${targetLayer}) — children must not import parents`);
            }
        }
    }
    return errors;
};
