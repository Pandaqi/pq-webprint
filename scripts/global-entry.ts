/* Entry for the standalone browser build (`dist/pq-webprint.global.js`).
 *
 * It exposes the whole library as `window.PQ_WEBPRINT`, for a page that loads one <script> tag and
 * wants both pagination and PDF writing without a bundler. Bundlers should import the package (or a
 * submodule such as `@pandaqi/pq-webprint/pdf`) so unused parts never enter their bundle.
 */
import * as pqWebprint from "../src/index";

(globalThis as any).PQ_WEBPRINT = pqWebprint;
