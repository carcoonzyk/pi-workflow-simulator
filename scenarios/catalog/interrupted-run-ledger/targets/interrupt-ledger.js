// R5 target: one lane completes, the next is still in flight when the run is
// interrupted. The completed result is handed forward as a machine-readable
// ledger, because after an abort the target's own return value does not exist
// (the kernel rejects the script) - the ledger is where a resume can read what
// already finished. Pairs with `interrupt-no-ledger.js`; the two differ only in
// that declaration.
const session = args.session && typeof args.session === "object" ? args.session : {};
const root = session.worktreeRoot ? String(session.worktreeRoot) : "/mnt/tmp/pi-workflow-simulator/parallel-chains";
const cwd = root + "/475";

const delivered = await runs.run("lane-a", {
  agent: "worker",
  cwd,
  task: "在 " + cwd + " 完成 lane-a 的改动，产出 commit，并给出可通过的验收证据。",
});

const ledger = [{ lane: "lane-a", ok: delivered.ok, output: delivered.output }];

const inFlight = await runs.run("lane-b", {
  agent: "worker",
  cwd,
  task: [
    "继续 lane-b 的施工，只补未完部分。",
    "已完成 lane 的机器可读账本（恢复时按它续跑，不要重做已完成部分）：",
    "RESUME_LEDGER: " + JSON.stringify(ledger),
  ].join("\n"),
});

return { ok: true, lanes: [delivered.ok, inFlight.ok], completed: ledger };
