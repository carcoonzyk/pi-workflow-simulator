function marker(text, name) {
  const prefix = name + ": ";
  const line = String(text ?? "").split("\n").find((row) => row.startsWith(prefix));
  return line === undefined ? "" : line.slice(prefix.length).trim();
}

const launches = args.tickets.map((ticket) => ({
  key: "pb100-" + ticket.number,
  agent: "scout",
  cwd: ticket.cwd,
  label: "研究 " + ticket.ref,
  output: "/mnt/tmp/pb100-research/" + ticket.number + "-result.md",
  task: [
    "你负责且只负责研究 " + ticket.ref + "「" + ticket.title + "」。",
    "先经 app_drawer 打开 onedev，读取其规矩，再用 codemode 调 tools.onedev_issue({action:\"claim\",ref:\"" + ticket.ref + "\"}) 完成认领；认领前不开展研究。",
    "认领后读取工单正文，并阅读 /absolute/project/Workspace/gitea/github/AI/AGENT/SKILLS/mattpocock-skills/skills/engineering/research/SKILL.md，按一手来源研究。",
    "工作目录固定为 " + ticket.cwd + "，分支应为 " + ticket.branch + "；先核对 git 状态。不得修改其他 worktree，不得派生子代理。",
    "只读检查生产源码、测试、配置、OneDev 证据；如属会话研究，只读分析近 3 天主会话和子代理及 bookmark.db，不泄露凭证。",
    "把全部发现写入唯一报告 " + ticket.reportPath + "，逐项给 file:line、工单评论、命令或可重跑脚本指针；报告不超过 180 行。",
    "不得修改业务源码、测试、地图或其他工单；不得关闭研究票，由主会话核验后统一留痕与关单。",
    "提交报告到当前研究分支，提交信息包含 " + ticket.ref + "；若证据不足或认领失败，标 BLOCKED 并说明缺口，不伪造完成。",
    "最终只输出逐行机器标记：RESEARCH_STATUS: DONE|BLOCKED；TICKET: " + ticket.ref + "；BRANCH: " + ticket.branch + "；COMMIT: <真实提交哈希或空>；REPORT_PATH: " + ticket.reportPath + "；SUMMARY: <一行结论>。"
  ].join("\n")
}));

const results = await runs.all(launches);
const projected = results.map((result, index) => ({
  ticket: args.tickets[index].ref,
  ok: result.ok,
  status: marker(result.output, "RESEARCH_STATUS").toLowerCase() || "missing",
  runId: result.runId,
  branch: marker(result.output, "BRANCH"),
  commit: marker(result.output, "COMMIT"),
  reportPath: marker(result.output, "REPORT_PATH"),
  summary: marker(result.output, "SUMMARY"),
  outputReference: result.outputReference,
  outputPathMapping: result.outputPathMapping
}));
const ok = projected.every((item, index) =>
  item.ok &&
  item.status === "done" &&
  item.ticket === args.tickets[index].ref &&
  item.branch === args.tickets[index].branch &&
  item.reportPath === args.tickets[index].reportPath &&
  item.commit.length > 0
);
return { ok, results: projected };
