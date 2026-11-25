/**
 * Rendering of the incident pages (C1, pi-workflow-simulator#24).
 *
 * The pages are a *projection* of the ledger, never a second source: every table
 * cell is read from the entry, and `test/docs/incident-ledger.test.ts` re-renders
 * them in memory and compares with the committed files. Editing a page by hand is
 * therefore a red test, not a quiet divergence.
 */
import type { LedgerIncident, LedgerLeg, LegKind } from "./types.ts";
import { relativeReportPath } from "./ledger.ts";

/** Index page file name inside `docs/incidents`. */
export const INDEX_FILE_NAME = "README.md";

/** The page of one incident. */
export function incidentFileName(incident: LedgerIncident): string {
  return incident.slug + ".md";
}

const KIND_LABEL: Readonly<Record<LegKind, string>> = {
  defect: "缺陷腿",
  fix: "修复腿",
  control: "控制腿",
  capability: "能力腿",
  "negative-control": "定向负控",
};

/** One markdown code span. */
function code(text: string): string {
  return "`" + text + "`";
}

/** One leg row: what ran, on which bytes, what it decided, and where the report is. */
function legRow(leg: LedgerLeg): string {
  const failed = leg.failedChecks.length === 0 ? "—" : leg.failedChecks.map(code).join("<br>");
  return [
    "| ",
    code(leg.id),
    " | ",
    KIND_LABEL[leg.kind],
    " | ",
    code(leg.scenarioPath),
    " | ",
    code(leg.targetPath),
    "<br>",
    code(leg.targetSha256),
    " | ",
    leg.verdict + " / " + String(leg.exitCode),
    " | ",
    failed,
    " | ",
    code(relativeReportPath(leg)),
    " |",
  ].join("");
}

function issueList(incident: LedgerIncident): string {
  return incident.relatedIssues.length === 0 ? "—" : incident.relatedIssues.map(code).join("、");
}

/** The full page of one incident. */
export function renderIncidentDoc(incident: LedgerIncident): string {
  const firstLeg = incident.legs[0];
  const lines = [
    "# " + incident.id.toUpperCase() + " · " + incident.title,
    "",
    "> 本页由 `node tools/regenerate-evidence.mjs` 从 `docs/incidents/entries/" +
      incident.id +
      ".ts` 渲染，请勿手改；索引见 `README.md`。",
    "",
    "| 项 | 值 |",
    "| --- | --- |",
    "| 源事故工单 | " + code(incident.sourceIssue) + " — " + incident.sourceIssueTitle + " |",
    "| 语料 | " + incident.corpus + " |",
    "| 关联工单 | " + issueList(incident) + " |",
    "| 场景目录 | " + code("scenarios/" + incident.id) + " |",
    "",
    "## 事故",
    "",
    incident.incident,
    "",
    "## 证据边界",
    "",
    incident.boundary,
    "",
    "## 腿（" + String(incident.legs.length) + "）",
    "",
    "| 腿 | 角色 | 场景 | 目标（SHA-256） | verdict / exit | 精准失败 check | 报告 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...incident.legs.map(legRow),
    "",
    "## 复现",
    "",
    "~~~bash",
    "node tools/regenerate-evidence.mjs          # 重生成缺失的报告 + 重渲染本页",
    'node bin/pi-workflow-simulator.mjs run "$PWD/' +
      (firstLeg === undefined ? "" : firstLeg.scenarioPath) +
      '" --cwd "$PWD"',
    "npm test                                    # 报告缺失时就地重生成校验；报告与声明不一致即红",
    "~~~",
    "",
    "`.pi/artifacts/runs/` 被 `.gitignore` 忽略：**报告路径是可重生成的相对路径，不是提交物**。",
    "台账声明的 verdict / exit / 精准失败 check 与报告一致才算证据；路径由生产布局函数",
    "`src/report/layout.ts` 计算，运行 id 固定为 `evidence-<腿 id>`，因此在任何机器上重建都落在同一目录。",
    "",
  ];
  return lines.join("\n");
}

/** The index page: every incident on one screen (the range is derived, never hand-written). */
export function renderIndex(incidents: readonly LedgerIncident[]): string {
  const rows = incidents.map((incident) => {
    const defect = incident.legs.find((leg) => leg.kind === "defect" || leg.kind === "negative-control");
    const failed = defect === undefined ? "—" : defect.failedChecks.map(code).join("<br>");
    const report = defect === undefined ? "—" : code(relativeReportPath(defect));
    return [
      "| ",
      incident.id.toUpperCase(),
      " | ",
      "[" + incident.title + "](" + incidentFileName(incident) + ")",
      " | ",
      code(incident.sourceIssue),
      " | ",
      code("scenarios/" + incident.id),
      " | ",
      failed,
      " | ",
      report,
      " |",
    ].join("");
  });
  const legCount = incidents.reduce((total, incident) => total + incident.legs.length, 0);
  const first = incidents[0]?.id.toUpperCase() ?? "R1";
  const last = incidents[incidents.length - 1]?.id.toUpperCase() ?? first;
  const range = first + "–" + last;
  return [
    `# 事故证据台账（${range}）`,
    "",
    `> 本页与 ${String(incidents.length)} 个事故页由 \`node tools/regenerate-evidence.mjs\` 从 \`docs/incidents/ledger.ts\` 渲染，请勿手改。`,
    `> 台账数据源：\`docs/incidents/entries/r{1..${String(incidents.length)}}.ts\`；机器校验：\`test/docs/incident-ledger.test.ts\`。`,
    "",
    "| # | 事故 | 源事故工单 | 场景 | 缺陷腿精准失败 check | 缺陷腿报告（可重生成） |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "合计 " + String(incidents.length) + " 个事故 / " + String(legCount) +
      " 条腿：缺陷腿 VIOLATION 且只红在点名的那一条 check，修复腿与控制腿 PASS。",
    "",
    "## 怎么读这张表",
    "",
    "- **源事故工单** 是事故被真实报告的地方（`subagent-workflows`）；本仓不自动回写、不自动投稿。",
    "- **场景** 是复现该事故的已提交模块；同一事故的多条腿共用 args / 结果表 / checks，只有 target 或结局机制不同。",
    "- **精准失败 check** 是缺陷腿唯一变红的那条断言；修复腿与控制腿必须一条都不红。",
    "- **缺陷腿报告** 指向真实 `report.json` 的相对路径。`.pi/artifacts/runs/` 被 gitignore，所以它是**可重生成路径**而不是提交物：",
    "  缺少时 `npm test` 会就地重生成再校验，重生成失败则明确报错并指路 `node tools/regenerate-evidence.mjs`（不会 skip 冒充通过）。",
    "",
    "## 复核",
    "",
    "~~~bash",
    "node tools/regenerate-evidence.mjs   # 缺哪份补哪份，并重渲染本目录的 markdown",
    "npm test                             # 覆盖完整、digest 一致、报告与声明一致、工单号格式合法",
    "npm run typecheck",
    "~~~",
    "",
    "## 边界",
    "",
    "每条腿只断言 target 自己发布的事实（它返回的报告、它写进 prompt 的文本、它声明的 cwd / 写路径）。",
    "真实 Git / 工单 / 文件事实需要只读事实适配器，v0.1 不提供，见 `docs/evidence/B/unsupported.md`。",
    "",
  ].join("\n");
}
