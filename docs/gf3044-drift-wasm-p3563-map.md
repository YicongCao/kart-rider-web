# P3563 漂移状态字段 → GF3044 偏移映射（PHYS-B04）

状态：**部分完成**。已确认的字段已接入 `gf3044-wasm-kernel.ts`；`+0x80c/+0x818`
等字段仍为未定，统一开关默认保持 off。最后更新：2026-12-10。

## 1. 证据与采集口径

- 实机：P3563 `KartRider.exe`，pid 23252，内核 RVA `0xB53F80`（签名
  `55 8b ec 81 ec 44 02 00 00` 匹配），入口 `0xB48960`。
- 直线 trace：`C:\Users\iDiot\gf3044-p3\straight.jsonl`，37,561,738 字节，
  23,716 条 `p3563` 子步记录；速度 0 → 55.759464 m/s，`surface=0` 全程，
  `drift_input/trigger_window/linger/trigger_timer` 全程 0。
- 城镇直线 trace：`straight_town.jsonl`，19,887 条记录，速度 0 → 56.213303
  m/s，`surface=0` 全程；字段集合与 straight 一致。
- 快照：straight 948/948、town 397/397 的 `snap` 值都是字符串
  `"[object ArrayBuffer]"`。这是 P3-A hook 旧版的 Frida ArrayBuffer 序列化
  问题；本地 4096B 快照不可用于逐字节 diff。P3-A 工作树中的新 hook 已改为
  `bufToHex`，但本次 trace 不能回填。
- 因此本表使用：逐帧显式字段 + P3563 反汇编 + GF3044 dump/反汇编。没有用
  快照，也没有把 hook 里 GF3044 同名的 raw 读取当作 P3563 证据。

证据等级：

- `asm`：指令级读取/写入点已定位，且语义与偏移一致。
- `trace`：实机逐帧值直接观测；只有 straight 这一组场景。
- `inferred`：两端语义/公式一致，但没有同一次运行同时读到两端字段。

## 2. 已确认的偏移对应

`+0xNNN` 均指车辆对象（kernel ECX/this）字段偏移。

| P3563 | GF3044 | 字段语义 | 证据 | 备注 |
|---|---|---|---|---|
| `+0x1d0` | `+0x1d0` | surface 模式（0/1/2） | asm + trace | P3563 全程 0；GF3044 初始化写 0 |
| `+0xd4` | `+0xd4` | yaw rate（rad/s） | asm | A39040 的 `0.5*yaw/speed` 项 |
| `+0x9f0` | `+0x970` | P3563 weight / GF3044 mass | asm | P3563 `+0x9f0 = mass*9.8 = 980`；GF3044 `+0x970 = mass = 100`；WASM ABI 把 9.8 折进 grip |
| `+0x718` | `+0x6ec` | 最大转向角（deg） | asm | P3563 trace 10° |
| `+0x71c` | `+0x6f0` | 转向约束 | asm | P3563 trace 25.462 |
| `+0x728` | `+0x6fc` | drift trigger factor | asm | P3563 trace 2.2335e-41（该字段在直线 capture 未初始化/异常小） |
| `+0x734` | `+0x708` | drift trigger time | asm | P3563 trace 1.1471e-41（未初始化/异常小） |
| `+0x740` | `+0x714` | drift slip factor | asm | P3563 trace 9.7278e-42（未初始化/异常小） |
| `+0x758` / `+0x75c` | `+0x72c` / `+0x730` | drift lean / steer lean | asm | P3563 trace 0.06 / 0.01 |
| `+0x76c` | `+0x740` | corner draw factor | asm | P3563 trace 7.4815e-42（未初始化/异常小） |
| `+0x778` / `+0x77c` | `+0x74c` / `+0x750` | front / rear grip factor | asm | P3563 trace 5 / 5 |
| `+0xaa0` | `+0xa20` | raw steering input | asm + trace | 直线全程 0 |
| `+0xaa4` | `+0xa24` | composed/attenuated steer angle | asm + trace | 直线全程 0 |
| `+0xadc` | `+0xa5c` | 车体前向速度 | asm + trace | 直线 0 → 55.76 m/s |
| `+0xae0` | `+0xa60` | 车体横向速度 | asm + trace | 直线约 1.97e-41（f32 denormal） |
| `+0xaf0` | `+0xa70` | planar/world speed | asm + trace | 直线 0 → 55.759464 |
| `+0xaf4` | `+0xa74` | drift input（0/1） | asm + trace | 直线全程 0 |
| `+0xaf8` | `+0xa78` | linger timer | asm + trace | 直线全程 0 |
| `+0xb08` | `+0xa88` | trigger window | asm + trace | 直线全程 0 |
| `+0xb0c` | `+0xa8c` | trigger timer | asm + trace | 直线全程 0 |
| `+0xb5c` | `+0xadc` | entryWasForward / mini-boost latch | asm + trace | 直线全程 0 |
| `+0x6e5` | `+0x6b9` | flag6B9 | asm + trace | 直线全程 0 |
| `+0x65c` | `+0x640` | surface-1 slip/linger 力 | asm + inferred | 两端都有 `10*(speed/120)^2` 回填和逐子步 `max(-dt,0)` 衰减；P3563 直线上为 0 |
| `+0x614` | `+0x5fc` | 世界力累加器（vec3） | asm | **不是** GF3044 `+0x614`；P3563 `B4F7CA` 把 vec3 拷入 `+0x614`，GF3044 在 `A39A7B/A3A704` 用 `+0x5fc` |
| `+0x620` | `+0x608` | 世界扭矩累加器（vec3） | asm | P3563 `B53177`；GF3044 `A3A750/A3BA38` |
| `+0xd20` | `+0xc98` | surface 表基址 | asm + trace | 行距 `0x58`；P3563 `B548AF..B548C8` 明确 `this+0xd20+mode*0x58` |
| `+0xd50` / `+0xd54` / `+0xd58` | `+0xcc8` / `+0xccc` / `+0xcd0` | mode-0 `rec_front_add` / `rec_rear_add` / `rec_drift_mul` | asm + trace | P3563 三行均为 `0 / 0 / 1`；GF3044 静态初始化器不写这三个槽，运行期仍未直接采样 |

## 3. 任务点名的 GF3044 字段

| GF3044 字段 | P3563 对应 | 状态 | 证据与说明 |
|---|---|---|---|
| `+0x6b9` flag6B9 | `+0x6e5` byte | **已映射** | P3563 读取点：`B5430B`（横向项分母）、`B54664`（×1.08）、`B5479D`（计数）、`B54FC6`、`B55419`、`B55A34`。直线 trace 全 0 |
| `+0x614` 限速选择 byte | 未找到 | **未定** | P3563 同偏移是 vec3 力累加器（见上表）；hook 的 `raw_b614` 是 u8 读法，不能当选择器证据。P3563 纵向限速选择器尚未定位 |
| `+0x80c` 限速 float | 未找到 | **未定** | P3563 同偏移是 byte（`B64713` 写 0），不是 30.0；trace `raw_b80c` ≈ 2.06e-31，和 GF3044 的 30.0 不符 |
| `+0x818` 限速 int | 未找到 | **未定** | P3563 同偏移出现在其他对象/指针用途；trace `raw_b818 = 505806878`，和 GF3044 的 0 不符 |
| `+0x640` slip force float | `+0x65c` | **已映射（语义）** | P3563 `B48A61..B48AB7`：surface==1、drift input、`+0x65c<=0` 时写 `10*(speed/120)^2`；`B54CB0..B54CF8` 逐子步衰减；`B54878` 作为 active/linger 分支条件。GF3044 文档/反汇编为同一模式，故按语义映射而不是同偏移 |
| `+0xcc8/ccc/cd0` rec_* | `+0xd50/54/58`（mode 0） | **已映射** | 三行 P3563 运行期均为 `0/0/1`；GF3044 读取点为 `A39DD8..A39E8A` 的 row+0x30/0x34/0x38。GF3044 运行期值仍未采样，适配层按 P3563 值接 0/0/1 |
| `+0x5fc` 力 vec3 | `+0x614` | **已映射** | 见上表；不要把 GF3044 `+0x614` 选择器和 P3563 `+0x614` 混为一谈 |
| `+0x608` 扭矩 vec3 | `+0x620` | **已映射** | 见上表 |

## 4. surface 记录表

### 4.1 P3563 运行期值（straight 第一帧；整段 capture 不变）

| mode | 组1 `+0x00/+0x04/+0x08/+0x0c/+0x1c` | 组2 `+0x2c/+0x30/+0x34/+0x38` | 备注 |
|---|---|---|---|
| 0 | `120, 0, 0, 1, 1` | `120, 0, 0, 1` | 中性/默认行 |
| 1 | `340, -1, -1, 1, 0.6` | `120, 0, 0, 1` | 与 GF3044 静态 row0 数值一致 |
| 2 | `180, 0, 0, 0.5, 0.6` | `120, -2, -2, 1` | 与 GF3044 静态 row2 数值一致 |

### 4.2 GF3044 静态初始化器 `0xa36890`

反汇编确认它写：

- row 0（`this+0xc98`）：`+0x00=340.0`、`+0x04=-1.0`、`+0x08=-1.0`、
  `+0x1c=0.6`、`+0x48=0.85`；
- row 2（`this+0xc98+0xb0`）：`+0x00=180.0`、`+0x0c=0.5`、`+0x1c=0.6`、
  `+0x04/+0x08=-2.0`；
- 不写 row 1，也不写 `rec_*`。

结论：**P3563 与 GF3044 的 surface 行号不是一一对应**。P3563 的 row1/row2
数值对应 GF3044 的 row0/row2；P3563 row0 是运行期中性行。适配层只使用
`rec_* = 0/0/1`（三行相同），不能把 P3563 mode N 的其余字段直接喂给
GF3044 mode N 分支。

## 5. 未定字段与不可用作证据的读取

- `+0x614`：GF3044 的限速选择 byte 在 P3563 没有定位到对应字段；P3563
  同偏移是 vec3 力累加器。
- `+0x80c`、`+0x818`：P3563 同偏移类型/用途均不同，trace 值也不匹配；
  需要 P3563 纵向 `A387C0` 等价函数或新的实机采样才能定。
- P3563 `+0x640`：不是 GF3044 的 slip force；P3563 的 slip force 在
  `+0x65c`。同号不同义。
- `+0x6e4`、`+0x6e6`：straight trace 均为 1，但 GF3044 侧没有确认的
  语义对应；未接入。
- `+0x5a4` 起步加速、`+0xe70` 驱动乘数、`+0x6b8` 游戏模式等字段：GF3044
  文档中只是候选，P3563 本次 trace 没有行为事件可验证；继续 fixture/中性。
- hook 的 `raw_b614`、`raw_b6b9`、`raw_b80c`、`raw_b818`、`raw_b640`、
  `raw_b6f4`、`raw_b6f8` 是按 GF3044 名字读 P3563 的原始字节。它们不是
  P3563 字段语义证据，尤其是 `raw_b614`（u8 读 vec3 的首字节）。
- 4096B 快照：全部不可用；不要声称做过 snapshot byte diff。

## 6. 集成分支运行期证据（2026-12-10）

### 6.1 正常练习房入口实际执行

同版页面从练习房发车，URL 为 `?gf3044Wasm=1`（横向 + 纵向 + 集气）。
计数器来自 `src/game/gf3044-wasm-stats.ts`，只读，不参与物理计算。

集成测试先调用正常 `kartGame.startTrack("village", "cotton6")` 进入 racing，
连续输入约 133–141 个物理子步：

| 计数器 | 实测 | 解释 |
|---|---:|---|
| `surfaceSamples.total` | `133–141` | 每子步采样一次；随浏览器帧时序波动 |
| `surfaceSamples.missingMode` | `133–141` | `trackSurface(track.id)` 未提供 `surfaceMode` |
| `surfaceSamples.explicitByMode` | `[0,0,0]` | 正常入口没有真实接触 mode |
| `lateral.requestedByMode` | `[133–141,0,0]` | 车辆回落为 mode 0 |
| `lateral.executedByMode` | `[133–141,0,0]` | A39040 实际执行 |
| `lateral.unavailable` | 0 | 模块已装载 |
| `drivetrain.requested/executed/unsupported` | `133–141/6–9/126–133` | 漂移/boost 相位按约定回退 TS；懒加载时序带来波动 |
| `gauge.requested/executed/gated` | `126–134/126–134/0` | 漂移中集气核实际执行；懒加载时序带来波动 |

测试断言只要求横向/纵向/集气都实际执行、mode 1/2 为 0、状态有限且无碰撞；
不把子步次数钉死。

浏览器 A/B 再走真实菜单点击（tracks → village → karts → cotton6 → start），
用 `experiments/gf3044-ab/browser-ab.mjs --flag=gf3044Wasm --tag=all`
重复两次，整场计数为：

| 计数器 | 两次实测 | 解释 |
|---|---:|---|
| `surfaceSamples.total` | `3482–3491` | 整场子步采样 |
| `surfaceSamples.missingMode` | `3482–3491` | `trackSurface(track.id)` 不提供 mode |
| `surfaceSamples.explicitByMode` | `[0,0,0]` | 没有真实接触 mode |
| `lateral.executedByMode` | `[3235–3251,0,0]` | A39040 只执行 mode 0 |
| `lateral.unavailable` | `8–16` | 首次子步早于 WASM 懒加载，回退 TS |
| `drivetrain.requested/executed/unsupported/unavailable` | `2467–2475/1917–1926/541–550/783–784` | 漂移/boost/未装载回退 TS |
| `gauge.requested/executed/gated/unavailable` | `534–543/517–526/17/7–16` | 集气核实际执行 |

最后一次隔离复跑（专用端口 5317、`cacheDir=/tmp/gf3044-ab-vite-cache-isolated`）
的精确值为：samples `3482`、lateral mode 0 `3242`、unavailable `8`；drivetrain
`2467/1917/550/783`；gauge `543/526/17/7`。三次都没有执行 mode 1/2。
原因不是标签映射遗漏，而是
`Game.resetRaceState` 只传整图 `trackSurface(track.id)`；碰撞
`GroundHit` 也只有位置/坡度，没有面材质或原生 A39040 mode。未用草地/沥青
等名字硬映射，`KartVehicle.substep` 继续以 0 回退。正常入口的“真实接触面
来源”仍是**未接**状态。

### 6.2 角 11 碰撞对照（两版本分栏）

两组样本来自不同客户端版本/输入口径，不能合并成一条“原生一致”结论：

| 证据 | 版本/口径 | 首次碰墙/减速 | 关键数字 |
|---|---|---|---|
| P3563 角 11 近似入弯 | P3563 实机 proxy；2130 帧 `surface=0` | 起漂后约 `t=0.439 s` 减速/碰墙 | `s=3565.44`、横向偏移 `-13.98 m`、速度 `59.336 m/s` |
| GF3044 Web A/B | Web 同版 `village` 角 11，Node 与浏览器分别跑 | Node 首碰 `s=3563.2123`；浏览器三次 off/on 首碰 off `3563.732–3563.735`、on `3563.729–3563.732` | 首碰点差 `0–0.006 m`；碰前最大速度差 `0.050–0.141 km/h`（实时帧时序抖动），`s` 差 `0.136 m`；off/on 各 1 次碰墙、无 pageerror |

P3563 这一列是单次近似入弯的实机结果，不是与 Web 同一输入的逐帧对照；两列
只共同说明“该弯高速起漂会碰外墙”，不能据此判定两版本轨迹 bit-exact。

### 6.3 surface 0/1/2 A/B 与默认 gate

使用显式 `surfaceMode` 的合成采样器（非真实接触）做 3 组状态（低速、漂移、
高速），每组 240 子步：

| mode | WASM 执行 | 最大速度差 | 结论 |
|---|---:|---:|---|
| 0 | 240/240 每组 | `1.70e-6 km/h` | 通过 |
| 1 | 0/240 每组 | `0 km/h` | 记录行不完整，完整回退 TS；不算支持 |
| 2 | 240/240 每组 | `1.495 km/h` | 执行成功，但超出 `0.1 km/h` 噪声门限 |

mode 1 的 0 差值是因为现已先判定记录行完整性，再决定是否走 WASM；不完整的
row 1 会走完整 TS 路径，避免“半 WASM/半 TS”的状态机差异。它仍然不满足
“surface 1/2 已实测”的门槛。mode 2 虽有静态记录，但没有同版真实接触样本，
且合成 A/B 速度差超门限。因此 `PHYS-B09` 不通过，默认保持 off；
`?gf3044Wasm=1` 只是试玩入口。

## 7. 适配层结论

- `gf3044-wasm-kernel.ts` 已接：mode-0 `rec_front_add=0`、`rec_rear_add=0`、
  `rec_drift_mul=1`；`flag6B9`/`slipForce640` 作为可选输入，默认 0（P3563
  straight 值）。生产车辆没有这两个字段的真实来源，仍保持中性并注明。
- `gf3044-wasm-drivetrain.ts` 的 `g_80c=30`、`g_818=0` 仍是 GF3044 静态
  fixture，不是 P3563 映射；没有把未定值写死成“真实”值。
- surface 1/2 的 A39040 分支已进集成分支；mode 2 可执行，mode 1 因 GF3044
  row 1 无静态写入而完整回退。没有真实同版接触样本，不能据此把默认开关打开。

## 8. 复现

```sh
# 只读解析（本地已上传副本；Windows 原文件路径见文首）
python3 - <<'PY'
import json
rows=[json.loads(l) for l in open('/private/tmp/gf3044-p3/incoming/straight.jsonl')]
rows=[r for r in rows if r.get('kind')=='p3563']
print(len(rows), rows[0]['surface_rows'], rows[-1]['speed'])
PY

# 静态复核
# P3563: work/rea/p3563_unpacked_image.exe + capstone
# GF3044: /private/tmp/gf3044_dump.bin + /private/tmp/rea/A39040.asm
```
