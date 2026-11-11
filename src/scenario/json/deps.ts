/**
 * The only place this lane touches the two JSON libraries (research #41,
 * dependency pin in package.json).
 *
 * `jsonc-parser` is a *tolerant* JSONC parser: strictness is a matter of the
 * options passed at the call site (comments and trailing commas are disabled in
 * `parse.ts`), not a property of the library. `ajv/dist/2020.js` is the Ajv2020
 * entry point, because the contract needs `unevaluatedProperties` semantics that
 * draft-07 cannot express (research #41: allOf + additionalProperties produced
 * false positives). Keeping both imports here gives review one seam to check.
 */
export { getNodePath, getNodeValue, parseTree, printParseErrorCode } from "jsonc-parser";
export type { Node as JsoncNode, ParseError as JsoncParseError } from "jsonc-parser";
// Named export, not the CJS default: under `nodenext` the default of a CJS
// package resolves to its namespace (`typeof import(...)`), which is not
// constructable. The runtime module exposes `Ajv2020` by name as well.
export { Ajv2020 } from "ajv/dist/2020.js";
export type { ErrorObject as AjvErrorObject } from "ajv";
