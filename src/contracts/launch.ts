import type { UnsupportedCapability } from "./verdict.ts";

/**
 * Narrow, safe projection of the vendored launch boundary.
 *
 * The authoritative signature is `RunWorkflowScriptOptions["launch"]` from the
 * upstream kernel's `src/workflows/scripted-workflow.ts:1253` (the package root
 * `index.ts` only registers the extension and declares nothing of this shape).
 * Once A1 vendors the kernel it lives at
 * `src/vendor/pi-subagents/workflows/scripted-workflow.ts`:
 *
 * ```ts
 * launch: (
 *   key: string,
 *   params: Record<string, unknown>,
 *   signal: AbortSignal,
 *   admission: { admitted: boolean; batch: boolean },
 * ) => Promise<WorkflowScriptChildResult>
 * ```
 *
 * The projection keeps the kernel's positional contract but adds simulator-only
 * identity (callId / occurrence / reused) and removes everything that could
 * reach a real child: no admission control, no host command, no steer/status,
 * no model or worktree handles. A launch adapter therefore cannot express
 * "start a real subagent" even by accident.
 */
export interface LaunchRequest {
  /** Kernel-side call identity; correlates raw calls, launches and reuse. */
  readonly callId: string;
  /** Workflow script key passed to `runs.run` / `runs.all`. */
  readonly key: string;
  /** Raw params exactly as handed to the kernel (task included, never rewritten). */
  readonly params: Readonly<Record<string, unknown>>;
  /** 1-based occurrence of this *actual* launch for `key` (pi-workflow-simulator#4 section 2). */
  readonly occurrence: number;
  /**
   * True only when the kernel served this call from an earlier fingerprint-equal
   * launch. A reused request must be answered from the recorded outcome and must
   * not consume a new result-table entry.
   */
  readonly reused: boolean;
}

/** Scenario fault label carried alongside a result; never an error classifier. */
export interface LaunchFault {
  readonly kind: string;
}

/** Projection of `WorkflowScriptChildResult` that a scenario may observe. */
export interface LaunchChildResult {
  readonly ok: boolean;
  readonly output: string;
  /**
   * Where the host saved this child's result, in the host's own words
   * (`WorkflowScriptChildResult["outputReference"]`). Absent when the run reported
   * no file; it is never derived from `params.output`, because the whole point of a
   * report-binding criterion is to compare what was bound with what came back.
   */
  readonly outputReference?: string;
  /**
   * Files the child runtime produced (`WorkflowScriptChildResult["artifactPaths"]`).
   * Absent means "the child reported no file", which the kernel sees as an empty
   * list - not as "unknown, so assume the bound path".
   */
  readonly artifactPaths?: readonly string[];
  /**
   * The host's parsed form of an agent's declared `outputSchema` result
   * (`WorkflowScriptChildResult["structuredOutput"]`, scripted-workflow.ts:1133).
   * Carried as the host produced it, with the same absence convention as the two
   * references above: absent means "the child reported no structured result", never
   * "unknown, so substitute a default". A workflow that migrated its handoff to
   * structured output reads its verdict here, so a fabricated default would turn a
   * missing result into a passing one.
   */
  readonly structuredOutput?: unknown;
  readonly error?: string;
  /** Set when the kernel reports an explicit async launch (`state: "running"`). */
  readonly state?: "running";
  readonly runId?: string;
  readonly reused?: boolean;
}

/** Normal `return`/rejection shape promised by the first release (`{ name, message }`). */
export interface LaunchErrorShape {
  readonly name: string;
  readonly message: string;
}

/**
 * Launch result. `fulfilled` and `rejected` are real settlements; `pending` means
 * the scenario has not scheduled a completion yet and must never be coerced into
 * success or failure (pi-workflow-simulator#4 section 3).
 */
export type LaunchOutcome =
  | { readonly status: "fulfilled"; readonly result: LaunchChildResult; readonly fault?: LaunchFault }
  | { readonly status: "rejected"; readonly error: LaunchErrorShape; readonly fault?: LaunchFault }
  | { readonly status: "pending"; readonly fault?: LaunchFault };

/** Result of a refused, unmodelled capability at the launch boundary. */
export interface LaunchRefusal {
  readonly unsupported: UnsupportedCapability;
}

/**
 * The only executable capability the simulator injects into the kernel.
 * Implementations answer from the scenario result table plus control steps;
 * there is no fallback branch that reaches a real child.
 */
export interface LaunchAdapter {
  readonly launch: (request: LaunchRequest, signal: AbortSignal) => Promise<LaunchOutcome>;
}
