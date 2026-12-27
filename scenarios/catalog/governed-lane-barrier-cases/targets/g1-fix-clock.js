const ticket = "pi-clock#35";
const lane = "g1-fix-clock";
const cwd = "/mnt/tmp/lanes/g1-fix-clock";
let feedback = "";
const attempts = [];
for (let round = 1; round <= 3; round++) {
  const w = await runs.run(`worker-r${round}`, {
    label: `${lane} worker r${round}`,
    agent: "worker",
    cwd,
    task: [
      `你是 ${ticket} 的 worker。`,
      `第一动作必须调用 onedev_issue({action:"get", ref:"${ticket}"}) 直读工单全文（description 与评论），以工单为准，不依赖主会话转述。`,
      `只允许在 ${cwd} 写入。`,
      "书面语纪律：凡交付含文档（README/DESIGN/docs/*.md/交付说明），必须先用 onedev_comment({action:\"add\", ref, content}) 将正式书面语全文落稿工单，再改仓库文档；仓库文档只允许逐字或按章节照录落稿文本，禁止口语化、聊天式表述。",
      "\u6309\u5de5\u5355\u5b9e\u73b0\uff1a\u628a pi-clock \u7684\u8fc7\u671f\u6e05\u5355\u5757\u4e0e\u5230\u70b9\u54cd\u94c3\u5757\u7eb3\u5165 G1 \u5206\u652f\u611f\u77e5\u2014\u2014/tree \u5207\u8d70\u4e00\u6b21\u6027\u9879\u5757\u540e\u80fd\u8bc6\u522b\u5e76\u91cd\u6295\u4e00\u6b21\uff1b\u4f9d\u8d56 pi-inject C2 details.items dedupeKey/meta \u4e0e C3 \u8bf7\u6c42\u7ea7 onInvalidated \u771f\u5b9e\u5951\u7ea6\u9762\uff08pi-inject/src/types.ts:118-126\uff09\u3002\u7528\u771f\u5b9e SessionManager \u5939\u5177\u65ad\u8a00\uff1a\u5207\u8d70\u2192\u91cd\u6295 1 \u6b21\u3001\u672a\u5207\u8d70\u2192\u4e0d\u91cd\u590d\u3002",
      `证据：在 ${cwd}/evidence/r${round}/ 写 manifest.json、gate.log、prod.log；manifest 字段：ticket, round, baseCommit, headCommit, gate{cmd,exitCode,log,logSha256}, prod{cmd,exitCode,log,logSha256,assertedLines}, tests{passed,failed,skipped}, changedFiles。全量门禁按工单验收与 package.json 实况执行（本仓库有 npm run gate）；生产路径须调用真实宿主 SessionManager/扩展路径并留可执行输出，不得用 mock 单测顶替。`,
      feedback ? `上轮 reviewer 缺陷清单：${feedback}` : "",
      `最终输出最后一行：G1_WORKER {"ticket":"${ticket}","round":${round},"headCommit":"<sha>","evidenceDir":"${cwd}/evidence/r${round}"}`
    ].filter(Boolean).join("\n")
  });
  const r = await runs.run(`review-r${round}`, {
    label: `${lane} reviewer r${round}`,
    agent: "reviewer",
    cwd,
    task: [
      `你是 ${ticket} 的 reviewer。`,
      `第一动作必须调用 onedev_issue({action:"get", ref:"${ticket}"}) 直读工单全文（description 与评论）。`,
      "\u53ea\u505a\u51ed\u8bc1\u9a8c\u4f2a / \u504f\u79bb / \u610f\u56fe\u5bf9\u9f50\uff1b\u4e0d\u91cd\u8dd1\u5168\u91cf\u95e8\u7981\uff0c\u4e0d\u6539\u4ee3\u7801\uff0c\u4e0d\u5199\u6587\u4ef6\u3002\u7279\u522b\u6838\u5bf9\u672c\u6b21\u590d\u6838\u7f3a\u9677\u662f\u5426\u771f\u88ab\u4fee\u6389\uff1a\u4e0d\u5f97\u53ea\u6539\u6ce8\u91ca\u6216\u6d4b\u8bd5\u6869\u63a9\u76d6\uff1b\u7f3a\u9677\u4ecd\u5728\u76f4\u63a5 REJECT\u3002",
      `核对 ${cwd}/evidence/r${round}/manifest.json 与 git diff/commit：gate/prod 命令来自工单验收；日志存在且 sha256 匹配、exitCode=0；tests 计数非零且无静默跳过；prod 为真实宿主路径可执行输出而非 mock；改动未越界。`,
      "文档纪律：若有文档变更，核对工单评论中已有正式书面语落稿，且仓库 diff 中文档与落稿一致；缺稿或口语化直接 REJECT。",
      `最终输出最后一行（单行 JSON）：G1_REVIEW {"verdict":"PASS 或 REJECT","defects":["..."]}`
    ].join("\n")
  });
  const txt = typeof r.output === "string" ? r.output : JSON.stringify(r.output ?? "");
  const line = [...txt.split("\n")].map((x) => x.trim()).reverse().find((x) => x.startsWith("G1_REVIEW")) || "";
  let review = { verdict: "REJECT", defects: ["reviewer 未输出合法 G1_REVIEW JSON"] };
  try { review = JSON.parse(line.slice("G1_REVIEW".length).trim()); } catch {}
  attempts.push({ round, workerRun: w.runId, reviewRun: r.runId, verdict: review.verdict, defects: review.defects || [] });
  if (review.verdict === "PASS") return { ticket, lane, verdict: "PASS", attempts, finalRound: round };
  feedback = (review.defects || []).join("；");
}
return { ticket, lane, verdict: "ESCALATE", attempts, feedback };
