// ── prelude/delivery.js ── 交付硬约束（commit）的唯一措辞来源
// 依赖：无（纯常量）。由 @uses 顺序保证可用性。
//
// 为什么单独一片段：五个载体的 worker 提示词都要挂这句话（#10 重开①）。此前它住在
// lib/lane.js 里并由 `criteria.length > 0` 门控 —— 调用方给不给 reviewCriteria 决定
// 「必须 commit」在不在提示词里。这是**隐式开关**：无 ADR、无断言、无调用点可见性。
// 实证：#9/#10/#18 三次 worker 交付写了「工作区未提交，交由父级收口」，因为调用方没传
// criteria，规则根本没生效 —— 宿主手动 `git status` 才抓到。
//
// 现在的契约（ADR-019）：
//   ① 措辞只有这一份；载体只决定「挂在哪几个 worker run 上」，不再决定「挂不挂」。
//   ② `DELIVERY_ANCHOR` 是**机器判定用语**：test/delivery-guard.mjs 按它做全域扫描
//      （所有 flow × 所有场景 × 每一个 worker run），锚点消失即红，且点名叫哪个 run。
//   ③ 纯只读角色（reviewer / oracle / scout / research / audit）永不挂 —— 那会把它们
//      变成第二个写者（test/writer-guard.mjs 的 W2 会点名）。

/** 交付硬约束的机器锚点：规则在不在，按这个词判定，不看散文。两份规则文本都由它派生 ——
 *  改措辞必须改这里一处，而 test/delivery-guard.mjs 用的是**测试侧**的同名字面量作参照，
 *  所以「把锚点改弱」会先被它自己抓到（自证清白是禁区）。 */
const DELIVERY_ANCHOR = "必须 git commit";

/** 单 run 形态（载体 2 基座族 / 载体 1/4/5 的普通 worker run）。 */
const DELIVERY_RULE = [
  "",
  `【交付硬约束】完成改动后**${DELIVERY_ANCHOR}**（不要 push）。`,
  "报告 YAML 头必须带 `commit: <短哈希>`；结束时装 `git status --porcelain` 必须为空。",
  "改动只在工作树、没有进 HEAD ⇒ 视为未交付（下游会直接失去这份成果）。",
].join("\n");

/** 多段形态（载体 2 的 segments[]：逐段 commit，失败只损失当前段）。 */
const SEGMENT_DELIVERY_RULE = [
  "",
  `【交付硬约束】本段完成后**${DELIVERY_ANCHOR}**（不要 push），提交信息要能看出是哪一个段。`,
  "报告 YAML 头必须带 `commit: <短哈希>`；段结束时 `git status --porcelain` 必须为空。",
  "改动只在工作树、没有进 HEAD ⇒ 视为本段未交付。",
].join("\n");


// ── prelude/verdict.js ── 裁决解析（PASS_RE 8 处 + passRe 8 处 + FAIL_RE 4 处 + failRe 8 处，实现完全同源）
// 判定语义不是"检测到 PASS"，而是 `PASS && !FAIL` —— 双裁决必须视为未通过（见负控）。

const PASS_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*PASS/i;
const FAIL_RE = /VERDICT\s*[:：]\s*(?:\*\*|__|`)?\s*FAIL/i;


// ── prelude/text.js ── 文本裁剪（9/28 个脚本自带同实现）

const clip = (s, n) => {
	const t = s == null ? "" : String(s);
	return t.length > n ? t.slice(0, n) + " …[truncated]" : t;
};


// @uses: delivery, verdict, text
// ── body/parallel-chains.js ──
//
// 载体 6（ADR-009：T11+T12）。一句话：**阶段串行 → 阶段内链并行 → 链内票串行**。
//
// 吸收：w15-parallel-chains.js（chains / joinAfter / 集成尾段：预演 → 合并 → 偏离审计 → 有界修复）
//     + w15-test-budget-waves.js（显式波次计划 + 票间门控：486 依赖 485 通过；Wave3 依赖 Wave0 两道闸）
//
// ── args 面（两层，ADR-008）────────────────────────────────────────────────────
// session: project / repo / worktreeRoot / baseRef / mapRef / gateCmd / integrationCwd / integrationBranch / checklistPath / repairRounds
// 顶层:    plan（唯一编排数据）/ maxReview / stopOnFail / integrate
//
//   plan = {
//     stages: [                          // 阶段按数组顺序串行执行（波次屏障就在这里）
//       { id: "w0", requires: [...],     // 阶段闸：全部满足才开这一段
//         chains: [ { id: "A", cont: true, tickets: [...] }, ... ] },   // 链间并行
//       { id: "w2", tickets: [...] },    // 单链简写（= 链内串行，无并行）
//     ],
//     requires: { "486": [485] },        // 票闸：485 PASS 才派 486
//   }
//
// 票项：485 | "proj#485" | { ticket: 488, agent: "debugger", label: "…", key: "…" }
// 门控 token：计划里的票（数字则用 session.project 展开）或阶段 id。
//
// ── 为什么「票闸」在 plan.requires 而不是写在票对象里（实测，不是口味）──────
// 官方 args 上限：16 字段/层、64 项/数组、**深度 8**、16 KiB。把 requires 写进票对象是
//   args(0).plan(1).stages(2)[i](3).chains(4)[j](5).tickets(6)[k](7).requires(8)[0](9)
// → 深度 9 > 8，官方 normalizeWorkflowArgs 直接拒："…tickets[2].requires[0] is too deeply nested"。
// 票对象（7）只剩 1 层预算、字段只能是标量；票闸因此上提到 plan.requires 表（深度 2~4），
// 阶段闸内联在 stages[i]（深度 4）。实测最坏：1.1 KiB / 16 KiB，depth 8 / 8，fields 9 / 16，items 5 / 64。
//
// ── 三个语义：源文件里是隐式的，这里显式化 ───────────────────────────────────
// 1. 封链：chain.cont = true 表示链内前后票**没有产物依赖**（源文件 Wave 0 的 488→496 就是：
//    串行只为独占 IO，488 挂了 496 照样该跑）。默认 false：前一票没 PASS ⇒ 后续记
//    `blocked-by-predecessor`，显式记账、不静默跳过。
// 2. stopOnFail（默认 true）= 任一票失败后不再开新阶段；false = 各链各自推进，无全局屏障
//    （源文件 v2 的关键修正：慢票不许拖住快票）。
// 3. 集成尾段只在「所有阶段全绿」时开（源文件用 joinReady && join 全过，等价）。但 `ok` 收紧为
//    「全阶段全绿」——源文件那种「链里挂了一张票、集成没跑、返回却 ok:true」会让宿主把失败
//    战役读成成功；本载体改由 summary.failed / gated 明说。
//
// ── 产物不携带实例（ADR-008 第 2 条）────────────────────────────────────────
// 源文件硬编码 `ai-proxy-sentinel#` / #477 / 票标题表 / worktree 根；这里全来自 args（数字票号靠 session.project 展开）。

const S = args.session && typeof args.session === "object" ? args.session : {};
const project = S.project ? String(S.project) : "";
const wtRoot = S.worktreeRoot ? String(S.worktreeRoot) : "/mnt/tmp/lane";
const baseRef = S.baseRef ? String(S.baseRef) : "main";
const mapRef = S.mapRef ? String(S.mapRef) : "（未给 session.mapRef）";
const gateCmd = S.gateCmd ? String(S.gateCmd) : "bash scripts/test.sh";
const integrationCwd = S.integrationCwd ? String(S.integrationCwd) : `${wtRoot}/integrate`;
const integrationBranch = S.integrationBranch ? String(S.integrationBranch) : "lane/integrate";
const checklistPath = S.checklistPath ? String(S.checklistPath) : `${integrationCwd}/merge-checklist.md`;
const repairRounds = Number(S.repairRounds) > 0 ? Number(S.repairRounds) : 2;
const maxReview = Number(args.maxReview) > 0 ? Number(args.maxReview) : 3;
const stopOnFail = args.stopOnFail !== false;

// 派活形态**与源文件一致**（runs.all([spec])，不是 runs.run）：连微任务跳数都要一致，
// 否则链间交错差一个 tick，「拓扑序列」这根轴就假红。代价是离线沙箱必须支持构件形态的 runs.all
// —— test/sandbox.mjs 的 all() 修正就是为此（理由与影响面见 #15 工单评论）。
const one = (spec) => runs.all([spec]).then((a) => (a && a[0]) || null);
const verdictPassed = (t) => PASS_RE.test(String(t || "")) && !FAIL_RE.test(String(t || ""));
// R2: PASS is a text declaration; delivery is a separate machine declaration.
const DELIVERY_RE = /ticket_delivered\s*[:：]\s*(?:\*\*|__|`)?\s*(true|false)/i;
const deliveryClaim = (t) => {
  const m = DELIVERY_RE.exec(String(t || ""));
  return m ? m[1].toLowerCase() === "true" : null;
};
const undelivered = (r) => Boolean(r && r.ok && deliveryClaim(r.output) === false);
const isPass = (r) => Boolean(r && r.ok && verdictPassed(r.output) && !undelivered(r));

// 基础设施失败 ≠ 票没做对：前者 resume 保上下文，后者新开一轮
const INFRA_RE = /aborted|provider returned error|stall|timed?\s*out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|overloaded|rate limit|\b429\b|\b50[234]\b/i;
const isInfra = (r) => Boolean(r && !r.ok && INFRA_RE.test(String((r && (r.error || r.state)) || "")));

const tailOf = (ref) => String(ref).split("#").pop();
const cwdOf = (ref) => `${wtRoot}/${tailOf(ref)}`;

// ── plan 归一化 + 校验（所有失败都点名，绝不静默跑 0 票）─────────────────────
const planErrors = [];
const refOf = (raw) => {
  if (typeof raw === "number") return project ? `${project}#${raw}` : null;
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return project ? `${project}#${s}` : null;
  return s;
};

const plan = args.plan && typeof args.plan === "object" ? args.plan : null;
const rawStages = plan && Array.isArray(plan.stages) ? plan.stages : [];
if (rawStages.length === 0) {
  planErrors.push("plan.stages 必须是非空数组（空计划静默跑 0 票 = 假绿，故直接判 PLAN_INVALID）");
}

const stages = [];
const tickets = [];
const ticketByRef = {};
const stageIds = {};

const normTicket = (raw, where, si, ci, idx) => {
  const o = raw && typeof raw === "object" ? raw : { ticket: raw };
  if (o.requires !== undefined) {
    planErrors.push(`${where}: 票对象里不能写 requires（深度上限 8 装不下）→ 改用 plan.requires["<票 ref>"]`);
    return null;
  }
  const ref = refOf(o.ticket !== undefined ? o.ticket : o.ref);
  if (!ref) {
    planErrors.push(`${where}: 票 ${JSON.stringify(raw)} 解析不出完整引用（数字票号需要 session.project）`);
    return null;
  }
  if (ticketByRef[ref]) {
    planErrors.push(`${where}: 票 ${ref} 在计划里出现两次（重复派发 + 门控指向不明）`);
    return null;
  }
  const t = { ref, agent: o.agent ? String(o.agent) : "worker", label: o.label ? String(o.label) : "", key: o.key ? String(o.key) : "", gates: [], stage: si, chain: ci, idx };
  ticketByRef[ref] = t;
  tickets.push(t);
  return t;
};

for (let si = 0; si < rawStages.length; si += 1) {
  const raw = rawStages[si] || {};
  const id = raw.id ? String(raw.id) : "";
  if (!id) { planErrors.push(`stages[${si}]: 缺 id（阶段闸靠 id 指认，匿名阶段无法被依赖）`); continue; }
  if (stageIds[id]) { planErrors.push(`stages[${si}]: 阶段 id ${id} 重复`); continue; }
  const hasChains = Array.isArray(raw.chains) && raw.chains.length > 0;
  const hasTickets = Array.isArray(raw.tickets) && raw.tickets.length > 0;
  if (hasChains && hasTickets) { planErrors.push(`stages[${si}](${id}): chains 与 tickets 只能给一个`); continue; }
  if (!hasChains && !hasTickets) { planErrors.push(`stages[${si}](${id}): 必须有 chains 或 tickets（否则这一段是空转）`); continue; }
  const rawChains = hasChains ? raw.chains : [{ id, tickets: raw.tickets }];
  const stage = { id, order: stages.length, requires: raw.requires, chains: [] };
  stageIds[id] = stage;
  stages.push(stage);
  for (let ci = 0; ci < rawChains.length; ci += 1) {
    const rc = rawChains[ci] || {};
    const list = Array.isArray(rc.tickets) ? rc.tickets : [];
    const chain = { id: rc.id ? String(rc.id) : `${id}-${ci + 1}`, cont: rc.cont === true, tickets: [] };
    if (list.length === 0) planErrors.push(`stages[${si}](${id}) chains[${ci}]: tickets 必须是非空数组`);
    for (let k = 0; k < list.length; k += 1) {
      const t = normTicket(list[k], `stages[${si}](${id}) chains[${ci}] tickets[${k}]`, si, ci, k);
      if (t) chain.tickets.push(t);
    }
    stage.chains.push(chain);
  }
}

// 门控 token 解析：阶段 id 优先；票 ref 次之；同名（既是阶段 id 又是票 ref）判歧义。
const gateOf = (tok, where) => {
  const s = String(tok == null ? "" : tok).trim();
  const isStage = Boolean(stageIds[s]);
  const isTicket = Boolean(ticketByRef[refOf(tok)]);
  if (isStage && isTicket) { planErrors.push(`${where}: 门控 token ${JSON.stringify(tok)} 既是阶段 id 又是票引用（歧义）`); return null; }
  if (isStage) return { kind: "stage", id: s, text: s };
  const ref = refOf(tok);
  if (ref && isTicket) return { kind: "ticket", ref, text: ref };
  planErrors.push(`${where}: 门控 token ${JSON.stringify(tok)} 既不是已声明阶段 id，也不是计划里的票`);
  return null;
};
const gateList = (raw, where) => {
  const arr = Array.isArray(raw) ? raw : [raw];
  if (arr.length === 0) { planErrors.push(`${where}: requires 是空数组（空闸 = 永远满足 = 假门控）`); return []; }
  return arr.map((x) => gateOf(x, where)).filter(Boolean);
};

// 「向后引用永远不会满足」= 静默跳过。这一条必须在派发前就红，而不是等运行时发现它被 gate 掉。
const beforeOf = (gate, si, ci, idx) => {
  const pos = gate.kind === "stage" ? { si: stageIds[gate.id].order, ci: -1, idx: -1 } : { si: ticketByRef[gate.ref].stage, ci: ticketByRef[gate.ref].chain, idx: ticketByRef[gate.ref].idx };
  if (pos.si < si) return true;
  if (pos.si > si) return false;
  if (gate.kind === "stage") return false; // 同阶段的阶段闸 = 指自己，永远不满足
  if (pos.ci < ci) return true;
  if (pos.ci > ci) return true; // 同阶段不同链：并行推进，门控可满足（按结果判定）
  return pos.idx < idx;
};
stages.forEach((s, si) => {
  // 没写 requires = 无闸（不能把「空数组」当无闸：空闸 = 永远满足 = 假门控，那要红）
  s.gates = s.requires === undefined ? [] : gateList(s.requires, `stages[${si}](${s.id}).requires`).filter((g) => {
    if (beforeOf(g, si, -1, -1)) return true;
    planErrors.push(`stages[${si}](${s.id}).requires: ${g.text} 不在本阶段之前（向后引用永远不会满足 ⇒ 静默跳过）`);
    return false;
  });
});
const rawTicketGates = plan && plan.requires && typeof plan.requires === "object" ? plan.requires : {};
for (const key of Object.keys(rawTicketGates)) {
  const ref = refOf(key);
  const t = ref ? ticketByRef[ref] : null;
  if (!t) { planErrors.push(`plan.requires 的键 ${JSON.stringify(key)} 不是计划里的票（票闸只能挂在已声明的票上）`); continue; }
  t.gates = gateList(rawTicketGates[key], `plan.requires[${JSON.stringify(key)}]`).filter((g) => {
    if (beforeOf(g, t.stage, t.chain, t.idx)) return true;
    planErrors.push(`plan.requires[${JSON.stringify(key)}]: ${g.text} 不在该票之前（向后引用永远不会满足 ⇒ 静默跳过）`);
    return false;
  });
}

if (planErrors.length > 0) {
  return { ok: false, reason: "PLAN_INVALID", errors: planErrors, stages: [], gated: [], integration: null, summary: null };
}

// ── 提示词：两源措辞统一（ADR-013）────────────────────────────────────────────
// 源文件的两份 worker / reviewer 提示词几乎逐句相同，差异只在「先读哪张票」；统一成一份，
// 并保留两侧都靠它吃饭的句子（reviewer 不跑全量 / 一手直读 / 变异反证 / 门禁迭代纪律）。

function workerTask(t, round, prev) {
  const L = [
    `你负责 ${t.ref}（地图 ${mapRef} 的施工票）。`,
    "",
    `第一步：onedev_issue get 读 ${t.ref} 票面（verbose: true），**再 onedev_comment list 读该票全部评论**（尤其上轮 reviewer 的 FAIL 清单与点名行号），最后读 ${mapRef} 正文与「施工规划」。票面 + 评论是唯一判据。`,
    "若评论里有 reviewer 的 FAIL：**逐条修完再交付**；哪条你认为不是缺陷，用证据反驳并写进交付，不得默默跳过。",
    `工作区：${cwdOf(t.ref)}（独立 worktree，基线 ${baseRef}）。**只在这里改文件**，不许碰主仓与其它 lane。`,
    "按票面「交付」施工，严守「不做」边界——多做一步就是越界。",
    "",
    "**全量测试由你负责**（reviewer 不跑全量——重复跑一遍只是把同一份 IO 再烧一次）：",
    "亲自跑票面「验收」栏要求的全量门禁，把**原始证据**（命令 / rc / 关键输出 / 日志路径）写进票面评论。",
    "只贴摘要、或只写「测试通过」= **未交付**，reviewer 会直接判 FAIL。",
    "",
    "**门禁迭代纪律**：全量红了先收缩到最小可复现单元定位，修完只重跑该单元；全绿后才跑**一遍**全量做终局确认。",
    "严禁「改一次 → 跑一遍全量」的循环。",
    "",
    "完成后 onedev_comment add 写施工凭证 + 全量原始证据。",
    DELIVERY_RULE,
  ];
  if (round > 1 && prev) L.push("", `⚠️ 第 ${round} 轮。上轮 reviewer 判 FAIL，逐条修掉：`, "---", clip(prev, 5000));
  return L.join("\n");
}

function reviewerTask(t, w) {
  return [
    `你负责复核 ${t.ref}。**不信 worker 自述，只信你自己跑出来的东西。**`,
    "",
    `第一步：onedev_issue get 读 ${t.ref} 票面（verbose: true），重点看「验收（无守卫不关单）」与「不做」两栏。`,
    `工作区：${cwdOf(t.ref)}。`,
    "",
    "⛔ **绝对不要跑全量门禁**（`--workspace` / 脚本默认模式）。全量由 worker 负责；",
    "你再跑一遍只烧 IO，**不产生新信息**。你的价值是用**局部、秒级**的动作去验伪。",
    "",
    "① **验伪抽查（2–3 个点）**：挑 worker 证据里可独立复现的点，自己跑单个 target / 单条命令核对。",
    "证据不可复现、数字对不上、日志与结论矛盾 ⇒ FAIL，并指出「哪句话和哪份证据不符」。",
    "② **变异反证（1 个点）**：把关键机制改坏，只跑**相关的那一个 target**，确认守卫红在**点名那一行**",
    "（只 is_err / 只 len 不算）。跑完必须还原并确认 `git status` 干净。",
    "③ **语义偏离审查**：读票面「交付 / 不做」，对照 diff 逐条列：多做了什么、少了什么、有没有偷换概念。",
    "",
    "另加：文件尺寸纪律（300 健康 / 500 缓冲 / 800 熔断）。",
    "",
    "最后一行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`；FAIL 附可执行缺陷清单（文件:行 + 期望 + 实测）。",
    "**若你怀疑全量的结论，不要自己重跑全量**——在 FAIL 里要求 worker 下一轮重跑并附原始日志。",
    "",
    "--- worker 上轮交付 ---",
    clip(w && w.output, 5000),
  ].join("\n");
}

const baseKeyOf = (t) => (t.key ? t.key : tailOf(t.ref));
const labelOf = (t) => (t.label ? t.label : t.ref);

const workerSpec = (t, round, prev) => ({
  key: `${baseKeyOf(t)}-w${round}`,
  label: `${t.agent === "debugger" ? "Debugger" : "Worker"} [${labelOf(t)}] r${round}`,
  agent: t.agent,
  cwd: cwdOf(t.ref),
  task: workerTask(t, round, prev),
});
const reviewSpec = (t, round, tries) => ({
  key: `${baseKeyOf(t)}-r${round}${tries ? `-t${tries}` : ""}`,
  label: `Reviewer [${labelOf(t)}] r${round}${tries ? ` retry${tries}` : ""}`,
  agent: "reviewer",
  cwd: cwdOf(t.ref),
  task: reviewerTask(t, round && null),
});

// 单票闭环：worker → reviewer → 打回重做。
// reviewer 自己被中断（infra）不算「票没做对」：重派 reviewer（新 key，不消耗 review 名额）。
function grade(t, round, w, tries) {
  const k = tries || 0;
  return one(reviewSpec(t, round, k)).then((r) => {
    if (isPass(r)) return { ticket: t.ref, ok: true, stage: "pass", rounds: round };
    if (undelivered(r)) return { ticket: t.ref, ok: false, stage: "undelivered", rounds: round, review: clip(r && r.output, 2500) };
    if (isInfra(r) && k < 2) return grade(t, round, w, k + 1);
    if (round < maxReview) return lane(t, round + 1, r && r.output);
    return { ticket: t.ref, ok: false, stage: "review", rounds: round, review: clip(r && r.output, 2500) };
  });
}

// infra 中断走 resume 保上下文（worker 的上下文值钱）；每次 pass 换新 key。
const resumeSpec = (t, round, w) => ({
  key: `resume-${baseKeyOf(t)}-r${round}`,
  label: `Resume [${labelOf(t)}] r${round}`,
  resume: w.runId,
  task: [
    "你刚才是因为**基础设施故障**被中断的，不是实现有问题：",
    `  ${(w && (w.error || w.state)) || "provider stream aborted"}`,
    "",
    "从断点继续，不要从头重来：",
    "1. 先 `git status` / `git log --oneline -3` 看清做到哪一步；",
    "2. 只补未完部分；**已经跑绿的全量门禁不要重跑**（除非之后又改了源码）；",
    "3. 走完票面「验收」，把原始证据写进票面评论。",
  ].join("\n"),
});

function lane(t, round, prev) {
  return one(workerSpec(t, round, prev)).then((w) => {
    if (w && w.ok) return grade(t, round, w);
    if (isInfra(w) && w && w.runId) {
      return one(resumeSpec(t, round, w)).then((w2) => {
        if (w2 && w2.ok) return grade(t, round, w2);
        if (round < maxReview) return lane(t, round + 1, (w && w.error) || "infra");
        return { ticket: t.ref, ok: false, stage: "resume-failed", rounds: round, review: clip(w2 && w2.error, 1200) };
      });
    }
    if (round < maxReview) return lane(t, round + 1, (w && w.error) || "");
    return { ticket: t.ref, ok: false, stage: "worker", rounds: round, review: clip(w && w.error, 1500) };
  });
}

// ── 主流程：阶段串行 → 阶段内链并行 → 链内票串行（top-level await）──────────
const report = { ok: false, project: project || null, worktreeRoot: wtRoot, baseRef, stages: [], gated: [], integration: null, summary: null };

const passed = {};
const stageOk = {};
const sat = (g) => (g.kind === "stage" ? stageOk[g.id] === true : passed[g.ref] === true);
const gateText = (gs) => gs.map((g) => g.text);
const unmetOf = (gs) => gs.filter((g) => !sat(g)).map((g) => g.text);

// 一条链：链内串行；封链时把后面几票记 blocked-by-predecessor（显式记账，不静默跳过）。
function runChain(stage, ch) {
  const out = [];
  const step = (i) => {
    if (i >= ch.tickets.length) return Promise.resolve(out);
    const t = ch.tickets[i];
    const unmet = unmetOf(t.gates);
    if (unmet.length > 0) {
      out.push({ ticket: t.ref, ok: false, stage: "gated", unmet });
      report.gated.push({ stage: stage.id, ticket: t.ref, requires: gateText(t.gates), unmet });
      passed[t.ref] = false;
      return ch.cont ? step(i + 1) : Promise.resolve(out);
    }
    return lane(t, 1, null).then((r) => {
      out.push(r);
      passed[t.ref] = r.ok === true;
      if (r.ok || ch.cont) return step(i + 1);
      for (const rest of ch.tickets.slice(i + 1)) {
        out.push({ ticket: rest.ref, ok: false, stage: "blocked-by-predecessor" });
        passed[rest.ref] = false;
      }
      return out;
    });
  };
  return step(0);
}

let abortedBy = null;
for (const stage of stages) {
  const markRest = () => { for (const ch of stage.chains) for (const t of ch.tickets) passed[t.ref] = false; };
  if (abortedBy) {
    markRest();
    report.stages.push({ id: stage.id, state: "aborted", ok: false, requires: gateText(stage.gates), results: [] });
    continue;
  }
  const unmetStage = unmetOf(stage.gates);
  if (unmetStage.length > 0) {
    markRest();
    report.gated.push({ stage: stage.id, requires: gateText(stage.gates), unmet: unmetStage });
    report.stages.push({ id: stage.id, state: "gated", ok: false, requires: gateText(stage.gates), unmet: unmetStage, results: [] });
    continue;
  }
  const settled = await runs.all(stage.chains.map((ch) => runChain(stage, ch)));
  const results = [].concat(...settled);
  const ok = results.length > 0 && results.every((r) => r.ok === true);
  stageOk[stage.id] = ok;
  report.stages.push({ id: stage.id, state: ok ? "done" : "failed", ok, requires: gateText(stage.gates), results });
  if (!ok && stopOnFail) abortedBy = stage.id;
}

const allOk = stages.length > 0 && stages.every((s) => stageOk[s.id] === true);
const flat = [].concat(...report.stages.map((s) => s.results || []));
const notDispatched = { gated: true, "blocked-by-predecessor": true };
const ran = flat.filter((r) => !notDispatched[r.stage]);
report.summary = {
  attempted: ran.length,
  passed: flat.filter((r) => r.ok === true).length,
  failed: ran.filter((r) => r.ok !== true).map((r) => ({ ticket: r.ticket, stage: r.stage })),
  gated: report.gated.map((g) => g.ticket || g.stage),
  abortedBy,
};

// ── 集成尾段（源文件 Lane C）：只在所有阶段全绿时开 ────────────────────────
if (args.integrate !== false && allOk) {
  const mergeOrder = Array.isArray(S.mergeOrder) && S.mergeOrder.length > 0
    ? S.mergeOrder
    : tickets.map((t) => ({ id: t.ref, branch: `lane/${tailOf(t.ref)}` }));
  const mergeList = mergeOrder.map((m, i) => `${i + 1}. ${m.id} → 分支 ${m.branch}`).join("\n");

  const recon = await one({
    key: "integrate-recon", label: "集成 · 只读预演", agent: "oracle", cwd: integrationCwd,
    task: [
      "你是**集成预演诊断者**。所有施工 lane 已完成但**尚未合并**。只读地摸清合并风险。",
      "",
      "## 绝对边界：零写入 / 不跑构建 / 不替人裁定",
      "- 零写入：不得 merge / commit / checkout / 建 worktree / 改文件；**不得跑构建**。",
      "- `git merge-tree` 只能用**不带 `--write-tree`** 的形式。",
      "- 不得替人做架构裁定；发现「二选一」就停下来报，不许先合了再说。",
      "",
      `地图：${mapRef}。逐张施工票（正文 + 全部评论）一手直读。`,
      `集成分支：\`${integrationBranch}\`，基于 ${baseRef}（我方基准），不要追 main。`,
      "",
      "⚠️ 有的 lane 改动可能**未提交**：看重叠面要用 `git -C <worktree> status/diff`，不是 `git diff <branch>`。",
      "清单须含一条前置动作：「未提交的 lane 先 git add -A && git commit」。",
      "",
      "## 合并计划", mergeList,
      "",
      "## 产出（逐条给证据）",
      "1. 文本重叠面；2. 语义悬挂面（被删/改名符号 × 其它 lane 引用，注意子串误报）；",
      "3. 接线缺口（新 mod / 新 [[test]] / 新守卫 / 新脚本入口）；4. 既有失败基线（自己实测，不照抄）；",
      "5. 阻断级分歧（标 blocking: true 并停）。",
      "",
      `清单落盘 \`${checklistPath}\`（编号稳定、可勾选），摘要贴 ${mapRef}。`,
    ].join("\n"),
  });

  const blocked = /blocking\s*[:：=]\s*true|BLOCKED_NEEDS_DECISION|需要人工裁定/i.test(String((recon && recon.output) || ""));
  if (!recon || !recon.ok || blocked) {
    report.integration = { verdict: blocked ? "BLOCKED_NEEDS_DECISION" : "RECON_FAILED", recon: clip(recon && recon.output, 2500) };
  } else {
    const merge = await one({
      key: "integrate-merge", label: "集成 · 合并（唯一写者）", agent: "worker", cwd: integrationCwd,
      task: [
        "你是**集成执行者**（此工作区的**唯一写者**）：按序合并，逐条销项预演清单。",
        "",
        `第一步：读 \`${checklistPath}\` 与 ${mapRef}。清单有 blocking 项就不要开始合并。`,
        "",
        "## 步骤 0（不许跳）：把未提交的 lane 改动落成 commit",
        "```",
        "git -C <lane worktree> add -A && git -C <lane worktree> commit -m \"feat(<票号>): <一句话>\"",
        "```",
        "若某 lane `git status` 干净 → 记录并在清单标 waived，不要造假 commit。",
        "",
        "## 合并（严格按序：每步先编译，全量只在最后跑一次）", mergeList,
        "",
        "每步：`git merge --no-ff <branch>` → **`cargo check --workspace --all-targets`** → 通过再进下一步。",
        "",
        "⛔ **每步不要跑全量门禁**。理由：合并引入的错误几乎都是**编译期**的（符号冲突 / 类型不匹配 /",
        "模块未注册 / `[[test]]` 路径错），`cargo check --all-targets` 分钟级就能抓住，且不产生测试二进制。",
        "若某一步直接触及某个守卫（该票新增/修改了测试文件），**额外只跑那一个 target**。",
        "",
        "### 全部合完之后（只做一次）",
        `1. \`${gateCmd}\` —— **终局确认，必须完整不得裁剪**（能编不证明能跑）；`,
        "2. 若红：用 `git log --oneline --first-parent` 列出 merge commit 边界，用 `git bisect` 或逐步",
        "   checkout 定位到具体哪一步 —— 不要重跑 N 次全量（每个 `--no-ff` 都是天然二分边界）。",
        "",
        "允许：机械性冲突解解 / 补接线 / 修合并引发的编译错误。",
        "严禁：放宽断言、注释失败用例、扩大 skip 名单、无理由属性豁免、改判据为恒真、改业务语义、自裁架构二选一。",
        "",
        "交付：合并提交 / 清单销项（waived 须写理由，blocking 不许 waived）/ 门禁实测 / 逐票核对表。",
        // 集成执行者也是写者（它会解冲突 / 补接线 / 修合并引发的编译错）⇒ 同样适用交付硬约束。
        // 它自己不能只靠「步骤 0」把 lane 的旧改动 commit 掉：那一步是补课，不是交付。
        DELIVERY_RULE,
      ].join("\n"),
    });

    let review = null;
    let pass = false;
    let round = 1;
    const hist = [];
    if (merge && merge.ok) {
      review = await one({
        key: "integrate-review-1", label: "集成 · 偏离审计 R1", agent: "reviewer", cwd: integrationCwd,
        task: [
          "【只做「偏离审计 + 最小代价验谎核查」，不跑全量、不造变异】",
          "",
          `一手直读：${mapRef} 与各施工票、本工作区代码、清单 \`${checklistPath}\`。`,
          "",
          "1. 合并完整性：逐票核对声称的改动是否真在合并树里（guard 文件 / 测试 target / re-export / 新脚本）。",
          "2. 偏离审计：有没有超出票面的事——新增语义、顺手改的行为、与裁定相惖的处置。",
          "3. 验谎核查：挑 3–5 条强断言，用最便宜手段验（`git show --stat` / `git grep` / 单个 target）。",
          "   禁止：全量门禁、`--workspace`、造变异。",
          "",
          "首行 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后 DEVIATION: NONE|逐条。",
        ].join("\n"),
      });
      pass = isPass(review);
      while (!pass && round <= repairRounds) {
        const fix = await one({
          key: `integrate-fix-${round}`, label: `集成 · 修复 R${round}`, agent: "worker", cwd: integrationCwd,
          task: [`第 ${round} 轮打回修复。只修缺陷，不扩面、不削弱守卫。`, "", "上轮审计结论：", clip(review && review.output, 4000), "",
            "禁止：放宽/删除断言、注释失败用例、扩大 skip 名单、无理由豁免。修完跑针对性验证并写进交付。",
            DELIVERY_RULE].join("\n"),
        });
        hist.push({ round, fixOk: Boolean(fix && fix.ok) });
        if (!fix || !fix.ok) break;
        review = await one({
          key: `integrate-review-${round + 1}`, label: "集成 · 偏离审计 R" + (round + 1), agent: "reviewer", cwd: integrationCwd,
          task: ["这是复验。**不要全量重来**：只核对上轮阻断项是否真解决、修复有没有引入新偏离。", "", "上轮结论：", clip(review && review.output, 2500)].join("\n"),
        });
        pass = isPass(review);
        round += 1;
      }
    }
    report.integration = {
      verdict: pass ? "PASS" : (merge && merge.ok ? "FAIL_OR_MISSING" : "MERGE_FAILED"),
      recon: clip(recon && recon.output, 1200),
      merge: { ok: Boolean(merge && merge.ok), report: clip(merge && merge.output, 1500) },
      repair: hist,
      review: clip(review && review.output, 2500),
      checklistPath,
    };
  }
} else if (args.integrate !== false) {
  report.skipped = { integration: true, reason: abortedBy ? `停在新阶段 ${abortedBy} 的失败上` : "存在门控未满足/失败阶段，集成不开" };
}

report.ok = allOk && (report.integration === null ? true : report.integration.verdict === "PASS");
return report;



