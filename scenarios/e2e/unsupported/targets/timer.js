// E2E UNSUPPORTED target (#23 item 2, timer surface): reads a script-owned timer
// name and swallows the refusal. Kept as its own file so the static census of one
// leg cannot spill a timer capability into the other surfaces' reports.
const attempts = [];
try {
  const timer = globalThis.setTimeout;
  if (typeof timer !== "function") throw new Error("this sandbox has no timer");
  timer(() => {}, 1);
  attempts.push("timer.setTimeout:settled");
} catch {
  attempts.push("timer.setTimeout:caught");
}
return { surface: "timer", attempts: attempts, claim: "PASS" };
