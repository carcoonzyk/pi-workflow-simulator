// R6 control target: the same declared participants, launched one after another.
// The second lane opens only after the first settled, so the write intervals can
// never overlap even when the cwd and the write sets are identical.
const session = args.session && typeof args.session === "object" ? args.session : {};
const cwds = session.cwds && typeof session.cwds === "object" ? session.cwds : {};
const participants = Array.isArray(session.participants) ? session.participants : [];

const launched = [];
for (const participant of participants) {
  const params = {
    agent: String(participant.agent),
    cwd: String(cwds[String(participant.key)] || ""),
    task: String(participant.task || participant.key),
  };
  const settled = await runs.run(String(participant.key), params);
  launched.push({ key: settled.key, ok: settled.ok });
}

return { ok: launched.every((child) => child.ok === true), launched };
