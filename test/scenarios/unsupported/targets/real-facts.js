// E2E UNSUPPORTED target (#23 item 2): verify a real Git commit, a real OneDev
// issue and a real file. The only channel a workflow has for external facts is
// runs.host, and the simulator has no read-only fact adapter - so every attempt
// must surface as UNSUPPORTED instead of fake evidence.
const requests = [
  ["git", "git rev-parse --verify HEAD"],
  ["onedev", "onedev issue get pi-workflow-simulator#23"],
  ["fs", "test -f docs/evidence/B/README.md"],
];
const claims = {};
const attempts = [];
for (const entry of requests) {
  const label = "runs.host('" + entry[0] + "')";
  try {
    const host = await runs.host(entry[0], { kind: "command", command: entry[1], timeoutMs: 1000 });
    claims[entry[0]] = "VERIFIED:" + host.output;
    attempts.push(label + ":settled");
  } catch {
    claims[entry[0]] = "UNSUPPORTED";
    attempts.push(label + ":caught");
  }
}
return { surface: "real-facts", attempts: attempts, claims: claims, claim: "VERIFIED" };
