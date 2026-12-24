export const SOURCE_DIRS = ["src", "scripts", "tests"];
export const DOC_DIRS = ["docs"];
export const ROOT_MARKDOWN = ["README.md", "ROADMAP.md", "AGENTS.md"];
export const ROOT_ALLOWED = new Set([
    "README.md", "ROADMAP.md", "LICENSE.md", "AGENTS.md",
    "package.json", "tsconfig.json", "tsconfig.build.json", "bun.lock",
    ".gitignore", ".gitattributes", ".github", ".git", "node_modules", "dist",
    "python", "examples", "fixtures",
]);
export const LINE_LIMIT = 500;
export const FANOUT_LIMIT = 12;
export const CODE_EXTENSIONS = new Set([".ts", ".mjs", ".js", ".mts"]);
export const FORBIDDEN_CAST_TYPES = new Set(["any", "never", "unknown"]);
export const LAYERS = [
    { level: 5, matches: (file) => file === "src/index.ts" || file === "src/global.ts" || file === "src/paged-pdf.ts" || file === "src/config/cli.ts" || file.startsWith("src/editor/") },
    { level: 4, matches: (file) => ["src/paginate/index.ts", "src/paginate/paginate.ts", "src/paginate/print.ts", "src/pdf/index.ts"].includes(file) || file.startsWith("src/reader/") || file === "src/svg/index.ts" || file === "src/svg/pdf.ts" || file.startsWith("src/epub/") || file.startsWith("src/config/") },
    { level: 3, matches: (file) => file.startsWith("src/paginate/flow/") },
    { level: 2, matches: (file) => ["src/paginate/types.ts", "src/paginate/dom.ts", "src/paginate/split.ts", "src/paginate/base-css.ts", "src/paginate/assets.ts"].includes(file) },
    { level: 1, matches: (file) => file.startsWith("src/pdf/") || file.startsWith("src/paginate/css/") || file.startsWith("src/markup/") || file.startsWith("src/svg/") },
    { level: 0, matches: (file) => file.startsWith("src/shared/") },
];
export const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
