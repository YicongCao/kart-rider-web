# P3563 实机 hook 接口与 GF3044 映射边界

本文件供 `feat/gf3044-drift-wasm-default`、摄像机/碰撞/飞坡等并行 Agent
读取。**P3563 的地址和字段偏移与 GF3044 不同，不能直接共用。**

## 1. 地址

| 用途 | GF3044 | P3563 |
|---|---|---|
| 横向力核 | VA `0xA39040`（运行时 RVA `0x639040`） | VA `0xB53F80` |
| 纵向力核 | VA `0xA387C0`（运行时 RVA `0x6387C0`） | 未在本轮 hook；固定步循环 `0xB4EFC0` |
| 漂移入口 | `0xA2EC60` / `0xA2ECD8` 一带 | VA `0xB48960`，prologue `55 8b ec 83 ec 0c 89 4d fc ...` |
| 固定子步 | 2 ms | 2 ms，`0xB4EFC0` |
| 身份校验 | `55 fc 81 c2 c0 01 00 00 ...` 于 `base+0xA39040` | `55 8b ec 81 ec 44 02 00 00` 于 VA `0xB53F80` |

`hook_p3563.js` 会同时检查 GF3044 签名；P3563 进程的
`base+0xA39040` 不匹配，日志会写 `gf3044SigMatch:false`。

## 2. 每次 `0xB53F80` 调用的 JSONL 字段

`ECX = this`，`dt = [ESP+4]`（2 ms 子步）。每行 `kind:"p3563"`：

| JSON 字段 | P3563 偏移 | 说明 |
|---|---:|---|
| `pos` | `+0x90` | 世界位置 3×f32；直线段积分校验通过 |
| `vel` | `+0xC0` | 速度向量 3×f32；`|vel|` 与 `speed` 对拍通过 |
| `up` / `right` / `fwd` | `+0xAB8` / `+0xAC4` / `+0xAD0` | 车体基向量 |
| `v_fwd` | `+0xADC` | `dot(vel,fwd)`，误差 <4e-6 |
| `v_lat` | `+0xAE0` | **P3563 为 denormal，不是横向速度**；横向速度用 `dot(vel,right)` |
| `speed` | `+0xAF0` | `|vel|`，误差 <4e-6 |
| `yaw_rate` | `+0xD4` | 横摆角速度 |
| `steer_raw` / `steer_rad` | `+0xAA0` / `+0xAA4` | 原始/有效转角 |
| `surface` | `+0x1D0` | 0/1/2 |
| `drift_input` | `+0xAF4` | 漂移输入 latch |
| `trigger_window` | `+0xB08` | trigger 窗口 |
| `entry_was_forward` | `+0xB5C` | 进入时前向 latch |
| `linger` | `+0xAF8` | trigger 后 0.4 s linger |
| `trigger_timer` | `+0xB0C` | trigger 窗口剩余 |
| `surface_linger` | `+0x65C` | surface-1 额外保持计时器 |
| `flag6e4/6e5/6e6` | `+0x6E4/6E5/6E6` | mode flags；`6E5` 影响 trigger 力 ×1.08 |
| `weight` | `+0x9F0` | 980.0；力公式用这个，不用 `+0x660` |
| `max_steer_deg` | `+0x718` | 10.0° |
| `steer_constraint` | `+0x71C` | 25.462 |
| `drift_lean_factor` | `+0x758` | 0.06 |
| `steer_lean_factor` | `+0x75C` | 0.01 |
| `front_grip` / `rear_grip` | `+0x778` / `+0x77C` | 5.0 / 5.0 |
| `raw_b640` | `+0x640` | P3563 直线段为 0；语义未确认为 GF3044 的 slip force |
| `raw_b614` | `+0x614` | P3563 是 6×f32 拷贝区（`0x614..0x628`），不是 GF3044 的限速选择器 |
| `raw_b80c/b818` | `+0x80C/+0x818` | 原始值；P3563 语义未确认 |
| `raw_b6b9/b5a4/b144/be70/b6f4/b6f8` | 同名 GF3044 偏移 | 仅原始采样，**不得**当成 GF3044 语义 |
| `surface_rows` | `+0xD20 + mode*0x58` | 3 行 × 22 f32；P3563 记录表 |

`+0x728/+0x734/+0x740` 在 P3563 是 **属性句柄**，由 `0x7136F0`
按 `this+offset` 解析；直接读 f32 会得到句柄/denormal。漂移 trace 用
`trigger_timer`、`linger` 和力输出反推有效值，或另行调用 getter。

补充（corner11_v3 实测）：

- P3563 `+0x144` 是 **km/h 速度**：世界速度 235.6 km/h 时读数 239.99，
  226.31 / 182.64 分别对应深漂/首碰。不能当 GF3044 start-boost 阈值。
- P3563 `surface_rows` 的 mode 顺序与 GF3044 静态表相反：P3563
  mode0 首项 120、mode1 首项 340；GF3044 mode0 首项 340、mode1 首项 180。
  **禁止按 mode 序号直接拷贝。**
- P3563 `+0x80c` 是 denormal、`+0x818` 是指针/句柄形态，均不能当 GF3044
  限速双表；`+0x640` 在直线与角 11 两组中恒 0。

## 3. 快照与 markers

- 快照：每 `--snap-every` 次 `0xB53F80` 调用（默认 50 = 100 ms）记录
  `this+0x0..+0x1000` 的十六进制；`snapSize` 可配到 `0x4000`。
- markers：`input_drive.py` 每个键沿写
  `{"marker":"key ...","ms":<Date.now>}`；与 hook 的 `ms` 是同一 Windows
  时钟，可直接二分对齐。
- 解析：`json.loads(line)`；`snap` 是 8192 个十六进制字符（4096 B）。
  Frida 17 的 `ArrayBuffer.toString("hex")` 会返回 `[object ArrayBuffer]`，
  `hook_p3563.js` 已用 `Uint8Array` 手工转十六进制。

## 4. GF3044 字段处置

| GF3044 字段 | P3563 实测/结论 | 处置 |
|---|---|---|
| `flag6B9` | 原始 `raw_b6b9` 可采，语义未确认 | GF3044 仍需实机；不要用 P3563 值 |
| `+0x614` 限速选择器 | P3563 `+0x614` 是 6×f32 拷贝区（`B52060` 从 `+0xB74` 拷入） | **不可直用**；GF3044 需自有实机 |
| `+0x80C/+0x818` 限速双表 | P3563 原始值可采，语义未确认 | GF3044 仍需实机 |
| `+0x640` 滑移力 | P3563 直线段 0.0；低抓地保持看 `+0x65C` | **不可直用**为 GF3044 slip force |
| `rec_*` | GF3044 `+0xCC8/+0xCCC/+0xCD0`；P3563 在 `+0xD20 + mode*0x58` 的 22 f32 行 | 两套布局不同；P3563 行初值见直线 summary |
| `+0x65C` | P3563 存在，surface-1 额外保持计时器 | 语义可对照，数值不可直接当 GF3044 oracle |
| `+0x6E5` | P3563 存在，trigger 力 ×1.08 | 语义可对照 |
| `+0x6F4/+0x6F8` | P3563 原始值可采，语义未确认 | GF3044 需实机 |
| `+0x144` | P3563 原始值可采，语义未确认 | GF3044 需实机 |
| `+0x5A4` | P3563 原始值可采，语义未确认 | GF3044 需实机 |
| `+0xE70` | P3563 原始值可采，语义未确认 | GF3044 需实机 |

## 5. P3563 surface 记录表初值（直线起步）

| mode | 22×f32 |
|---|---|
| 0 | `120,0,0,1,0,0,1,1,1,1,1,120,0,0,1,0,0,1,1,1,1,1` |
| 1 | `340,-1,-1,1,0,0,1,0.6,1,1,1,120,0,0,1,0,0,1,0.85,1,1,1` |
| 2 | `180,0,0,0.5,0,0,1,0.6,1,1,1,120,-2,-2,1,0,0,1,1,1,1,1` |

这些是 P3563 的运行时行，不是 GF3044 `rec_front_add/rear_add/drift_mul`
的直接值；GF3044 仍需实机 trace 才能回填。
