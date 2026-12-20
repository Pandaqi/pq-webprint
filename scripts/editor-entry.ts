import * as pqWebprint from "../src/global";
import * as pqEditor from "../src/editor";

const scope = globalThis as typeof globalThis & {
    PQ_WEBPRINT: typeof pqWebprint & typeof pqEditor;
    PQ_WEBPRINT_EDITOR: typeof pqEditor;
};
scope.PQ_WEBPRINT = Object.assign({}, pqWebprint, pqEditor);
scope.PQ_WEBPRINT_EDITOR = pqEditor;
