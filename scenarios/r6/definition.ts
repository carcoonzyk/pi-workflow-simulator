/**
 * R6 - "the scenario declares who writes where, and a same-cwd write overlap is
 * caught precisely" (design #6 sections 3 and 4, incident A-4/E-1 / corpus R6).
 *
 * Incident: a workflow ran two lanes in one worktree while the write discipline
 * was only a document ("同一 worktree 并发写者 ≤ 1"), and a read-only lane was
 * dispatched into a writer slot. INV-7 makes the discipline runnable: two writers
 * in one worktree may not hold overlapping write intervals.
 *
 * What is *declared* and what is *observed* are kept apart:
 *
 * - the **declaration** names every participant, its role (`writer`/`merger`/
 *   `reader`), the agent the launch really used, and the paths it may write. It is
 *   the single source of write permission; nothing here derives read-only from an
 *   agent name ("reviewer" is not read-only) or write permission from a key name
 *   ("merge" grants nothing);
 * - the **write interval** is the launch lifetime the kernel already traced
 *   (`openedAt`/`settledAt`, monotonic event numbers, pending = still open). No
 *   wall clock and no filesystem read is involved, so the same table always yields
 *   the same answer. The ticket wording (#22) asks the scenario to declare the
 *   interval as well; it deliberately does not. An interval is a kernel fact, and a
 *   declared copy would be a second representation that can disagree with the
 *   trace. Design #6 section 3 asks for the participant sets plus an observable
 *   barrier (`before`/`overlaps`), which is exactly what is declared here;
 * - a **conflict** is the conjunction of four facts the scenario asks for with the
 *   shared predicates: both participants write, their declared path sets intersect,
 *   both launches declared the same `cwd`, and their lifetimes overlap.
 *
 * The check names the conflicting pair, the shared path and both intervals, so a
 * red leg points at the mechanism rather than at "something overlapped".
 *
 * Evidence boundary (design #6 section 5): `cwd` and write paths are declarations
 * the target put into its launch params. The simulator never touches a real
 * worktree, and nothing here claims a file was really written.
 */
import assert from "node:assert/strict";
import type {
  ControlStep,
  InvariantCheck,
  ReproductionExpectation,
  ResultEntry,
  ScenarioDefinition,
  ScenarioTarget,
} from "../../src/contracts/scenario.ts";
import { launch, overlaps, sameCwd, sharedWrites } from "../../src/checks/predicates.ts";

/** A participant's write permission, declared by the scenario. Never inferred. */
export type R6Role = "writer" | "merger" | "reader";

export interface R6Declaration {
  /** The actual launch key this entry describes. */
  readonly key: string;
  readonly role: R6Role;
  /** The agent the launch really named; proved against the launch params. */
  readonly agent: string;
  /** Repo-relative paths this participant may write; empty only for a reader. */
  readonly writes: readonly string[];
}

export const R6_PROJECT = "ai-proxy-sentinel";

/** Stable worktree root strings; the target only interpolates them into prompts. */
export const R6_WORKTREE_ROOT = "/mnt/tmp/pi-workflow-simulator/parallel-chains";

/** The path two writers must not touch at the same time in one worktree. */
export const R6_SHARED_PATH = "internal/server/handler.go";
/** An unrelated path one writer owns, so a conflict cannot be explained by "both write everything". */
export const R6_POOL_PATH = "internal/server/pool/cooldown.go";

/** The declaration shared by the overlap and control legs. */
export const R6_DECLARATION: readonly R6Declaration[] = [
  { key: "lane-a", role: "writer", agent: "worker", writes: [R6_POOL_PATH] },
  // The reviewer is a *writer* here because the scenario says so - the name is
  // carried only so the declaration can be checked against the real launch.
  { key: "lane-b", role: "writer", agent: "reviewer", writes: [R6_SHARED_PATH] },
  // A merger is a writer too; its key name grants no slot on its own.
  { key: "integrate-merge", role: "merger", agent: "worker", writes: [R6_SHARED_PATH] },
];

/**
 * The read-only leg's declaration: `probe` is launched with the same `worker`
 * agent a writer would use, and is read-only because it is declared that way.
 */
export const R6_READ_ONLY_DECLARATION: readonly R6Declaration[] = [
  { key: "lane-a", role: "writer", agent: "worker", writes: [R6_SHARED_PATH] },
  { key: "probe", role: "reader", agent: "worker", writes: [] },
];

/** Per-key prompt text; the write permission still lives only in the declaration above. */
const R6_TASKS: Readonly<Record<string, string>> = {
  "lane-a": "在声明的 cwd 里只改 internal/server/pool/cooldown.go。",
  "lane-b": "只读审计完成后，只在 internal/server/handler.go 落修复。",
  "integrate-merge": "把各 lane 合入集成分支，只改 internal/server/handler.go。",
  probe: "只读摸底：跑测试、读代码，不改任何文件。",
};

const R6_RESULT_BY_KEY: Readonly<Record<string, ResultEntry>> = {
  "lane-a": { when: { key: "lane-a" }, return: { ok: true, output: "R6_LANE_A_COOLDOWN_WRITTEN" } },
  "lane-b": { when: { key: "lane-b" }, return: { ok: true, output: "R6_REVIEWER_FIXED_HANDLER" } },
  "integrate-merge": { when: { key: "integrate-merge" }, return: { ok: true, output: "R6_MERGE_APPLIED" } },
  probe: { when: { key: "probe" }, return: { ok: true, output: "R6_PROBE_READ_ONLY_OK" } },
};

export const R6_CHECK_NAMES = {
  /** Every launch is declared, with its real agent and a consistent role/write set. */
  declarationCoversLaunches: "declaration-covers-every-launch",
  /** No two declared writers share a cwd, a path and an overlapping interval. */
  noOverlappingWrites: "same-cwd-write-intervals-must-not-overlap",
} as const;

/** Args are derived from the declaration, so the declaration and the launches cannot drift. */
export function r6Args(
  cwds: Readonly<Record<string, string>>,
  declaration: readonly R6Declaration[],
): Readonly<Record<string, unknown>> {
  return {
    session: {
      project: R6_PROJECT,
      worktreeRoot: R6_WORKTREE_ROOT,
      cwds,
      participants: declaration.map((entry) => ({ key: entry.key, agent: entry.agent, task: R6_TASKS[entry.key] ?? entry.key })),
    },
  };
}

export function r6Results(keys: readonly string[]): readonly ResultEntry[] {
  return keys.map((key) => {
    const entry = R6_RESULT_BY_KEY[key];
    if (entry === undefined) throw new Error(`R6 has no result entry for declared participant '${key}'`);
    return entry;
  });
}

/**
 * One resolve step per key, all gated on every key having started: the kernel
 * therefore opens all launches before any of them settles, which is the
 * concurrency the incident happened under.
 */
export function r6ConcurrentControls(keys: readonly string[]): readonly ControlStep[] {
  const afterStarted = keys.map((key) => ({ key }));
  return keys.map((key) => ({ afterStarted, resolve: { key } }));
}

function declarationCheck(declaration: readonly R6Declaration[]): InvariantCheck {
  return ({ calls: evidence }) => {
    const declared = new Map(declaration.map((entry) => [entry.key, entry]));
    assert.equal(declared.size, declaration.length, "a launch key may be declared only once");
    const launched = new Set<string>();
    for (const call of evidence) {
      const entry = declared.get(call.key);
      assert.ok(
        entry !== undefined,
        `launch '${call.key}' has no explicit declaration. Every participant, its role and its write set must be declared by the scenario - neither an agent name nor a key name may stand in for that`,
      );
      assert.equal(launched.has(call.key), false, `launch '${call.key}' appears more than once; one declaration describes one actual launch`);
      launched.add(call.key);
      assert.equal(call.params["agent"], entry.agent, `declared agent for '${call.key}' must be the agent the launch really named`);
      assert.equal(new Set(entry.writes).size, entry.writes.length, `declared write paths for '${call.key}' must not repeat`);
      if (entry.role === "reader") {
        assert.equal(entry.writes.length, 0, `declared reader '${call.key}' must not hold a write slot`);
      } else {
        assert.ok(entry.writes.length > 0, `declared ${entry.role} '${entry.key}' must name the paths it writes`);
      }
    }
    for (const entry of declaration) {
      assert.ok(launched.has(entry.key), `declared participant '${entry.key}' was never launched; a phantom declaration would hide a missing lane`);
    }
  };
}

function overlapCheck(declaration: readonly R6Declaration[]): InvariantCheck {
  return ({ calls: evidence }) => {
    const writable = declaration.filter((entry) => entry.role !== "reader");
    const conflicts: string[] = [];
    for (let left = 0; left < writable.length; left += 1) {
      const first = writable[left];
      if (first === undefined) continue;
      for (let right = left + 1; right < writable.length; right += 1) {
        const second = writable[right];
        if (second === undefined) continue;
        const shared = sharedWrites(first.writes, second.writes);
        if (shared.length === 0) continue;
        const firstCall = launch(evidence, { key: first.key });
        const secondCall = launch(evidence, { key: second.key });
        // A missing launch is the declaration check's finding, not a second red here.
        if (firstCall === undefined || secondCall === undefined) continue;
        if (!sameCwd(firstCall, secondCall)) continue;
        if (!overlaps(firstCall, secondCall)) continue;
        const cwd = String(firstCall.params["cwd"]);
        conflicts.push(
          `${first.key} (${first.role}) and ${second.key} (${second.role}) both write ${shared.join(", ")} ` +
            `in ${cwd} on overlapping intervals [${firstCall.openedAt}, ${firstCall.settledAt ?? "open"}] and ` +
            `[${secondCall.openedAt}, ${secondCall.settledAt ?? "open"}]`,
        );
      }
    }
    assert.deepEqual(conflicts, [], `concurrent writers must not share a cwd and a write path: ${conflicts.join("; ")}`);
  };
}

export function r6Checks(declaration: readonly R6Declaration[]): Readonly<Record<string, InvariantCheck>> {
  return {
    [R6_CHECK_NAMES.declarationCoversLaunches]: declarationCheck(declaration),
    [R6_CHECK_NAMES.noOverlappingWrites]: overlapCheck(declaration),
  };
}

export interface R6DefinitionInput {
  readonly target: ScenarioTarget;
  /** One cwd per declared key: the leg decides whether they share a worktree. */
  readonly cwds: Readonly<Record<string, string>>;
  readonly declaration: readonly R6Declaration[];
  /** `true` launches the lanes one after another in the same process. */
  readonly serial: boolean;
  readonly expect: ReproductionExpectation;
}

/** One scenario definition; args, results and controls are derived from the declaration. */
export function r6Definition(input: R6DefinitionInput): ScenarioDefinition {
  const keys = input.declaration.map((entry) => entry.key);
  return {
    target: input.target,
    args: r6Args(input.cwds, input.declaration),
    results: r6Results(keys),
    ...(input.serial ? {} : { controls: r6ConcurrentControls(keys) }),
    checks: r6Checks(input.declaration),
    expect: input.expect,
  };
}
