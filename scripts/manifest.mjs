/* What ships beside the compiled modules.
 *
 * `STATIC_FILES` are files that TypeScript cannot compile (none today: every module is plain TS and
 * every style is generated or embedded). The build copies them into `dist` and `verify.mjs` checks
 * them again afterwards, both from this one list, so the two cannot drift apart.
 *
 * `BUNDLE_FILE` is the standalone <script> build, written by `bun build` rather than copied.
 */
export const STATIC_FILES = [];

export const BUNDLE_FILE = "pq-webprint.global.js";

// Everything a host has to serve for the library to work.
export const SHIPPED_FILES = [...STATIC_FILES.map(([, target]) => target), BUNDLE_FILE];
