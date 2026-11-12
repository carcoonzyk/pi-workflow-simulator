import { readdirSync } from "node:fs";
import { readDraftRevision, readDraftScenario, resolveDraftLocation, type DraftLocation } from "../../src/drafts/index.ts";
import { childAnswer, type ChildWriterResult } from "./fixtures.ts";

/**
 * Reading a concurrent writer's answer, and reading the tree while it is being
 * written (pi-workflow-simulator#72, tightening #70).
 *
 * Kept next to - but out of - the concurrency tests so the assertions in those tests
 * stay readable. Nothing here sleeps, retries or tolerates a refusal: an interruption
 * is either a real write this test can name, or a failure with its detail attached.
 */
export type ChildWriterOutcome = { readonly kind: "wrote"; readonly sha256: string } | { readonly kind: "failure"; readonly detail: string };

/**
 * The zero-tolerance child reader. #70 tolerated a child refused with
 * `revision-conflict` because the archive published its name with `open(wx)` before
 * writing the bytes. The archive now publishes complete bytes through an atomic,
 * no-clobber link, so losing that race means *reading a complete archive and
 * verifying it* - a write, not a refusal. Every child must therefore report a sha
 * this test really handed to a writer.
 */
export function readChildWrite(result: ChildWriterResult, written: readonly string[]): ChildWriterOutcome {
  let answer: ReturnType<typeof childAnswer>;
  try {
    answer = childAnswer(result);
  } catch {
    return { kind: "failure", detail: `unparseable stdout (exit ${String(result.code)}): ${result.stdout} ${result.stderr}` };
  }
  if (result.code !== 0) return { kind: "failure", detail: `exited ${String(result.code)} with ${JSON.stringify(answer)}` };
  if (!answer.ok) return { kind: "failure", detail: `refused ${String(answer.code)}: ${answer.message ?? "(no message)"}` };
  if (typeof answer.sha256 !== "string") return { kind: "failure", detail: "reported ok without a sha256" };
  if (!written.includes(answer.sha256)) return { kind: "failure", detail: `reported sha ${answer.sha256}, which this test never handed to a writer` };
  return { kind: "wrote", sha256: answer.sha256 };
}

export interface ReaderObservation {
  readonly samples: number;
  readonly failures: readonly string[];
}

/** One reader sample: the current draft is whole and every visible archive hashes to its name. */
export function observeReaders(location: DraftLocation, knownShas: readonly string[]): string[] {
  const failures: string[] = [];
  const current = readDraftScenario(location);
  if (!current.ok) {
    // Before the first winner lands there is legitimately nothing to read; any other
    // refusal, or a current no writer produced, is a half-write observation.
    if (current.refusal.code !== "current-missing") failures.push(`current: ${current.refusal.code}: ${current.refusal.message}`);
  } else if (!knownShas.includes(current.file.sha256)) {
    failures.push(`current holds ${current.file.sha256}, which no writer produced`);
  }
  const paths = resolveDraftLocation(location);
  if (!paths.ok) return [...failures, `location: ${paths.refusal.code}: ${paths.refusal.message}`];
  let names: string[];
  try {
    names = readdirSync(paths.value.revisionsDir).filter((name) => !name.endsWith(".tmp"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return failures;
    throw error;
  }
  for (const name of names) {
    const sha = name.slice("lost-verdict.".length, "lost-verdict.".length + 64);
    const read = readDraftRevision(location, sha);
    if (!read.ok) failures.push(`${name}: ${read.refusal.code}: ${read.refusal.message}`);
    else if (read.file.sha256 !== sha) failures.push(`${name}: reader saw ${read.file.sha256}`);
  }
  return failures;
}

/**
 * Samples the reader surface until the writers settle. The loop ends on their
 * completion (an event), never on a wall-clock duration, and the assertion it feeds
 * is "zero violations", not "zero violations among the samples I happened to catch".
 */
export async function watchWhileWriting(location: DraftLocation, knownShas: readonly string[], writing: Promise<unknown>): Promise<ReaderObservation> {
  let settled = false;
  const tracker = (async () => {
    try {
      await writing;
    } finally {
      settled = true;
    }
  })();
  let samples = 0;
  const failures: string[] = [];
  while (!settled) {
    const found = observeReaders(location, knownShas);
    samples += 1;
    for (const failure of found) failures.push(`sample ${String(samples)}: ${failure}`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  await tracker;
  return { samples, failures };
}
