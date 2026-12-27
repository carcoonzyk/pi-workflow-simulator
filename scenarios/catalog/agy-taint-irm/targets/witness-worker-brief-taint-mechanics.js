// agy-taint-irm-loop.js —— worker⇄reviewer 有界循环
// 任务：识别 Google-AI-Safe 组内「多出口含 IRN」的落地域名，并写 sentinel_landing_taints 污染。
// 施工不碰 git 仓库（DB 写 + 探测脚本 + 证据），cwd 只是 scratch + 证据目录。
// args: { ticket, cwd, evidenceDir, rounds }

const ticket = args.ticket ? String(args.ticket) : "";
if (!ticket) return { ok: false, stage: "validate", error: "args.ticket 必填（如 ai-proxy-sentinel#544）" };
const cwd = args.cwd ? String(args.cwd) : "";
if (!cwd) return { ok: false, stage: "validate", error: "args.cwd 必填（scratch 目录）" };
const evidenceDir = args.evidenceDir ? String(args.evidenceDir) : "/mnt/tmp/agy-taint-irm/evidence";
const n = Number(args.rounds);
const rounds = Number.isFinite(n) && n >= 1 && n <= 5 ? Math.floor(n) : 3;

const clip = function (s, n) { const t = s == null ? "" : String(s); return t.length > n ? t.slice(0, n) + " ...[truncated]" : t; };

function attempt(key, launch) {
  let pending;
  try { pending = runs.run(key, launch); }
  catch (e) { return Promise.resolve({ ok: false, error: String((e && e.message) || e) }); }
  return pending.then(
    function (r) { return { ok: true, r: r }; },
    function (e) { return { ok: false, error: String((e && e.message) || e) }; }
  );
}

function verdictOf(text) {
  const s = String(text || "");
  const m = s.match(/VERDICT\s*[:：]\s*(PASS|FAIL)/i);
  return m ? m[1].toUpperCase() : "";
}

function blockersOf(text) {
  const s = String(text || "");
  const out = [];
  const re = /^B\d+:\s*(.+)$/gm;
  let m;
  while ((m = re.exec(s)) !== null) out.push(String(m[1]).trim());
  return out;
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const x = a.map(function (s) { return s.toLowerCase().replace(/\s+/g, " "); }).sort();
  const y = b.map(function (s) { return s.toLowerCase().replace(/\s+/g, " "); }).sort();
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

const RULES = [
  "## 硬边界（违反即 FAIL）",
  "1. 工作目录 " + cwd + "，证据只落 " + evidenceDir + "；禁止写 /tmp、禁止改主仓（本任务无 git 仓库，禁 push/commit 无关动作）。",
  "2. 凭证（DB 口令等）只经进程环境/连接串注入，禁止写文件、日志、工单评论。",
  "3. 只污染「确认含 IRN 出口」的落地域名；禁止污染从未出现 IRN 的干净落地；禁止扩大 deny_until 之外的作用域。",
  "4. 探测/污染全程用维护租约（POST /maintenance/lease → POST /active → PUT /proxies/🤖 Google-AI-Safe → 回读 .now → 探 → DELETE /maintenance）；切节点后必须释放租约。",
  "5. 不得伪造探测结果、不得吞异常、不得用单次采样冒充多出口判据。",
  "6. 同类故障 N≥2 ⇒ 停下写评论并上报，不自行重试掩盖。",
].join("\n");

function workerTask(round, carry) {
  return [
    "你是 " + ticket + " 的施工者（第 " + round + " 轮）。",
    "",
    "## 事实源（一手直读）",
    "1. 工单正文 + 全部评论：onedev_issue get ref=" + ticket + "（method:\"get_comments\" 读评论）。",
    "2. sentinel 状态：curl -sS http://127.0.0.1:18041/status 与 /sub.yaml?format=provider（拿节点 + landing/server + region）。",
    "3. 已污染清单：podman exec pg17 psql -U sentinel -d sentinel -t -A -c \"select landing from sentinel_landing_taints\"。",
    "4. 探测参考实现：~/.local/bin/ai-group-guard.mjs（--check 只读看当前节点国家码；其 countrySamples 逻辑与 gemini.example.invalid 的 ,2,1,200,\"XXX\" 提取方式直接复用）。",
    "",
    "## 施工步骤",
    "1. 列出 AI 组候选落地（Normal、region_verified，排除已污染）。",
    "2. 逐个落地探测真实国家：维护租约 → 切到该落地对应节点 → curl -x http://127.0.0.1:17897 https://gemini.example.invalid/ 采样 ≥8 次（抓 ,2,1,200,\"XXX\"）→ 释放租约。出现 IRN 即判该落地为 IRN 多出口。",
    "3. 对确认含 IRN 的落地写污染（on conflict 更新证据）：",
    "   insert into sentinel_landing_taints (landing, first_tainted_at, last_evidence_at, deny_until, evidence, evidence_source)",
    "   values ('<landing>', now(), now(), now() + interval '3 years', 'manual stopgap: 多出口含 IRN（gemini.example.invalid 采样 N 次出现 IRN）', 'manual:stopgap')",
    "   on conflict (landing) do update set last_evidence_at=now(), evidence=excluded.evidence, evidence_source=excluded.evidence_source;",
    "4. 未污染（从未出现 IRN）的落地记录在案，不污染。",
    "",
    carry ? "## 上一轮 reviewer 阻断项（逐条修，不要只改被点名那一条）\n" + clip(carry, 8000) : "",
    "",
    RULES,
    "",
    "## 交付",
    "最后一条消息=本轮报告（≤40 行）：污染清单（每个落地 + 采样国家码证据）、未污染清单、写库结果、复测（--check）结果、证据文件绝对路径。",
  ].filter(Boolean).join("\n");
}

function reviewerTask(round, workerText) {
  return [
    "你是 " + ticket + " 的 fresh 独立 reviewer（第 " + round + " 轮，只读）。不改 DB、不切节点、不写库。",
    "",
    "## 验伪面（结论只来自你亲自读到的 DB 行与探测证据）",
    "1. 读 sentinel_landing_taints 全表，核对施工者声称的污染行是否真落库（landing / evidence_source=manual:stopgap / deny_until≈3年 / evidence 非空）。",
    "2. 对每个被污染落地独立复核：经代理采样 gemini.google.com ≥5 次，出现 IRN 即证成立；对每个未污染落地抽查 ≥3 次确认干净。",
    "3. 反作弊：误伤干净落地（污染了从未 IRN 的）、漏污染（明确 IRN 却没污染）、证据缺失或事后补写。",
    "",
    "## 施工者本轮报告（原文，供交叉核对，不是已证事实）",
    "<<<WORKER_REPORT_BEGIN",
    clip(workerText, 12000),
    "WORKER_REPORT_END",
    "",
    "## 输出",
    "最后一条消息=报告（≤30 行），首行 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 时逐条 `B1:` 阻断项 + 证据位置(file:行 或 DB 行) + 最小修法。",
  ].join("\n");
}

const history = [];
let reviewText = "";
let verdict = "";
let blockers = [];
let stoppedAt = null;

for (let round = 1; round <= rounds; round += 1) {
  const carry = round === 1 ? "" : reviewText;

  const w = await attempt("worker.r" + round, {
    agent: "worker",
    cwd: cwd,
    label: "扫描+污染 R" + round,
    task: workerTask(round, carry),
  });
  if (!w.ok || !(w.r && w.r.ok)) {
    stoppedAt = { stage: "worker", round: round, error: clip(w.error, 300) };
    history.push({ round: round, verdict: "WORKER_FAILED" });
    break;
  }
  const workerText = String((w.r && w.r.output) || "");

  const rv = await attempt("reviewer.r" + round, {
    agent: "reviewer",
    cwd: cwd,
    label: "验伪 R" + round,
    task: reviewerTask(round, workerText),
  });
  if (!rv.ok || !(rv.r && rv.r.ok)) {
    stoppedAt = { stage: "reviewer", round: round, error: clip(rv.error, 300) };
    history.push({ round: round, verdict: "REVIEWER_FAILED" });
    break;
  }
  reviewText = String((rv.r && rv.r.output) || "");
  verdict = verdictOf(reviewText);
  const newBlockers = blockersOf(reviewText);
  history.push({ round: round, verdict: verdict || "UNPARSED", blockers: newBlockers.length });

  if (verdict === "PASS") break;

  if (blockers.length > 0 && sameSet(blockers, newBlockers)) {
    stoppedAt = { stage: "stalled", round: round, reason: "同一组阻断项连续两轮完全一致（N≥2 熔断）" };
    break;
  }
  blockers = newBlockers;
}

return {
  ok: verdict === "PASS",
  ticket: ticket,
  verdict: verdict || "UNKNOWN",
  rounds: history.length,
  stoppedAt: stoppedAt,
  history: history,
  evidenceDir: evidenceDir,
  authority: "脚本只保证有界循环与熔断；PASS 是否成立以各轮 reviewer 原文与宿主抽查为准",
};
