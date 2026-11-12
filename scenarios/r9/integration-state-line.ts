/**
 * R9 third accepted form: the merge report is a short prose report with a `STATE=OK` line.
 *
 * Measured (LivingMemory run 0ed4ce95): the merger wrote `## 裁决与残余风险 / STATE=OK。未回滚…`,
 * no fenced block. The merge had really happened and the gate really was green, yet the loop
 * read "no block" and never dispatched the combined audit. A three-state report does not need
 * prose parsing: a line-level `STATE=` / `STATE:` is enough, and `PRE`/`POST` ride along.
 */
import assert from "node:assert/strict";
import { defineScenario } from "../../src/preflight/index.ts";
import {
  childKey,
  laneOf,
  laneVerdict,
  preflight,
  r9Scenario,
  statusOf,
  workerOutput,
} from "./definition.ts";

const MERGE_REPORT = [
  "# P5 W5 合流报告",
  "",
  "PRE=560ed4fbb8e6e143a3b146861f8256fdf70c996f → POST=343f81512a6ad9bf0765ea451bcfbd376aef4a78",
  "",
  "## 合流（声明顺序，--no-ff）",
  "1. `32c6ab6` merge lane/163 —— 无冲突，30 files +3193 −129。",
  "2. `343f815` merge lane/160 —— 无冲突，33 files +5846 −1。",
  "",
  "## 门禁（一次完整跑完）",
  "fmt rc=0 · clippy rc=0（0 warning）· test 142 targets / 698 passed / 0 failed / 156 ignored · e2e 34 / 85 / 0",
  "",
  "## 裁决与残余风险",
  "STATE=OK。未回滚、未 push、未触主仓；集成树即证据，git status 干净。",
].join("\n");

export default defineScenario(
  r9Scenario({
    name: "integration-state-line",
    results: [
      childKey("preflight", preflight("READY")),
      childKey("163.worker.r1", workerOutput(1)),
      childKey("163.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("160.worker.r1", workerOutput(1)),
      childKey("160.reviewer.r1", laneVerdict({ verdict: "PASS" })),
      childKey("integrate", MERGE_REPORT),
      childKey("audit", laneVerdict({ verdict: "PASS" })),
    ],
    checks: {
      "a-state-line-is-enough-to-unlock-the-audit": (context) => {
        if (context.calls.length !== 7) assert.fail("the combined audit must run when STATE=OK is present");
        const integration = (context.result.value as { readonly integration?: { readonly state?: unknown; readonly pre?: unknown; readonly post?: unknown; readonly source?: unknown } } | undefined)?.integration;
        if (integration?.state !== "OK") assert.fail("report.integration.state must be OK, saw " + String(integration?.state));
        if (integration?.source !== "state-line") assert.fail("report.integration.source must record state-line, saw " + String(integration?.source));
        if (integration?.post !== "343f81512a6ad9bf0765ea451bcfbd376aef4a78") assert.fail("POST must be read from the report line");
        if (laneOf(context.result, "163").status !== "REVIEWED_PASS") assert.fail("lane 163 must stay REVIEWED_PASS");
        if (statusOf(context.result) !== "DELIVERED") assert.fail("run status must be DELIVERED, saw " + statusOf(context.result));
      },
    },
  }),
);
