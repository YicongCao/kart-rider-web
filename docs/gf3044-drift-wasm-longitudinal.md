# P2：GF3044 `0xA387C0` 纵向链路（牵引/制动/倒车）与下坡外抛归因

本文是 P2 交付回执的完整版：回答「为什么横向力已与原版一致，下坡大角度弯仍然
外抛」，并给出 `0xA387C0` 纵向链路的转写、原生 oracle、TS 接线与剩余阻塞。
P1 报告（`docs/gf3044-drift-wasm-research.md`）的 A39040 部分仍有效；本文只补充
P2 新增内容。相位 getter、原生写入者和 ReKart 对象取证见
[原生漂移输入链](gf3044-a387c0-native-phase.md)。

## 结论速览

- **P2-A**：只替换 `0xA39040`（`gf3044WasmKernel`）时，village / downhill-early /
  高侧滑遥测三组场景 on/off 差异 ≤ 抓地 1e-5 km/h、漂移窗口 ≤0.1 km/h、碰墙点
  逐位一致。**TS 横向路径已与内核等价，角 11 外抛 +13 m 撞墙的差距不在
  A39040**。详情见 `docs/gf3044-drift-wasm-ab.md`。
- **P2-B**：`0xA387C0` 纯子段 C 转写对已建模输入 **100% bit-exact**：
  生产接线核 291 状态 2037/2037 f32 bit-exact、0 分支分歧；全量转写差分核
  732 状态 7100/7100 bit-exact、0 分歧（含 gate/相位 fixture 与角 11 高侧滑组）。
- **P2-B 接线**：`gf3044WasmDrivetrain` 默认 off；正常驾驶（非漂移/滑移/boost/
  腾空）走 WASM 纵向核，其余回退 TS。在现有 TS 折叠边界下与 TS 正常驾驶段等价，
  on/off 不可见差异（downhill 碰墙 Δs=0.006 m，属 rAF 时序抖动）。
- **剩余差距归因**：不在 A39040 已接线部分，也不在 `0xA387C0` 已建模输入内。
  未解差异集中在**原生真实组件值缺口**（`g_6bc/g_6c8` 分项、`+0x6f4/+0x6f8`、
  surface 1/2 记录表、`rec_*` 初值、`+0x640` 滑移力衰减）——这些是 oracle 必采项，
  未采到前不能排除原生纵向参数与 TS 折叠值的差异对外抛的贡献。

## 一、函数清单、签名与调用约定

证据：Ghidra 12.2 反编译 `/private/tmp/rea/out/A387C0.c`、capstone 反汇编
`/private/tmp/rea/A387C0.asm`、PE 镜像 `/private/tmp/gf3044_dump.bin`
（SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，
平铺布局：文件偏移 = VA − 0x400000）。

| 函数/子段 | asm 地址 | 调用约定 | 作用 |
|---|---|---|---|
| `0xA387C0` 主函数 | `0xA387C0..0xA3902C` | `__thiscall`：ECX=车辆对象，`[ESP+4]`=float dt，无返回值；结束时 `+0x5fc` 世界力累加器更新 | 牵引/制动/倒车门控 + 坡度投影 |
| 主函数内 helper（真实执行） | `0x660130` cross、`0x666fa0` vec×scalar、`0x6aa0f0` dot、`0x69dda0` len²、`0x660a40` normalize、`0x603520` min | `__cdecl` | 全部在映射镜像内真实执行，C 侧内联按 asm 运算次序转写 |
| 输入 getter（fixture 提升） | `0x67ddd0`（油门，门控 `+0xa1c==0 → +0x04`）、`0xa434a0`（刹车，门控反相 → `+0x10`） | `__thiscall` | 生产路径门控恒 0，提升为普通 f32 字段 |
| 相位查询（getter 真实执行，组件值由 fixture 提供） | `0x51d1d0` / `0x9564b0` | `__thiscall` | 前者通过 `0x51F760` 解码组件，后者以 `this+0x580` 调用前者。ABI 提升为相位或阻塞整数字段。 |
| 组件编码 getter（fixture 提升） | `0x6684c0` / `0x822470` | `__thiscall` | 值在 oracle 中真实执行，生产 ABI 提升为纯值 |
| 动画槽查询（读取真实执行，对象由 fixture 提供） | `0x4DE400` / `0x949100` | `__thiscall` | 解引用车辆 `+0x64` 的 ReKart 对象并读取 `+0x27C` 当前动画槽 ID，ABI 字段名 `x64_mode`。 |
| 时间源/事件/音频 | 无 | — | `0xA387C0` 无时间虚表、事件或音频调用，上游建立的时间和事件状态作为对象字段读入。 |

## 二、纯子段边界（生产接线核）

生产接线核 = `wasm-src/gf3044_a387c0_drivetrain.c`（ABI
`wasm-src/gf3044_drivetrain_abi.h`，WASM 构建
`wasm-src/build-drivetrain.mjs`，TS 适配层
`src/game/gf3044-wasm-drivetrain.ts`）。按 P2 要求切出的纯子段：

- **油门/刹车输入**：`+0xa04` 油门、`+0xa10` 刹车，门控字节钉 0（生产恒真）。
- **速度衰减 / 倒车门控**：`+0xa5c` v_forward、`+0xa60` v_lateral、`+0xa70`
  world speed、`+0xa00` 倒车计时器（进出均写回）。
- **接地/坡度投影**：`+0xa38` 右轴 × `+0x9c8` 地面法线 → 切线；
  `+0xc0` 速度向量归一化 + Gram–Schmidt 去 `+0xa44` 车体上轴分量后按 dot>0.8 选
  `+0x6f4`（对齐）/`+0x6f8`（滑移）系数。
- **驱动力与制动力**：`g_6bc`（驱动）、`g_6c8`（制动），标量阶梯
  （相位/mode/launch/slip 乘子）在 ABI 中保留为字段，生产适配层只给正常
  驾驶值（全部相位门=0）。
- 游戏相位与有效输入查询提升为 ABI 字段。函数级 oracle 执行原生读取，使用合成组件值。
  `+0x5fc` 力累加器作为 ABI 输出交回 TS。

不支持状态（`driftInputActive` / `slipDetected` / `boostActive` / 腾空）由
适配层返回 null，调用方回退 TS 现有纵向路径。surface 1/2 沿用 P1 约定：只接
surface 0。

## 三、C 行号 ↔ asm 地址表（`gf3044_a387c0_drivetrain.c`）

各段依据均为 capstone 指令级证据（地址注释在 C 内逐行给出）；「inferred」
仅指把编码 getter 提升为纯字段、把 `+0x64` 所引用的对象字段提升为 int 这两处 ABI 缝。
函数级 oracle 使用 fixture 数据执行真实 getter，语义与写入链见[原生漂移输入链](gf3044-a387c0-native-phase.md)。

| 段 | C 行 | asm 区间 | 说明 |
|---|---|---|---|
| 早退门（`b_1c≠0` return） | 229–231 | `0xA387C9..0xA387DA` | 字节 `+0xb1c` |
| 油门门（throttle>0 且两相位门=0 → 加速链） | 233–237 | `0xA387FE..0xA38847` | 门控字节钉 0，getter 值提升为字段（inferred：缝值语义由 oracle fixture 验证） |
| 加速链：切线（cross `+0xa38`×`+0x9c8`） | 86–88 | `0xA3884D..0xA38859` | cross 槽序特殊（见 helper 注释） |
| 加速链：标量阶梯 S / 乘数 M | 89–128 | `0xA3885A..0xA38B2C` | st_1a8∈{1,2,7,10}、x64_mode∈{2,4,5,6}、e70、b_5a4、st_a7c 各乘子 |
| 加速链：F += tangent×mul×throttle×scalar | 130–133 | `0xA38B2F..0xA38B94` | 三次 vecscale 的 f32 次序逐条保持 |
| 加速链：倒车恢复（v_forward<0） | 135–147 | `0xA38B99..0xA38C99` | a74==0 且 st_a7c==0 时 min(5, worldSpeed)×mass |
| 加速链：timer_a00 清零 | 148 | `0xA38C9E..0xA38CA4` | 油门消耗倒车计时器 |
| 制动链：入口/无输入滑行 | 154–165 | `0xA38CB1..0xA38CF8`、`0xA38FF1..0xA3902C` | \|v_forward\|≤0.5 时 timer+=dt |
| 制动链：timer 累加与 1.0 封顶 | 167–171 | `0xA38CFC..0xA38D4E` | v_forward<−0.5 → timer=1 |
| 制动链：倒车牵引（timer>0.2） | 172–180 | `0xA38D56..0xA38D9D`、`0xA38DE0..0xA38E71` | F += tangent×brake×−(g6c8×gB44) |
| 制动链：低速侧滑清零（\|v_lateral\|<0.2） | 186–195 | `0xA38E77..0xA38ED0` | c0=(0,0,0) |
| 制动链：门返回（b0c≤0 或 len²(c0)≤0） | 198–201 | `0xA38ED4..0xA38F11` | |
| 坡度投影：归一化 + Gram–Schmidt + 系数选择 | 203–222 | `0xA38F17..0xA38FEF` | dot(tangent)>0.8（常量 `0x101a8b0`）→ `+0x6f4`，否则 `+0x6f8` |
| 主分派（写 branch/status） | 227–239 | `0xA387C0..0xA3902C` | 返回 GF3044_DRIVETRAIN_OK，状态写入 ABI |

## 四、单位契约（生产接线）

- `g_6bc = driveForceN × accelerationMultiplier`、`g_b44 = 1`：TS 侧
  `driveForceN = forwardAccel × driveContact`（boost 时再乘
  `boostMultiplier`），与 TS `tractionForce` 公式逐项对齐，保证 on/off 数值
  等价；原生真实组件值（`+0x6bc/+0xb44` 分项）是 oracle 必采项。
- `g_6c8 = brakeForceN × accelerationMultiplier`（`brakeForceN = backwardAccel`）。
- `coef_6f4 = gripBrake`、`coef_6f8 = slipBrake`（N）；0.8 对齐阈值与 TS
  `GF3044_BRAKE_ALIGNMENT = 0.8` 一致（inferred：原生 `+0x6f4/+0x6f8` 分项
  未采到，见阻塞）。
- `timer_a00 = reverseReadySeconds`（s），写回 TS；阈值 0.2/0.5/1.0 与 TS
  `GF3044_REVERSE_DELAY_SECONDS` 等一致（asm 证据，P2-C）。
- 生产适配层以 `linearVelocity` 写 `vec_c0`，以车体 `up` 写 `vec_a44`。
  `village_I01` 制动回归用固定姿态检查投影力，原生漂移和碰撞边沿仍需核对同一步的两组向量。
- 所有算术 f32；normalize 的 sqrt 为 double CRT sqrt（`0x660b20`），C 用
  `__builtin_sqrtf` 的 double 提升路径等价，oracle bit-exact 已验证。
- ABI 结构 58×4=232 字节，`gf3044DrivetrainStateSize()` 导出，布局定义在
  `experiments/gf3044-drivetrain/layout.mjs`（与 C ABI 字段序一致）。

## 五、原生 oracle 数字

### 5.1 生产接线核（`experiments/gf3044-drivetrain/native-oracle/`）

- 291 状态 / 2037 字段比较 / **2037/2037 f32 bit-exact，0 分支分歧**。
- 组：traction 31、brake 25、coast_reverse 12、reverse_recovery 14、
  downhill_accel 14、telemetry 195（角 11 高侧滑遥测 s 3490–3568）。
- 复现：
  ```
  cd experiments/gf3044-drivetrain/native-oracle
  node gen-states.mjs states.json <telemetry.json>
  python3 oracle.py states.json native.json
  node compare.mjs states.json native.json
  ```
  紧凑产物 `native-results.csv`（292 行，9 位有效数字）入库；完整 states /
  native.json 由脚本复现，不入库。

### 5.2 全量转写差分核（`experiments/gf3044-longitudinal/`）

分工：longitudinal = 全量转写（覆盖全部路径与 gate/相位 fixture），只用于
与 Unicorn 原生 oracle 对照，不进生产路径；drivetrain = 生产接线核。两者
同源于同一反编译证据；longitudinal 证明 bit-exact，drivetrain 只做接线。

- 732 状态 / 7100 字段比较 / **7100/7100 bit-exact，maxUlp 0，maxRel 0**。
- `group-summary.csv`：
  ```
  group,states,compared,bit_exact,max_ulp,max_rel
  downhill-accel,500,5000,5000,0,0.000e+0
  brake-061,31,248,248,0,0.000e+0
  coast,30,240,240,0,0.000e+0
  reverse-low,20,190,190,0,0.000e+0
  boundary,15,124,124,0,0.000e+0
  phase-sweep,36,336,336,0,0.000e+0
  random,60,562,562,0,0.000e+0
  telemetry,40,400,400,0,0.000e+0
  TOTAL,732,7100,7100,0,0.000e+0
  ```
  path 签名覆盖 0x1/0x8/0x9/0x57/0x60/0x61/0x67，与原生一致。
- 复现：`node experiments/gf3044-longitudinal/run.mjs`（gen-states →
  build-longitudinal → Unicorn oracle → compare，全自动）。

### 5.3 对照口径声明

- 以上是「原生 Unicorn x86 函数级 oracle vs WASM」的逐状态对照，bit-exact
  指输出字段的 f32 位型一致（本函数无指数/超越函数，`exp` 差异不适用）。
- 高侧滑组单独统计：telemetry 组（角 11，侧滑最高 89° 级输入）不并入普通
  抓地组均值，见上表。
- TS 接线侧仍无原生整车级 oracle（需要 nvidia-yes Frida/x64dbg 取证）；
  措辞为「C↔原生 bit-exact，TS 接线与现有 TS 路径逐项折叠等价」，不写
  「整车与原版一致」。

## 六、A/B 表

### 6.1 P2-A：`gf3044WasmKernel` on/off（横向核，详情见 ab 文档）

| 场景 | on−off 最大 Δkmh | 碰墙点 | 结论 |
|---|---|---|---|
| village 原生夹具 | 抓地 ≤1e-5；漂移窗 0.103 | 不变 | 舍入级 |
| downhill-early（Node） | 1.7e-5 | s=3563.21 两边相同 | 不可测 |
| downhill-early（浏览器） | 碰墙前 0.057（最后一帧） | 136 帧相同，Δs=1.5 cm | rAF 抖动级 |
| 高侧滑遥测回放 | 2.8e-5 | s=3563.2123 两边相同 | 不可测 |

### 6.2 P2-B：`gf3044WasmDrivetrain` on/off（downhill-early，浏览器生产入口）

`node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044WasmDrivetrain`
（on 侧 `?gf3044WasmDrivetrain=1`，产物 `browser-downhill-drivetrain-ab.csv` +
`browser-downhill-drivetrain-summary.json`）：

| 指标 | off | on | Δ |
|---|---|---|---|
| 首次碰墙 s | 3563.723 | 3563.729 | +0.006 m |
| 碰墙速度 km/h | 28.384 | 28.394 | +0.010 |
| 最大外抛侧偏 m | 12.627 | 12.628 | +0.001 |
| 碰墙前 max\|Δkmh\| | — | — | 0.056 |
| 碰墙前 max\|Δs\| | — | — | 0.136 |
| pageerror | 0 | 0 | — |
| wasm 装载 | — | 成功（导出 gf3044A387C0Drivetrain） | — |

碰墙后碰撞级联（on 侧多一次碰墙，max|Δkmh|=17.304）是碰撞混沌放大，不计入
核差异。口径：接线核在 TS 折叠边界下与 TS 正常驾驶段等价，on/off 差异不可见。

## 七、P2-C 状态映射结论（详见 `docs/gf3044-drift-wasm-state-map.md`）

- 已映射：`+0xa00→reverseReadySeconds`（阈值一致）、`+0xadc→
  driftState.entryWasForward`（方向 latch 语义等价）、`+0xad0→
  miniBoostWindowUntil`（剩余时长 vs 到期时刻，表示法相反）。
- 无 TS 对应物：`flag6B9`（逐卡配置字节，P1 适配钉 0）、`+0x614`、
  `+0x80c/+0x818` 限速表、`+0x6b8` 模式门、`+0x188/+0xe7c/+0xac4`。
  A387C0 纯子段均按 fixture 输入 stub（longitudinal oracle 覆盖了这些
  fixture 的扫值）。
- `+0x640`：原生是带 dt 衰减的滑移力（初值 0.05，surface-1 释放回填
  `10×(world_speed/120)²`），TS 只有布尔 `slipDetected` → 缺口，列为 P3/oracle。
- **oracle 必采（静态无写入者）**：`rec_front_add(+0xcc8)`、
  `rec_rear_add(+0xccc)`、`rec_drift_mul(+0xcd0)`；surface 1/2 记录表
  `+0x3c/+0x40/+0x44` 与 mode 2 整行。找不到写入者，无法用「中性值」含糊：
  P1 适配钉 0/1 仅适用于 surface-0-only 接线，真实值必须上 nvidia-yes 采。
- surface 1/2 记录表与 `rec_*` 初值：本轮未拿到 → **列 P3**，维持
  surface-0-only。

## 八、工程收尾（P2-D）

- lazy install 失败可重试：`gf3044-wasm-browser.ts` 的 pending promise 在
  catch 时置 null；`vehicle.ts` 的安装节流改为时间窗（2 s），失败后下一次
  允许重试。测试：`tests/gf3044-kernel-install-retry.spec.ts`（真实车辆
  路径 + route abort，断言恰好两次 fetch、第二次成功）与
  `tests/gf3044-wasm-drivetrain.spec.ts`（loader 级重试契约，横竖两核）。
- production preview smoke：`experiments/gf3044-preview-smoke/preview-smoke.mjs`
  （`npm run build` → `vite preview` → 断言默认不拉 wasm / flag 开拉 wasm 且
  导出正确 / downhill 角 11 on/off 跑一遍）+ `tests/gf3044-wasm-drivetrain.spec.ts`
  第 6 项（preview 页面加载生产 chunk、经真实 fetch 路径实例化 wasm 并跑一个
  substep）。注意 Vite 的 wasm-helper 会把 `.wasm`（含 `?url`）内联为 data URI
  打进 chunk，生产不存在独立 `.wasm` 文件，smoke 按实际产物形态断言。
- downhill E2E（终态目标参考，非本轮放行门槛）：s≈3546 提前起漂、230 km/h
  入弯、零碰墙出弯。本轮 on/off delta 见 6.2；外抛距离/碰墙 s 与 off 一致
  （off 12.627 m 外抛、s=3563.723 碰墙），**未达标**。剩余差距归因候选：
  原生纵向真实组件值缺口、surface 1/2、碰撞响应、路线/TS 参数；在 oracle
  必采项补齐前不能下单一结论。

## 九、阻塞与 P3 清单

1. 漂移和碰撞边沿的 `+0xc0/+0xa44` 逐步值未核对；`+0x6f4/+0x6f8`
   分项值未采；`g_6bc/g_6c8` 原生分项未采（TS 用折叠值）。
2. `rec_front_add/rec_rear_add/rec_drift_mul` 与 surface 1/2 记录表初值：
   静态无写入者，须在 nvidia-yes 上 Frida/x64dbg 采（P3 方案沿用 P1
   取证模板：断点 + 对象字段 dump + 输入/输出 JSON）。
3. `+0x640` 滑移力衰减与 surface-1 回填公式 TS 无等价实现。
4. 纵向核不支持漂移/滑移/boost/腾空（回退 TS），相位阶梯值未在整车场景验证。
5. 碰墙后碰撞级联使 on/off 对比在碰墙后无意义（混沌），E2E 指标只取碰墙前。

## 十、角 11 相位取证与回退计数

`asm` `A387C0` 消费调用时的相位状态。下表的条件决定本次调用走哪段力计算，
已定位的状态写入者和切换条件见[原生漂移输入链](gf3044-a387c0-native-phase.md)。实际角 11 子步序列仍需配对。

| 读点 | 本次调用的判据和结果 |
|---|---|
| `A387C9..A38847` | `+0xB1C≠0` 立即返回。否则油门 `>0` 且 `51D1D0(this+0x1C0)`、`9564B0(this)` 均返回 0 时进入牵引。后者在 ABI 中为 `st_580`。任一判据不满足则转 `A38CB1`。 |
| `A3885A..A388F5` | 牵引基准为 `g_6bc × g_b44`。`st_1a8=1` 且 `+0x614=0` 时改用 `g_80c`，`st_938≠0` 时改用 `g_818`。 |
| `A388F8..A389D4` | 相位 `1..11` 的标量用 `g_7e8`。仅当 `st_938≠0`、`+0x6B8≠0`、`+0x64` 所引用的 ReKart 动画槽 ID 属于 `{2,4,5,6}` 且相位不为 2 时改用 `g_7dc`。相位范围外初值为 1。 |
| `A389D7..A38B2C` | 按指令顺序，相位 2 且 `st_e00=0` 时乘 `g_670`，`+0xE70≠0` 时乘 `g_658`，相位 7 将标量覆盖为 2，相位 10 乘 `g_880`。`+0x5A4≠0` 时再乘 `g_8bc`，若 `g_920>+0x144` 则这项加倍。最后 `st_a7c≠0` 将牵引基准替换为 `g_720`。 |
| `A38CB1..A3902C` | 刹车 `≤0` 且两个牵引相位门均清零时滑行，`\|v_forward\|≤0.5` 才累加倒车计时。否则 `v_forward<0.5` 时累加计时，`v_forward<−0.5` 时置为 1 s。计时 `>0.2 s` 且两门清零才施加倒车牵引，两门未全清且 `v_forward≥−0.5` 时清零 `+0xC0`。计时 `≤0.2 s` 时在 `\|v_lateral\|<0.2` 清零 `+0xC0`。余下制动投影与早退见第三节。 |

同版 x86 oracle 已重跑。生产接线核 291 个状态的 7 个 f32 字段全部逐位一致，
共 **2,037/2,037**，分支分歧为 0。实验全量核 **7,100/7,100**，其中相位扫值
**336/336**，最大 ULP 为 0。夹具提供了上述相位和配置输入。P3563 角 11 代理样本
含 7,215 条记录及 681 条漂移入口记录，采到的面模式均为 0，缺少 `A387C0` 调用
探针。现有 GF3044 角 11 积分和导航样本也缺同一子步的 `A387C0` 入口与出口配对。

**UNVERIFIED**。下一次 GF3044 采集按[角 11 采集规格](playtests/town-highway/native-drift-trace-request.md)
以比赛和子步编号关联 `A387C0` 调用、有效油门/刹车、上述 gate 的 getter
实值、`+0x64` 解析对象的 `+0x27C` 和实际使用的系数。同步抓取 `+0x1A8`、
`+0x1C0`、`+0x580`、`+0x938` 及 `+0xE00/+0xE70/+0xA7C` 在锁存输入、
起漂、持续漂、松漂、氮气和首撞边沿的写入点及前后值。另需接地与选面、`+0x640`
滑移衰减、`rec_*` 行，以及调用前后的 `+0xA00/+0xC0/+0x5FC` 和实际分支，
作为逐子步验证基准。现有证据无法用 Web 的漂移输入、上一子步滑移或氮气布尔值
还原这些状态，因此适配器继续走原有 TS 回退。

`kartGame.gf3044WasmStats().drivetrain` 的 `unsupportedByGate` 将每次适配器拒绝
归给第一个命中的门，顺序为腾空、漂移输入、上一子步滑移、氮气、低速制动。
`skippedByGate` 记录车辆层的提前跳过，包括腾空、冲线滑行、松漂转向，
这些子步未请求适配器。

Web 生产构建普通房间 F5，`village / cotton6R / cn-s7`，发车后从 s3430、
61.5 m/s 注入固定初态，再用键盘驾驶。从首次漂移输入采样到碰墙前最后一个
采样，纵向请求 **225** 次、执行 **0** 次、回退 **225** 次，全部归到
`driftInputActive`。固定初态后的整个窗口共请求 3,076 次、执行 2,526 次，
550 次归到漂移输入，另有 232 步在车辆层因腾空跳过。开旗首碰 s=3563.779，
横向偏移 +13.589 m，冲击速度 217.286 km/h。默认首碰 s=3563.770，冲击速度
217.424 km/h，WASM 实例化和纵向请求均为 0。同一套键序在开发服务器上也观察
到首碰前 225 次归因于 `driftInputActive`，该次全窗口另有 205 次归到上一子步滑移。
原始记录和摘要见 SNDK `gf3044-drivetrain-fallback-FIrNql` 及其 `production/` 子目录。

## go/no-go

- **go**：`0xA387C0` 纯子段可抽成纯力核（P2-B 已交付并通过原生 oracle），
  生产接线在 surface-0 正常驾驶段已可安全启用（默认 off）。
- **no-go 到「与原版一致」**：在 oracle 必采项（rec_*/surface 1/2/组件分项）
  补齐前，不能声称整车纵向与原版一致，也不能用该开关解释或修复角 11 外抛。
