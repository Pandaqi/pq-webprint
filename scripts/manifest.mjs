export const STATIC_FILES = [];

export const BUNDLE_FILE = "pq-webprint.global.js";

export const EDITOR_BUNDLE_FILE = "pq-webprint.editor.global.js";

export const SHIPPED_FILES = [...STATIC_FILES.map(([, target]) => target), BUNDLE_FILE, EDITOR_BUNDLE_FILE];
