import * as pqWebprint from "../src/index";

const scope = globalThis as typeof globalThis & { PQ_WEBPRINT: typeof pqWebprint };
scope.PQ_WEBPRINT = pqWebprint;
