import test from "node:test";
import assert from "node:assert/strict";
import {
  assertNoStructuredTokenLeaks,
  findInternalTokens,
  findStructuredTokenLeaks,
} from "./lib/internal-token.mjs";

function jsonBuffer(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

test("structured scanner: every structured catalog field is scanned and names the leak", () => {
  const scenarioPath = "scenarios/catalog/clean/clean.scenario.json";
  const packPath = "scenarios/catalog/clean/clean.pack.json";
  const teethPath = "scenarios/catalog/clean/teeth/clean.json";
  const provenancePath = "scenarios/catalog/clean/provenance/clean.json";
  const cases = [
    {
      name: "path segment",
      files: new Map([["docs/aether-notes.md", Buffer.from("notes\n")]]),
      path: "docs/aether-notes.md",
      field: "path",
      token: "aether",
    },
    {
      name: "meta.family",
      files: new Map([[scenarioPath, jsonBuffer({ meta: { family: "livingmemory-family", name: "clean" } })]]),
      path: scenarioPath,
      field: "meta.family",
      token: "livingmemory",
    },
    {
      name: "meta.name",
      files: new Map([[scenarioPath, jsonBuffer({ meta: { family: "clean", name: "pi-bookmark-name" } })]]),
      path: scenarioPath,
      field: "meta.name",
      token: "pi-bookmark",
    },
    {
      name: "meta.carrier",
      files: new Map([[packPath, jsonBuffer({ meta: { family: "clean", carrier: "pi-inject-carrier" }, cases: [] })]]),
      path: packPath,
      field: "meta.carrier",
      token: "pi-inject",
    },
    {
      name: "cases[].name",
      files: new Map([
        [packPath, jsonBuffer({ meta: { family: "clean", carrier: "clean" }, cases: [{ name: "aether-case" }] })],
      ]),
      path: packPath,
      field: "cases[0].name",
      token: "aether",
    },
    {
      name: "target.path",
      files: new Map([
        [
          scenarioPath,
          jsonBuffer({
            meta: { family: "clean", name: "clean" },
            target: { path: "scenarios/catalog/clean/targets/pi-inject-target.js", sha256: "0".repeat(64) },
          }),
        ],
      ]),
      path: scenarioPath,
      field: "target.path",
      token: "pi-inject",
    },
    {
      name: "teeth.reference",
      files: new Map([
        [
          teethPath,
          jsonBuffer({
            reference: "clean/aether-witness",
            caseName: null,
            witnessPath: "scenarios/catalog/clean/witnesses/w.scenario.json",
          }),
        ],
      ]),
      path: teethPath,
      field: "reference",
      token: "aether",
    },
    {
      name: "teeth.witnessPath",
      files: new Map([
        [
          teethPath,
          jsonBuffer({
            reference: "clean/witness",
            caseName: null,
            witnessPath: "scenarios/catalog/clean/witnesses/livingmemory-w.scenario.json",
          }),
        ],
      ]),
      path: teethPath,
      field: "witnessPath",
      token: "livingmemory",
    },
    {
      name: "provenance.carrier",
      files: new Map([
        [provenancePath, jsonBuffer({ carrier: "pi-bookmark-carrier", documents: [], target: { path: "clean.js" } })],
      ]),
      path: provenancePath,
      field: "carrier",
      token: "pi-bookmark",
    },
    {
      name: "provenance.documents[]",
      files: new Map([
        [
          provenancePath,
          jsonBuffer({
            carrier: "clean",
            documents: ["scenarios/catalog/clean/aether.pack.json"],
            target: { path: "clean.js" },
          }),
        ],
      ]),
      path: provenancePath,
      field: "documents[0]",
      token: "aether",
    },
    {
      name: "scenario teeth.controls[].scenario",
      files: new Map([
        [
          scenarioPath,
          jsonBuffer({
            meta: { family: "clean", name: "clean" },
            teeth: {
              controls: [
                { kind: "mutation", scenario: "clean/aether-witness", report: "scenarios/catalog/clean/teeth/clean.json" },
              ],
            },
          }),
        ],
      ]),
      path: scenarioPath,
      field: "teeth.controls[0].scenario",
      token: "aether",
    },
    {
      name: "scenario teeth.controls[].report",
      files: new Map([
        [
          scenarioPath,
          jsonBuffer({
            meta: { family: "clean", name: "clean" },
            teeth: {
              controls: [
                { kind: "mutation", scenario: "clean/witness", report: "scenarios/catalog/clean/teeth/pi-inject.json" },
              ],
            },
          }),
        ],
      ]),
      path: scenarioPath,
      field: "teeth.controls[0].report",
      token: "pi-inject",
    },
    {
      name: "catalog.index.json scenarios[].reference",
      files: new Map([
        [
          "scenarios/catalog/catalog.index.json",
          jsonBuffer({
            scenarios: [
              {
                reference: "aether-family/x",
                path: "scenarios/catalog/clean/clean.scenario.json",
                sha256: "0".repeat(64),
                case: "x",
              },
            ],
          }),
        ],
      ]),
      path: "scenarios/catalog/catalog.index.json",
      field: "scenarios[0].reference",
      token: "aether",
    },
    {
      name: "catalog.index.json scenarios[].case",
      files: new Map([
        [
          "scenarios/catalog/catalog.index.json",
          jsonBuffer({
            scenarios: [
              {
                reference: "clean/x",
                path: "scenarios/catalog/clean/clean.pack.json",
                sha256: "0".repeat(64),
                case: "pi-bookmark-case",
              },
            ],
          }),
        ],
      ]),
      path: "scenarios/catalog/catalog.index.json",
      field: "scenarios[0].case",
      token: "pi-bookmark",
    },
    {
      name: "catalog.index.json scenarios[].path",
      files: new Map([
        [
          "scenarios/catalog/catalog.index.json",
          jsonBuffer({
            scenarios: [
              {
                reference: "clean/x",
                path: "scenarios/catalog/livingmemory-family/clean.pack.json",
                sha256: "0".repeat(64),
                case: "x",
              },
            ],
          }),
        ],
      ]),
      path: "scenarios/catalog/catalog.index.json",
      field: "scenarios[0].path",
      token: "livingmemory",
    },
  ];
  for (const item of cases) {
    const leaks = findStructuredTokenLeaks(item.files);
    assert.ok(
      leaks.some((leak) => leak.path === item.path && leak.field === item.field && leak.token === item.token),
      `${item.name}: expected a leak on ${item.path} ${item.field} naming ${item.token}; got ${JSON.stringify(leaks)}`,
    );
    assert.throws(
      () => assertNoStructuredTokenLeaks(item.files),
      (error) => {
        assert.equal(error.name, "ReleaseError");
        assert.equal(error.code, "internal-token-leak");
        assert.match(error.message, /structured field/i);
        assert.ok(error.details.some((detail) => detail.includes(item.field) && detail.includes(item.token)));
        return true;
      },
      `${item.name}: the guard must throw ReleaseError internal-token-leak`,
    );
  }
});

test("structured scanner: prose title, rationale, reviewRef and decisionRef stay outside the guard", () => {
  const files = new Map([
    [
      "scenarios/catalog/clean/clean.scenario.json",
      jsonBuffer({
        meta: { family: "clean", name: "clean", title: "pi-bookmark construction prose" },
        source: { kind: "synthetic", rationale: "livingmemory loop and aether prose" },
        reviewRef: { issue: "pi-bookmark#42", comment: 1 },
        decisionRef: "pi-inject#64",
        target: { path: "scenarios/catalog/clean/targets/clean.js", sha256: "0".repeat(64) },
      }),
    ],
    [
      "scenarios/catalog/clean/teeth/clean.json",
      jsonBuffer({
        reference: "clean/witness",
        caseName: null,
        witnessPath: "scenarios/catalog/clean/witnesses/w.scenario.json",
        decisionRef: "pi-inject#65",
      }),
    ],
  ]);
  assert.deepEqual(findStructuredTokenLeaks(files), []);
  assert.doesNotThrow(() => assertNoStructuredTokenLeaks(files));
  assert.deepEqual(findInternalTokens("AETHER pi-bookmark pi-bookmark"), ["AETHER", "pi-bookmark"]);
});
