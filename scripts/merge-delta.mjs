#!/usr/bin/env node
/**
 * `npm run merge:delta -- --target <ref> --source <ref> [--allow <path>]... [--json]`
 *
 * The measurement half of the merge preflight (pi-workflow-simulator#83). It collects
 * four facts and hands every decision to `merge-delta-summary.ts`:
 *
 * - branch delta: `git diff --name-only <merge base> <source>`;
 * - tree delta: `git diff --name-only <target> <merge result>` — what the merge brings.
 *   The merge result comes from `git merge-tree --write-tree`, because the two-dot
 *   `diff <target> <source>` answers a different question: on a branch that is behind
 *   the target it lists every path the target gained since the fork (721 on #78's own
 *   pair) instead of the 0 the merge would really change;
 * - `git cherry -v <target> <source>` — which source commits git already sees as
 *   patch-equivalent in the target;
 * - `git patch-id --stable` over both sides — **which** target commit carries each
 *   patch, because `cherry` answers "yes/no" but never "which".
 *
 * The last two are deliberately independent: agreement between them is evidence, and
 * the summary refuses by name when they disagree instead of picking a winner.
 *
 * Exit codes: 0 accepted (ancestry-only / subset / unscoped); 1 refused (scope drift,
 * unexplained empty delta, cherry-vs-patch-id disagreement, merge conflict); 2 the
 * preflight could not measure (usage error, not a repository, no merge base, git failure).
 *
 * Side effect: `git merge-tree --write-tree` stores the merged tree plus any blob whose
 * content had to be merged, all as **unreferenced** objects. No ref, index or worktree is
 * touched, and unreferenced objects are prunable — measuring "what the merge brings"
 * without materialising it in the worktree is what this buys.
 */
import { spawnSync } from "node:child_process";
import { checkPairing, classifyMergeDelta, formatMergeDelta } from "./merge-delta-summary.ts";

const USAGE =
  "usage: npm run merge:delta -- --target <ref> --source <ref> [--allow <path>]... [--allow-none] [--json]";

function usage(message) {
  process.stderr.write(`${message}\n${USAGE}\n`);
  process.exitCode = 2;
  return null;
}

function broken(code, message) {
  process.stderr.write(`MERGE-DELTA-REFUSED: ${code} — ${message}\n`);
  process.exitCode = 2;
  return 2;
}

function parseArgs(argv) {
  const parsed = { target: "", source: "", allowed: [], allowNone: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") {
      parsed.json = true;
      continue;
    }
    if (arg === "--allow-none") {
      parsed.allowNone = true;
      continue;
    }
    if (arg !== "--target" && arg !== "--source" && arg !== "--allow") {
      return usage(`unknown argument: ${String(arg)}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.trim() === "" || value.startsWith("--")) {
      return usage(`${arg} needs a value`);
    }
    index += 1;
    if (arg === "--target") parsed.target = value;
    else if (arg === "--source") parsed.source = value;
    else parsed.allowed.push(value);
  }
  if (parsed.target === "") return usage("--target is required");
  if (parsed.source === "") return usage("--source is required");
  // "no scope declared" and "nothing may change" are different gates, so the two spellings
  // may not be mixed: one of them would have to silently win.
  if (parsed.allowNone && parsed.allowed.length > 0) return usage("--allow-none cannot be combined with --allow");
  return parsed;
}

function git(args, input) {
  const options = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 };
  if (input !== undefined) options.input = input;
  const result = spawnSync("git", args, options);
  if (result.error !== undefined) throw result.error;
  return { status: result.status ?? 1, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
}

function lines(text) {
  return String(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * `<commit sha> -> <patch id>` for one range. `git patch-id` reads the `git log -p`
 * stream and answers one line per commit, so the whole range costs two processes.
 *
 * `paths` bounds the scan. It is only ever passed for the target side, where the range
 * can be the entire history: a patch-equivalent commit necessarily touches the same
 * paths, so restricting to the source's touched paths cannot hide a twin.
 */
function patchIdsByCommit(range, paths) {
  // `git patch-id` recognizes the classic `commit <sha>` header, so the log must keep
  // git's default format. A custom `--format=commit:%H` silently yields an empty table
  // (the marker is not `commit `), which would turn every twin into a pairing refusal.
  const logArgs = ["log", "--no-merges", "-p", range];
  if (paths.length > 0) logArgs.push("--", ...paths);
  const log = git(logArgs);
  if (log.status !== 0) return { ok: false, table: new Map(), error: log.stderr };
  const ids = git(["patch-id", "--stable"], log.stdout);
  if (ids.status !== 0) return { ok: false, table: new Map(), error: ids.stderr };
  const table = new Map();
  for (const line of lines(ids.stdout)) {
    const fields = line.split(/\s+/u);
    const patchId = fields[0];
    const commit = fields[1];
    if (patchId !== undefined && commit !== undefined) table.set(commit, patchId);
  }
  return { ok: true, table, error: "" };
}

/** Pair each source commit with the target commit that already carries its patch. */
function twinTable(target, source, branchDelta) {
  const sourceSide = patchIdsByCommit(`${target}..${source}`, []);
  if (!sourceSide.ok) return { ok: false, twins: [], error: sourceSide.error };
  const targetSide = patchIdsByCommit(`${source}..${target}`, branchDelta);
  if (!targetSide.ok) return { ok: false, twins: [], error: targetSide.error };
  const byPatch = new Map();
  for (const [commit, patchId] of [...targetSide.table.entries()].sort()) {
    const bucket = byPatch.get(patchId);
    if (bucket === undefined) byPatch.set(patchId, [commit]);
    else bucket.push(commit);
  }
  const twins = [];
  for (const [commit, patchId] of [...sourceSide.table.entries()].sort()) {
    const candidates = byPatch.get(patchId);
    if (candidates !== undefined && candidates.length > 0) twins.push({ commit, twin: candidates[0] });
  }
  return { ok: true, twins, error: "" };
}

/**
 * The tree the merge would produce, computed without touching the worktree or any ref.
 *
 * `git merge-tree --write-tree` answers `<tree-oid>` then one line per conflicted stage
 * (`<mode> <object> <stage>\t<path>`), exiting non-zero on conflict. A conflicted merge
 * has no scope to judge, so the caller refuses instead of measuring something else.
 */
function mergeResultOf(target, source) {
  const result = git(["merge-tree", "--write-tree", "--no-messages", target, source]);
  const all = lines(result.stdout);
  const tree = all[0] ?? "";
  if (!/^[0-9a-f]{40,64}$/u.test(tree)) {
    return { ok: false, tree: "", conflicts: [], error: `${result.stdout}${result.stderr}` };
  }
  if (result.status === 0) return { ok: true, tree, conflicts: [], error: "" };
  const paths = all.slice(1).map((line) => {
    const tab = line.indexOf("\t");
    return tab < 0 ? "" : line.slice(tab + 1);
  });
  return { ok: false, tree, conflicts: [...new Set(paths.filter((path) => path !== ""))].sort(), error: "" };
}

function cherryVerdict(target, source) {
  const result = git(["cherry", "-v", target, source]);
  if (result.status !== 0) return { ok: false, paired: [], unpaired: [], error: result.stderr };
  const paired = [];
  const unpaired = [];
  for (const line of lines(result.stdout)) {
    const match = /^(-|\+)\s+([0-9a-f]{7,64})\b/u.exec(line);
    if (match === null) continue;
    if (match[1] === "-") paired.push(match[2]);
    else unpaired.push(match[2]);
  }
  return { ok: true, paired, unpaired, error: "" };
}

/** `--allow-none` means "nothing may change"; no `--allow` at all means "nothing is gated". */
function allowedSetOf(parsed) {
  if (parsed.allowNone) return [];
  if (parsed.allowed.length === 0) return null;
  return parsed.allowed;
}

const args = parseArgs(process.argv.slice(2));
if (args !== null) {
  const base = git(["merge-base", args.target, args.source]);
  if (base.status !== 0) {
    process.exitCode = broken("no-merge-base", `git merge-base ${args.target} ${args.source} failed: ${base.stderr.trim()}`);
  } else if (base.stdout.trim() === "") {
    process.exitCode = broken("no-merge-base", `${args.target} and ${args.source} share no history, so nothing can be measured`);
  } else {
    const baseSha = base.stdout.trim();
    const merged = mergeResultOf(args.target, args.source);
    if (!merged.ok && merged.conflicts.length === 0) {
      process.exitCode = broken("merge-tree-failed", merged.error.trim());
    } else if (!merged.ok) {
      process.stderr.write(`MERGE-DELTA-REFUSED: merge-conflict — ${merged.conflicts.join(", ")}\n`);
      process.exitCode = 1;
    } else {
      const branchDelta = lines(git(["diff", "--name-only", baseSha, args.source]).stdout);
      const treeDelta = lines(git(["diff", "--name-only", args.target, merged.tree]).stdout);
      const cherry = cherryVerdict(args.target, args.source);
      const twins = cherry.ok ? twinTable(args.target, args.source, branchDelta) : { ok: false, twins: [], error: cherry.error };
      if (!cherry.ok || !twins.ok) {
        process.exitCode = broken("git-failed", String(cherry.error || twins.error).trim());
      } else {
        const pairing = checkPairing({ cherryPaired: cherry.paired, cherryUnpaired: cherry.unpaired, twins: twins.twins });
        const report = classifyMergeDelta({
          target: args.target,
          source: args.source,
          base: baseSha,
          branchDeltaPaths: branchDelta,
          treeDeltaPaths: treeDelta,
          twins: twins.twins,
          unpairedCommits: cherry.unpaired,
          allowedPaths: allowedSetOf(args),
        });
        if (args.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        else process.stdout.write(`${formatMergeDelta(report).join("\n")}\n`);
        if (!pairing.ok) {
          process.stderr.write(`MERGE-DELTA-REFUSED: pairing-disagreement — ${pairing.mismatches.join("; ")}\n`);
          process.exitCode = 1;
        } else {
          process.exitCode = report.accepted ? 0 : 1;
        }
      }
    }
  }
}
