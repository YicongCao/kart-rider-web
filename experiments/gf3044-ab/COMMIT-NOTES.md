# P2-A A/B 产物提交清单

## 建议提交

| 文件 | 行数 | 字节 | 说明 |
| --- | --- | --- | --- |
| `ab.spec.ts` | 666 | 20 KB | Node 三组 A/B 测试（3/3 通过），可复现全部 CSV/summary |
| `browser-ab.mjs` | 292 | 10 KB | 浏览器生产入口 A/B 脚本（默认 `?gf3044WasmKernel=1`，`--flag`/`--tag` 可换实验开关） |
| `village-s7.csv` | 20 | 2.2 KB | village s7 原生夹具 off/on 表 |
| `village-later-turn.csv` | 29 | 3.5 KB | village later-turn off/on 表 |
| `village-later-turn-noassist.csv` | 29 | 3.7 KB | 关闭 drift-exit assist 的对照表 |
| `downhill-early.csv` | 27 | 4.7 KB | Node downhill-early 角 11 off/on（每 0.25 s） |
| `downhill-early-summary.json` | 23 | 0.5 KB | 碰墙点/最大 Δ 摘要 |
| `telemetry-replay.csv` | 327 | 40 KB | 高侧滑遥测回放 off/on 表 |
| `telemetry-replay-summary.json` | 7 | 0.2 KB | 摘要 |
| `village-summary.json` | 809 | 21.7 KB | 含 `firstDivergence` 记录（文档引用），见下方说明 |
| `browser-downhill-ab.csv` | 392 | 27.5 KB | 浏览器逐帧 off/on 表（391 数据帧） |
| `browser-downhill-drivetrain-ab.csv` | 392 | 27.5 KB | 浏览器逐帧 drivetrain off/on 表（391 数据帧） |
| `browser-downhill-drivetrain-summary.json` | 26 | 0.6 KB | drivetrain 跑摘要（碰墙 s=3563.72/3563.73、外抛 Δ=0.001 m、pageerror 0、装载成功） |
| `browser-downhill-all-ab.csv` | 392 | 26 KB | `?gf3044Wasm=1` 三合一 off/on 逐帧表（391 数据帧） |
| `browser-downhill-all-summary.json` | 137 | 2.1 KB | 三合一跑摘要；含真实 UI 发车的 surface/lateral/drivetrain/gauge 计数，三次碰前 Δspeed 0.050–0.141 km/h、Δs 0.136 m；`vite` 字段记录隔离端口 5317 / cacheDir |

## 不建议提交

| 文件 | 行数 | 字节 | 说明 |
| --- | --- | --- | --- |
| `browser-downhill-off.json` | 5087 | 87.6 KB | 浏览器全量逐帧 JSON，可由 `browser-ab.mjs` 重现 |
| `browser-downhill-on.json` | 5087 | 87.6 KB | 同上 |
| `browser-downhill-drivetrain-off.json` | 5087 | 87.6 KB | drivetrain 跑全量逐帧 JSON，可由 `browser-ab.mjs --flag=gf3044WasmDrivetrain` 重现 |
| `browser-downhill-drivetrain-on.json` | 5087 | 87.6 KB | 同上 |

## 说明

- `village-summary.json` 为 809 行（indent=1），略超“几百行”约束但只有
  21.7 KB，且 `docs/gf3044-drift-wasm-ab.md` 引用其中的 `firstDivergence`；
  也可由 `ab.spec.ts` 重跑生成。若想更紧凑可改为 indent=0 再生成。
- `node_modules` 是符号链接，绝不能提交。
- drivetrain 跑法：`node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044WasmDrivetrain`；
  产物前缀为 `browser-downhill-drivetrain-`。on 侧 summary 里的 `wasmInstalls`
  记录页面内 instantiate 到的 `gf3044*` 导出，用于证明核确实装载。
- 本目录由 `ab.spec.ts` / `browser-ab.mjs` 完整复现：脚本为源、CSV/summary
  为派生产物。
