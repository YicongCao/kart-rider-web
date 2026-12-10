# village_I01/I02 GF3044 9a1f3002 与 d12baa8a 独立实驾

日期：2026-12-11
级别：分支级独立专项验收（非合并候选验收；未跑全量 Playwright）

## 输入与边界

- 普通练习房选图、选棉花糖 C1、F5 发车；未用位置/速度/圈数注入，未改产品源码。
- `village_I01` 城镇 钟楼、`village_I02` 城镇 手指。
- 司机 `test/course-autopilot-driver@a364ac4a12b1178db3bd699a02cfbf7b189dc1ca`，
  版本 `3.3.0`，脚本 SHA-256
  `a4021ac71caadfc9f26a411491cf4f199bb9c9ddb0f4aa29798bd07e6362e57f`。
- 车辆 `cotton1`，档位 `cn-s7`，目标巡航 `44 m/s`；`planarSpeed` 统一表示世界平面速度。

| 产品 | 分支/提交 | 服务与开关 | dist 指纹 |
| --- | --- | --- | --- |
| 9a1f | `integration/gf3044-wall-physics@9a1f30020c99077c765a30efbf30b153e1b5d925` | `127.0.0.1:54916`，`gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1` | `index.html` `0d706f2b…98c6d`；`index-CsmcK_SF.js` `8fe30646…d3d8`；`gf3044-collision-DaQmZQjC.wasm` `8279597d…3083` |
| d12 | `integration/gf3044-wall-physics@d12baa8a0dc5ea5af5ebbfca6134e50b44327fb4` | `127.0.0.1:54919`，同一组全开开关 | `index.html` `9b110fd8…b660`；`index-C7qT5vvr.js` `8be451c4…92ee`；同一 collision WASM |

## 结果

| 场次 | 产品 | 结果 | 圈数/用时 | 碰撞/复位 | 结束状态 |
| --- | --- | --- | --- | --- | --- |
| `village_I02` | 9a1f | PASS | 3/3，214.558 s；圈门 72.414 / 143.511 / 214.558 s | 0 / 0 | 成绩显示，自动回房 |
| `village_I01` r2 | 9a1f | FAIL | 2/3，291.588 s | 14 / 0 | `no-progress`，终态 `s=1538.36 (287.06,13.293,-539.46)` |
| `village_I01` frozen | 9a1f | FAIL | 1/3，174.676 s | 6 / 0 | `no-progress`，终态 `s=1538.22 (280.42,13.293,-539.54)` |
| `village_I01` 独立场 1 | d12 | PASS | 3/3，198.992 s；圈门 68.614 / 134.045 / 198.992 s | 0 / 0 | 成绩显示，自动回房 |
| `village_I01` 独立场 2 | d12 | FAIL | 0/3，63.148 s | 13 / 0 | `no-progress`，3 次 recovery 后仍在 `s=1542.85 (285.95,14.177,-534.98)` |

9a1f 的两场 I01 都停在 `cement02_01` 真墙前（`s≈1538.2–1538.4`），
不是下坠或复位循环。I02 的桥面正常入口仍由既有 COL-014 八三角修复支撑，
本场三次过桥均未出现跌落、碰撞或复位。

## 同点对照：成功第二圈与失败首圈

取 d12 PASS 场的第二圈与 d12 FAIL 场的首圈，均在同一跳台：

| 字段 | 成功第二圈 | 失败首圈 |
| --- | ---: | ---: |
| 起跳 `s` | 1493.7 | 1493.2 |
| 起跳世界 `x/z` | 284.86 / -565.09 | 284.49 / -565.49 |
| 起跳间距 | 0.545 m | — |
| 起跳 `verticalSpeed` | 10.202 m/s | 10.317 m/s |
| 起跳 `planarSpeed` | 49.67 m/s | 34.32 m/s |
| 落点 `s` / `y` | 1546.6 / 26.268 | 1542.06 / 14.177 |

失败场在 `t=47.182 s` 空中已有首次碰撞计数，`t=47.232 s` 落地。
两场起跳位置和竖向速度很接近，差异主要在平面速度与落地层；本报告不据此
推断速度阈值，也不把开发部 ring 的面 ID 当作本场实际命中面。

d12 PASS 场三次起跳的 `planarSpeed` 为 53.64 / 49.67 / 53.29 m/s，
落点分别为 `s=1553.88 y=26.913`、`s=1546.6 y=26.268`、
`s=1554.76 y=26.913`，均零碰撞。

## P3563 原版上层路线对照

主协调补充的 P3563 参考场只按 `↑` 11.001 s；短片
`/Volumes/SNDK/private-tmp/gf3044-bell-ref-20261211/clips/04-ramp-through-clocktower.mp4`
SHA-256 `58900c66b1198b4e7340c7ceb1234ce1825e65e554f06ea52a5330291dcde174`。
原生 trace SHA-256
`2628bb40a9d61927c262fc13c4c84c1d76d8c126a7b030837baa2d8856fa419a`。

- `seq3386` 离坡：世界平面速度 `52.715 m/s`，竖向 `+15.615 m/s`。
- `seq3401 → 3402`：竖向 `-29.730 → +1.781 m/s`；后者的 Web 代理坐标为
  `(284.579, 26.641, -522.607)`。
- d12 成功场第 3 圈：`planarSpeed=53.29`、`verticalSpeed=+15.841`，
  落点相对该原生代理水平距 `0.90 m`、高 `0.27 m`。
- d12 失败场：`planarSpeed=34.32`、`verticalSpeed=+10.317`，
  落点相对同一代理水平距 `13.18 m`、低 `12.46 m`。

车型、构建、采样时刻和输入均不同；本对照只说明上层成功线与原生代理落点
接近、低线早落明显远离，不据此推断速度门槛，也不把它当作原生四轮首触结论。
原始对照和逐圈哈希见
`/Volumes/SNDK/private-tmp/gf3044-bell-ref-20261211/pass2-web-d12-lap-comparison.json`
SHA-256 `ed4bf539da7efffc05484db0e5dd0f04317eaffb6176e550702961035285347d`。

## 木板、桥下与 2 ms 观测

- 木屋木板：d12 首圈 `s=1071.9–1096.0` 底盘与四轮支撑均在 `y=18.226`，
  接地、零碰撞；对应上层木平台 `windmill_inner_set`。这确认了木板支撑，
  不把 9a1f 第三圈在 `s≈1061.7–1082.8` 的 `supportY=17.124 / deckY≈18.226`
  直接判为木板失败；那是线路已偏离后的下层路面与上层平台差。
- 桥下：9a1f frozen I01 在 `s=1193.9–1218.6` 以 `supportY=17.124`
  从 `deckY≈18.19–19.15` 的下层通过，碰撞计数保持 2，未新增。
  d12 同段走上层 `y≈19.0–19.17`，因此 d12 的桥下通过仍未覆盖；不能用
  d12 上层样本替桥下验收。
- 2 ms 外部观测：开发部 `ring-on/village_I01-44-wall-ring.json` 的
  `firstWasmWrite` 为第 25827 步、`t=47.3248 s`、`s=1543.716`，
  `bighouse_set` mesh 63 / primitive 0 / first 534，
  法线 XZ `(-0.000281067, -0.999999961)`，世界速度
  `(0.200840,-46.512731,31.789825) → (0.186716,-46.512731,-18.460629)`，
  该子步无按键；`ring-off` 的首次速度回写为 `t=47.0269 s` 的
  `cement02_01` mesh 54 / first 3。以上是开发部观测，不是本报告独立整场。
- 本报告自行用 `wall-ring.mjs` 跑了三次 85 s 短程（`qa21e-ring-on`、
  `qa21e-ring-on-2`、`qa21e-ring-low`）：均 1/3 timeout、0 碰撞，
  `firstWasmWrite=null`、`wallCalls=0`、`wasmWriteCount=0`，窗口
  `truncated=0`。其中 `--jump-cruise=34` 仍以 `planarSpeed=46.5` 起跳，
  没有强制出低线。独立 FAIL 整场只有 200 ms 采样，未采到本场 2 ms 面/写回，
  因此不在本报告中把外部 ring 的面 ID 归给该场。

## 结论

- `village_I02` 在 9a1f3002 全开下通过三圈、成绩和回房，可作为该图本分支级
  范围的通过项。
- `village_I01` 在 9a1f3002 下仍未完赛；两场都停在 `cement02_01` 真墙，
  不能放行。
- d12 出现一次独立 3/3，但同版本另一场 0/3，开发部另有两场 2/3 和 ring
  两场 0/3；当前只能证明“存在干净线”，不能证明跨场稳定，仍不放行。
- **9a1f I01未完赛；d12已有一次3/3，跨场稳定性未通过。**

## 未验证

- 9a1f I01 的三圈完赛与终点门未取得；d12 的低速早落同场 2 ms 写回未取到。
- d12 桥下真实接触、反向路线、其他车型、极右边缘未覆盖。
- 全量 Playwright、合并候选审计、Windows 实机/帧性能未包含在本分支级报告。

## 证据索引

| 证据 | 路径 | SHA-256 |
| --- | --- | --- |
| 9a1f I02 冻结场 | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/frozen-i02-9a1f3002-20261211/village_I02.json` | `47e56dc7dcedd2eebc1c512314a4c2cf3b035cfc19e3d36a84570c42eea5e171` |
| 9a1f I01 冻结场 | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/frozen-i01-9a1f3002-20261211/village_I01.json` | `0f196a65f62812a054b82cf50b86a77310a0993a83a97ca69dc2c61fe8d032f0` |
| 9a1f I01 r2 | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/independent-full-r2/village_I01.json` | `eac17301ed7aaee7c6daa12b7d24b0e3a173ff5333fa2ab6251ee260f5111079` |
| d12 I01 PASS | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/independent-d12baa8a-i01-20261211/village_I01.json` | `bdecd7377ecb569916c587506032705e7098828af1c216b6e1b5a92171314d28` |
| d12 I01 FAIL | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/independent-d12baa8a-i01-r2-20261211/village_I01.json` | `24afe16b24e16462fd26b3a4c8a0655ebb7b5f538203ff6262700501add2c5a4` |
| d12 短程 ring 1 | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-lap2/qa21e-ring-on/village_I01-44-wall-ring.json` | `34824dc4bea7785ead8d6ce386b44a773ce17ba694a1b04b36c33c20aa487d3c` |
| d12 短程 ring 2 | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-lap2/qa21e-ring-on-2/village_I01-44-wall-ring.json` | `0d6de0b2f41350fed0f6be5a9c2fc46d052d7f53ef87027a1dbbf0aceb3bba04` |
| d12 低线 ring | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-lap2/qa21e-ring-low/village_I01-44-wall-ring.json` | `41080af5890b2ad5a434012aee99cc26842b402dcfdcf1a0e221e8d98cba3306` |
| 开发部 ring-on | `/Volumes/SNDK/private-tmp/gf3044-wall-physics-lap2/ring-on/village_I01-44-wall-ring.json` | `d946632900d9ca6fab2edf822a4236dc42958657e0dbc1c145773dbcc5086390` |

## 复跑

```sh
# 9a1f I02 冻结
node scripts/audit-course-finish.mjs \
  '--url=http://127.0.0.1:54916/?gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1' \
  --ids=village_I02 --jobs=1 --attempts=1 --seconds=300 --stall=20 \
  --revision=9a1f30020c99077c765a30efbf30b153e1b5d925 \
  --out=/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/frozen-i02-9a1f3002-20261211

# d12 I01 独立整场
node scripts/audit-course-finish.mjs \
  '--url=http://127.0.0.1:54919/?gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1' \
  --ids=village_I01 --jobs=1 --attempts=1 --seconds=230 --stall=16 \
  --revision=d12baa8a0dc5ea5af5ebbfca6134e50b44327fb4 \
  --out=/Volumes/SNDK/private-tmp/gf3044-wall-physics-evidence/independent-d12baa8a-i01-20261211

# d12 85 s 外挂 ring
node /Volumes/SNDK/private-tmp/gf3044-wall-physics-lap2/wall-ring.mjs \
  '--url=http://127.0.0.1:54919/?gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1' \
  --ids=village_I01 --jobs=1 --attempts=1 --seconds=85 \
  --revision=d12baa8a0dc5ea5af5ebbfca6134e50b44327fb4 \
  --out=/Volumes/SNDK/private-tmp/gf3044-wall-physics-lap2/qa21e-ring-on
```
