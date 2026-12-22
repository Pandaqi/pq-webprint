export const EDITOR_CSS = `
:host { display: block; height: 100%; color: #231f1a; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
*, *::before, *::after { box-sizing: border-box; }
.editor {
    --bg: #f4f0e8; --panel: #fffdf9; --ink: #211d18; --muted: #726a5e; --line: #ded5c6;
    --accent: #a94f2b; --accent-soft: #fdf0e7; --accent-ink: #fff8f2; --err: #b3261e; --ok: #2f6b4f;
    background: var(--bg); border: 1px solid var(--line); border-radius: 16px; overflow: hidden;
    display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100%; min-height: min(720px, 100dvh);
    box-shadow: 0 6px 24px rgba(60, 45, 25, 0.08);
}
.topbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; padding: 13px 18px; background: var(--panel); border-bottom: 1px solid var(--line); }
.brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
.brand-mark { width: 36px; height: 36px; border-radius: 10px; background: linear-gradient(135deg, #a94f2b, #d8894a); color: #fff; display: grid; place-items: center; font-weight: 800; font-size: 12px; letter-spacing: 0.05em; flex: none; }
.brand-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.brand-title { margin: 0; font-size: 15px; font-weight: 750; letter-spacing: -0.01em; }
.brand-subtitle { margin: 0; font-size: 11.5px; color: var(--muted); }
.tabs { display: inline-flex; padding: 3px; background: #efe8db; border-radius: 999px; gap: 2px; }
.tab { border: 0; background: transparent; color: var(--muted); padding: 7px 17px; border-radius: 999px; font: inherit; font-weight: 650; font-size: 13px; cursor: pointer; transition: background 0.15s, color 0.15s; }
.tab:hover { color: var(--ink); }
.tab[aria-selected="true"] { background: var(--panel); color: var(--accent); box-shadow: 0 1px 3px rgba(60, 40, 20, 0.16); }
.tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.actions { margin-left: auto; display: flex; align-items: center; gap: 10px; }
.status { font-size: 12px; color: var(--muted); display: inline-flex; align-items: center; gap: 6px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #b9ad9a; flex: none; }
.status[data-state="busy"]::before { background: #d7993f; }
.status[data-state="ok"]::before { background: var(--ok); }
.status[data-state="error"] { color: var(--err); }
.status[data-state="error"]::before { background: var(--err); }
.button { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 9px; padding: 8px 13px; font: inherit; font-weight: 650; font-size: 12.5px; cursor: pointer; transition: background 0.15s, border-color 0.15s, transform 0.05s; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.button:hover { border-color: #c9bca8; background: #fbf6ed; }
.button:active { transform: translateY(1px); }
.button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.button-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.button-primary:hover { background: #933f1e; border-color: #933f1e; }
.button-subtle { background: #f8f2e8; }
.button[disabled] { opacity: 0.45; cursor: not-allowed; transform: none; }
.workspace { display: grid; grid-template-columns: minmax(300px, 370px) minmax(0, 1fr); min-height: 0; }
.sidebar { background: var(--panel); border-right: 1px solid var(--line); overflow: auto; padding: 13px; display: flex; flex-direction: column; gap: 9px; }
.form-area { display: flex; flex-direction: column; gap: 8px; }
.panel, .group { border: 1px solid var(--line); border-radius: 12px; background: #fffefb; overflow: hidden; }
.panel-title, .group-title { padding: 10px 12px; cursor: pointer; font-weight: 700; font-size: 12.5px; list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; user-select: none; }
.panel-title::-webkit-details-marker, .group-title::-webkit-details-marker { display: none; }
.panel-title::after, .group-title::after { content: "+"; color: var(--muted); font-weight: 500; font-size: 14px; line-height: 1; }
.panel[open] > .panel-title::after, .group[open] > .group-title::after { content: "\u2013"; }
.panel-count { margin-left: auto; font-size: 11px; font-weight: 600; color: var(--muted); padding: 2px 7px; border-radius: 999px; background: #f1eadf; }
.panel-body { padding: 0 12px 12px; display: flex; flex-direction: column; gap: 9px; }
.files-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.upload-button { position: relative; overflow: hidden; }
.upload-button input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; }
.files-config-select { flex: 1; min-width: 125px; }
.files-drop { border: 1px dashed #cfc4b3; border-radius: 10px; padding: 11px 10px; text-align: center; font-size: 11.5px; color: var(--muted); background: #faf6ee; transition: border-color 0.15s, background 0.15s, color 0.15s; line-height: 1.4; }
.files-drop.is-dragging { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
.files-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; max-height: 190px; overflow: auto; }
.files-empty { font-size: 11.5px; color: var(--muted); padding: 4px 2px; line-height: 1.4; }
.file-row { display: flex; align-items: center; gap: 7px; font-size: 12px; padding: 6px 8px; border-radius: 8px; background: #f6f1e7; min-width: 0; }
.file-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.file-size { color: var(--muted); flex: none; font-size: 11px; }
.file-badge { font-size: 9.5px; padding: 2px 6px; border-radius: 999px; background: #eadfce; color: #7a5a36; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; flex: none; }
.file-remove { border: 0; background: transparent; color: var(--muted); font-size: 16px; line-height: 1; cursor: pointer; padding: 1px 4px; border-radius: 6px; flex: none; }
.file-remove:hover { color: var(--err); background: #fbeae8; }
.group-title { border-bottom: 1px solid transparent; }
.group[open] > .group-title { border-bottom-color: #f0e8db; }
.group-body { padding: 10px 12px 12px; }
.group-hint { margin: 0 0 8px; font-size: 11.5px; color: var(--muted); line-height: 1.4; }
.field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px 10px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; min-width: 0; }
.field:has(.control-textarea) { grid-column: 1 / -1; }
.field-label { font-weight: 650; color: #4b4338; font-size: 11px; letter-spacing: 0.01em; overflow-wrap: anywhere; }
.field-checkbox { flex-direction: row; align-items: center; gap: 8px; padding-top: 16px; }
.field-checkbox .field-label { font-size: 12px; color: var(--ink); }
.field-checkbox input { width: 16px; height: 16px; accent-color: var(--accent); flex: none; }
.control { width: 100%; border: 1px solid var(--line); border-radius: 8px; background: #fff; color: var(--ink); font: inherit; font-size: 12.5px; padding: 7px 9px; outline: none; transition: border-color 0.15s, box-shadow 0.15s; }
.control:hover { border-color: #cbbfa9; }
.control:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(169, 79, 43, 0.12); }
.control-textarea { resize: vertical; min-height: 70px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 1.5; }
.control-color { width: 36px; height: 30px; padding: 2px; flex: none; cursor: pointer; }
.color-control { display: flex; align-items: center; gap: 7px; }
.color-value { font-size: 11px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-area { width: 100%; min-height: 130px; border: 1px solid var(--line); border-radius: 9px; background: #fff; color: var(--ink); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 1.5; padding: 9px; resize: vertical; outline: none; }
.code-area:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(169, 79, 43, 0.12); }
.hint { margin: 0; font-size: 11px; color: var(--muted); line-height: 1.4; }
.json-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.json-error { color: var(--err); font-size: 11px; line-height: 1.35; }
.preview-column { display: flex; flex-direction: column; min-width: 0; min-height: 560px; background: radial-gradient(circle at 30% 0%, #fbf7ef, #ebe2d3); }
.preview-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 16px; border-bottom: 1px solid rgba(160, 145, 120, 0.25); font-size: 12px; color: #5b5347; }
.preview-label { font-weight: 750; text-transform: uppercase; letter-spacing: 0.08em; font-size: 10.5px; }
.preview-meta { font-size: 11.5px; color: #6b6254; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview { position: relative; flex: 1; min-height: 0; display: flex; padding: 14px; }
.preview-stage { flex: 1; min-height: 500px; border-radius: 12px; overflow: hidden; background: #fff; box-shadow: 0 14px 40px rgba(45, 35, 20, 0.16), 0 2px 8px rgba(45, 35, 20, 0.08); position: relative; display: flex; }
.preview-content { flex: 1; min-height: 0; display: flex; position: relative; overflow: auto; }
.preview-pdf { width: 100%; height: 100%; min-height: 520px; border: 0; display: block; background: #e9e4da; }
.preview-reader-host { flex: 1; min-width: 0; min-height: 0; height: 100%; background: #faf7f1; display: flex; padding: 8px; }
.preview-reader-host > .pq-reader-host { flex: 1; min-width: 0; height: 100%; }
.preview-cover-list { flex: 1; display: flex; flex-wrap: wrap; align-items: flex-start; gap: 18px; padding: 18px; background: #e9e4da; overflow: auto; }
.preview-cover-item { margin: 0; display: flex; flex-direction: column; gap: 8px; align-items: center; }
.preview-cover-item img { display: block; max-width: 100%; max-height: 68vh; width: auto; height: auto; box-shadow: 0 8px 24px rgba(45, 35, 20, 0.22); background: #fff; }
.preview-cover-item figcaption { font-size: 11px; color: #5b5347; text-align: center; }
.preview-cover-warnings { flex: 0 0 100%; padding: 0 0 4px; font-size: 11px; line-height: 1.4; color: #7c5b2a; }
.preview-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 28px; font-size: 13px; line-height: 1.5; color: #5a5042; background: rgba(250, 246, 238, 0.94); }
.preview-overlay[hidden] { display: none; }
.preview-overlay[data-kind="error"] { color: var(--err); background: #fff7f5; white-space: pre-wrap; overflow: auto; }
.preview-overlay[data-kind="busy"]::before { content: ""; width: 14px; height: 14px; border-radius: 50%; border: 2px solid #d8cbb7; border-top-color: var(--accent); margin-right: 9px; animation: pq-editor-spin 0.8s linear infinite; }
@keyframes pq-editor-spin { to { transform: rotate(360deg); } }
@media (max-width: 840px) {
    .editor { min-height: 0; }
    .workspace { grid-template-columns: minmax(0, 1fr); }
    .sidebar { border-right: 0; border-bottom: 1px solid var(--line); max-height: 52vh; }
    .preview-stage { min-height: 420px; }
    .actions { margin-left: 0; width: 100%; justify-content: space-between; }
    .tabs { order: 3; width: 100%; justify-content: center; }
}
@media (prefers-reduced-motion: reduce) {
    .preview-overlay[data-kind="busy"]::before { animation: none; }
    .button, .tab, .control { transition: none; }
}
`;
