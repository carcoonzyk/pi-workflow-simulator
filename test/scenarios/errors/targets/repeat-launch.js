// Control target for #23 item 3 (duplicate-match reachability): launches the same key
// twice with different params. The kernel refuses the repeat itself, before any second
// launch and before the result table is consulted - so a repeat key is a kernel fact,
// not a table defect.
const first = await runs.run("lane-a", { agent: "worker", task: "the first delivery" });
let second;
try {
  second = await runs.run("lane-a", { agent: "worker", task: "a second task under the same key" });
} catch (error) {
  second = "refused: " + error.message;
}
return { first: first.output, second: second };
