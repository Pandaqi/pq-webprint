import { createHarness } from "./harness.mjs";
import { runPaginateBasic } from "./paginate-basic.mjs";
import { runBreaks } from "./breaks.mjs";
import { runIsolation } from "./isolation.mjs";
import { runPrint } from "./print.mjs";
import { runPdf } from "./pdf.mjs";
import { runFeatures } from "./features.mjs";

const harness = await createHarness();
await runPaginateBasic(harness);
await runBreaks(harness);
await runIsolation(harness);
await runPrint(harness);
await runPdf(harness);
await runFeatures(harness);
await harness.finish();
