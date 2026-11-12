// E2E outcome target (pi-workflow-simulator#23 item 1): the child never settles, so
// the scenario's timeout control ends the run. The launch must stay pending.
const inFlight = await runs.run("lane-a", { agent: "worker", task: "一个本场景内永不结算的长任务" });
return { ok: true, output: inFlight.output };
