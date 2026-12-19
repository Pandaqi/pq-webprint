/* The structure CSS every paged output gets: fixed-size page boxes, margin boxes, split resets and
 * print rules. Everything uses `.webprint-` classes so page styles cannot accidentally change it.
 *
 * Isolation is mount-aware: `markIsolationPath()` tags the output's ancestors, so CSS can hide every
 * body child that is not the output (or one of its ancestors) without hiding the mount itself. */
import type { Isolation } from "./types";

const PATH_ATTR = "data-webprint-path";

/** Tags the ancestors between the output root and <body>; returns a cleanup that removes the tags. */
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
.webprint-output .webprint-margin { position: absolute; overflow: hidden; display: flex; box-sizing: border-box; margin: 0; padding: 0; }
.webprint-output .webprint-margin > * { max-width: 100%; }
${ALIGNMENT_CSS}
.webprint-output .webprint-split-from { margin-top: 0 !important; padding-top: 0 !important; text-indent: 0 !important; }
.webprint-output .webprint-split-to { margin-bottom: 0 !important; padding-bottom: 0 !important; }
.webprint-output li.webprint-split-from { list-style: none; counter-increment: none; }
.webprint-output .webprint-split-from::before { content: none !important; }
.webprint-output .webprint-split-to::after { content: none !important; }
.webprint-output .webprint-blank-page { background: #FFFFFF; }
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
