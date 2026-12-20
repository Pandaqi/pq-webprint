export const READER_STYLES = `
:host { display: block; }
* { box-sizing: border-box; }
.pq-reader {
    --pq-bg: #ffffff; --pq-text: #1f2328; --pq-muted: #57606a; --pq-border: #d0d7de;
    --pq-surface: #f6f8fa; --pq-accent: #0969da; --pq-font-size: clamp(1rem, 0.95rem + 0.35vw, 1.2rem);
    display: flex; flex-direction: column; height: 100%; max-height: var(--pq-reader-height, 85vh);
    min-height: 320px; background: var(--pq-bg); color: var(--pq-text);
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif; overflow: hidden;
    border: 1px solid var(--pq-border); border-radius: 10px;
}
.pq-reader[data-theme="dark"] {
    --pq-bg: #16191d; --pq-text: #e6edf3; --pq-muted: #9198a1; --pq-border: #30363d;
    --pq-surface: #21262d; --pq-accent: #58a6ff;
}
.pq-reader[data-theme="sepia"] {
    --pq-bg: #f4ecd8; --pq-text: #3d3223; --pq-muted: #7a6a50; --pq-border: #d8c9a8;
    --pq-surface: #ebe0c6; --pq-accent: #8a5a24;
}
@media (prefers-color-scheme: dark) {
    .pq-reader[data-theme="auto"] {
        --pq-bg: #16191d; --pq-text: #e6edf3; --pq-muted: #9198a1; --pq-border: #30363d;
        --pq-surface: #21262d; --pq-accent: #58a6ff;
    }
}
.pq-reader-header { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; padding: 0.75rem clamp(0.75rem, 3vw, 1.5rem); background: var(--pq-surface); border-bottom: 1px solid var(--pq-border); }
.pq-reader-heading { flex: 1 1 12rem; min-width: 0; }
.pq-reader-title { margin: 0; font-size: 1.05rem; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
.pq-reader-author { margin: 0.1rem 0 0; font-size: 0.85rem; color: var(--pq-muted); }
.pq-reader-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; }
.pq-reader button { font: inherit; font-size: 0.85rem; color: var(--pq-text); background: var(--pq-bg); border: 1px solid var(--pq-border); border-radius: 6px; padding: 0.35rem 0.65rem; cursor: pointer; }
.pq-reader button:hover { border-color: var(--pq-accent); }
.pq-reader button:focus-visible, .pq-reader-viewport:focus-visible, .pq-reader-toc a:focus-visible { outline: 2px solid var(--pq-accent); outline-offset: 2px; }
.pq-reader-progress { height: 3px; background: var(--pq-border); flex: none; }
.pq-reader-progress-fill { height: 100%; width: 0; background: var(--pq-accent); transition: width 120ms linear; }
.pq-reader-meta { font-size: 0.8rem; color: var(--pq-muted); white-space: nowrap; }
.pq-reader-body { display: flex; flex: 1; min-height: 0; position: relative; }
.pq-reader-toc { flex: 0 0 min(18rem, 78%); max-width: 18rem; overflow-y: auto; padding: 1rem; background: var(--pq-surface); border-right: 1px solid var(--pq-border); }
.pq-reader-toc[hidden] { display: none; }
.pq-reader-toc h2 { margin: 0 0 0.5rem; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--pq-muted); }
.pq-reader-toc ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.2rem; }
.pq-reader-toc a { display: block; padding: 0.3rem 0.45rem; border-radius: 5px; color: var(--pq-text); text-decoration: none; font-size: 0.9rem; line-height: 1.35; }
.pq-reader-toc a:hover { background: var(--pq-bg); }
.pq-reader-toc a[aria-current="true"] { color: var(--pq-accent); font-weight: 600; }
.pq-reader-viewport { flex: 1; overflow-y: auto; overflow-x: hidden; scroll-behavior: smooth; min-width: 0; background: var(--pq-bg); }
.pq-reader[data-mode="paged"] .pq-reader-viewport { overflow-x: auto; overflow-y: hidden; padding: 1.25rem clamp(1rem, 4vw, 2.25rem); box-sizing: border-box; }
.pq-reader[data-mode="paged"] .pq-reader-content { max-width: none; padding: 0; height: 100%; column-fill: auto; }
.pq-reader[data-mode="paged"] .pq-reader-content > .pq-reader-cover { width: 100%; height: 100%; max-height: 100%; margin: 0; border-radius: 0; object-fit: contain; break-after: column; }
.pq-reader[data-mode="paged"] .pq-reader-content > :first-child { margin-top: 0; }
.pq-reader-pdf-mode .pq-reader-controls, .pq-reader-pdf-mode .pq-reader-actions, .pq-reader-pdf-mode .pq-reader-toc { display: none !important; }
.pq-reader-pdf { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 360px; background: var(--pq-surface); }
.pq-reader-pdf[hidden] { display: none; }
.pq-reader-pdf-frame { flex: 1; width: 100%; height: 100%; min-height: 360px; border: 0; background: var(--pq-bg); }
.pq-reader-pdf-open { align-self: flex-end; padding: 0.4rem 0.8rem; font-size: 0.8rem; color: var(--pq-accent); }
.pq-reader-epub-chapter + .pq-reader-epub-chapter { margin-top: 2.5rem; padding-top: 2rem; border-top: 1px solid var(--pq-border); }
.pq-reader[data-epub-layout="fixed"] .pq-reader-viewport { overflow: auto; padding: 1rem; }
.pq-reader[data-epub-layout="fixed"] .pq-reader-content { max-width: none; margin: 0 auto; padding: 0; height: auto; display: flex; flex-direction: column; align-items: center; gap: 1.25rem; column-fill: auto; overflow: visible; }
.pq-reader[data-epub-layout="fixed"] .pq-reader-content > .pq-reader-epub-chapter { flex: none; width: min(100%, var(--pq-epub-page-width, 100%)); height: auto; aspect-ratio: var(--pq-epub-page-ratio, auto); max-width: none; margin: 0; padding: 0; border: 0; overflow: hidden; background: var(--pq-bg); box-shadow: 0 2px 14px rgba(0, 0, 0, 0.18); }
.pq-reader[data-epub-layout="fixed"] .pq-reader-content > .pq-reader-epub-chapter + .pq-reader-epub-chapter { margin-top: 0; padding-top: 0; border-top: 0; }
.pq-reader[data-epub-layout="fixed"] .pq-reader-content .webprint-fixed-page { width: 100%; height: 100%; overflow: hidden; }
.pq-reader[data-epub-layout="fixed"] .pq-reader-content .webprint-fixed-page img { display: block; width: 100%; height: 100%; object-fit: contain; }
.pq-reader-content { max-width: 65ch; margin: 0 auto; padding: clamp(1rem, 4vw, 2.25rem); font-family: var(--pq-font-family, inherit); font-size: var(--pq-font-size); line-height: var(--pq-line-height, 1.7); overflow-wrap: break-word; }
.pq-reader-content > :first-child { margin-top: 0; }
.pq-reader-content h1, .pq-reader-content h2, .pq-reader-content h3 { line-height: 1.25; margin: 1.6em 0 0.6em; scroll-margin-top: 1rem; }
.pq-reader-content h1 { font-size: 1.7em; }
.pq-reader-content h2 { font-size: 1.35em; }
.pq-reader-content h3 { font-size: 1.15em; }
.pq-reader-content p { margin: 0 0 1em; }
.pq-reader-content a { color: var(--pq-accent); }
.pq-reader-content img, .pq-reader-cover { max-width: 100%; height: auto; border-radius: 6px; }
.pq-reader-cover { display: block; margin: 0 auto 1.5rem; max-height: 60vh; object-fit: contain; }
.pq-reader-content blockquote { margin: 1em 0; padding: 0.2em 1em; border-left: 3px solid var(--pq-accent); color: var(--pq-muted); }
.pq-reader-content pre { overflow-x: auto; padding: 0.85em 1em; border-radius: 6px; background: var(--pq-surface); font-size: 0.88em; }
.pq-reader-content code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.pq-reader-content table { width: 100%; border-collapse: collapse; display: block; overflow-x: auto; }
.pq-reader-content th, .pq-reader-content td { border: 1px solid var(--pq-border); padding: 0.35em 0.55em; }
.pq-reader-loading, .pq-reader-error { padding: 1.5rem; color: var(--pq-muted); }
.pq-reader-actions { display: flex; justify-content: space-between; gap: 0.75rem; max-width: 65ch; margin: 0 auto; padding: 0 clamp(1rem, 4vw, 2.25rem) 2rem; }
.pq-reader-actions button { min-width: 6rem; }
@media (prefers-reduced-motion: reduce) {
    .pq-reader-viewport { scroll-behavior: auto; }
    .pq-reader-progress-fill { transition: none; }
}
@media print {
    .pq-reader { max-height: none; height: auto; border: 0; display: block; }
    .pq-reader-header, .pq-reader-toc, .pq-reader-actions, .pq-reader-progress { display: none !important; }
    .pq-reader-body { display: block; }
    .pq-reader-viewport { overflow: visible; }
    .pq-reader-content { max-width: none; padding: 0; }
}
`;
