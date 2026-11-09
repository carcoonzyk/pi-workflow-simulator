// Demo target for the B2 CLI fixtures: an unmodelled capability the workflow swallows.
// The verdict must stay UNSUPPORTED instead of becoming a green run.
try {
  await runs.host("ci", { kind: "command", command: "npm test", timeoutMs: 1000 });
} catch {
  // A real workflow does this for optional host steps; the gap must not be laundered.
}
return { ok: true };
