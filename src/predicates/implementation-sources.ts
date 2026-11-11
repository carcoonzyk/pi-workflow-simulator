/**
 * The shared helper sources a predicate implementation may call.
 *
 * The registry digest must move when *behaviour* moves, and a predicate that
 * delegates to `evaluateFieldAssertion` or to the legacy `overlaps` helper would
 * otherwise keep its digest while the outcome changed. Those modules are
 * enumerated here and hashed automatically: every exported function of every
 * module in {@link HELPER_MODULES} joins the digest, so the list needs no hand
 * maintenance when a helper is added.
 *
 * Every module a predicate may delegate to is listed here; a helper that is added
 * to one of them joins the digest automatically, so the list cannot go stale.
 */
import * as evidence from "./evidence.ts";
import * as fieldAssertion from "./field-assertion.ts";
import * as intervals from "./intervals.ts";
import * as jsonPath from "./json-path.ts";
import * as wildcard from "./wildcard.ts";

const HELPER_MODULES: readonly (readonly [string, object])[] = [
  ["predicates/evidence.ts", evidence],
  ["predicates/field-assertion.ts", fieldAssertion],
  ["predicates/intervals.ts", intervals],
  ["predicates/json-path.ts", jsonPath],
  ["predicates/wildcard.ts", wildcard],
];

/** `module#export` plus the export's source text, sorted for a stable digest. */
export function sharedImplementationSources(): readonly string[] {
  const rows: string[] = [];
  for (const [name, module] of HELPER_MODULES) {
    for (const key of Object.keys(module).sort()) {
      const value = (module as Record<string, unknown>)[key];
      if (typeof value === "function") rows.push(`${name}#${key}\n${value.toString()}`);
    }
  }
  return rows;
}
