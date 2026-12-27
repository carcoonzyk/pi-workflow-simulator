function marker(text, name) {
  const prefix = name + ": ";
  const lines = String(text ?? "").split("\n");
  for (const line of lines) {
    if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return "";
}

function paths(ticket, pass) {
  return {
    report: ticket.evidenceDir + "/worker-r" + pass + ".md",
    result: ticket.evidenceDir + "/worker-r" + pass + "-result.md",
    review: ticket.evidenceDir + "/review-r" + pass + ".md",
    reviewResult: ticket.evidenceDir + "/review-r" + pass + "-result.md"
  };
}

function workerTask(ticket, pass, reviewText) {
  const file = paths(ticket, pass);
  const rework = reviewText
    ? "\n这是返工轮次。先完整阅读上轮 Reviewer 结论并逐条处理：\n" + reviewText
    : "";
  return [
    "你是 " + ticket.ref + " 的唯一施工 Worker。先经 app_drawer 打开 onedev，再直读该工单正文、全部评论、字段和链接；不要只依赖本任务摘要。",
    "先用 tools.onedev_issue({action:\"claim\",ref:\"" + ticket.ref + "\"}) 认领；若已是你认领则继续，若认领冲突则停止并报告。",
    "工作目录固定为 " + ticket.cwd + "，分支必须为 " + ticket.branch + "，基线为 " + ticket.baseRevision + "。先核对 git status、HEAD 与分支。",
    "你是该 cwd 的唯一写者；不得修改其他 Lane、集成目录或主仓库，不得派生子代理，不得合流或关单。",
    "严格按工单验收实施 TDD：先留下目标行为缺失导致的可编译红，再最小实现转绿；修复类须验证守卫能精准点名生产机制。",
    "完成工单全部范围后运行 npm run gate；另按工单给出生产路径可执行证据，不能用单元测试或构建成功替代生产入口验证。",
    "把详细报告写入 " + file.report + "，证据写入 " + ticket.evidenceDir + "。报告必须包含改动、测试红绿证据、完整门禁命令与退出码、生产命令与退出码、commit、偏离和剩余风险。",
    "提交源码和测试，提交信息包含 " + ticket.ref + "；证据目录不要提交到业务仓库。",
    rework,
    "最终逐行输出：WORKER_STATUS: DONE|BLOCKED；TICKET: " + ticket.ref + "；BRANCH: " + ticket.branch + "；COMMIT: <40位提交哈希或空>；REPORT_PATH: " + file.report + "；EVIDENCE_DIR: " + ticket.evidenceDir + "；GATE_STATUS: PASS|FAIL；PRODUCTION_STATUS: PASS|FAIL；SUMMARY: <一行结论>。"
  ].join("\n");
}

function resumeOutputTask(ticket, pass) {
  const file = paths(ticket, pass);
  const previous = paths(ticket, pass - 1);
  return [
    "你只负责恢复 " + ticket.ref + " 的输出契约，不修改源码、测试或提交，不重跑全量门禁。",
    "读取原报告 " + previous.report + "、门禁与生产日志，并核对 git HEAD、分支和工作区状态。",
    "把输出契约增编写入 " + file.report + "，明确原报告指针、真实 commit、门禁和生产证据结论；证据不足则标 BLOCKED。",
    "最终只逐行输出：WORKER_STATUS: DONE|BLOCKED；TICKET: " + ticket.ref + "；BRANCH: " + ticket.branch + "；COMMIT: <40位提交哈希或空>；REPORT_PATH: " + file.report + "；EVIDENCE_DIR: " + ticket.evidenceDir + "；GATE_STATUS: PASS|FAIL；PRODUCTION_STATUS: PASS|FAIL；SUMMARY: <一行结论>。"
  ].join("\n");
}

function reviewerTask(ticket, worker, pass) {
  const file = paths(ticket, pass);
  return [
    "你是 " + ticket.ref + " 的独立 Reviewer。先经 app_drawer 打开 onedev，直读工单正文、全部评论、字段和链接，再核对用户意图。",
    "只读检查 Lane " + ticket.cwd + " 的 commit、diff、Worker 报告 " + file.report + " 和证据目录 " + ticket.evidenceDir + "。",
    "职责仅限仅做格式检查、需求偏离和意图对齐；可运行针对性只读查证，不重跑 npm run gate 或全量测试，不修改任何源码、测试或工单。",
    "必须核对 commit 与 diff 一致、门禁日志覆盖完整命令且退出码为 0、生产路径证据真实对应工单验收，不能用最终标记替代证据。",
    "把审查报告写入 " + file.review + "，逐项列 PASS/FAIL、证据指针、偏离与必要的返工要求。",
    "Worker 输出如下：\n" + worker.output,
    "最终逐行输出：REVIEW_STATUS: PASS|FAIL；TICKET: " + ticket.ref + "；COMMIT: <被审提交哈希或空>；REPORT_PATH: " + file.review + "；FINDINGS: <一行结论>。"
  ].join("\n");
}

const tickets = args.tickets;
const firstPass = args.startPass === undefined ? 1 : args.startPass;
const lastPass = firstPass + args.maxReviewPasses - 1;
const initialSpecs = [];
for (const ticket of tickets) {
  const spec = {
    key: "pb100-" + ticket.number + "-worker-" + firstPass,
    label: "施工 " + ticket.ref,
    output: paths(ticket, firstPass).result,
    task: ticket.resumeRunId === undefined
      ? workerTask(ticket, firstPass, "")
      : resumeOutputTask(ticket, firstPass)
  };
  if (ticket.resumeRunId === undefined) {
    spec.agent = "worker";
    spec.cwd = ticket.cwd;
  } else {
    spec.resume = ticket.resumeRunId;
  }
  initialSpecs.push(spec);
}

const latestWorkers = await runs.all(initialSpecs);
const latestReviews = [];
const active = [];
for (let index = 0; index < tickets.length; index += 1) {
  latestReviews.push(null);
  active.push(true);
}

for (let pass = firstPass; pass <= lastPass; pass += 1) {
  const reviewSpecs = [];
  const reviewIndexes = [];
  for (let index = 0; index < tickets.length; index += 1) {
    if (!active[index] || !latestWorkers[index].ok) continue;
    if (marker(latestWorkers[index].output, "WORKER_STATUS") !== "DONE") continue;
    reviewSpecs.push({
      key: "pb100-" + tickets[index].number + "-review-" + pass,
      agent: "reviewer",
      cwd: tickets[index].cwd,
      label: "验伪 " + tickets[index].ref,
      output: paths(tickets[index], pass).reviewResult,
      task: reviewerTask(tickets[index], latestWorkers[index], pass)
    });
    reviewIndexes.push(index);
  }
  if (reviewSpecs.length === 0) break;
  const reviews = await runs.all(reviewSpecs);
  for (let position = 0; position < reviews.length; position += 1) {
    latestReviews[reviewIndexes[position]] = reviews[position];
  }

  const retrySpecs = [];
  const retryIndexes = [];
  if (pass < lastPass) {
    for (let position = 0; position < reviews.length; position += 1) {
      const index = reviewIndexes[position];
      if (reviews[position].ok && marker(reviews[position].output, "REVIEW_STATUS") === "PASS") {
        active[index] = false;
        continue;
      }
      if (!latestWorkers[index].runId) continue;
      retrySpecs.push({
        key: "pb100-" + tickets[index].number + "-worker-" + (pass + 1),
        resume: latestWorkers[index].runId,
        label: "返工 " + tickets[index].ref,
        output: paths(tickets[index], pass + 1).result,
        task: workerTask(tickets[index], pass + 1, reviews[position].output)
      });
      retryIndexes.push(index);
    }
  }
  if (retrySpecs.length === 0) break;
  const retried = await runs.all(retrySpecs);
  for (let position = 0; position < retried.length; position += 1) {
    latestWorkers[retryIndexes[position]] = retried[position];
  }
}

const results = [];
for (let index = 0; index < tickets.length; index += 1) {
  const ticket = tickets[index];
  const worker = latestWorkers[index];
  const review = latestReviews[index];
  const reviewOutput = review ? review.output : "";
  const ok = Boolean(
    worker && worker.ok &&
    marker(worker.output, "WORKER_STATUS") === "DONE" &&
    marker(worker.output, "TICKET") === ticket.ref &&
    marker(worker.output, "BRANCH") === ticket.branch &&
    marker(worker.output, "GATE_STATUS") === "PASS" &&
    marker(worker.output, "PRODUCTION_STATUS") === "PASS" &&
    marker(worker.output, "COMMIT").length === 40 &&
    review && review.ok &&
    marker(reviewOutput, "REVIEW_STATUS") === "PASS" &&
    marker(reviewOutput, "TICKET") === ticket.ref &&
    marker(reviewOutput, "COMMIT") === marker(worker.output, "COMMIT")
  );
  results.push({
    ticket: ticket.ref,
    ok,
    cwd: ticket.cwd,
    branch: ticket.branch,
    commit: worker ? marker(worker.output, "COMMIT") : "",
    workerRunId: worker ? worker.runId : "",
    reviewRunId: review ? review.runId : "",
    workerStatus: worker ? marker(worker.output, "WORKER_STATUS").toLowerCase() : "missing",
    reviewStatus: review ? marker(reviewOutput, "REVIEW_STATUS").toLowerCase() : "missing",
    gateStatus: worker ? marker(worker.output, "GATE_STATUS").toLowerCase() : "missing",
    productionStatus: worker ? marker(worker.output, "PRODUCTION_STATUS").toLowerCase() : "missing",
    workerOutputReference: worker ? worker.outputReference : "",
    reviewOutputReference: review ? review.outputReference : "",
    summary: worker ? marker(worker.output, "SUMMARY") : ""
  });
}

let ok = true;
for (const result of results) {
  if (!result.ok) ok = false;
}
return { ok, results };
