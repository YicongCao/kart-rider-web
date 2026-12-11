# GF3044 落地相机分支级基线

## 范围与方法

2026-12-12 对 `c976522bc51ba8dcdec52076072f0a0f5021425f` 做独立构建，随后在 `f05f7467c95b23ce1100feb17c3ce151d31f5963` 补测。两者只相差 `WASM-CORE-PORT.md` 和 `docs/gf3044-drive-camera-compute.md`，产品代码相同。两次独立构建的 `dist/index.html` SHA-256 均为 `1c0198ac80b0e6dcc49b4cdd4841efc6bf4205dbefee411aad3f6af9a3bb20d6`；入口 `index-BCqzFINj.js` SHA-256 均为 `e09372519da59e043b469c08084128f11241f4c24c397de5512c1dec4ffbbd31`，其他入口 JS 哈希亦一致。

普通练习房选 `village` 或 `desert`（沙漠旋转工地）与 `cotton6R`（棉花糖 SR-R），按 F5 发车。闭环驾驶器根据路线位置通过 Playwright 向浏览器发送键盘事件，行驶至末段漂移飞坡；未使用人工实体键盘。运行时包装物理子步和相机采样，可能影响时序。沙漠设置首圈上限；首次沙漠 B 在起跑后 0.1333 s 被采集器错误地按 `lap >= 1` 截停，截图证实仍在起点。这是采集器失败，不是赛道失败，计入两次尝试上限；修正圈数保护后的第二次到达末坡。

配置定义：

- **A**：默认，无 URL 参数，TS 姿态与 TS Chase。
- **B**：`?gf3044Wasm=1&gf3044WasmPhysics=1&gf3044WasmFrameClock=1&gf3044WasmAttitudeWriter=1`，WASM 姿态 writer 与 TS Chase。
- **C**：B 再加 `&gf3044WasmDriveCamera=1`，WASM 姿态 writer 与 Drive 相机。
- **D**：B 再加 `&gf3044WasmCamera=1`，WASM 姿态 writer 与 WASM Chase。

早期仅开 `gf3044WasmFrameClock=1&gf3044WasmAttitudeWriter=1` 的 B/C 属附加对照，不作为下表的完整旗标基线，原始数据保留在证据目录。

采样时刻从物理子步的首触地开始；表中落地时刻为比赛模拟时间。相机 yaw 与行进速度方向之差归一化至 ±180°，相机 roll 为相对水平横滚。首个离散合格窗要求连续采样帧 `|相机 yaw − 行进方向 yaw| ≤ 5°` 且 `|相机 roll| ≤ 2°`，帧间不超过 80 ms，持续至少 200 ms。此口径不能证明帧间严格连续满足；找到首窗也不表示之后始终收敛。

## A/B/C/D 采样结果

roll 范围是落地后 0–2 s 的采样值，单位度；碰撞为窗口内增量 / 最后一次采样的全程累计数。复位数是采样器安装后的 `resetVehicle` 调用次数。页面错误包括采集到的 console error、pageerror 和 HTTP 4xx/5xx。

| 图 / 配置 / run | 落地时间 s | 车身 roll° | 相机 roll° | 首个离散合格窗 ms | 碰撞（窗口 / 累计） | 复位 / 页面错误 |
|---|---:|---|---|---|---|---|
| village A / `A-1` | 105.7920 | −13.216～+20.012 | −1.763～0 | +2.0～202.0 | 2 / 5 | 0 / 0 |
| village B / `B-full-1` | 105.7411 | −3.345～+3.494 | −0.055～+0.012 | +188.0～388.0 | 0 / 2 | 0 / 0 |
| village C / `C-full-1` | 105.7852 | −2.595～+1.127 | +0.019～+2.493 | +243.9～460.5 | 0 / 2 | 0 / 0 |
| village C / `village-C-supp-1` | 105.7458 | −3.368～+5.174 | −2.272～+3.001 | +1349.9～1549.9 | 0 / 2 | 0 / 0 |
| village D / `D-full-supp-1` | 105.7411 | −7.308～+3.115 | −0.591～+6.560 | +204.7～404.7 | 0 / 2 | 0 / 0 |
| desert B / `desert-B-supp-2` | 125.8570 | −3.627～+6.637 | −1.417～0 | +4.7～221.3 | 0 / 2 | 0 / 0 |
| desert C / `desert-C-supp-1` | 125.6697 | −3.644～+6.699 | −6.485～+3.206 | +991.9～1191.9 | 0 / 2 | 0 / 0 |

以上 village D、desert B、village C 补测、desert C 在 0–2 s 的相机采样最大间隔分别为 100.1、49.9、83.2、66.7 ms；合格窗内部按上述 80 ms 上限判断。village D 首窗后相机 roll 再次超过 2°；沙漠 B 首窗后相机 yaw 也再次超过 5°。

## WASM 与相机 owner

`applied / rejected` 的姿态数字是物理子步，Drive 数字是相机帧。Chase 路径帧数从采样器安装后统计；owner 数字是所捕获的全部相机帧，不只限于落地后两秒。实例化是所有 WebAssembly API 调用的总次数，不可逐模块归因。帧时钟和部分模块以 data URL 内嵌，不一定有独立 `.wasm` HTTP 请求。

| run | 姿态 writer applied / rejected | Drive applied / rejected | Chase 路径帧数 | 采集到的相机 owner | WASM 实例化调用 |
|---|---:|---:|---:|---|---:|
| `A-1` | — | — | 未记录 | `chase-ts` 572 帧 | 0 |
| `B-full-1` | 60428 / 0 | — | TS 6645 | `chase-ts` 573 帧 | 5 |
| `C-full-1` | 60387 / 0 | 6643 / 0 | TS 6637 | `drive-wasm` 563 帧 | 6 |
| `village-C-supp-1` | 60421 / 0 | 6649 / 0 | TS 6643 | `drive-wasm` 572 帧 | 6 |
| `D-full-supp-1` | 60453 / 0 | — | WASM 6645 | `chase-wasm` 573 帧 | 6 |
| `desert-B-supp-2` | 71370 / 0 | — | TS 7851 | `chase-ts` 605 帧 | 5 |
| `desert-C-supp-1` | 71273 / 0 | 7846 / 0 | TS 7840 | `drive-wasm` 605 帧 | 6 |

完整旗标运行中的帧时钟均报告已就绪且激活。纵向物理核存在 `unsupported` 兼容回退：上述完整旗标各 run 按表顺序为 98、100、100、98、708、736 次；不应将其描述成纵向 WASM 全程接管。具体请求、执行、回退、HTTP 请求和帧时钟计数见原始 JSON 与汇总。

## 沙漠 B/C 落地时间配对

将 `desert-C-supp-1` 的 117 个相机帧按落地后时间匹配 `desert-B-supp-2` 最近帧。最大帧时间错位 4.1 ms；对应物理子步的位置差最大 0.464 m、平均约 0.238 m，车身 roll 差最大 0.181°、平均约 0.055°。

| 首个配对帧 | body roll° | 相机 yaw 相对 travel° | 相机 roll° |
|---|---:|---:|---:|
| B（+4.7 ms） | +6.637 | +0.441 | −0.028 |
| C（+8.6 ms） | +6.699 | +45.639 | −5.956 |

两次并非相同输入重放；在所观察到的接近车身姿态下，相机输出有明显差异，支持继续检查 Drive 的输入与状态，但不能凭此区分具体锚点、姿态映射或滤波环节。完整配对 CSV 保留每帧的相机 roll 减车身 roll；两者坐标符号未经统一。

## 对照 native run10

从 run10 的落地后 0–2 s 取 65 个原生采样点，各配置按时间选最近 Web 相机帧。以下为平均绝对差（度），yaw 为相对行进方向；FOV 为换算到 4:3 的垂直 FOV。

| 配置 | yaw | pitch | roll | 垂直 FOV |
|---|---:|---:|---:|---:|
| village B，TS Chase | 2.933 | 6.704 | 1.271 | 2.736 |
| village D，WASM Chase | 6.109 | 1.853 | 4.445 | 0.000 |

在这次对齐采样中，D 的 pitch 和 FOV 更近，yaw 和 roll 更差。**轨迹、输入和车辆状态不同，不能据此作整体因果判断**，也不能声称同输入时必有相同结果。

## 结论与未验证项

- B 在 village 首次出现 +188.0～388.0 ms 合格采样窗，在 desert 出现 +4.7～221.3 ms 合格采样窗。沙漠复现了首窗，但未证明后续持续收敛。
- desert C 落地附近相机相对行进方向 yaw 为 +45.639°，首窗为 +991.9～1191.9 ms；Drive 输入与状态待进一步取证。
- village D 对 native run10 的 FOV 更近而 yaw/roll 更差，比较受不同轨迹限制。
- **UNVERIFIED**：帧间严格连续收敛、人工实体键盘、同输入同轨迹的 B/C/D 原生对照、完整比赛和全量 Playwright。开发部的 run10 离线 oracle 回执未在此独立复验。

## 证据

证据根目录：`/Volumes/SNDK/private-tmp/qa-landing-camera-baseline-20261212/`。`REPORT.md` 和 `SUPPLEMENT.md` 为两轮回执；`runs/<run>/telemetry.json`、`landing-0-2s.csv` 和截图保留各次原始数据；`desert-BC-paired.csv` 保存沙漠时间配对，`supp-native-comparison.csv` 保存 native run10 对照。`dist-sha256.txt`、`supp-dist-sha256.txt`、`evidence-sha256.txt` 和构建日志记录哈希与构建结果。以上路径为本机临时证据位置，并非仓库内可移植资产。
