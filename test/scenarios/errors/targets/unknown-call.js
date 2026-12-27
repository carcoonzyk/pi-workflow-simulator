// E2E SIMULATION_ERROR target (#23 item 3): launches a key the result table never
// describes. The table is a promise about every launch the scenario expects.
const ghost = await runs.run("ghost", { agent: "worker", task: "a launch no scenario entry describes" });
return ghost.output;
