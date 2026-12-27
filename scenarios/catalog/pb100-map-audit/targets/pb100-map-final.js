/* global runs */
// 固化 #100 最终整图终审载荷，启动无需父级 args。
const payload = {
  "runTag": "pb100-map",
  "mapRef": "pi-bookmark#100",
  "ticketRefs": [
    "pi-bookmark#111",
    "pi-bookmark#112",
    "pi-bookmark#113",
    "pi-bookmark#114",
    "pi-bookmark#89"
  ],
  "repoCwd": "/mnt/tmp/lanes/pb100-final",
  "branch": "lane/pb100-final",
  "mapBaseRevision": "e96b8c3f179837f7389f191400e992076e2b8d9b",
  "baseRevision": "1cfec855523773eab82a1ee9cbcbc7894a1d124d",
  "evidenceDir": "/mnt/tmp/pb100-construction/map-audit",
  "integrationCwd": "/mnt/tmp/lanes/pb100-integration",
  "integrationBranch": "integration/pb100-escalation",
  "maxRepairPasses": 3
};
/* global runs */
// pi-bookmark#100 整图终审：fresh Reviewer(map_audit) → FAIL 修复循环 → PASS 主会话合流。
// 参考本地 pb-construct.js 的 map-audit 主链，叠加 v2 的 retained Worker、稳定判词与回执门禁。
// payload: runTag,mapRef,ticketRefs,repoCwd,branch,mapBaseRevision,baseRevision,evidenceDir,
//       integrationCwd,integrationBranch,maxRepairPasses

function declarationLines(text) {
  const raw = String(text ?? "").split("\n");
  const out = [];
  let fenced = false;
  for (const line of raw) {
    if (/^[ \t]*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    out.push(fenced ? "" : line);
  }
  return out;
}
function marker(text, name) {
  const expected = name.toUpperCase();
  for (const raw of declarationLines(text)) {
    const line = raw.replace(/^\s*[-*+]\s+/, "").trimStart();
    if (!line.toUpperCase().startsWith(expected)) continue;
    const rest = line.slice(expected.length);
    let offset = 0;
    while (rest[offset] === " " || rest[offset] === "\t") offset += 1;
    if (rest[offset] !== ":" && rest[offset] !== "：") continue;
    return rest.slice(offset + 1).trim();
  }
  return "";
}
function markerId(text, name) {
  const match = marker(text, name).match(/^`?([^\s`（）()]+)`?/);
  return match ? match[1] : "";
}
function isSha(value) {
  return /^[0-9a-f]{40}$/.test(String(value || ""));
}
function normalize(result) {
  const r = result && typeof result === "object" ? result : {};
  return {
    ok: r.ok === true,
    runId: r.runId ? String(r.runId) : "",
    output: r.output ? String(r.output) : "",
    outputReference: r.outputReference ? String(r.outputReference) : "",
    structuredOutput: r.structuredOutput && typeof r.structuredOutput === "object" ? r.structuredOutput : null,
    error: r.error ? String(r.error) : ""
  };
}
function thrown(error) {
  return normalize({ ok: false, error: "THREW: " + String(error && error.message ? error.message : error) });
}
function runOnce(key, options) {
  try {
    return Promise.resolve(runs.run(key, options)).then(normalize, thrown);
  } catch (error) {
    return Promise.resolve(thrown(error));
  }
}
function reviewPaths(round) {
  return {
    report: payload.evidenceDir + "/map-review-r" + round + ".md",
    result: payload.evidenceDir + "/map-review-r" + round + "-result.md"
  };
}
function repairPaths(round) {
  return {
    report: payload.evidenceDir + "/repair-r" + round + ".md",
    result: payload.evidenceDir + "/repair-r" + round + "-result.md",
    recoveryResult: payload.evidenceDir + "/repair-r" + round + "-recovery-result.md"
  };
}
function auditTask(round, revision) {
  const file = reviewPaths(round);
  return [
    "你是 fresh 独立 Reviewer，执行整图意图偏离终审（map_audit），不是单票复审。",
    "地图=" + payload.mapRef + "；必须直读 Destination、Notes、Decisions so far 和 Out of scope。",
    "逐票读取并核对：" + payload.ticketRefs.join("、") + " 的正文、全部评论、resolution 与交付证据。",
    "审查 Lane=" + payload.repoCwd + "；分支=" + payload.branch + "；当前 HEAD 必须为 " + revision + "。",
    "整图 diff 固定从 mapBaseRevision=" + payload.mapBaseRevision + " 到当前 HEAD，不能只抽查最后一票。",
    "核验所有施工票合起来是否实现 Destination，尤其检查单票全 PASS 但整图仍缺失的验收面、生产接线、迁移/回滚和跨票证据链。",
    "保持只读；可定向复现证据，不重跑完整 gate，不修改源码、测试、工单或集成目录。",
    "完整报告写 " + file.report + "，按地图目标逐项列 PASS/FAIL、证据 file:line、缺口 owner 和最小修复。",
    "仅当 VERDICT: PASS：写完报告后调用 contact_supervisor({reason:\"need_decision\",message:...}) 请求主会话终审合流。",
    "请求消息包含 MAP_REF=" + payload.mapRef + "、COMMIT=" + revision + "、LANE_BRANCH=" + payload.branch + "、INTEGRATION_CWD=" + payload.integrationCwd + "、INTEGRATION_BRANCH=" + payload.integrationBranch + "。",
    "主会话核验后合流最终修复 Lane；若无修复则核验 HEAD 一致；按证据处理 #89/#100 关单，并回复 MERGE_STATUS: DONE|BLOCKED 与 BASE_REVISION: <合流后40位HEAD>。Reviewer 不执行这些写操作。",
    "最终文本只逐行输出：",
    "DEVIATION: NONE|<逐条偏离> (VERDICT: PASS|FAIL)",
    "MAP_REF: " + payload.mapRef,
    "REVISION: " + revision,
    "REPORT_PATH: " + file.report,
    "MERGE_STATUS: DONE|BLOCKED|NOT_REQUESTED",
    "BASE_REVISION: <主会话合流后40位HEAD或空>",
    "FINDINGS: <一行稳定结论；FAIL 时给 blocker id 与摘要>"
  ].join("\n");
}
function repairTask(round, revision, reviewText, recovery) {
  const file = repairPaths(round);
  return [
    recovery ? "上一轮修复已结束但交付契约未完整；先核对 HEAD/status/报告/证据，缺什么补什么。" : "你是整图偏离修复 Worker，唯一写 cwd=" + payload.repoCwd + "。",
    "地图=" + payload.mapRef + "；分支=" + payload.branch + "；本轮父基线=" + revision + "。先直读地图、相关票与完整审查报告。",
    "首轮 fresh Worker；后续轮必须 resume 同一 Worker，保持修复上下文。不得写其他 Lane、集成目录或主仓，不合流、不关单。",
    "只关闭审查点名的整图偏离，保留所有已 PASS 机制；需要扩大文件范围先在地图或相关票留痕。",
    "按双轨 TDD 做可编译行为红与精准生产反证，禁止删/松断言、吞异常、静默 SKIP 或缩小全域扫描。",
    "完成 npm run gate 与真实 dist/生产入口验证，保存完整原始日志和显式 exit code。",
    "报告写 " + file.report + "；证据写 " + payload.evidenceDir + "；提交信息含 " + payload.mapRef + " map-audit-r" + round + "，收尾工作树 clean。",
    "整图 Reviewer 原文：\n" + reviewText,
    "最终文本只逐行输出：",
    "REPAIR_STATUS: DONE|BLOCKED",
    "MAP_REF: " + payload.mapRef,
    "BRANCH: " + payload.branch,
    "COMMIT: <40位提交哈希或空>",
    "REPORT_PATH: " + file.report,
    "EVIDENCE_DIR: " + payload.evidenceDir,
    "GATE_STATUS: PASS|FAIL",
    "PRODUCTION_STATUS: PASS|FAIL",
    "SUMMARY: <一行结论>"
  ].join("\n");
}
function dispatchAudit(round, revision) {
  const file = reviewPaths(round);
  return runOnce(payload.runTag + "-audit-" + round, {
    agent: "reviewer",
    cwd: payload.repoCwd,
    label: "整图终审 " + payload.mapRef + " r" + round,
    task: auditTask(round, revision),
    output: file.result,
    outputSchema: false
  });
}
function dispatchRepair(round, revision, reviewText, resumeId, recovery) {
  const file = repairPaths(round);
  const options = {
    cwd: payload.repoCwd,
    label: (recovery ? "恢复" : "修复") + "整图偏离 r" + round,
    task: repairTask(round, revision, reviewText, recovery),
    output: recovery ? file.recoveryResult : file.result
  };
  if (resumeId) options.resume = resumeId;
  else {
    options.agent = "worker";
    options.outputSchema = false;
  }
  return runOnce(payload.runTag + "-repair-" + round + (recovery ? "-recovery" : ""), options);
}
function repairValid(repair) {
  return Boolean(
    repair && repair.ok &&
    marker(repair.output, "REPAIR_STATUS") === "DONE" &&
    marker(repair.output, "MAP_REF") === payload.mapRef &&
    marker(repair.output, "BRANCH") === payload.branch &&
    marker(repair.output, "GATE_STATUS") === "PASS" &&
    marker(repair.output, "PRODUCTION_STATUS") === "PASS" &&
    isSha(marker(repair.output, "COMMIT"))
  );
}
function auditVerdict(audit) {
  const text = declarationLines(audit.output).join("\n");
  if (/VERDICT:\s*PASS\b/.test(text)) return "PASS";
  if (/VERDICT:\s*FAIL\b/.test(text)) return "FAIL";
  return "";
}

const maxRepairs = Number(payload.maxRepairPasses) >= 0 ? Math.floor(Number(payload.maxRepairPasses)) : 2;
if (!payload.runTag || !payload.mapRef || !payload.repoCwd || !payload.branch || !payload.evidenceDir) {
  return { ok: false, stage: "validate", error: "缺少 runTag/mapRef/repoCwd/branch/evidenceDir" };
}
if (!Array.isArray(payload.ticketRefs) || !payload.ticketRefs.length || !isSha(payload.mapBaseRevision) || !isSha(payload.baseRevision)) {
  return { ok: false, stage: "validate", error: "ticketRefs 与40位 mapBaseRevision/baseRevision 必填" };
}
if (!payload.integrationCwd || !payload.integrationBranch) {
  return { ok: false, stage: "validate", error: "integrationCwd/integrationBranch 必填" };
}

let currentRevision = payload.baseRevision;
let integratedRevision = "";
let repairWorker = null;
let previousSignature = "";
let state = "CAPPED";
let rejection = "";
let auditRounds = 0;
let repairRounds = 0;
const history = [];

for (let round = 1; round <= maxRepairs + 1; round += 1) {
  auditRounds = round;
  const audit = await dispatchAudit(round, currentRevision);
  history.push({ stage: "audit", round, ok: audit.ok, runId: audit.runId, output: audit.outputReference });
  if (!audit.ok) {
    state = "AUDIT_FAILED";
    rejection = audit.error || "audit-failed";
    break;
  }
  const verdict = auditVerdict(audit);
  if (!verdict) {
    state = "AUDIT_UNPARSED";
    rejection = "audit-verdict-unparsed";
    break;
  }
  const auditBody = declarationLines(audit.output).join("\n");
  const auditMap = markerId(audit.output, "MAP_REF");
  const auditRevision = markerId(audit.output, "REVISION");
  const mapMatches = auditMap ? auditMap === payload.mapRef : auditBody.includes(payload.mapRef);
  const revisionMatches = auditRevision ? auditRevision === currentRevision : auditBody.includes(currentRevision);
  if (!mapMatches || !revisionMatches) {
    state = "AUDIT_INCOHERENT";
    rejection = "audit-map-or-revision-mismatch";
    break;
  }
  if (verdict === "PASS") {
    const mergeStatus = marker(audit.output, "MERGE_STATUS");
    integratedRevision = markerId(audit.output, "BASE_REVISION");
    if (mergeStatus !== "DONE") {
      state = "HANDOFF_BLOCKED";
      rejection = "merge-status-" + (mergeStatus || "missing");
      break;
    }
    if (!isSha(integratedRevision)) {
      state = "HANDOFF_UNPARSED";
      rejection = "integrated-base-unparsed";
      break;
    }
    state = "PASS";
    break;
  }

  const signature = marker(audit.output, "FINDINGS");
  if (signature && previousSignature && signature === previousSignature) {
    state = "STALLED";
    rejection = "repeated-map-findings";
    break;
  }
  previousSignature = signature;
  if (repairRounds >= maxRepairs) {
    state = "CAPPED";
    rejection = "map-repair-cap";
    break;
  }

  repairRounds += 1;
  repairWorker = await dispatchRepair(repairRounds, currentRevision, audit.output, repairWorker ? repairWorker.runId : "", false);
  history.push({ stage: "repair", round: repairRounds, ok: repairWorker.ok, runId: repairWorker.runId, output: repairWorker.outputReference });
  if (!repairValid(repairWorker) && repairWorker.runId) {
    repairWorker = await dispatchRepair(repairRounds, currentRevision, audit.output, repairWorker.runId, true);
    history.push({ stage: "repair-recovery", round: repairRounds, ok: repairWorker.ok, runId: repairWorker.runId, output: repairWorker.outputReference });
  }
  if (!repairValid(repairWorker)) {
    state = repairWorker.ok ? "REPAIR_CONTRACT" : "REPAIR_FAILED";
    rejection = repairWorker.ok ? "repair-contract-invalid" : repairWorker.error || "repair-failed";
    break;
  }
  currentRevision = marker(repairWorker.output, "COMMIT");
}

return {
  ok: state === "PASS",
  status: state,
  rejection,
  mapRef: payload.mapRef,
  finalRevision: currentRevision,
  integratedRevision,
  auditRounds,
  repairRounds,
  history
};
