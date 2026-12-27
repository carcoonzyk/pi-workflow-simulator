// @derived 2026-12-12 pi-app-drawer 意图偏离审计（子地图 #2 内核 / #4 生态接入）三 lane 只读并行
// 病型：声明面做了、消费者没接（pi-app-drawer#35 审计三处偏离的共同形状）。
// 分工：reviewer 只读审计（R1 声明面 census / R2 意图→行为证据）；宿主读报告裁决并落票。
// 不变量：
//   L1 每 lane 必带 key/agent/label/cwd/output/task；缺一即 NO_LANES 收场，不裸失败
//   L2 派发参数禁止 model 与 timeoutMs（模型由 agents/*.md 绑定）
//   L3 只读：审计不得改仓、不得写 OneDev、不得重跑全量门禁
//   L4 报告路径由 args 给定（绝对路径），脚本不自行拼接
//   L5 STATUS 只有 REPORTED / EMPTY / NO_LANES，禁止裸失败
// args: { auditRoot, drawerSha, auditedAt, lanes:[{ key, agent, label, cwd, output, task }] }

const S = args && typeof args === "object" ? args : {};
const lanes = Array.isArray(S.lanes) ? S.lanes : [];
const auditRoot = S.auditRoot ? String(S.auditRoot) : "";
const drawerSha = S.drawerSha ? String(S.drawerSha) : "";

const status = {
  REPORTED: "REPORTED",
  EMPTY: "EMPTY",
  NO_LANES: "NO_LANES",
};

if (lanes.length === 0) {
  return [{ key: "none", status: status.NO_LANES, auditRoot: auditRoot, drawerSha: drawerSha }];
}

const items = [];
const bad = [];
for (let i = 0; i < lanes.length; i = i + 1) {
  const L = lanes[i] || {};
  const ok = L.key && L.agent && L.label && L.cwd && L.output && L.task;
  if (!ok) {
    bad.push({ key: L.key ? String(L.key) : "lane-" + i, status: status.EMPTY, reason: "lane-incomplete" });
    continue;
  }
  items.push({
    key: String(L.key),
    label: String(L.label),
    agent: String(L.agent),
    model: "sonnet",
    cwd: String(L.cwd),
    output: String(L.output),
    task: String(L.task),
  });
}

const done = items.length > 0 ? await runs.all(items) : [];
const out = [];
for (let i = 0; i < items.length; i = i + 1) {
  const L = items[i];
  const D = done[i] || {};
  const txt = typeof D.output === "string" ? D.output : "";
  out.push({
    key: L.key,
    role: L.agent,
    status: txt.length > 0 ? status.REPORTED : status.EMPTY,
    runId: D.runId ? String(D.runId) : null,
    reportPath: D.outputReference ? String(D.outputReference) : L.output,
    outputLength: txt.length,
    drawerSha: drawerSha,
    auditRoot: auditRoot,
  });
}
for (let i = 0; i < bad.length; i = i + 1) out.push(bad[i]);
return out;
