// @derived 2026-11-07 载体：Aether 已治理工单串行施工（治理规划 2026-11-06，W0=Aether#444 起）
// 骨架继承本仓 .pi/workflows/aether-476-wave-e.js；**2026-11-08 Aether#527 ADR 重划分工（取代 2026-11-07 旧分工）**：
//
//   worker   = 直读工单 + 施工 + **全量门禁唯一执行者** + 生产路径可执行证据 + OneDev 留证 + commit（不 push）
//   reviewer = **定向实测（宿主任命的 reviewCmds）+ 关键变异抽查 + 凭证验伪 / 偏离 / 意图对齐**；
//              **不得重复全量门禁**（第二遍 `bash scripts/test.sh test` / 全量 `bash scripts/guards/run_all.sh`
//              / 为「自己看一眼」重跑 workspace 级 clippy·fmt）；唯一例外＝本票定向验收对象本身
//              即该全量入口时允许**单次**运行并留证（ADR C3）。
//   宿主     = 预建 worktree、认领、给硬事实（含 reviewCmds）、裁决 supervisor 请求、
//              终态真实路径复核、合流 push、关单
//
// 因此本载体**没有独立 gatekeeper 阶段**：**全量门禁**证据由 worker 产出并落盘；reviewer 用
// **自己的定向实测 + 关键变异抽查** 去验伪 worker 的证据面与意图面（ADR C2/C4），而不是靠信任转述。
// reviewer 的定向证据落 /mnt/tmp/tmp/a<票号>/review/（cmd/rc/t0/t1/log，与 worker 同格式）。
//
// 其余继承不变（**行为零变更**）：lane 串行硬屏障（前一条不绿，后续不派）、有界修复轮、
// verdict 文本解析、infra 停派、retries 语义。
//
// 契约条款（Aether#527 ADR 2026-11-08；条款号供 scripts/guards/governed_lane_carrier_guard.sh 与
// tests/orchestration/governed_lane_carrier_test.mjs 断言 —— 改条款必须同步这两处）：
//   C1 worker 是全量门禁**唯一执行者**（两遍全量 test / run_all / workspace 级 clippy·fmt / watermark·zero-change 守卫）
//   C2 reviewer **必做定向实测**：逐条实跑宿主 reviewCmds（单条 timeout ≤900s），落 review/ 同格式证据；
//      缺省时自取票面最小定向验收命令 ≤3 条
//   C3 reviewer **禁重复全量门禁**（第二遍 test.sh test / 全量 run_all.sh / 为看一眼重跑 workspace clippy·fmt）；
//      唯一例外＝本票定向验收对象本身即该全量入口时允许**单次**运行并留证
//   C4 reviewer **必做关键变异抽查**（≥1 组；红必须点名该机制；工作树内做则 sha256 还原 + porcelain 0 行）
//   C5 reviewer **只审不改**（禁写工作树；禁 git add/commit/stash/checkout）
//   C6 file_size 三台账**只允许同次单调核销**（文件真实跌破预算 ⇒ 同一次 commit 内按既有单调规则
//      下调/删除对应行；**禁止**新增债务行 / 上调 frozen / 放宽阈值/基线 / 未缩线却改台账消红）
//
// 2026-11-07 人类裁定（提供商故障处置）：宿主与子代理同一模型，上游 `Provider finish_reason: error`
// 会同时打断双方。遇到这种中断时**优先 `subagent({action:"resume", id})` 复活已中断的子代理**
// （保留已完成的分析与上下文），不要重新新派一个从零开始；只有 resume 被判定不可行（如 worktree
// 已删除导致 resume dependency unavailable）时才改派新子代理。本载体的 retryRun 走的是新 key，
// 因此 resume 由宿主在 lane 之外补做。
// args: { session{ repoCwd, integrationBranch, retries, reviewRounds },
//         lanes:[{ key, ref, cwd, envPrefix, gateCmds[], reviewChecks[], reviewCmds[], workerBriefExtra }],
//         runTag, planOnly }
//   reviewCmds = 宿主任命的**票面最小定向验收命令**（Aether#527 C2）：字符串，或 { cmd, timeout }；
//                形状/条目非法（非数组、空串、缺 cmd 的对象）⇒ **validate 阶段硬失败**，禁静默丢弃
//                （历史病灶：`Array.isArray(v) ? v : []` 把字符串当空、`continue` 把坏条目吞掉 ⇒
//                 reviewer 白拿零条命令仍判 PASS，契约形同虚设）。
//                单条 timeout 上限 900s（超限按上限收敛；非正/不可解析回落默认 900 —— 只许收窄，
//                不许放大 reviewer 运行时）。
//                逐条以 `timeout <秒> bash -lc '<cmd>'` 形式渲染进 reviewerTask；缺省时要求 reviewer 自取 ≤3 条。

const S = args.session && typeof args.session === "object" ? args.session : {};
const repo = S.repoCwd ? String(S.repoCwd) : "";
if (!repo) return { ok: false, stage: "validate", error: "args.session.repoCwd 必填" };
const branch = S.integrationBranch ? String(S.integrationBranch) : "local";
const retries = Number(S.retries) >= 1 ? Number(S.retries) : 2;
const reviewRounds = Number(S.reviewRounds) >= 0 ? Number(S.reviewRounds) : 2;
const runTag = args.runTag ? String(args.runTag) : "v1";
const planOnly = args.planOnly === true;
const lanesIn = Array.isArray(args.lanes) ? args.lanes : [];
if (!lanesIn.length) return { ok: false, stage: "validate", error: "args.lanes[] 必填（串行顺序）" };

// Aether#527 C2：reviewCmds 归一化（唯一入口）。非法条目**不静默丢弃**，按 validate 阶段硬失败。
const REVIEW_CMD_TIMEOUT_DEFAULT = 900;
const REVIEW_CMD_TIMEOUT_MAX = 900;
function normalizeReviewCmds(v) {
  // 缺省（未任命）＝唯一合法的空清单（C2 落到 reviewer 自取 ≤3 条）；其余非数组一律硬失败，
  // 不再用 `Array.isArray(v) ? v : []` 把 string/object 静默当空。
  if (v == null) return { list: [] };
  if (!Array.isArray(v)) {
    return { error: "reviewCmds 必须是数组（每条为字符串或 { cmd, timeout }），实测类型 " + typeof v };
  }
  const arr = v;
  const list = [];
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    let cmd = "";
    let sec = REVIEW_CMD_TIMEOUT_DEFAULT;
    if (typeof it === "string") cmd = it;
    else if (it && typeof it === "object") {
      cmd = it.cmd == null ? "" : String(it.cmd);
      const n = Number(it.timeout);
      if (Number.isFinite(n) && n >= 1) sec = n;
    }
    cmd = cmd.trim();
    if (!cmd) return { error: "reviewCmds[" + i + "] 缺 cmd（票面定向验收命令必填，禁空串）" };
    list.push({ cmd: cmd, timeout: Math.min(Math.floor(sec), REVIEW_CMD_TIMEOUT_MAX) });
  }
  return { list: list };
}

const LANES = [];
for (let i = 0; i < lanesIn.length; i++) {
  const l = lanesIn[i];
  if (!l || !l.ref) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].ref 必填（如 Aether#401）" };
  if (!l.cwd) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].cwd 必填（主会话预建的独立 worktree 路径）" };
  const cwd = String(l.cwd);
  if (cwd === repo) return { ok: false, stage: "validate", error: "args.lanes[" + i + "].cwd 不得等于主树 repoCwd（新票必须独立 worktree）" };
  const ref = String(l.ref);
  const rv = normalizeReviewCmds(l.reviewCmds);
  if (rv.error) return { ok: false, stage: "validate", error: ref + " 的 " + rv.error };
  LANES.push({
    key: l.key ? String(l.key) : "W" + (i + 1),
    ref: ref,
    num: ref.split("#").pop(),
    cwd: cwd,
    reviewCmds: rv.list,
    checks: Array.isArray(l.reviewChecks) ? l.reviewChecks.map(String) : [],
    gateCmds: Array.isArray(l.gateCmds) && l.gateCmds.length ? l.gateCmds.map(String) : [],
    envPrefix: l.envPrefix ? String(l.envPrefix) : "",
    extra: l.workerBriefExtra ? String(l.workerBriefExtra) : "",
  });
}

const clip = function (s, n) { const t = s == null ? "" : String(s); return t.length > n ? t.slice(0, n) + " ...[truncated]" : t; };
const okOf = function (r) { return Boolean(r && r.ok); };
// 交接教训：reviewer 稳定回 {"verdict":"PASS"}，只认裸文本会把 PASS 读成 FAIL。
const verdictOf = function (t) {
  const s = String(t || "");
  let m = s.match(/"verdict"\s*:\s*"(PASS|FAIL)"/i);
  if (m) return m[1].toUpperCase();
  m = s.match(/VERDICT\s*[:：]\s*(?:\*\*|__)?\s*(PASS|FAIL)/i);
  if (m) return m[1].toUpperCase();
  m = s.match(/^\s*(?:\*\*|__)?(PASS|FAIL)(?:\*\*|__)?\s*$/im);
  if (m) return m[1].toUpperCase();
  return "";
};
const INFRA_RE = /(502|503|504|超时|timed out|timeout|empty response|空响应|Incomplete JSON|truncat|MODEL_CAPACITY|rate.?limit|overloaded|ECONNRESET|socket hang up)/i;
// 只按 run 的 error 字段判定 infra：报告正文天然含「超时/异常 0」「502」等字段名与测试数据。
const isInfraError = function (rec) { return INFRA_RE.test(String((rec && (rec.error)) || "")); };
function safeRun(key, opts) {
  const norm = function (e) { return { ok: false, error: "THREW: " + String((e && e.message) || e), output: "" }; };
  let p2;
  try { p2 = runs.run(key, opts); } catch (e) { return Promise.resolve(norm(e)); }
  return p2.then(function (r) { return r; }, norm);
}
function retryRun(key, opts, tries) {
  const n = Number(tries) >= 1 ? Number(tries) : retries;
  function attempt(remaining) {
    const k = remaining === n ? key : key + "-r" + (n - remaining + 1);
    return safeRun(k, opts).then(function (r) {
      if (okOf(r)) return r;
      if (isInfraError(r)) { r.infraStopped = true; return r; }
      if (remaining <= 1) return r;
      return attempt(remaining - 1);
    });
  }
  return attempt(n);
}

const RULES = [
  "## 硬边界（违反即判 FAIL，不许自行放宽）",
  "1. 你的工作目录是**主会话预建的独立 worktree**，你是该 worktree 的**唯一写者**。禁止 git worktree add/remove/prune、禁止切换分支、**禁止改主树**（" + repo + "）、**禁止 push**（合流与 push 由宿主在 reviewer PASS 后统一执行）。",
  "2. scratch 一律 /mnt/tmp（AETHER_SCRATCH_BASE 默认值），**禁止 /home 例外**；禁止 grep -r /mnt/tmp 或 /mnt/tmp/lanes 全树（10GB+ 残留），只读你自己建的子目录。",
  "3. Rust 测试/格式/静态检查**只走 `bash scripts/test.sh -- <cargo args>`**；禁止裸 cargo / 裸 podman 当验收证据。守卫脚本按票面原文调用。",
  "4. 严禁删断言 / 放宽阈值或基线 / 注释负控 / --no-verify / 伪造日志 / 用 is_err()·len>0·日志文本·源码存在性冒充行为断言。变异只在 /mnt/tmp 副本上做，完成后 `git status --porcelain` 必须 0 行。",
  "5. 尺寸：新增逻辑下沉**同级新模块**（新文件 <500 行），禁止继续堆巨石（writes.rs / effects.rs / pool_scheduler.rs / commit_policy.rs 等）；被改文件 `wc -l` **不得高于其 frozen 上限**且 `bash scripts/guards/file_size_budget_guard.sh --check` 必须 rc=0；file_size 三台账**只允许同次单调核销**（ADR C6）：当且仅当文件**真实跌破预算**，才可在**同一次 commit** 内按既有单调规则下调/删除对应行（行数与 frozen **只许降**、总冻结量只许降）；**禁止**新增债务行、上调 frozen、放宽阈值/基线、文件未缩线却改台账消红。",
  "6. 收尾 `git -C <你的 cwd> status --porcelain` 必须 0 行；所有证据只落 `target/` 与 `/mnt/tmp/tmp/a<票号>/`，并**留在磁盘上**供 reviewer 审计。",
  "7. 不做票面之外的顺手清理；遇到未治理的新决策点，**停下写评论**，不在 lane 内自裁；不得改票面已点名禁止的相邻票行为。",
].join("\n");

const EVIDENCE_RULES = [
  "## 门禁与证据（你是**全量门禁唯一执行者**；reviewer 只做票面定向实测 + 证据审计，不重复全量门禁）",
  "A. 全量门禁必须你自己实跑，禁止引用历史结果或他人结论。最小集合：",
  "   - 票面门禁清单（逐条，全部必须 rc=0）",
  "   - 两遍 `bash scripts/test.sh test`（第二遍必须 Compiling=0；用于 F3 观测）",
  "   - `bash scripts/guards/zero_change_rebuild_guard.sh --check`、`bash scripts/guards/gate_watermark_guard.sh --check`",
  "   - `export AETHER_WORKSPACE=\"$PWD\" && bash scripts/guards/run_all.sh`：必须 0 失败，且**现读**签署值逐项比对",
  "     （`scripts/guards/gate_report_expectations.env` 的 STEPS/PASS/FAIL + `scripts/guards/test_ledger.env` 的 SKIP 集合）",
  "   - `git status --porcelain` = 0 行、`grep -c ' FAILED$' target/gate-run.log` = 0",
  "B. **证据落盘**：每条命令把 stdout+stderr 落到 `/mnt/tmp/tmp/a<票号>/gate/<NN>-<slug>.log`，同目录写 `<NN>-<slug>.rc`（仅退出码）、",
  "   `.t0`/`.t1`（epoch 秒）、以及 `cmd.txt`（原样命令行）。reviewer 会按 mtime/rc/粘贴行逐字比对，**不许事后补写或改写日志**。",
  "C. **OneDev 评论**必须包含：每条命令的原文 + rc + 关键输出行；两遍 Compiling 计数与 passed/failed；run_all 实测三元组 vs 签署值并列；",
  "   生产路径证据（测试从哪个公开入口进入、哪一行断言打红/转绿）；`git diff --stat` 与 `wc -l` 对比 frozen；变异负控原始命令 + 红断言位置 + 还原证据；残余风险。",
  "D. 失败时给「命令 + rc + 关键行」，不得吞错、不得用别的命令重跑掩盖同一失败（同类故障 N≥2 ⇒ 停下写评论并上报，由宿主裁决）。",
].join("\n");

function workerTask(lane) {
  return [
    "工单：" + lane.ref + "。",
    "工作目录=" + lane.cwd + "（主会话预建的独立 worktree，分支 lane/" + lane.num + "）。主树 " + repo + " 只读参考，禁止改动。",
    "",
    "## 开工第一步（强制，禁跳）",
    "1. 直接 onedev_issue get 读本票正文全文与**全部评论**（禁凭记忆、禁只读标题）；票面行号可能漂移，以**符号名**为准；",
    "2. 票面提到的依赖票/上游票按需直读；核对 Blocks/Blocked By 是否确实已就绪，不满足就停下报告；",
    "3. 先写**可编译**的判据测试并实测**因目标行为缺失而红**（编译错误不算 Red）；先接类型/透传让全部构造点编译通过（保留旧行为），再写行为断言实测红，最后最小实现转绿，再在回归全绿下无损重构。",
    "",
    "## 分工（Aether#527 ADR 裁定，硬约束）",
    "- 你是本票**全量门禁唯一执行者**（ADR C1）：两遍 `bash scripts/test.sh test`（第二遍必须 Compiling=0，F3 双跑）、",
    "  `bash scripts/guards/run_all.sh`（0 失败 + 签署值逐项比对）、workspace 级 `clippy`/`fmt`、",
    "  `zero_change_rebuild_guard` / `gate_watermark_guard` **全部由你实跑并留证**；",
    "  reviewer 只跑票面定向验收（reviewCmds）与关键变异抽查，**不得重复全量门禁**（ADR C3）。",
    "- file_size 三台账（baseline / debt / drift）**只允许同次单调核销**（ADR C6）：当且仅当文件**真实跌破预算**，",
    "  才可在**同一次 commit** 内按既有单调规则下调/删除对应行（行数与 frozen **只许降**、总冻结量只许降）；",
    "  **禁止**新增债务行、上调 frozen、放宽阈值/基线、文件未缩线却改台账消红。",
    "",
    lane.extra ? "## 宿主补充（票面之外、宿主已实测的事实，必须采信）\n" + lane.extra : "",
    "",
    lane.envPrefix ? "## 环境前置\n所有 `bash scripts/test.sh` / 守卫命令统一前置 `export " + lane.envPrefix + "`（逐命令前置），并在评论里披露实际生效链路。" : "",
    "",
    "## 票面门禁清单（必须逐条实跑并留证）",
    lane.gateCmds.length ? lane.gateCmds.map(function (c, i) { return (i + 1) + ". `" + c + "`"; }).join("\n") : "（票面未给门禁清单 ⇒ 按票面「交付与门禁」章节自取，并逐条实跑留证）",
    "",
    EVIDENCE_RULES,
    "",
    "提交落在你的 lane 分支，message 含 " + lane.ref + "（不 push）。",
    "",
    RULES,
  ].filter(Boolean).join("\n");
}

// shell 单引号转义（唯一实现）：命令原文要安全内联进 `timeout <秒> bash -lc '<cmd>'`。
const shQuote = function (s) { return "'" + String(s).split("'").join("'\\''") + "'"; };
function reviewCmdLines(lane) {
  return lane.reviewCmds.map(function (r, i) {
    return (i + 1) + ". `timeout " + r.timeout + " bash -lc " + shQuote(r.cmd) + "`";
  });
}

function reviewerTask(lane) {
  const cmds = reviewCmdLines(lane);
  return [
    "对 " + lane.ref + " 做**定向实测 + 关键变异抽查 + 凭证验伪 + 偏离/意图对齐**审查（工作目录 " + lane.cwd + "）。**只审不改**（ADR C5）。",
    "",
    "## 你的职责边界（Aether#527 ADR 裁定，硬约束）",
    "- **C1 分工**：worker 是**全量门禁唯一执行者**。你**不得重复全量门禁**（C3）：禁第二遍 `bash scripts/test.sh test`（F3 双跑）、禁全量 `bash scripts/guards/run_all.sh`、禁为「自己看一眼」重跑 workspace 级 `clippy`/`fmt`。",
    "- **C3 唯一例外**：本票的**定向验收对象本身即该全量入口**（例如票面判据就是 `bash scripts/test.sh clippy`）时，允许**单次**运行该入口并留证；不得为凑数再跑第二遍，也不得顺手把全量套件跑一遍。",
    "- **C2 必做定向实测**：下面「定向验收命令」全部条目你**必须亲自实跑**（宿主任命的票面最小验收），逐条落 `/mnt/tmp/tmp/a<票号>/review/` 同格式证据（`<NN>-<slug>.log` / `.rc` / `.t0` / `.t1` / `cmd.txt`）；单条 timeout 上限 900s。只读代码不算定向实测。",
    "- **C4 必做关键变异抽查**：至少 1 组；优先在 `/mnt/tmp` 副本上破坏被测机制，红必须**点名该机制**（不是编译错/无关错）；若在工作树内做，收尾必须 `sha256sum <file>` == `git show HEAD:<file> | sha256sum`，且 `git status --porcelain` 0 行。",
    "- **C5 只审不改**：禁写工作树、禁 `git add/commit/stash/checkout`；除定向验收/变异/只读核对之外只允许**秒级只读**命令（`ls -l`、`stat`、`cat/sed` 读日志、`grep`、`wc -l`、`git show/log/diff/status`、`sha256sum`、`python3 -c` 纯读解析）；禁 cargo/podman 构建。",
    "- 你的结论只来自：工单正文、worker 的 diff、worker 留在磁盘上的证据，以及**你自己跑出来的定向实测与变异**。",
    "",
    "## 定向验收命令（C2：逐条实跑，不许只读代码推断）",
    cmds.length ? cmds.join("\n") : "（宿主未任命 reviewCmds ⇒ 你**自取票面最小定向验收命令 ≤3 条**，逐条实跑并落同格式证据；单条 timeout ≤900s）",
    "",
    "## 必查项（每条都要给出你亲自读到的证据位置，禁采信 worker 转述）",
    "E1 **证据真实性**：worker 声明的每条门禁命令，是否真有对应 `gate/<NN>-*.log`、`.rc`、`.t0/.t1`、`cmd.txt`；",
    "   `cmd.txt` 与 OneDev 评论粘贴的命令行是否逐字一致；`.rc` 与日志里的成败是否自洽；`mtime` 是否落在 worker 声称的执行窗口内（**是否事后补写**）。",
    "E2 **粘贴行一致性**：从评论里挑 ≥3 条关键结论（如 run_all 三元组、某守卫 FAIL 行、某测试 passed 计数），逐字到日志里 grep 核对；对不上即 FAIL。",
    "E3 **时间序与不可伪造性**：日志 t0→t1 是否单调、是否与 commit 时间相容；两遍 `test.sh test` 的第二遍是否真为 Compiling=0（读日志计数，你自己**不另跑全量**）。",
    "E4 **签名/哈希（C4 收尾口径）**：对 worker 声称「变异后已逐字节还原」的文件、以及**你自己**变异抽查的落点，用 `git show HEAD:<file> | sha256sum` 与工作树 `sha256sum` 对比；`git status --porcelain` 必须 0 行。",
    "E5 **反作弊扫描**：diff 有无删断言 / 放宽阈值或基线 / 注释掉负控 / `--no-verify` / 手改台账 / 用 is_err()·len>0·日志文本·源码存在性冒充行为断言。",
    "E6 **生产路径可执行性**（读代码即可，不用跑）：测试是否真的从票面指定的**公开入口**进入（而非直接调内部 helper/谓词冒充端到端）；断言读的是真实状态（KV/账本/响应体）而非返回值形状。",
    "E7 **意图对齐与 scope**：diff 是否只覆盖票面语义范围；有无越界改相邻票行为、有无夹带无关重构；新增逻辑是否按票面要求下沉同级模块。",
    "E8 **尺寸与三台账（ADR C6）**：被改文件 `wc -l` 对照其 frozen 上限（`bash scripts/guards/file_size_budget_guard.sh --check` 是**单守卫秒级**检查，可直接跑；或直接读三个台账 + wc）；`git diff -- scripts/guards/file_size_*.tsv` **逐行**审计：**只允许**「文件真实跌破预算 ⇒ 同次单调核销」（行数与 frozen **只许降**、总冻结量只许降）；**新增债务行 / 上调 frozen / 放宽阈值/基线 / 文件未缩线却改台账消红** 一律 FAIL。",
    "",
    lane.checks.length ? "## 本票专项必查（逐条给证据；编号 S<n> = 票面专项，勿与 ADR 条款 C1..C6 混名）\n" + lane.checks.map(function (s, i) { return "- S" + (i + 1) + " " + s; }).join("\n") : "",
    "",
    "## 输出格式",
    "首行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`；随后 YAML 头：role / verdict / blockers_count / warnings_count / cheating_detected / evidence_authentic / intent_aligned。",
    "FAIL 时逐条给「阻断项 + 你读到的证据位置（文件:行）+ 最小修复处方」。",
    "报告必须含：定向验收逐条命令 + rc + 关键行；变异抽查的破坏点 / 红断言行 / 还原证据（sha256 相等或 `git status --porcelain` 0 行）。",
    "若发现证据缺失、事后补写、或评论与日志不一致 ⇒ 直接 FAIL 并点名，不要替 worker 补跑。",
  ].filter(Boolean).join("\n");
}

function repairTask(lane, reviewOut) {
  return [
    "你是 " + lane.ref + " 的修复执行者。按处方**逐条**修（不许只挑容易的）。修完必须**重跑受影响的全部门禁**并更新落盘证据与 OneDev 评论。",
    "工作目录=" + lane.cwd + "（你的 lane worktree，单写者）。",
    "", "## 上一轮独立审查报告", clip(reviewOut, 12000), "", EVIDENCE_RULES, "", RULES,
  ].join("\n");
}

function reviewOnce(lane, tag) {
  return retryRun("review-" + lane.key + "-" + runTag + (tag ? "-" + tag : ""), { agent: "reviewer", cwd: lane.cwd, label: lane.key + " 定向实测+验伪" + (tag ? " " + tag : ""), task: reviewerTask(lane) }, 2);
}

// 复验/修复轮: 返回 Promise<out>，不引入 async function（脚本运行时限制）。
function repairRounds(lane, out, reviewOut, round) {
  const v = verdictOf(reviewOut);
  if (v === "PASS" || round >= reviewRounds) {
    out.verdict = v || "UNKNOWN";
    out.rounds = round;
    out.review = clip(reviewOut, 1800);
    return Promise.resolve(out);
  }
  return retryRun("fix-" + lane.key + "-" + runTag + "-" + (round + 1), { agent: "worker", cwd: lane.cwd, label: lane.key + " 修复 R" + (round + 1), task: repairTask(lane, reviewOut) }).then(function (f) {
    if (!f || !f.ok) { out.stoppedAt = { stage: "repair-worker", round: round + 1 }; return out; }
    return reviewOnce(lane, "R" + (round + 1)).then(function (rr) {
      return repairRounds(lane, out, String((rr && rr.output) || ""), round + 1);
    });
  });
}

function laneLoop(lane) {
  const out = { key: lane.key, ref: lane.ref, cwd: lane.cwd, worker: null, firstVerdict: "", verdict: "", rounds: 0, ok: false, stoppedAt: null };
  return retryRun("work-" + lane.key + "-" + runTag, { agent: "worker", cwd: lane.cwd, label: lane.key + " 施工+门禁", task: workerTask(lane) }, retries).then(function (w) {
    out.worker = { ok: okOf(w), report: clip(w && (w.output || w.error), 1200) };
    if (!okOf(w)) { out.stoppedAt = { stage: "worker" }; return out; }
    return reviewOnce(lane, "").then(function (r0) {
      const o0 = String((r0 && r0.output) || "");
      out.firstVerdict = verdictOf(o0) || "UNKNOWN";
      return repairRounds(lane, out, o0, 0);
    }).then(function (res) {
      res.ok = res.verdict === "PASS";
      if (!res.ok) res.stoppedAt = res.stoppedAt || { stage: "review" };
      return res;
    });
  });
}

if (planOnly) {
  return {
    ok: true,
    planOnly: true,
    runTag: runTag,
    division: "worker=施工+全量门禁唯一执行者+留证；reviewer=定向实测(reviewCmds)+关键变异抽查+证据验伪/偏离/意图对齐（禁重复全量门禁，C3 例外仅单次）",
    laneCount: LANES.length,
    lanes: LANES.map(function (l) { return { key: l.key, ref: l.ref, cwd: l.cwd, checks: l.checks.length, gateCmds: l.gateCmds.length, reviewCmds: l.reviewCmds.length, envPrefix: l.envPrefix }; }),
  };
}

const results = [];
for (let i = 0; i < LANES.length; i++) {
  const r = await laneLoop(LANES[i]);
  results.push(r);
  if (!r.ok) break; // 串行硬屏障: 前一条不绿, 后续 lane 不派
}
const allOk = results.length === LANES.length && results.every(function (r) { return r.ok; });
return {
  ok: allOk,
  runTag: runTag,
  laneCount: LANES.length,
  completed: results.length,
  results: results.map(function (r) {
    return { key: r.key, ref: r.ref, cwd: r.cwd, ok: r.ok, verdict: r.verdict, rounds: r.rounds, stoppedAt: r.stoppedAt };
  }),
};
