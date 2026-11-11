// R5 negative control: exactly the incident shape. One lane completes, the next is
// in flight, the run is interrupted - and the completed work is registered
// nowhere machine-readable: the continuation is launched without a ledger and the
// completed result is dropped. Everything else (dispatch order, result table,
// control steps, runner evidence) is identical to `interrupt-ledger.js`, so only
// `continuation-carries-completed-ledger` can go red.
const session = args.session && typeof args.session === "object" ? args.session : {};
const root = session.worktreeRoot ? String(session.worktreeRoot) : "/mnt/tmp/pi-workflow-simulator/parallel-chains";
const cwd = root + "/475";

const completed = await runs.run("lane-a", {
  agent: "worker",
  cwd,
  task: "在 " + cwd + " 完成 lane-a 的改动，产出 commit，并给出可通过的验收证据。",
});

const inFlight = await runs.run("lane-b", {
  agent: "worker",
  cwd,
  task: "继续 lane-b 的施工，只补未完部分。",
});

return { ok: true, lanes: [completed.ok, inFlight.ok] };
