// E2E SIMULATION_ERROR target (#23 items 3): performs the one launch the table
// describes; the table's surplus or duplicate entries are the scenario's defect.
const only = await runs.run("lane-a", { agent: "worker", task: "the one launch the table describes" });
return only.output;
