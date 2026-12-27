const ticket = "pi-app-drawer#115";
const lane = "g1-fix-drawer";
const cwd = "/mnt/tmp/lanes/g1-fix-drawer";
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
      "\u6309\u5de5\u5355\u8bc4\u8bba 14334 \u7684 G1 \u8de8\u63d2\u4ef6\u590d\u6838 blocker \u6e05\u5355\u4fee\u590d\uff1a\u2460 C1 \u8bb0\u8d26\u4e0d\u5f97\u5728 injector() \u8fd4\u56de\u540e\u540c\u6b65\u843d\u8d26\uff0c\u5fc5\u987b\u6539\u4e3a\u771f\u5b9e\u6865\u7684\u5f02\u6b65 rendered \u56de\u6267\u9762\uff08onReceipt \u56de\u8c03\u5185\u6309 dedupeKey \u5165\u8d26\uff0c\u6216 payload\u2192sink \u5f85\u8d26\u8868\u5728\u56de\u6267\u5230\u8fbe\u65f6\u7ed3\u7b97\uff1b\u771f\u5b9e\u6865 inject() \u53ea\u5165\u961f\u3001rendered \u56de\u6267\u5728\u4e0b\u4e00\u4e2a turn_start \u5199\u817f commit \u624d\u53d1\uff0cInjectOutcome \u65e0 entryId\uff09\uff1b\u2461 C3 \u6539\u4e3a\u8bf7\u6c42\u7ea7 InjectionRequest.onInvalidated \u5951\u7ea6\u9762\uff0c\u4e0d\u8981\u4f9d\u8d56\u4e0d\u5b58\u5728\u7684 bridge.onInvalidate\uff1b\u2462 \u6362\u771f\u5b9e\u6865\u5f02\u6b65\u65f6\u5e8f\u5939\u5177\u91cd\u5f55 mustRead \u5b88\u536b\u6d4b\u8bd5\uff0c\u5220\u6389\u540c\u6b65\u56de\u6267\u6869\u5047\u8bbe\u3002",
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
