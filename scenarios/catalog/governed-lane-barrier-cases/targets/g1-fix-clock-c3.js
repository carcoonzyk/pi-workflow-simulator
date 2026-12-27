const ticket = "pi-clock#36";
const lane = "g1-fix-clock-c3";
const cwd = "/mnt/tmp/lanes/g1-fix-clock-c3";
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
      "\u6309 pi-clock#36 \u4fee\u590d\uff1a\u5bf9 pi-clock/src/index.ts:94-98,137-144 \u76f4\u63a5\u6d88\u8d39\u7684 receipt.dedupeKey \u8865 unknown + \u975e\u7a7a\u5b57\u7b26\u4e32\u8fd0\u884c\u65f6\u6821\u9a8c\uff08\u53e3\u5f84\u5bf9\u7167 pi-app-drawer/src/guard/mustread-branch.ts:45-82 \u4e0e \u53c2\u8003/pi-lens/clients/pi-inject-bridge.ts:609-621\uff09\u540e\u518d\u5165 stillOnBranch/retryLedger.claim\uff1b\u8865\u5b88\u536b\u6d4b\u8bd5\uff1bnpm run gate EXIT 0\u3002",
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
      "\u53ea\u505a\u51ed\u8bc1\u9a8c\u4f2a / \u504f\u79bb / \u610f\u56fe\u5bf9\u9f50\uff1b\u4e0d\u91cd\u8dd1\u5168\u91cf\u95e8\u7981\uff0c\u4e0d\u6539\u4ee3\u7801\uff0c\u4e0d\u5199\u6587\u4ef6\u3002\u9664\u672c\u7968 pi-clock#36 \u5916\uff0c\u8fd8\u8981\u4e00\u5e76\u505a G1 pi-inject \u63a5\u7ebf\u5ba1\u67e5\uff08\u53ea\u8bfb\uff09\uff1a\u5bf9\u7167 pi-inject@9b0bfc5 \u7684 C1 rendered \u56de\u6267 entryId / C2 details.items dedupeKey+meta / C3 \u8bf7\u6c42\u7ea7 onInvalidated \u771f\u5b9e\u5951\u7ea6\u9762\uff0c\u6838\u5bf9 pi-clock \u5f53\u524d HEAD \u7684\u6d88\u8d39\u70b9\u662f\u5426\u540c\u6e90\u3001\u65e0\u865a\u6784\u5b57\u6bb5\u3001\u65e0\u6f0f\u63a5\u7b2c\u4e8c\u6d88\u8d39\u8005\uff1b\u7ed3\u8bba\u5199\u5165\u62a5\u544a\uff08G1_CROSS_CHECK \u6bb5\uff09\uff0c\u6709\u95ee\u9898\u5728 defects \u91cc\u70b9\u540d\u3002\u672b\u884c\u4ecd\u8f93\u51fa G1_REVIEW\u3002",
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
