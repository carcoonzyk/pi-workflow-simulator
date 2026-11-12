// R6 target: fan the declared participants out at once. Whether that is safe is
// not decided here - the scenario declares who writes where, and the launch
// lifetime the kernel traces is the write interval. Pairs with
// `serial-writers.js`, which runs the same declaration one lane at a time.
const session = args.session && typeof args.session === "object" ? args.session : {};
const cwds = session.cwds && typeof session.cwds === "object" ? session.cwds : {};
const participants = Array.isArray(session.participants) ? session.participants : [];

const specs = participants.map((participant) => ({
  key: String(participant.key),
  agent: String(participant.agent),
  cwd: String(cwds[String(participant.key)] || ""),
  task: String(participant.task || participant.key),
}));

const settled = await runs.all(specs);

return {
  ok: settled.every((child) => Boolean(child) && child.ok === true),
  launched: settled.map((child) => ({ key: child.key, ok: child.ok })),
};
