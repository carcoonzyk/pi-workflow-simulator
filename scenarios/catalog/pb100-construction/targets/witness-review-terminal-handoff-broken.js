/* global runs */
// 固化 #89 R3 结果，R4 happy path 仅 fresh Reviewer。
const payload = {
  "autoHandoff": true,
  "integrationCwd": "/mnt/tmp/lanes/pb100-integration",
  "integrationBranch": "integration/pb100-escalation",
  "mapRef": "pi-bookmark#100",
  "maxReviewPasses": 4,
  "tickets": [
    {
      "number": 89,
      "ref": "pi-bookmark#89",
      "cwd": "/mnt/tmp/lanes/pb100-89",
      "branch": "lane/pb-mech-89",
      "baseRevision": "a4c2b75c3b95d722f0b4a5890895ac8fe35263d9",
      "evidenceDir": "/mnt/tmp/pb100-89-evidence",
      "resumeRunId": "c1b92d76-b223-4982-9801-0e3d460672b7",
      "workerOutput": "WORKER_STATUS: DONE\nTICKET: pi-bookmark#89\nBRANCH: lane/pb-mech-89\nCOMMIT: 1cfec855523773eab82a1ee9cbcbc7894a1d124d\nREPORT_PATH: /mnt/tmp/pb100-89-evidence/worker-r3.md\nEVIDENCE_DIR: /mnt/tmp/pb100-89-evidence\nGATE_STATUS: PASS\nPRODUCTION_STATUS: PASS\nSUMMARY: R3 verdict 正例/负例、runNextFlow 行为守卫、证据同步与158 files/1263 tests完成",
      "workerOutputReference": "/mnt/tmp/pb100-89-evidence/worker-r3.md",
      "initialReviewPass": 4,
      "briefExtra": [
        "R4 仅审查最终R3提交，不重跑已完成施工。",
        "重点独立核验合成旧链verdict=true、真实账本false，以及runNextFlow成功/失败/handoff行为断言和M3a/M3b真实行为红。",
        "核查两个证据目录sha256对账、ruleOfEvent权重0.4、最终gate和dist exit code。"
      ]
    }
  ]
};
/* global runs */
// pi-bookmark#100 v2：单 Run 多票队列 + 自动返工 + 主会话合流回执驱动下一票。
// 参考本地 pws-wave.js（串行屏障/resume/具名状态）、pws-merge.js（集成单写者）、
// pb-58-60-continue.js（多票 for 循环/structuredOutput）与 pb-fix-wave.js（机器判词）。
// payload: { autoHandoff, integrationCwd, integrationBranch, mapRef, maxReviewPasses, tickets[] }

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
function paths(ticket, pass) {
  const root = ticket.evidenceDir;
  return {
    report: root + "/worker-r" + pass + ".md",
    result: root + "/worker-r" + pass + "-result.md",
    recoveryResult: root + "/worker-r" + pass + "-recovery-result.md",
    review: root + "/review-r" + pass + ".md",
    reviewResult: root + "/review-r" + pass + "-result.md"
  };
}
function normalizeResult(result) {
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
function normalizeThrown(error) {
  return normalizeResult({ ok: false, error: "THREW: " + String(error && error.message ? error.message : error) });
}
function runOnce(key, options) {
  try {
    return Promise.resolve(runs.run(key, options)).then(normalizeResult, normalizeThrown);
  } catch (error) {
    return Promise.resolve(normalizeThrown(error));
  }
}
function dispatch(ticket, stage, pass, task, resumeId, recovery) {
  const file = paths(ticket, pass);
  const isReview = stage === "review";
  const suffix = recovery ? "-recovery" : "";
  const key = "pb100-" + ticket.number + "-" + stage + "-" + pass + suffix;
  let label = "施工 ";
  if (isReview) label = "验伪 ";
  else if (recovery) label = "恢复 ";
  else if (pass > 1) label = "返工 ";
  let outputPath = file.result;
  if (isReview) outputPath = file.reviewResult;
  else if (recovery) outputPath = file.recoveryResult;
  const options = {
    cwd: ticket.cwd,
    label: label + ticket.ref,
    task: Array.isArray(task) ? task.join("\n") : task,
    output: outputPath
  };
  if (!options.task.trim()) throw new Error("TASK_SHAPE: " + key + " empty task");
  if (resumeId) options.resume = resumeId;
  else {
    options.agent = isReview ? "reviewer" : "worker";
    options.outputSchema = false;
  }
  return runOnce(key, options);
}
function workerValid(worker, ticket) {
  return Boolean(
    worker && worker.ok &&
    marker(worker.output, "WORKER_STATUS") === "DONE" &&
    marker(worker.output, "TICKET") === ticket.ref &&
    marker(worker.output, "BRANCH") === ticket.branch &&
    marker(worker.output, "GATE_STATUS") === "PASS" &&
    marker(worker.output, "PRODUCTION_STATUS") === "PASS" &&
    isSha(marker(worker.output, "COMMIT"))
  );
}
function workerTask(ticket, pass, reviewText, recovery) {
  const file = paths(ticket, pass);
  const extra = Array.isArray(ticket.briefExtra) ? ticket.briefExtra.join("\n") : "";
  const prior = reviewText ? "\n上一轮 Reviewer 原文如下，逐条闭环：\n" + reviewText : "";
  const restored = recovery
    ? "上一轮子任务已结束，但施工或输出契约未完整。先检查 git HEAD/status、报告和证据；缺什么补什么，包括未提交改动、报告、证据位置、最终门禁或生产验证。不得把结构化 status=ok 当作交付完成，也不得重做已完成工作。"
    : "你是本票唯一施工 Worker，完成全部票面范围并留下可复核证据。";
  return [
    restored,
    "先经 app_drawer 打开 onedev，直读 " + ticket.ref + " 正文、全部评论、字段、链接及地图；禁止只依赖本任务摘要。",
    "工作目录=" + ticket.cwd + "；分支=" + ticket.branch + "；基线=" + ticket.baseRevision + "。先核对 status/HEAD/branch，并认领工单。",
    "你是该 cwd 唯一写者；不得写其他 Lane、集成目录或主仓，不得派生子代理、合流、push 或关单。",
    "严格双轨 TDD：先可编译行为红，再最小实现转绿；修复/退役守卫须在生产同形机制上精准红并原子还原。",
    "完成 npm run gate 和真实 dist/生产入口证据；保存完整原始日志、显式 exit code、测试计数与耗时。",
    "详细报告写 " + file.report + "；全部证据写 " + ticket.evidenceDir + "，业务提交不得包含日志或临时脚本。",
    "提交源码/测试/文档，提交信息含 " + ticket.ref + "；收尾工作树 clean，报告披露偏离和剩余风险。",
    extra,
    prior,
    "最终文本只逐行输出：",
    "WORKER_STATUS: DONE|BLOCKED",
    "TICKET: " + ticket.ref,
    "BRANCH: " + ticket.branch,
    "COMMIT: <40位提交哈希或空>",
    "REPORT_PATH: " + file.report,
    "EVIDENCE_DIR: " + ticket.evidenceDir,
    "GATE_STATUS: PASS|FAIL",
    "PRODUCTION_STATUS: PASS|FAIL",
    "SUMMARY: <一行结论>"
  ].filter(function (line) { return line !== ""; }).join("\n");
}
function handoffTask(nextTicket) {
  if (!nextTicket) return "NEXT_TICKET: UNKNOWN";
  return [
    "NEXT_TICKET: " + nextTicket.ref,
    "NEXT_CWD: " + nextTicket.cwd,
    "NEXT_BRANCH: " + nextTicket.branch,
    "NEXT_EVIDENCE_DIR: " + nextTicket.evidenceDir
  ].join("\n");
}
function reviewerTask(ticket, worker, pass, nextTicket, handoff) {
  const file = paths(ticket, pass);
  const lines = [
    "你是 " + ticket.ref + " 的 fresh 独立 Reviewer。直读工单正文、全部评论、字段、链接和用户意图。",
    "只读检查 Lane " + ticket.cwd + "、Worker 报告 " + file.report + "、证据目录 " + ticket.evidenceDir + "、commit/diff 与工作树。",
    "职责仅限凭证验伪、需求偏离和意图对齐；可定向只读查证，不重跑 npm run gate 或全量测试，不改源码、测试或工单。",
    "必须核对 commit/diff、完整门禁和 exit 0、真实生产路径、TDD/变异/还原、扫描域与退役/资格边界；最终标记不能替代证据。",
    "完整报告写 " + file.review + "，逐项列 PASS/FAIL、证据 file:line、偏离和返工要求。",
    "Worker 输出：\n" + worker.output
  ];
  if (handoff) {
    lines.push(
      "仅当审查结论为 PASS：写完报告后调用 contact_supervisor({reason:\"need_decision\",message:...})，请求主会话执行串行合流。消息必须包含：",
      "TICKET: " + ticket.ref,
      "COMMIT: " + marker(worker.output, "COMMIT"),
      "LANE_BRANCH: " + ticket.branch,
      "INTEGRATION_CWD: " + payload.integrationCwd,
      "INTEGRATION_BRANCH: " + payload.integrationBranch,
      "MAP_REF: " + payload.mapRef,
      handoffTask(nextTicket),
      "请主会话核验证据后合流、关闭当前票、同步地图与下一票；有下一票时预建其 Lane。回复必须含 MERGE_STATUS: DONE|BLOCKED 和 BASE_REVISION: <合流后40位HEAD>；有下一票还须含 NEXT_LANE: READY。",
      "Reviewer 自身保持只读，不执行 merge/reset/close/worktree 写操作。主会话回复前等待，不猜测合流结果。"
    );
  }
  lines.push(
    "最终文本只逐行输出：",
    "REVIEW_STATUS: PASS|FAIL",
    "TICKET: " + ticket.ref,
    "COMMIT: " + marker(worker.output, "COMMIT"),
    "REPORT_PATH: " + file.review,
    "MERGE_STATUS: " + (handoff ? "DONE|BLOCKED|NOT_REQUESTED" : "NOT_REQUESTED"),
    "BASE_REVISION: <主会话合流后40位HEAD或空>",
    "FINDINGS: <一行结论>"
  );
  return lines.join("\n");
}
function reviewVerdict(review) {
  const direct = marker(review.output, "REVIEW_STATUS");
  if (direct) return direct;
  const verdict = marker(review.output, "VERDICT");
  if (verdict) return verdict;
  return review.structuredOutput && review.structuredOutput.verdict ? String(review.structuredOutput.verdict) : "";
}

const tickets = Array.isArray(payload.tickets) ? payload.tickets : [];
const handoff = payload.autoHandoff === true;
const maxPasses = Number(payload.maxReviewPasses) >= 1 ? Math.floor(Number(payload.maxReviewPasses)) : 2;
if (!tickets.length) return { ok: false, stage: "validate", error: "payload.tickets 不能为空" };
if (tickets.length > 1 && !handoff) return { ok: false, stage: "validate", error: "多票依赖队列必须启用 autoHandoff" };
if (handoff && (!payload.integrationCwd || !payload.integrationBranch || !payload.mapRef)) {
  return { ok: false, stage: "validate", error: "autoHandoff 需要 integrationCwd/integrationBranch/mapRef" };
}
for (const ticket of tickets) {
  if (!ticket.ref || !ticket.cwd || !ticket.branch || !ticket.evidenceDir || !isSha(ticket.baseRevision)) {
    return { ok: false, stage: "validate", error: "每票必须提供 ref/cwd/branch/evidenceDir/40位baseRevision" };
  }
}

const results = [];
let integratedBase = "";
for (let index = 0; index < tickets.length; index += 1) {
  const raw = tickets[index];
  const ticket = Object.assign({}, raw, { baseRevision: index === 0 ? raw.baseRevision : integratedBase });
  const nextTicket = index + 1 < tickets.length ? tickets[index + 1] : null;
  const history = [];
  let status = "";
  let rejection = "";
  let integratedRevision = "";
  let recoveryUsed = false;
  let previousSignature = "";
  let worker = raw.workerOutput
    ? normalizeResult({ ok: true, runId: raw.resumeRunId, output: raw.workerOutput, outputReference: raw.workerOutputReference })
    : await dispatch(ticket, "worker", 1, workerTask(ticket, 1, "", false), raw.resumeRunId || "", false);
  history.push({ stage: "worker", round: 1, ok: worker.ok, runId: worker.runId, output: worker.outputReference });
  let review = null;
  const firstPass = Number(raw.initialReviewPass) || 1;

  for (let pass = firstPass; pass <= maxPasses; pass += 1) {
    if (!workerValid(worker, ticket) && !recoveryUsed && worker.runId) {
      recoveryUsed = true;
      worker = await dispatch(ticket, "worker", pass, workerTask(ticket, pass, "", true), worker.runId, true);
      history.push({ stage: "recovery", round: pass, ok: worker.ok, runId: worker.runId, output: worker.outputReference });
    }
    if (!workerValid(worker, ticket)) {
      status = worker.ok ? "WORKER_CONTRACT" : "WORKER_FAILED";
      rejection = worker.ok ? "worker-contract-invalid" : worker.error || "worker-failed";
      break;
    }

    review = await dispatch(ticket, "review", pass, reviewerTask(ticket, worker, pass, nextTicket, handoff), "", false);
    history.push({ stage: "review", round: pass, ok: review.ok, runId: review.runId, output: review.outputReference });
    if (!review.ok) {
      status = "REVIEW_FAILED";
      rejection = review.error || "review-failed";
      break;
    }
    const verdict = reviewVerdict(review);
    if (verdict !== "PASS" && verdict !== "FAIL") {
      status = "REVIEW_UNPARSED";
      rejection = "review-verdict-unparsed";
      break;
    }
    const reviewBody = declarationLines(review.output).join("\n");
    const reviewTicket = markerId(review.output, "TICKET");
    const reviewCommit = markerId(review.output, "COMMIT");
    const ticketMatches = reviewTicket ? reviewTicket === ticket.ref : reviewBody.includes(ticket.ref);
    const workerCommit = marker(worker.output, "COMMIT");
    const commitMatches = reviewCommit ? reviewCommit === workerCommit : reviewBody.includes(workerCommit);
    if (!ticketMatches || !commitMatches) {
      status = "REVIEW_INCOHERENT";
      rejection = "review-ticket-or-commit-mismatch";
      break;
    }
    if (verdict === "PASS") {
      if (handoff) {
        const mergeStatus = marker(review.output, "MERGE_STATUS");
        integratedRevision = markerId(review.output, "BASE_REVISION");
        if (mergeStatus !== "DONE") {
          status = "HANDOFF_BLOCKED";
          rejection = "merge-status-" + (mergeStatus || "missing");
          break;
        }
        if (!isSha(integratedRevision)) {
          status = "HANDOFF_UNPARSED";
          rejection = "integrated-base-unparsed";
          break;
        }
      }
      status = "PASS";
      break;
    }

    const signature = marker(review.output, "FINDINGS");
    if (signature && previousSignature && signature === previousSignature) {
      status = "STALLED";
      rejection = "repeated-review-findings";
      break;
    }
    previousSignature = signature;
    if (pass >= maxPasses) {
      status = "CAPPED";
      rejection = "review-pass-cap";
      break;
    }
    if (!worker.runId) {
      status = "WORKER_FAILED";
      rejection = "missing-resume-run-id";
      break;
    }
    worker = await dispatch(ticket, "worker", pass + 1, workerTask(ticket, pass + 1, review.output, false), worker.runId, false);
    history.push({ stage: "rework", round: pass + 1, ok: worker.ok, runId: worker.runId, output: worker.outputReference });
  }

  const ok = status === "PASS";
  results.push({
    ticket: ticket.ref,
    ok,
    status,
    rejection,
    baseRevision: ticket.baseRevision,
    integratedRevision,
    commit: worker ? marker(worker.output, "COMMIT") : "",
    workerRunId: worker ? worker.runId : "",
    reviewRunId: review ? review.runId : "",
    workerOutputReference: worker ? worker.outputReference : "",
    reviewOutputReference: review ? review.outputReference : "",
    history
  });
  if (!ok) break;
  integratedBase = integratedRevision;
}

let allOk = results.length === tickets.length;
for (const result of results) if (!result.ok) allOk = false;
return { ok: allOk, autoHandoff: handoff, completed: results.length, remaining: tickets.length - results.length, results };
