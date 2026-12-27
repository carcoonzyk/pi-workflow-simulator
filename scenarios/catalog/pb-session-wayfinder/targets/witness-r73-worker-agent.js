// OneDev infra#70 wayfinder 地图 · research 子票并行研究（5 个 debugger 子代理）
// 结构：args.tickets 声明 5 张 research 票 → 一次 runs.all 并行扇出 → 汇总 ok / outputReference。
// 不使用 runs.lanes / runs.host / runs.status / runs.steer（模拟器未建模）。
const TAG = "wayfinder-pb-session-research";
const repo = args.repo;
const evidenceDir = args.evidenceDir;
const tickets = args.tickets;

function fail(message) { throw new Error(TAG + ": " + message); }
function requireString(value, name) {
  if (typeof value !== "string" || value.length === 0) fail(name + " must be a non-empty string");
}
requireString(repo, "args.repo");
requireString(evidenceDir, "args.evidenceDir");
if (!Array.isArray(tickets) || tickets.length === 0) fail("args.tickets must be a non-empty array");
for (const ticket of tickets) {
  for (const field of ["key", "ref", "title", "question", "report"]) requireString(ticket[field], "ticket." + field);
}

function taskOf(ticket) {
  return [
    "你是 OneDev infra#70 wayfinder 地图的 research 子票手；只做研究，不改业务代码、不建分支、不提交、不 push。",
    "",
    "## 研究票",
    "工单：" + ticket.ref,
    "标题：" + ticket.title,
    "待答问题：" + ticket.question,
    "",
    "## 只读边界",
    "- 主仓（只读）：" + repo,
    "- 宿主文档（只读）：/absolute/project/.pi/agent/install/releases/1.10.0/node_modules/@earendil-works/pi-coding-agent/docs/extensions.md 与 session-format.md",
    "- 禁止修改 " + repo + " 下任何文件；证据与报告只写 " + evidenceDir + " 目录。",
    "",
    "## 交付",
    "- 报告落盘：" + ticket.report + "（≤120 行）。逐条结论必须带指针（file:line / doc:行 / cmd:命令）；另列缺口清单，每条写：现象、证据指针、影响、建议修法。",
    "- 若当前工具面没有写文件工具，则把完整报告直接放在最后一条消息正文（runtime 按 output 绑定落盘）。",
    "- 最后一条消息末尾必须带机器块（块后不再写任何内容）：",
    "=== RESEARCH FINDINGS ===",
    "TICKET: " + ticket.ref,
    "STATUS: DONE 或 PARTIAL",
    "GAPS: <整数>",
    "REPORT: " + ticket.report,
    "=== END RESEARCH FINDINGS ==="
  ].join("\n");
}

const launches = tickets.map((ticket) => ({
  key: ticket.key,
  label: "研究 " + ticket.ref + " " + ticket.title,
  agent: ticket.key === "r73" ? "worker" : "debugger",
  cwd: repo,
  output: "research/" + ticket.ref.replace("#", "-") + ".md",
  task: taskOf(ticket)
}));

const results = await runs.all(launches);

const reports = results.map((result, index) => ({
  key: tickets[index].key,
  ref: tickets[index].ref,
  ok: result !== null && typeof result === "object" && result.ok === true,
  runId: result !== null && typeof result === "object" && typeof result.runId === "string" ? result.runId : "",
  outputReference: result !== null && typeof result === "object" && result.outputReference !== undefined ? result.outputReference : null
}));

return {
  ok: reports.every((item) => item.ok === true),
  ticketCount: tickets.length,
  reports: reports
};
