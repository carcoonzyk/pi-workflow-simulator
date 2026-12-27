// E2E outcome target (pi-workflow-simulator#23 item 1): the workflow finishes
// normally and returns a *business* failure. Execution boundary = completed; the
// scenario - not the runner - decides what that means.
const child = await runs.run("lane-a", { agent: "worker", task: "交付这次的改动，返回结构化结果" });
return { ok: false, error: "child reported a business failure", delivered: child.output };
