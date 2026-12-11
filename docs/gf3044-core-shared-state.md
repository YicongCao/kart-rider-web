# GF3044 三核共享状态纵切（CORE-A05 首个可运行增量）

状态：实验分支完成，**CORE-A05 未勾选**。本增量只证明
`0xA387C0`（纵向）、`0xA39040`（横向/表面）、`0xA35D60`（集气）可以在同一个
`WebAssembly.Instance` / `WebAssembly.Memory` 中读取同一份 canonical 车辆状态，并按
原生帧链的相对顺序连续执行；它还没有替换生产 TS 物理，也没有完成完整 core ABI /
指针翻译表。

- 基线：`1a9ab2ab754201016b834ecd7b183999d3e5ff25`（`feat/gf3044-wasm-integration`
  上已验收的三核；当前 `main@ec82dfa2` 尚未包含它）。
- 分支：`feat/gf3044-core-shared-state`
- 工作树：`/Volumes/INTEL/Projects/kart-rider-remake/kart-rider-web-core-shared-state`
- 生产开关：未改；默认路径仍为 off，`src/` 不引用共享模块。

## 1. 原生调用顺序与边界

GF3044 `0xA34B40` 帧函数的 asm 证据：

```text
0xA3528D  call 0xA387C0   纵向驱动
0xA352C2  call 0xA39040   横向/表面力
0xA35370  call 0xA35D60   漂移集气
```

因此在三核都被调用的正常分支里，相对顺序是 **A387C0 → A39040 → A35D60**。
`0xA35264` 的 `[ebp-5]` 来自 `this+0x1cc == 2 || 3`（门控字节，语义仍属
`inferred`）；该字节非零时会跳过 A38550/A387C0/A39040，但 A35D60 仍会执行。
本实验只建模正常分支的三核相对顺序。

三核之外没有被本切片建模的调用：

- A387C0 之前：`0xA38550`
- A39040 与 A35D60 之间：`0xA3B750`、`0xA3AC60`、`0xA3AE60`、`0xA3B0E0`、
  `0xA3BBA0`、`0xA3BEA0`、`0xA362E0`、`0xA365B0`、`0xA3BF10`
- A35D60 之后：`0xA36000`、`0xA41900`、`0xA410A0` 等

这些函数的力发射、累加器应用/清零、漂移事件清理等副作用没有进入本切片。

当前 Web 生产路径的顺序是 **横向 → 纵向 → 集气**：

- `src/game/vehicle.ts:1282` 横向 `wasmKernel.step(...)`
- `src/game/vehicle.ts:1356` 纵向 `stepGf3044Drivetrain(...)`
- `src/game/vehicle.ts:1583` 集气 `fillDriftGauge(...)`

本分支**没有改生产顺序**。共享模块按原生相对顺序执行；生产路径的顺序差异是
剩余风险，必须等完整 A34B40 帧链接线时统一。

## 2. Canonical 状态与数据所有者

`wasm-src/gf3044_core_shared_abi.h` 定义 `gf3044_core_state`：147 个 4 字节字段，
共 **588 B**，无指针、无填充。字段按“宿主每步输入 / 横向调校 / 纵向几何与门控 /
共享原生字段 / 输出”分组。

### 2.1 共享原生字段

| Canonical 字段 | 原生偏移 | 三核中的别名 | 单位/语义 | 证据 |
|---|---|---|---|---|
| `dt` | 参数 | A387C0 `dt`、A39040 `dt`、A35D60 `dt` | s | asm |
| `throttle` | `+0xa04` | A387C0 / A39040 | 0..1 | asm |
| `brake` | `+0xa10` | A387C0 only | 0..1 | asm |
| `v_forward` | `+0xa5c` | 三核 | m/s | asm |
| `v_lateral` | `+0xa60` | 三核 | m/s | asm |
| `speed_world` | `+0xa70` | A387C0 / A39040 | m/s | asm |
| `mass` | `+0x970` | A387C0 / A39040 | kg | asm |
| `drift_input` | `+0xa74` | A387C0 `a74`、A39040 `drift_input` | 0/1 byte | asm |
| `slip_state` | `+0xa7c` | A387C0 `st_a7c`、A39040 `slip_state` | 0/1 byte | asm |
| `acc_x/y/z` | `+0x5fc` | A387C0 `acc_*`、A39040 `acc5fc_*` | 世界力累加器 | asm |
| `field_6bc` | `+0x6bc` | A387C0 `g_6bc`、集气文档 `per_drift_cap_6bc` | 见 §2.2 | asm 读取 / 语义部分 inferred |
| `field_b44` | `+0xb44` | A387C0 `g_b44`、集气文档 `drift_cap_b44` | 见 §2.2 | asm 读取 / 语义部分 inferred |
| `phase_e00` | `+0xe00` | A387C0 `st_e00`、A39040 `e00_phase`、A35D60 `gauge_state_e00` | 0/1 相位字节 | inferred |
| `drift_event` | `+0xa9c` | A39040 写、A35D60 读 | 0/1 | asm |

其余字段是单核私有：A39040 的转向/滑移/表面行、A387C0 的轴向/相位/限速表、
A35D60 的 `gauge_mode_1cc`/`gauge_flag_188`/`drift_max_gauge` 等。完整顺序见
`wasm-src/gf3044_core_shared_abi.h` 与 `experiments/gf3044-shared-state/layout.mjs`。

### 2.2 `+0x6bc` / `+0xb44` 的证据边界（**未猜值**）

这两个偏移在同一个原生车辆对象上只有一个值，但现有两份已验收证据的“用法”不同：

- A387C0 的 oracle fixture 把 `g_6bc` 当成折叠后的驱动力量（例如
  `forwardAccel=2150..2400 N`），`g_b44` 固定为 1；`g_6bc * g_b44` 直接进入牵引力。
- 集气调研记录漂移入口 `this+0x6bc := 6000.0`（本次漂移快照），并指出 A387C0
  会读 `getter(+0x6bc) × getter(+0xb44)`；但 `0xA35D60` 本身不读 `+0x6bc` 或
  `+0xb44`。
- 两侧的精确单位/角色桥接仍是 `inferred`。本实验的 canonical 只保留一个
  `field_6bc`/`field_b44`；融合场景按 A387C0 已验收 fixture 填
  `field_6bc = profile.forwardAccel`、`field_b44 = 1`。这不是宣称 6000 快照已解决；
  若后续 trace 证明同一状态下 getter 返回 6000，必须重新推导该字段，不能让两个
  消费者各自持有不同副本。

## 3. 共享模块与 ABI

- 源：`wasm-src/gf3044_core_shared.c` 原样 `#include` 三份已验证 C 内核
  （仅把 drivetrain 的 local `gf_minf` 重命名以避免同翻译单元冲突）。
- 构建：`node wasm-src/build-core-shared.mjs`
- 产物：`experiments/gf3044-shared-state/gf3044-core-shared.wasm`
- 内存：1 个 export `memory`，3 pages（196,608 B）。
- Imports：0。
- 导出：三核函数 + 三个旧 state-size 函数 + `gf3044Core{StateSize,StateOffset,
  StorageBytes,Reset,ResetAt,Step,StepAt,CopyBytesPerStep,LastCopyBytes,
  AbiVersion}`。
- Canonical base：`0x20000`；预留 0x1000 B；slot A=`0x20000`，slot B=`0x2024c`。
- C 内每步映射（字段数 × 4）：

```text
core -> drivetrain   232 B  (58 fields)
drivetrain -> core    36 B  ( 9 mutable fields)
core -> vehicle      416 B  (104 fields)
vehicle -> core      120 B  ( 30 mutable fields)
gauge -> core         20 B  (  5 mutable fields)
合计                 824 B/step
```

## 4. 归档 oracle 回放

脚本：`experiments/gf3044-shared-state/replay-vectors.mjs`
结果：`vector-results.json` / `vector-results.csv`

每个核都同时对照：

1. 该核的独立 wasm（原 `gf3044-core.wasm` / `gf3044-drivetrain.wasm` /
   `gf3044-gauge.wasm`）；
2. 共享模块中的同名导出；
3. 已归档 native 输出（横向/集气 `native.json`；纵向 `native-results.csv` +
   确定性 `gen-states.mjs`）。

| 核 | 状态数 | 共享 vs 独立（全字段） | 共享 vs 归档输出 | 分支/行 |
|---|---:|---:|---:|---:|
| A39040 横向 | 226（synthetic 180 / telemetry 46） | 23,504 / 23,504 | 6,328 / 6,328（28 字段） | 226/226 行 |
| A387C0 纵向 | 291（traction 31、brake 25、coast 12、reverse 14、downhill 14、telemetry 195） | 16,878 / 16,878（58 字段） | 2,037 / 2,037（7 输出） | branch 291/291 |
| A35D60 集气 | 157 | 16,328 / 16,328（104 字段） | 942 / 942（6 比较） | 157/157 行 |

集气分支覆盖（与归档一致）：gated 15、`3×` 32、`1.5×` 46、reciprocal 60、
maxGauge 捷径 4。三核合计 **66,017 / 66,017** 项逐位一致（`Object.is`，含 -0；
NaN==NaN）。

纵向 `native.json` 没有提交在仓库里，但 `native-results.csv` 的 291 行和
`gen-states.mjs` 的确定性输入足以重放；脚本会检查 states/CSV 行数一致，缺失
telemetry 时直接失败而不是静默减状态。

## 5. 连续子步、边界拷贝与复位隔离

脚本：`experiments/gf3044-shared-state/continuous.mjs`
结果：`continuous-results.json`、`continuous-a.csv`、`continuous-b.csv`

### 5.1 连续子步

- A：cotton6 S7，surface 0，dt=0.002，初始 `trigger=1`、`trigger_timer=0.2`，
  400 子步。第 99 步 `drift_event` 置 1；集气分支计数
  gated 99、`3×` 99、`1.5×` 150、reciprocal 52。
- B：retro L3，surface 2，200 子步（100 牵引 + 50 刹车 + 50 牵引）。
- 共享路径与“独立三模块 + JS canonical 映射”逐位比较：
  A 29 字段 × 400 = 11,600/11,600；B 29 × 200 = 5,800/5,800。
- 本实验的 host 只做最小合成积分：用 `acc` 的**每步增量**更新
  `v_forward/v_lateral`，用 `yaw_torque` 更新 `yaw_rate`。`+0x5fc` 的累加器在
  本切片没有原生 apply/reset，所以 CSV 里的 `acc_*` 会持续变大；这是未建模的
  帧链副作用，不是数值错误。真实接线必须补 `0xA3BF10` 等应用/清零点。

### 5.2 边界拷贝（实测）

| 路径 | 每步 JS ↔ WASM |
|---|---:|
| 共享 canonical：12 个 host 输入 | 48 B |
| 共享 canonical：29 个输出读取 | 116 B |
| **共享 host 边界合计** | **164 B/step** |
| 共享 C 内部 canonical ↔ 各核 ABI | 824 B/step |
| 对照：三个独立模块全 struct 写+读 | 2,128 B/step |

浏览器 120 步实测 19,680 B，正好 164 B/step。关键点：**不是**“共用内存但每步仍由
TS 倒全部字段”。TS 每步只写 12 个输入、读 29 个输出；持久化的
`acc`、`timer_a00`、`c0`、漂移计数/linger/trigger/event、转向历史、blend/timer、
集气累计都留在共享内存中，由 C 内部做 824 B 的显式映射。

### 5.3 两车/两场复位隔离

同一 memory 的两个 slot：

- A=`0x20000`（cotton6 S7 / surface 0）
- B=`0x2024c`（retro L3 / surface 2）

验证：

1. 先分别跑 A 400 步、B 200 步；
2. reset 两槽，读回所有 canonical 字段，均为 0（无 -0/残留）；
3. 重新装载后交错执行 A 400 步 + B 200 步，与第一次结果逐位比较：
   A 11,600/11,600，B 5,800/5,800；
4. A 跑完后对 A 做字节快照，执行 B 20 步，A 的 588 B 完全不变；
5. reset A 后，B 的 588 B 完全不变。

## 6. 浏览器单实例/单内存

脚本：`experiments/gf3044-shared-state/browser-shared-state.mjs`
结果：`browser-results.json`

- 专用 Vite：`127.0.0.1:4381`，`strictPort: true`，独立临时 `cacheDir`；
  不占用 5173。
- 页面只调用一次 `WebAssembly.instantiate`；`WebAssembly.Module.imports == 0`；
  模块只有 1 个 memory export，3 pages；canonical 588 B。
- A 120 步：step 99 首次 `drift_event`，集气 gated 99 + `3×` 21。
- B 40 步：无 trap；A 槽字节不变；reset A/B 全零；边界 164 B/step。
- 本机 Playwright 固定的 chromium bundle 未安装，脚本使用本机 Chrome
  (`channel: "chrome"`) 进行 headless 验证；这只是测试启动方式，不涉及 Windows
  或正在运行的 KartRider。

## 7. 默认路径相同性

脚本：`experiments/gf3044-shared-state/default-path.mjs`
结果：`default-path-results.json`

- `resolveGf3044WasmFlags("")` → `physics/lateralKernel/drivetrain/gauge` 全 false，
  `source="default"`。
- `src/` 中没有 `gf3044-core-shared` / `gf3044CoreStep` /
  `gf3044CoreStateOffset` / `gf3044_core_shared` 的引用。
- 生产入口仍走原三个独立适配器；共享模块只在 `wasm-src/` 与 `experiments/`
  出现。

验证命令（本分支实测）：

```bash
npx tsc --noEmit
npm run build
npx playwright test tests/kart-tuning.spec.ts tests/kart-runtime.spec.ts \
  tests/boosts.spec.ts --reporter=line
npx playwright test tests/gf3044-wasm-core.spec.ts \
  tests/gf3044-wasm-drivetrain.spec.ts tests/gf3044-wasm-gauge.spec.ts \
  --reporter=line
npx playwright test tests/gf3044-wasm-default.spec.ts --reporter=line
```

结果：`tsc`/build 通过；整车回归 34/34；三核回归 18/18；默认路径 8/8。

## 8. 仍由 TS 持有的状态

本实验把“三核可见的持久状态”放进 canonical，但以下仍由 TS/宿主持有，未迁入
共享内存：

- 位置、朝向、速度向量、世界坐标、赛道进度；本实验只把 `v_forward`、
  `v_lateral`、`speed_world`、`yaw_rate` 每步写入。
- 悬挂/接地/坡面采样、四轮支撑、质量/几何/轴向的解析与变换（本实验以固定
  fixture 载入一次）。
- 车辆调校解析（`kart-tuning.ts`）、`maxSteerDeg`、grip/brake/加速/漂移参数。
- 漂移输入状态机的按键锁存、自动滑移判定、触发/linger 的宿主侧策略（部分由
  横向核内部更新）。
- 力累加器的原生 apply/reset、世界矩阵、碰撞/墙体响应。
- 集气的 pending/committed/n2o 库存、满槽入账事件、HUD 满闪/图标点亮。
- 车辆/场次切换、reset 策略、回放/确定性调度。

换句话说：canonical 是“三核 ABI 的单一状态所有者”，不是“整个车辆对象已经
WASM 化”。若后续要接生产默认路径，必须先把这些 TS 状态的写入点收敛到同一
canonical，再验证顺序与边界。

## 9. 未验证项与风险

- A34B40 中三核之外的其他车辆更新调用没有建模；`+0x5fc` 的应用/清零、
  `drift_event` 在漂移结束后的清理、满槽/库存转换仍由 TS 或未来切片处理。
- `+0x188`、`+0x1cc`、`+0xe00` 的精确语义仍是 `inferred`；本实验按已验证
  gauge fixture 置 `gauge_flag_188=1`/`phase_e00=0`，不宣称完整相位机。
- `+0x6bc` 的 6000 漂移快照与 A387C0 折叠驱动力的桥接未解决（§2.2）。
- surface 1 行仍未直接采样；surface 2 的 `rec_front_add`/`rec_rear_add` 使用
  现有测试的中性 fixture，不是原生逐字段采样。
- 本实验的 400/200 步是合成场景；195 条纵向 telemetry 和 46 条横向 telemetry
  已进入归档回放，但没有把 P3-A 新 trace 直接作为共享 core 的逐帧输入。
- 生产顺序仍是横向→纵向→集气；本切片没有改生产开关、`game.ts`、5173 或 Windows。

## 10. 复跑

```bash
node wasm-src/build-core-shared.mjs
node experiments/gf3044-shared-state/smoke.mjs
node experiments/gf3044-shared-state/replay-vectors.mjs
node experiments/gf3044-shared-state/continuous.mjs
node experiments/gf3044-shared-state/default-path.mjs
node experiments/gf3044-shared-state/browser-shared-state.mjs
```

`node_modules` 在本工作树是本地 symlink（未提交）；构建产物
`experiments/gf3044-shared-state/gf3044-core-shared.wasm` 是本分支的提交物。
