# GF3044 跨主题 186 图物理巡检

日期：2026-12-11
级别：分支级定向巡检（非合并候选验收；未跑全量 Playwright、tsc、build）

## 结论

冻结产品 `9a1f30020c99077c765a30efbf30b153e1b5d925` 的 186 图目录：

| 结果 | 数量 |
| --- | ---: |
| 干净完赛 | 35 |
| 带观察完赛 | 7 |
| 未完赛 | 112 |
| 外组去重/未跑 | 32 |

本队列 `138/138` 完成；首轮复用 16 张，实际覆盖 154 张，32 张未跑。
干净完赛全部为 0 碰撞、0 复位，`finishDisplayed=true`、`returnedToRoom=true`。
圈数只取产品正向过终点事件；`route-wrap`、仅路线进度和绕圈均不计完赛。

## 输入

- 产品：`9a1f30020c99077c765a30efbf30b153e1b5d925`
- 司机：`a364ac4a12b1178db3bd699a02cfbf7b189dc1ca`（3.3.0），脚本 SHA-256
  `a4021ac71caadfc9f26a411491cf4f199bb9c9ddb0f4aa29798bd07e6362e57f`
- dist：`/Volumes/SNDK/private-tmp/gf3044-cross-theme-r2-9a1f3002-20261211/continuation/dist`，
  manifest `d4c743e6679d22a1b3c9c51e0e7efaf37c3766fdb5dc96ae0d76da905fccbcfa`
- URL：`http://127.0.0.1:55916/?gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1`
- 车辆/档位：`cotton1` / `cn-s7`；800×600；单图上限 600 s，失速 16 s，
  45 s 内 5 次复位判循环。
- `54381` 服务 PID `31874` 全程存活、HTTP 200；`55916` 队列完成后正常退出。
  未占 `5173/54916/54919`，未使用 Windows，未改产品代码。

## 逐图清单

- 工作区 `FINAL-LEDGER.tsv`：186 行逐图结果、圈数、碰撞/复位、首复位位置、
  预故障偏线/航向、归因桶和证据路径。SHA-256
  `2bad0c347f0641f1d1f718a57345850bd9c18874a4bd4f2a0ad4faa7c160e264`。
- 原始完整台账/报告（工作区）：
  `/Volumes/SNDK/private-tmp/gf3044-cross-theme-r2-9a1f3002-20261211/continuation/FINAL-LEDGER.json`
  SHA-256 `5a01bd7e65806eda7796d6f1ad2c020ff6dcdc74e19a7789eb17ad130ad25fc6`；
  `FINAL-REPORT.md` SHA-256
  `663685baf657d64c2b2c22c41474812798d66eddea1f09989795137a66a0b261`。

干净完赛 35：`brodi_I02`、`brodi_R02`、`castle_R02`、`desert_I03`、`desert_I04`、
`desert_I09`、`desert_R02`、`desert_R04`、`factory_I04`、`factory_I08`、`forest`、
`forest_I03`、`forest_I04`、`forest_I05`、`gold_I01`、`gold_I03`、`gold_I04`、
`ice_I03`、`ice_I07`、`mine_S03`、`northeu_I02`、`tomb_I01`、`tomb_I03`、
`tomb_I06`、`tomb_R01`、`village`、`village_I04`、`village_R08`、`village_R09`、
`wkc_R01`、`wkc_R03`、`wkc_R04`、`wkc_R06`、`wkc_R07`、`wkc_R09`。

带观察完赛 7：

| 地图 | 圈数/用时 | 撞/复位 | 观察 |
| --- | --- | --- | --- |
| `china_I05` | 2/2，187.409 s | 0/0 | 12 段高度差，最大 72.533 m；原包下层可证捷径，产品计圈不等于合法路线 |
| `china_R04` | 2/2，493.897 s | 2/2 | route-layer-gap 起点 s=3834.25，最大 3.343 m |
| `factory_I06` | 3/3，199.792 s | 0/2 | route-layer-gap 起点 s=1589.9，最大 1.909 m |
| `factory_R01` | 1/1，274.539 s | 4/2 | route-layer-gap 起点 s=340.36，最大 11.883 m |
| `northeu_I03` | 3/3，158.577 s | 0/0 | route-layer-gap 起点 s=1248.27，最大 1.268 m |
| `steam_R01` | 2/2，311.554 s | 0/1 | 4 段路线/支撑层差，首段 10.583 m，最大 16.083 m |
| `world_R04` | 3/3，312.671 s | 3/0 | — |

未完赛 112 的逐图行和首复位点见 `FINAL-LEDGER.tsv`；按运行时归因桶：
`on-road-reset` 54、`edge-unknown` 20、`collision-only` 15、`support-gap` 6、
`on-road-reset-start` 5、`heading-loss` 4、`support-gap-start` 3、`unknown` 2、
`road-departure` 2、`driver-edge` 1。桶是轨迹候选，不是原包定论。

## 已证缺陷/候选

- `world_I03`：首帧 s=0 无支撑；mesh154/18、155/21 为 y=49.9993 作者起点面，
  原节点 2232/2234 带空 `<road/>`，冻结 glTF 无 `roadRanges`。
- `moonhill_I05`：首失地 s=0.68；mesh54/15，原节点 1667，材质 `ct_start_02`，
  y=38.058，带空 `<road/>`，冻结 glTF 无道路范围。
- `northeu_I04`：s=2.73 轮下支撑切至 y=331.029；上层 mesh57/0 原节点 880
  `noi04_start` 带空 `<road/>`；下层 `Box02` 符合材质名回退。
- `china_I05`：s=877.27 同点三面；`Line02/cn_road72_t` 无 `<road/>` 且无
  `roadRanges`，被 `TrackCollision` 材质回退当 ground；产品 2/2 但合法路线 FAIL。
- 同路段重复复位候选：`china_C01/R01` 均 s≈1700、`china_I02/I08` 均 s≈572、
  `village_C01/R10` 均 s≈1987；其余起点带 `s<15` 候选需按 `world_I03` 方法核原包。

`nemo_I03`/`moonhill_I02` 本次未重跑；起跑带结论见
`docs/playtests/gf3044-start-surfaces/README.md`（最终 `a7549a5`，起跑带 PASS、
整图仍 0/3）。本报告生成时引用的 `3c4ec10` 是同结论的早期文档版本。

## 驾驶器疑点

17 图首故障前存在明显离线、航向丢失或低速撞停，不能直接算物理缺陷：
`fairy_I03`（偏线 -12.01 m）、`mine_I04`（-12.09 m）、`mechanic_R01`
（32.02 m）、`beach_I03`（9.26 m，航向 0.423）、`nymph_I02`（6.97 m，
航向 -0.148）、`mine_I02`（航向 0.143）、`pirate_I05`（-0.501）、
`china_I10`（6.35 m）、`china_R02`（10 撞）、`sword_I01`（首撞偏线 -8.59 m）、
`village_I05`（42 撞）、`forest_I01`（11 撞）、`northeu_R02`（2 撞）、
`village_R06`（7 撞）、`village_R14`（偏线 -9.35 m）、`desert_I07`（-8.41 m）、
`tomb_R02`（-6.54 m）。

## 未验证

- 32 张外组去重图未重跑；`jurassic_I01`、`fairy_I04`、`forest_I07`、
  `village_I06` 属在跑路面数据批次，禁止与本次结果混算。
- GF3044 原生中间圈门逐门 trace、P3-A 实机相机、同司机跨产品对照（仅首轮
  4 张代表图）和多数重复路段的原包合法层仍未验。
- 本目录不宣称合并候选通过；全量 Playwright/tsc/build 未跑。

## 复跑

单图与整队列命令见工作区
`/Volumes/SNDK/private-tmp/gf3044-cross-theme-r2-9a1f3002-20261211/continuation/FINAL-REPORT.md`
的“复跑命令”段；整队列从断点恢复用该目录 `run.mjs`。

## 模型恢复

本次续跑在 `tencent-cloud/deepseek/deepseek-flash` 上完成（thinking `max`），
无 401/429/5xx；前序 `tencent-cloud-jiuye` 因 API key disabled 停用。原
ChatGPT 会话受订阅共享额度限制，主协调 `2d4bba2e` 的回执仍在 Paseo 队列中。
