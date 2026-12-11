# GF3044 Nemo/Moonhill 起跑带独立验收

日期：2026-12-11
级别：分支级定向验收（非合并候选验收；未跑全量 Playwright）

## 结论

- 起跑带修复：**PASS**。两张图的原索引范围、全宽采样、前后接缝、下层/墙面
  对照和普通练习房 F5 均通过。
- 整图完赛：**FAIL**。`nemo_I03`、`moonhill_I02` 均 `0/3`，后段仍有自动复位；
  起跑带通过不能当作整图通过。

## 输入

| 项目 | 值 |
| --- | --- |
| 候选 | `origin/fix/gf3044-nemo-moonhill-start-surfaces@4593386e3eaac715d5be7d84a5f39e5fac1f8fbf` |
| 父版 | `10963ec4a2b9b077c21e2dad5e76d40e20841c1b` |
| 独立检出/dist | `/Volumes/SNDK/private-tmp/gf3044-nemo-moonhill-start-surfaces`（`dist` 18,814 文件） |
| 普通入口 | `http://127.0.0.1:54951/?gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1` |
| 司机 | `test/course-autopilot-driver@a364ac4a12b1178db3bd699a02cfbf7b189dc1ca`，3.3.0 |
| 脚本 SHA-256 | `a4021ac71caadfc9f26a411491cf4f199bb9c9ddb0f4aa29798bd07e6362e57f` |
| 车辆/档位 | `cotton1` / `cn-s7`，普通练习房 F5，未注入位置、速度或圈数 |

相对父版，发布 `dist` 只有两份 glTF 不同，服务端实际内容与记录哈希一致：

| 文件 | SHA-256 |
| --- | --- |
| `assets/tracks/nemo_I03/track.gltf` | `d293344f7f78328e6165439bbeab05b3826044579e174463092c090341d34d06` |
| `assets/tracks/moonhill_I02/track.gltf` | `67522c9dcc1cb33135e0686b6176284c03b3a243f3764c0ffd7490be8186510b` |

## 起跑面核验

| 赛道 | 网格与索引 | 起跑支撑 |
| --- | --- | --- |
| `nemo_I03` | mesh 122 `bk_start_line`，18 索引（6 三角），`roadRanges [[0,18]]`；原包 `#1885`，y `254.00005–254.00006` | F5 第 1 帧 `(684.38,254.000,-182.50)`，`grounded=true`、`supportY=254.000` |
| `moonhill_I02` | mesh 124 `ct_start_02`，18 索引（6 三角），`roadRanges [[0,18]]`；原包 `#1146`，y `47.90667–47.90713` | F5 第 1 帧 `(427.50,47.907,-382.98)`，`grounded=true`、`supportY=47.907` |

父版同网格有相同 18 索引但没有 `roadRanges`；去掉该标记后起跑带中点
`groundHeight` 为 `null`。候选在 21×21 全宽采样上返回起跑面高度，前后
14 个接缝点与既有甲板高度一致；下层正向/反向查询和既有墙面响应与去标记版
逐项相等，邻近外观面仍不产生墙响应。

独立执行：

```text
npx playwright test tests/gf3044-start-surfaces.spec.ts --workers=1 --reporter=line
  2 passed
npx playwright test tests/gf3044-collision.spec.ts --workers=1 --reporter=line
  36 passed
```

即 38/38 定向项通过。普通 F5 的起跑段：

- `moonhill_I02`：t=0.017 s、`s=0` 起持续 `y=47.907` 接地；全跑轨迹从
  `s=15.1` 到 `s=46.8`（z 约 `-396.9 → -426.2`）仍为 `47.907`，已跨越
  起跑带的 z≈`-398..-426`；0 复位、0 碰撞。
- `nemo_I03`：另取同一查询/司机 8 s 起步样本，第 1 帧 `y=254.000` 接地；
  `s=0.40` 至 `s=14.66`（x `683.98 → 669.72`）全程 `y=254.000`，已跨越
  起跑带的 x≈`670..684`；t=2.25 s `s=46.73`，0 复位、0 碰撞。8 s 截断在
  `s=159.47`，只用于起跑段，不当作比赛结果。

## 整图结果（后段阻断另列）

| 场次 | 结果 | 圈数/用时 | 首次自动复位 | 复位/碰撞 |
| --- | --- | --- | --- | --- |
| `moonhill_I02` | `reset-loop` | 0/3，58.30 s | t=44.565 s，`s1325.11 (219.13,31.492,-395.07)` → `s1255.30 (219.67,37.816,-466.70)` | 5 / 0 |
| `nemo_I03` 长跑 1 | `reset-loop` | 0/3，148.06 s | t=35.715 s，`s936.16 (437.10,161.803,-442.43)` → `s837.64 (440,187.897,-536.36)` | 10 / 6 |
| `nemo_I03` 长跑 2 | `needs-review`（120 s 截断） | 0/3，120.00 s | t=35.882 s，`s931.17 (444.08,162.871,-447.30)` → `s837.64` | 6 / 5 |
| `nemo_I03` 45 s 短跑 | `needs-review`（45 s 截断） | 0/3，45.00 s | 无；到 `s1134.83` | 0 / 0 |

`moonhill_I02` 五次数值集中在 `s≈1317–1325`、44.6–58.3 s，和开发首测的
`s=1325.08` 一致；本场不能过首圈。

Nemo 的 `s≈931` 早段阻点是间歇的：两次长跑都在约 35.7–35.9 s 从
`y≈162–163` 自动复位，45 s 短跑却在 `s=925.16`（t=35.449 s）落到
`y=175.581` 后继续，s=935.7 时 `y=172.99` 仍接地，最后到 `s=1134.83`
零复位。短跑该段之前有 s≈908–920 的腾空样本（y 194→181，0 碰撞）。
因此起跑不是问题，`s≈925–936` 的窄支撑/落线敏感性需要开发另查。

两次 Nemo 长跑随后都在 `s≈1937–1968` 反复复位（首次 101.7–103.7 s），
与开发首测的 `s=1948.29` 相符；这是另一处后段阻点。

## 对照边界

- 开发首测父版 F5 的起跑复位为 Nemo `s=4.04`、Moonhill `s=42.44`；
  本报告没有独立重跑父版 F5，父版起跑结论只引用该记录。
- 本报告独立完成的是候选 F5、同一几何去标记的模块级对照、38 项定向测试。
- 未验证：三圈/终点门、其他车型、Nemo `s≈931` 与 `s≈1948`、Moonhill
  `s≈1325` 的具体机制和修复归属。不能把本分支当作整图放行。

## 证据

根目录：`/Volumes/SNDK/private-tmp/gf3044-nemo-moonhill-start-evidence/`

- `independent-4593386e-20261211/`：两图长跑 `summary.json`、逐图 JSON、
  reset-loop 截图、`playwright-start-surfaces.log`、`playwright-collision.log`。
- `independent-4593386e-start-nemo-20261211/`：Nemo 8 s 起步样本与截图。
- `independent-4593386e-nemo-repeat-20261211/`：Nemo 120 s 重复场。
- `independent-4593386e-nemo-blocker-20261211/`：Nemo 45 s 通过 `s≈931`
  的短跑样本。
- `release.json`：开发首测、父/候选 dist 指纹和端口记录；
  `nemo_I03-source.json`、`moonhill_I02-source.json`：原包节点与索引证据。

| 文件 | SHA-256 |
| --- | --- |
| `independent-4593386e-20261211/nemo_I03.json` | `4709c26bbe5a0490f6e91ade24980583874d3355fa2453fbbbdb40df54514ce3` |
| `independent-4593386e-20261211/moonhill_I02.json` | `309526078cb8f199da3f158b50d0c49dd7554f9dfa1a4990d20f974f9f16a25e` |
| `independent-4593386e-20261211/summary.json` | `83abcc40e9a48f217a52f80e2f2d5d4221c041412fb02395c5cf905a82f17ff3` |
| `independent-4593386e-start-nemo-20261211/nemo_I03.json` | `2eecf3866f02123ec1ccf2e373685a36a345a77ee89c1e5c7a9e467a1bf2b1e1` |
| `independent-4593386e-start-nemo-20261211/nemo_I03-44.png` | `9a7b34d7cfcee299ac30786e0f3dd73aa987962d54259c65f8ba624c940ac0ec` |
| `independent-4593386e-nemo-repeat-20261211/nemo_I03.json` | `feec2276f78fc85171589244d31e0669c1b5235c84481b9076dc54106122354c` |
| `independent-4593386e-nemo-blocker-20261211/nemo_I03.json` | `90a016961e63903f9f0a8e067a6b649d9bcf3999c7447b2227012a0fb2f6f461` |
