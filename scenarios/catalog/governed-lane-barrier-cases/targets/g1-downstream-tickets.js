// G1 下游子票派发：每个接入 pi-inject 的插件一个 debugger，只读代码 + 在各自项目开票（parentRef=pi-inject#69）
const parentRef = "pi-inject#69";
const common = [
  `先调用 onedev_issue({action:"get", ref:"${parentRef}", include:["description","fields"]}) 读父票全文。`,
  "G1 基准：宿主 /tree 选中用户消息时循环跳过紧邻的前导 custom_message 注入块，旧块不进入新分支；pi-inject 平台将新增：C1 rendered 回执带 entryId；C2 details.items 持久化 dedupeKey + 可选 meta；C3 监听 session_tree，对已 rendered 但 entryId 不在新活动分支的 delivery 触发失效回调（插件撤回状态、下轮重投）；C4 文档口径与旧宿主 A' 兼容兜底。",
  "任务边界：只读检查本插件源码与 pi-inject 接入面，禁止改代码、禁止写文件；最终只做一件事——在 OneDev 项目里建一张子票并回读确认 parent=pi-inject#69。",
  "开票要求：onedev_issue({action:\"create\", project, title:\"[G1] ...\", description, parentRef:\"pi-inject#69\"})；正文含：背景一句话、受影响的注入项与 file:line 指针、依赖平台哪条能力(C1/C2/C3)、建议改法要点、可执行验收守卫。建票后用 onedev_issue({action:\"get\", ref}) 确认 has_parent；返回 JSON {ref,title,parentConfirmed}。"
].join("\n");

const results = await runs.all([
  {
    key: "g1-clock",
    label: "pi-clock G1 子票",
    agent: "debugger",
    cwd: "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-clock",
    task: [
      common,
      "你的插件：pi-clock（项目 pi-clock，仓库当前 cwd）。核查 src/anchor-hooks.ts:129 的 turn_start 锚注入与 src/pi-inject.ts 桥接；判断 G1 切掉旧块后 clock 是否需要状态撤回（预期：锚每轮由 input 重注，无需运行时改动）。票面范围：确认无需状态撤回、补 /tree 回退重输后单锚的回归守卫（标注依赖宿主 G1 与平台 C1）、并记录跨插件一次性项的边界。"
    ].join("\n")
  },
  {
    key: "g1-bookmark",
    label: "pi-bookmark G1 子票",
    agent: "debugger",
    cwd: "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-bookmark",
    task: [
      common,
      "你的插件：pi-bookmark（项目 pi-bookmark）。核查 src/surface/inject.ts（BOOKMARK_INJECT_PLUGIN/KIND、deliverBlock）、src/surface/trigger.ts:421 onReceipt 的 settleReceipt/setSeenVersion、init 壳与 handoffOrder/alert/repair 的一次性结算。G1 切掉整块后已 rendered 回执推进的 seenVersion 与新分支不一致，模型丢失 Δ/全量/宪法/交接令。票面必须写明：用 C1 entryId 核对 getBranch() 或 C3 失效回调撤回 seenVersion 与未结算标记；或 C2 meta 存 version 后按新分支最后块重算；下一轮 turn_start 重投；验收守卫用真实 SessionManager.inMemory 复现并断言新分支可见块恢复。"
    ].join("\n")
  },
  {
    key: "g1-lens",
    label: "pi-lens G1 子票",
    agent: "debugger",
    cwd: "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/参考/pi-lens",
    task: [
      common,
      "你的插件：pi-lens（项目 pi-lens，仓库 cwd 为参考/pi-lens）。核查 clients/pi-inject-bridge.ts:223（plugin \"pi-lens\"、kind finding.source、ttl 1）与 index.ts 的 injectFindingsToLedger / consumeAgentNudge / finding 指纹去重。G1 切掉块后已消费的 findings/agent nudge 不会重发。票面写明：在 session_tree 清理被切分支对应的已投指纹/ledger 水位（或用 C1 entryId + C3 失效回调），下一轮按活动分支 transcript 重算 findings 再投；验收守卫断言回退后仍能重投且不重复投仍有效分支的 findings。"
    ].join("\n")
  },
  {
    key: "g1-drawer",
    label: "pi-app-drawer G1 子票",
    agent: "debugger",
    cwd: "/absolute/project/Workspace/gitea/github/AI/AGENT/PI/PLUIN/pi-app-drawer",
    task: [
      common,
      "你的插件：pi-app-drawer（项目 pi-app-drawer）。已核实它确实接入 pi-inject：src/index.ts:92-94 读 globalThis.__piInject，src/guard/inject.ts:187-193 resolveInjector 调用桥的 inject，缺席降级 api.sendMessage；注入项为 mustRead（plugin pi-app-drawer / kind mustRead / ttl 1，dedupeKey 含规则指纹）。G1 切掉块后必读规矩已投标记与模型上下文不一致。票面写明：用 C1 entryId 记录每块必读交付，C3 失效回调/ session_tree 核对块不在活动分支时重置对应规则指纹的已投状态，下次工具触发 guard 时重投；验收守卫断言回退后必读规则重新投递且正常分支不重复。"
    ].join("\n")
  }
]);

return results.map((r, i) => ({
  key: ["g1-clock", "g1-bookmark", "g1-lens", "g1-drawer"][i],
  ok: r.ok,
  runId: r.runId,
  output: r.output
}));
