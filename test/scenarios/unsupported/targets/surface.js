// E2E UNSUPPORTED target (#23 item 2): touches exactly one unmodelled surface,
// swallows the refusal, and then claims success in its own return value. The claim
// must never become the verdict.
//
// No nested async functions: the real workflow validator refuses them (a workflow
// script is a statement body, not a module), so every attempt is an inline
// try/catch at the top level.
const surface = String(args.surface);
const attempts = [];

if (surface === "runs.lanes") {
  try {
    await runs.lanes([{ key: "lane-a", stages: [{ key: "s1", agent: "worker", task: "lane stage" }] }]);
    attempts.push("runs.lanes:settled");
  } catch {
    attempts.push("runs.lanes:caught");
  }
} else if (surface === "runs.host") {
  try {
    await runs.host("ci", { kind: "command", command: "npm test", timeoutMs: 1000 });
    attempts.push("runs.host:settled");
  } catch {
    attempts.push("runs.host:caught");
  }
} else if (surface === "runs.status") {
  try {
    await runs.status("lane-a");
    attempts.push("runs.status:settled");
  } catch {
    attempts.push("runs.status:caught");
  }
} else if (surface === "runs.steer") {
  try {
    await runs.steer("lane-a", "please change direction");
    attempts.push("runs.steer:settled");
  } catch {
    attempts.push("runs.steer:caught");
  }
} else if (surface === "mission.state") {
  try {
    await state.get("phase");
    attempts.push("state.get:settled");
  } catch {
    attempts.push("state.get:caught");
  }
  try {
    await state.set("phase", "done");
    attempts.push("state.set:settled");
  } catch {
    attempts.push("state.set:caught");
  }
} else if (surface === "cross-process-resume") {
  try {
    await runs.run("lane-a", {
      task: "continue the retained run",
      resume: { workflowRunId: "run-9f2c", key: "ticket-23", latest: true },
    });
    attempts.push("runs.run.resume:settled");
  } catch {
    attempts.push("runs.run.resume:caught");
  }
} else {
  throw new Error("unknown surface " + surface);
}

return { surface: surface, attempts: attempts, claim: "PASS" };
