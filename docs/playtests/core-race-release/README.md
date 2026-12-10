# GF3044 集成候选 · 城镇手指 I02 正常入口复验

日期：2026-12-10 · 级别：集成候选定向复验（分支级）

## 被测版本

- 产品候选：`origin/integration/gf3044-core-race-release@79309a9cf07bf5a67f49959f4f85fc2d3afac8db`
- 桥面来源：`6df2d38df9abffc48aa6ff6349ba3d7e47811f99`。
  两边 `public/assets/tracks/village_I02`、`src/game/collision-mesh-ranges.json`、
  `scripts/gf3044/collision-exceptions.json` 与
  `tests/gf3044-town-finger-bridge.spec.ts` 均无 diff；候选中的桥面数据与
  6df2d38d 相同。
- 本次测试分支：`test/gf3044-core-race-release-i02-qa`，只新增本报告，产品树
  仍为 `79309a9c`。
- 前一项窄候选 I02 验收：`test/gf3044-town-bridge-qa@7baf0ce4`；其中
  COL-014 的计数已订正为 8 行 `count=3`、24 个索引、8 个三角面，
  `TrackCollision` 每次 `i += 3` 读取 `vertex(i..i+2)`。

## 环境与入口

- 独立 Vite：`127.0.0.1:58431`，`strictPort: true`，cacheDir
  `/tmp/gf3044-core-race-qa/vite-cache`。
- 未连接、未重启、未占用共享 `5173`、`4178`、`4180`；未使用 Windows 前台。
- `npx tsc --noEmit`：通过；测试驱动是独立脚本，不改产品代码。
- 正常入口：练习计时赛 → 选择 `village_I02` → 选择 `cotton6`（棉花糖 SR）
  → F5 → `phase=racing`；巡航目标 `20 m/s`（约 72 km/h）。
- 输入由测试用合成键盘路线跟随器发出，走真实游戏物理和真实键盘事件链；
  没有 `startTrack`、`restorePhysicsSnapshot`、传送、`routeHint` 写入或
  route-wrap 完赛。复位计数只包装 `game.resetVehicle` 做观测，原函数原样执行，
  不改写车辆状态。

## 结果

两场均为正常练习房 F5 发车，沿 I02 普通线路越过终点门完成首圈。

| 项目 | 默认（无参数） | `?gf3044Wasm=1` |
| --- | --- | --- |
| 车型 / 赛道 | `cotton6` / `village_I02` | `cotton6` / `village_I02` |
| 首圈 | `lap=1` | `lap=1` |
| HUD | `2/3` | `2/3` |
| 最佳单圈 | `01:41:69`（1:41.69） | `01:41:69`（1:41.69） |
| 首圈后快照时间 | `01:42.43` | `01:42.34` |
| 碰撞 | 0 | 0 |
| 复位（自动/手动） | 0 / 0 | 0 / 0 |
| 页面错误 | 0 | 0 |
| 横向核 requested/executed | 0 / 0 | 51115 / 51115 |
| 纵向核 requested/executed | 0 / 0 | 51115 / 51115 |
| 集气核 requested/executed | 0 / 0 | 0 / 0（本圈无漂移输入） |

两场终点都在桥后直道：路线 `s` 从约 `2032.3` 回绕到约 `1.6`，同一采样帧
`lap` 由 0 变 1；HUD 同时显示 `2/3` 和 `最佳单圈 01:41:69`。

## 桥面段

| 项目 | 默认 | `?gf3044Wasm=1` |
| --- | ---: | ---: |
| 上桥起点 | `s≈1961.75, z≈-264.85`，`y≈8.65` | `s≈1962.06, z≈-265.16`，`y≈8.69` |
| 桥顶最高 | `y=11.14`（`s≈1976.5, z≈-279.6`） | `y=11.15`（`s≈1977.0, z≈-280.2`） |
| 下桥回到平路 | `s≈1994.04, z≈-297.14`，`y=8.58` | `s≈1993.92, z≈-297.02`，`y=8.58` |
| `groundHeight=null` 采样 | 0 | 0 |
| 桥面碰撞 / 复位 | 0 / 0 | 0 / 0 |
| 短暂腾空采样 | 1 个（100 ms，桥顶） | 1 个（100 ms，桥顶） |

桥顶的单个腾空采样伴随非空 `surfaceHeight`/`deck`，随后立即接地；
不是失地、穿模或自动复位。两场在 `z≈-262` 入桥后连续抬升并落回
`y=8.58`，没有出现 main 基线在 `z≈-267.5` 的 `groundHeight=null` 下坠。

## 三核加载补充探针

全程首圈没有漂移，集气核计数为 0；为确认新增三核确实装载并执行，另做了一次
不计圈的短探针：正常入口 F5，直道加速约 4.2 s，再按 Shift＋右约 0.7 s。

- 网络请求：`gf3044-core.wasm`、`gf3044-drivetrain.wasm`、
  `gf3044-gauge.wasm` 均返回 200。
- 计数：横向 `2599/2599`，纵向 `requested 2599 / executed 2246 /
  unsupported 353`（漂移期回退），集气 `353/353`。
- 页面错误：0。

该探针只证明三份模块可装载、三核路径可执行，不替代整圈集气/漂移行为验收。

## 边界与未验证

- 本次是**集成候选定向复验**，不是合并候选全量验收；未跑全量 Playwright、
  全量审计或 `npm run build`。
- 每个配置只跑一圈，未跑三圈完赛、完赛后滑行/回房；未验证第二圈及以后。
- 未测 I01 城镇钟楼，也未把本次 I02 结果外推到 I01；I01 的桥端阻断仍按原记录
  为未通过。
- 未测极右边缘 `+8 m`、反向行驶或桥下路线；这些边界仍按窄候选报告中的限制。
- 路线跟随器是合成键盘输入，不是人工手打；用时 `01:41:69` 是该跟随器本次样本，
  与更早窄候选的 `1:41.37` 相差约 0.32 s，不能作为固定圈速基准。
- 未做 Windows GF3044 实机逐帧对照；本轮只验证 Web 正常入口和真实游戏物理。
- 原始 JSON、截图和日志在工作区
  `work/playtests/core-race-release-79309a9c-2026-12-10/`，不提交到 Git；
  文件清单及 SHA-256 见该目录 `SHA256SUMS.txt`。

## 证据索引

- `default-cotton6-20.json`：默认场次完整采样、HUD、碰撞/复位、三核计数。
- `wasm-all-cotton6-20.json`：`?gf3044Wasm=1` 场次完整采样。
- `default-cotton6-20-lap1.png`、`wasm-all-cotton6-20-lap1.png`：
  过终点门后的 HUD `2/3` 与最佳单圈。
- `default-cotton6-20-bridge.png`、`wasm-all-cotton6-20-bridge.png`：桥面实拍。
- `wasm-gauge-probe.json`、`wasm-gauge-probe.png`：三核装载/执行补充探针。
- `logs/run-i02-r2.log`、`logs/gauge-probe.log`、`logs/tsc.log`：运行日志。
- `tools/run-i02.mjs`、`tools/gauge-probe.mjs`：原始测试驱动副本。
