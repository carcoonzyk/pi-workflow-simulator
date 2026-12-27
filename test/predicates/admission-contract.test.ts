/**
 * The params *contract* of the three admitted predicates, checked two ways
 * (#39 comment 9661 section 2: "three params objects reject every unknown field").
 *
 * The values a scenario may spell live in exactly two places on purpose - the
 * TypeScript union (`types.ts`) and the runtime `SchemaNode` a JSON document is
 * validated against - and the two drifting apart is the failure this file exists
 * for: a `SchemaNode` that accepted one extra outcome would compile, pass every
 * evaluator test, and let a scenario author a state the evaluator cannot judge.
 *
 * Nothing here re-implements the validator: the allowed values are read back off
 * `PREDICATE_REGISTRY`, so this compares the *published* spec with the exported
 * contract rather than with a second hand-written list.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PREDICATE_REGISTRY } from "../../src/predicates/index.ts";
import {
  LAUNCH_OUTCOMES,
  PRESENCE_VALUES,
  RUN_OUTCOMES,
  type LaunchLifecycleParams,
  type PredicateParamMap,
  type RunExecutionParams,
} from "../../src/predicates/types.ts";

/**
 * The three value unions are read off the published params contract instead of
 * importing their aliases (pi-workflow-simulator#95 wave 8): `PredicateParamMap` is
 * the single compile-time source, and the aliases were exported only for this file.
 */
type LaunchOutcomeOf = PredicateParamMap["launch.lifecycle@1"]["outcome"];
type PresenceOf = PredicateParamMap["launch.lifecycle@1"]["result"];
type RunOutcomeOf = PredicateParamMap["run.execution@1"]["outcome"];
import type { SchemaNode } from "../../src/predicates/schema.ts";

/** The `allowed` list of one literal property, or a named failure. */
function allowedValues(predicate: string, property: string): readonly (string | number | boolean)[] {
  const found = PREDICATE_REGISTRY.lookup(predicate);
  assert.equal(found.ok, true, predicate + " must be published");
  if (!found.ok) return [];
  const params: SchemaNode = found.spec.params;
  assert.equal(params.kind, "object", predicate + " params must be a closed object");
  if (params.kind !== "object") return [];
  const node = params.properties[property];
  assert.ok(node !== undefined, predicate + " must declare " + property);
  assert.equal(node.kind, "literal", predicate + "." + property + " must be a literal union");
  return node.kind === "literal" ? node.allowed : [];
}

test("launch.lifecycle@1 spells exactly the declared outcomes and presences", () => {
  assert.deepEqual(allowedValues("launch.lifecycle@1", "outcome"), [...LAUNCH_OUTCOMES]);
  assert.deepEqual(allowedValues("launch.lifecycle@1", "result"), [...PRESENCE_VALUES]);
  assert.deepEqual(allowedValues("launch.lifecycle@1", "settled"), [true, false]);
});

test("launch.result@1 is a FieldAssertion over the child result", () => {
  assert.deepEqual(allowedValues("launch.result@1", "op"), ["equals", "notEquals", "length", "exists", "absent"]);
  for (const property of ["selector", "path", "op"]) {
    const found = PREDICATE_REGISTRY.lookup("launch.result@1");
    assert.equal(found.ok, true);
    if (!found.ok || found.spec.params.kind !== "object") continue;
    assert.ok(Object.hasOwn(found.spec.params.properties, property), "launch.result@1 must declare " + property);
  }
});

test("run.execution@1 spells exactly the declared outcomes and presences", () => {
  assert.deepEqual(allowedValues("run.execution@1", "outcome"), [...RUN_OUTCOMES]);
  assert.deepEqual(allowedValues("run.execution@1", "error"), [...PRESENCE_VALUES]);
  assert.deepEqual(allowedValues("run.execution@1", "value"), [...PRESENCE_VALUES]);
});

test("the exported params contracts accept the shapes the registry publishes", () => {
  const lifecycle: LaunchLifecycleParams = { selector: { key: "lane-b" }, outcome: "pending", settled: false, result: "absent" };
  const execution: RunExecutionParams = { outcome: "rejected", error: "exists", value: "absent" };
  const outcome: LaunchOutcomeOf = lifecycle.outcome;
  const presence: PresenceOf = execution.value;
  const runOutcome: RunOutcomeOf = execution.outcome;
  assert.deepEqual([outcome, presence, runOutcome], ["pending", "absent", "rejected"]);
  // The same three unions, spelled by the registry: one source, two vocabularies.
  assert.deepEqual(allowedValues("launch.lifecycle@1", "outcome"), [...LAUNCH_OUTCOMES]);
  assert.deepEqual(allowedValues("launch.lifecycle@1", "result"), [...PRESENCE_VALUES]);
  assert.deepEqual(allowedValues("run.execution@1", "outcome"), [...RUN_OUTCOMES]);
});
