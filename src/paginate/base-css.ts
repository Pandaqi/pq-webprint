import type { Isolation } from "./types";

const PATH_ATTR = "data-webprint-path";

export const markIsolationPath = (root: HTMLElement): (() => void) =>
{
    const marked: Element[] = [];
    const body = root.ownerDocument?.body;
    const html = root.ownerDocument?.documentElement;
    let parent = root.parentElement;
    while(parent && parent !== body && parent !== html)
    {
        if(!parent.hasAttribute(PATH_ATTR))
        {
            parent.setAttribute(PATH_ATTR, "true");
            marked.push(parent);
        }
        parent = parent.parentElement;
    }
    return () => { for(const element of marked) { element.removeAttribute(PATH_ATTR); } };
};

const ALIGNMENT_CSS = `
.webprint-output .webprint-margin-top-left-corner,
.webprint-output .webprint-margin-top-left,
.webprint-output .webprint-margin-top-center,
.webprint-output .webprint-margin-top-right,
.webprint-output .webprint-margin-top-right-corner { align-items: flex-end; }
.webprint-output .webprint-margin-bottom-left-corner,
.webprint-output .webprint-margin-bottom-left,
.webprint-output .webprint-margin-bottom-center,
.webprint-output .webprint-margin-bottom-right,
.webprint-output .webprint-margin-bottom-right-corner { align-items: flex-start; }
.webprint-output .webprint-margin-left-top,
.webprint-output .webprint-margin-left-middle,
.webprint-output .webprint-margin-left-bottom,
.webprint-output .webprint-margin-right-top,
.webprint-output .webprint-margin-right-middle,
.webprint-output .webprint-margin-right-bottom { flex-direction: column; align-items: center; }
.webprint-output .webprint-margin-left-top,
.webprint-output .webprint-margin-right-top { justify-content: flex-start; }
.webprint-output .webprint-margin-left-middle,
.webprint-output .webprint-margin-right-middle { justify-content: center; }
.webprint-output .webprint-margin-left-bottom,
.webprint-output .webprint-margin-right-bottom { justify-content: flex-end; }
.webprint-output .webprint-margin-top-left,
.webprint-output .webprint-margin-top-left-corner,
.webprint-output .webprint-margin-bottom-left,
.webprint-output .webprint-margin-bottom-left-corner { justify-content: flex-start; }
.webprint-output .webprint-margin-top-center,
.webprint-output .webprint-margin-bottom-center { justify-content: center; }
.webprint-output .webprint-margin-top-right,
.webprint-output .webprint-margin-top-right-corner,
.webprint-output .webprint-margin-bottom-right,
.webprint-output .webprint-margin-bottom-right-corner { justify-content: flex-end; }
`;

const HIDE_OTHERS_CSS = `
body > *:not(.webprint-output):not([${PATH_ATTR}]) { display: none !important; }
[${PATH_ATTR}] > *:not(.webprint-output):not([${PATH_ATTR}]) { display: none !important; }
`;

const PRINT_PATH_RESET_CSS = `
[${PATH_ATTR}] { display: block !important; position: static !important; float: none !important; width: auto !important; height: auto !important; max-width: none !important; max-height: none !important; min-width: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; overflow: visible !important; transform: none !important; }
`;

export const buildBaseCss = (isolate: Isolation): string =>
{
    const hideOthersOnScreen = isolate === "screen" || isolate === "both";
    const hideOthersInPrint = isolate === "print" || isolate === "both";

    return `
.webprint-output { display: block; }
.webprint-output .webprint-pages { display: flex; flex-direction: column; align-items: center; gap: 16px; }
.webprint-output .webprint-page { position: relative; overflow: hidden; flex: none; box-sizing: border-box; background: #FFFFFF; color: #000000; }
.webprint-output .webprint-pagebox { position: relative; overflow: hidden; box-sizing: border-box; }
.webprint-output .webprint-content { position: absolute; overflow: hidden; box-sizing: border-box; }
.webprint-output .webprint-flow { display: flow-root; width: 100%; }
.webprint-output .webprint-anon { display: block; }
.webprint-output .webprint-footnote-area { position: absolute; left: 0; right: 0; bottom: 0; overflow: hidden; box-sizing: border-box; font-size: 0.85em; line-height: 1.3; padding-top: 4px; }
.webprint-output .webprint-footnote { margin-top: 2px; }
.webprint-output .webprint-footnote-call { font-size: 0.75em; line-height: 0; vertical-align: super; }
.webprint-output .webprint-margin { position: absolute; overflow: hidden; display: flex; box-sizing: border-box; margin: 0; padding: 0; }
.webprint-output .webprint-margin > * { max-width: 100%; }
.webprint-output .webprint-leader-line { display: flex; align-items: baseline; width: 100%; max-width: 100%; overflow: hidden; white-space: pre; }
.webprint-output .webprint-leader-before, .webprint-output .webprint-leader-after { flex: 0 0 auto; white-space: pre; }
.webprint-output .webprint-leader-fill { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: pre; }
${ALIGNMENT_CSS}
.webprint-output .webprint-split-from { margin-top: 0 !important; padding-top: 0 !important; text-indent: 0 !important; }
.webprint-output .webprint-split-to { margin-bottom: 0 !important; padding-bottom: 0 !important; }
.webprint-output li.webprint-split-from { list-style: none; counter-increment: none; }
.webprint-output .webprint-split-from::before { content: none !important; }
.webprint-output .webprint-split-to::after { content: none !important; }
.webprint-output .webprint-blank-page { background: #FFFFFF; }
.webprint-output .webprint-marks { position: absolute; inset: 0; pointer-events: none; }
.webprint-output .webprint-mark { position: absolute; background: #000000; }
.webprint-output .webprint-mark-crop { width: 7px; height: 7px; background: transparent; border: 0 solid #000000; }
.webprint-output .webprint-mark-top-left { left: 0; top: 0; border-left-width: 1px; border-top-width: 1px; }
.webprint-output .webprint-mark-top-right { right: 0; top: 0; border-right-width: 1px; border-top-width: 1px; }
.webprint-output .webprint-mark-bottom-left { left: 0; bottom: 0; border-left-width: 1px; border-bottom-width: 1px; }
.webprint-output .webprint-mark-bottom-right { right: 0; bottom: 0; border-right-width: 1px; border-bottom-width: 1px; }
.webprint-output .webprint-mark-cross-top { left: 50%; top: 0; width: 1px; height: 7px; }
.webprint-output .webprint-mark-cross-right { right: 0; top: 50%; width: 7px; height: 1px; }
.webprint-output .webprint-mark-cross-bottom { left: 50%; bottom: 0; width: 1px; height: 7px; }
.webprint-output .webprint-mark-cross-left { left: 0; top: 50%; width: 7px; height: 1px; }
.webprint-source-stage { position: absolute !important; left: -100000px !important; top: 0 !important; width: 1px !important; height: 1px !important; overflow: hidden !important; visibility: hidden !important; pointer-events: none !important; }
${hideOthersOnScreen ? HIDE_OTHERS_CSS : ""}
@media print {
    html, body { margin: 0 !important; padding: 0 !important; height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important; background: #FFFFFF !important; }
    body { display: block !important; }
    .webprint-output { display: block !important; margin: 0 !important; padding: 0 !important; }
    .webprint-output .webprint-pages { display: block !important; margin: 0 !important; padding: 0 !important; gap: 0 !important; }
    .webprint-output .webprint-page { margin: 0 !important; box-shadow: none !important; break-after: page; page-break-after: always; }
    .webprint-output .webprint-page:last-child { break-after: auto; page-break-after: auto; }
    .webprint-source-stage { display: none !important; }
    ${PRINT_PATH_RESET_CSS}
    ${hideOthersInPrint ? HIDE_OTHERS_CSS : ""}
}
`;
};
