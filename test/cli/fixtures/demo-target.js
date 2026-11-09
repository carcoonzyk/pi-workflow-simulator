// Demo target for the B2 CLI fixtures: two launches, reviewer carries the worker output.
// The sentinel in the first task is the negative control for summary.md: it must appear
// in report.json (the evidence) and never in the human summary.
const worker = await runs.run("104-w1", { agent: "worker", task: "SENTINEL_TASK_TEXT_9f2c1b: implement the ticket" });
const reviewer = await runs.run("104-r1", { agent: "reviewer", task: "review the delivery: " + worker.output });
return { ok: true, worker: worker.output, review: reviewer.output };
