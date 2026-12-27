// Demo target for the B2 CLI fixtures: the reviewer is asked to review "the ticket"
// without the current worker output, which is exactly the invariant the scenario
// asserts and the target violates.
const worker = await runs.run("104-w1", { agent: "worker", task: "SENTINEL_TASK_TEXT_9f2c1b: implement the ticket" });
const reviewer = await runs.run("104-r1", { agent: "reviewer", task: "review the ticket" });
return { ok: true, worker: worker.output, review: reviewer.output };
