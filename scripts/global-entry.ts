import * as pqWebprint from "../src/global";

const scope = globalThis as typeof globalThis & { PQ_WEBPRINT: typeof pqWebprint };
scope.PQ_WEBPRINT = pqWebprint;
