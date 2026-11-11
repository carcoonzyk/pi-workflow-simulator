# R13 — Aether#553（wayfinder 循环载体治理）派发回放

来源：Aether#553（治理票，非地图业务票）。三轮真实派发各一腿。

被回放的脚本是**原样字节**的 `.pi/workflows/governed-lane.js`（sha256 `d3359824…`），
不是改写副本。args 与宿主真实派发一致（`/mnt/tmp/a55*.args.json`，落地版
`Aether/.pi/workflows/aether-528-pgclean/55*.args.json`）。

## 这组场景证明什么

- `553-clean-pass.ts`（r0）：单 lane 恰好两次 launch（worker → reviewer），worker task 带票号/自己的
  worktree/四条自检门禁/"禁止改旧载体"边界；reviewer task 带宿主两条定向命令 + C3；
  任何派发不带 `model`；首轮 PASS 不消耗修复轮。
- `553-worker-fails-barrier.ts`（r0 负控）：worker 两次都 throw ⇒ 零 reviewer launch，回执点名
  `stoppedAt.stage = "worker"`，永不因失败被读成 PASS。
- `553-hardening-r1.ts`（加固轮）：R1 路径判据 tolerant / R2 mock 未注册 key fail-closed /
  R3 NC9+NC10 / R4 scratch 泄漏 / R5/R6 措辞 —— 六项必须逐条进入写者与审查者任务书。
- `553-resume-guard-r2.ts`（r2）：**L8 `resume` 与 `agent` 互斥**的修复轮派发，
  以及 NC11 变异负控。这一轮的存在本身就是证据：`r14/fail-then-repair-pass` 首跑在真机上
  会让每一次修复派发被拒（`calls: 0`）。

## 它不证明什么

模拟只证明**场景内不变量**；不构成真实执行、独立审查或验收授权。
新载体本身的行为（L1..L12）由 `Aether/scripts/guards/map_loop_carrier_guard.sh` +
`tests/orchestration/map_loop_carrier_test.mjs` 在仓内常驻守卫，并由 `r14-wayfinder-loop/`
用真脚本回放。
