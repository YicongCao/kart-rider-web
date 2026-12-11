# GF3044 三核共享状态影子接入（正常练习房）

状态：开发开关下的影子实验完成，第二段集成已合入 `decbed26`；默认关闭，
**CORE-A05 未勾选**。本增量把
`0xA387C0`（纵向）、`0xA39040`（横向/表面）、`0xA35D60`（集气）放进同一个
`WebAssembly.Instance` / `Memory`，在正常练习房的每个 2 ms 子步并行运行一份
只读影子计算。它不施加力、不修改车辆状态、不改变默认路径，也不提前接管
三核开关。

- 基线：`7253fab7`（第一段 QA 回；其基线为 `11d4053e` 正常练习房）
- 已合入：`decbed26`（漂移窗口 off 路径修复），合并提交 `18b5fa63`
- 实现提交：`4b6eff9f`
- 分支：`integration/gf3044-core-shadow-drift-window`
- 工作树：`/Volumes/SNDK/private-tmp/gf3044-core-shadow-integration`
- 入口：`?gf3044CoreShadow=1`；与现有 `?gf3044Wasm=1` 组合时，旧三核正常施力，
  共享核只做影子；单独使用时，旧 TS 横向路径正常施力，共享核仍只做影子。

## 1. 同帧快照与调用顺序

`KartVehicle.step()` 在旧横向/纵向调用之前抓取一份子步快照：时间、`dt`、油门/
刹车、前后/横向速度、横摆角速度、转向目标、车身轴、接地点法线、线性速度、
漂移状态、调校参数和力输入都在同一个子步起点读取。旧路径执行完后，影子用
同一份快照调用共享核；唯一的事后输入是旧路径刚算出的
`gaugeForwardVelocity` / `gaugeLateralVelocity`，这与旧集气适配器的调用点一致。
窗口剩余秒数、漂移 `latch` 和 `drift_event` 也在这个起点抓取：窗口/事件取自
活动核在旧 A39040 调用前的历史，锁存取自同一 `driftState`；活动核与影子共享
这两段输入，而不是各自读取一个已经推进过的状态。

执行代码顺序：

```text
KartVehicle.step(partialStep, input)
  ├─ 抓 shadowStart（旧横向调用前）
  ├─ 旧横向路径（WASM 或 TS）
  ├─ 旧纵向路径（WASM 或 TS fallback）
  ├─ 旧集气路径（WASM 或 TS fallback；得到 post-integration 速度）
  ├─ shadow.step(shadowStart + 旧集气结果)
  │    └─ 共享 WASM：A387C0 -> A39040 -> A35D60
  └─ 旧路径的积分/位置更新继续使用旧结果
```

影子只写共享模块自己的线性内存（canonical slot）和调试 trace，不回写
`KartVehicle` 的任何字段。`GF3044_WASM_FLAGS.shadow` 默认 `false`，只有
`?gf3044CoreShadow=1` 打开；它不会自动打开旧三核。

共享核内部按原生相对顺序 `A387C0 -> A39040 -> A35D60` 执行；当前 Web 旧路径是
`横向 -> 纵向 -> 集气`。因为影子不施力，这个顺序差异只影响影子内部的累加器
观察，不影响旧路径；完整帧链统一仍是后续 CORE-A05 工作。旧纵向路径因漂移/
回退门控而不调用时，影子改走仅影子使用的
`gf3044CoreStepAtWithGaugeInputsNoDrive`，跳过共享核自己的 A387C0，避免内部
历史领先于参考；普通入口仍执行 `A387C0 -> A39040 -> A35D60`。

## 2. 输入映射、canonical 与集气门

每个子步宿主写 48 个字段（192 B；其中 `acc_x/y/z` 每步清零，
`drift_input/trigger/trigger_timer/linger/slip_state` 和
`gauge/gauge_elapsed/gauge_flag_188/gauge_mode_1cc/drift_max_gauge` 以及
`miniboost_latch/miniboost_window/drift_event` 每步从 TS/活动核同步），读 27
个字段加 16 个 trace 字段（172 B）；首步写完整 canonical 588 B。
字段分组见
`wasm-src/gf3044_core_shared_abi.h` 与
`experiments/gf3044-shared-state/layout.mjs`。

关键映射：

| 共享字段 | 影子输入/来源 | 说明 |
|---|---|---|
| `dt` | `partialStep` | 2 ms 固定子步；保留 f32 传入值 |
| `v_forward` / `v_lateral` | 快照前后/横向速度 | 横向核和纵向核使用 |
| `max_steer_deg` | `spec.maxSteerDeg` | **修复点**：首版 `initialState` 遗漏，导致转向恒 0；已加入初始化 |
| `drift_input` / `trigger` / `trigger_timer` / `linger` | 同一子步漂移快照 | 与旧横向核同起点 |
| `field_6bc` | `driveForceN`（折叠驱动力量） | 供 A387C0；集气核不读该字段。与 +0x6bc 的 6000 快照语义桥接仍是 inferred |
| `field_b44` | 1 | 与现有 A387C0 fixture 一致 |
| `gauge` / `gauge_elapsed` | 旧集气调用前的 `pendingGauge` / `driftGaugeElapsed` | 保证同一入账起点 |
| `gauge_flag_188` | 旧路径是否进入集气调用 | inferred Web 接线 |
| `gauge_mode_1cc` / `phase_e00` | 0 | 无 TS 等价相位机；沿用适配器的中性值 |

`+0xa7c` 在活动核里有一个字段重叠：A387C0 把它当原始自动滑移字节读取，
A39040 则把 `输入 || 滑移 || linger > 0` 折进自己的 `was_active_or_slip`
门。集成分支只在共享 C 包装层对 A39040 的局部 `vehicle` 副本折叠，A387C0
仍从 canonical 读取原始 `slipDetected`；否则纵向累加器会整体偏离（修复前
`acc_x/acc_z` 362 项、累加器 724 项分歧）。

第二段输入对齐来自 `decbed26`：当旧纵向路径触发 fallback 时，影子不再推进
共享 A387C0 历史，而是调用 no-drive 入口直接执行 A39040/A35D60。这样影子
与参考在同一步都从相同的纵向历史起点出发，避免“内部历史领先”被误报成
物理分歧。该入口只由影子使用，三条普通导出入口的行为不变。

集气阶段有一个**仅影子调试用**的覆盖入口
`gf3044CoreStepAtWithGaugeInputs(ptr, vForward, vLateral, driftEvent)`：它只在
调用 `A35D60` 前覆盖局部 `vehicle` 副本的集气速度和事件，不污染 A39040 的
canonical 状态。原因是旧 Web 集气适配器在 `driftPhase != none` 时传入
`driftEvent: 1`，而原生 A39040 在 trigger 期的 `drift_event` 仍为 0；不做这个
覆盖会把适配器的 inferred 门差异误报成核心分歧。该覆盖已写入文档，不宣称是
原生事件语义。

首版影子还曾漏掉 `slip_force_640` 的初始 0；已补为显式 0。之后该字段由共享
内存中的原生历史持有，宿主不再每步倒回。

## 3. ABI、trace 与边界字节

- 共享产物：`experiments/gf3044-shared-state/gf3044-core-shared.wasm`
- SHA-256：`5fa796e57a33d004eab440f212dd59ba182ce989aa8e53fd9f75c8976d57828f`
- 大小：9,364 B；1 个 `memory` export，3 pages，0 imports
- canonical：147 个 f32 = 588 B；base `0x20000`
- 每步 C 内部映射：824 B（232 + 36 + 416 + 120 + 20）
- 宿主每步：写 192 B + 读 172 B（含 64 B trace）= **364 B/子步**
- trace：`gf3044CoreTraceOffset()` 指向 `base+0xF10`，16 个 f32：
  纵向 acc、`timer_a00`、横向 acc、力/滚转/阻力/事件/status、集气 elapsed/gauge/status

`gf3044CoreCopyBytesPerStep()` 仍是 C 内部 824 B；`gf3044CoreLastCopyBytes()` 可由
调试入口读取。浏览器和离线实验都记录到 364 B/步；这不是“共用内存后仍每步由 TS
倒全部字段”：48 个写字段只覆盖输入、每步清零和 TS 可观测状态，另有 99 个
canonical 字段不每步写回。

### 3.1 每步写、持久字段与未比较字段

- **48 个每步写字段**：时间/速度/姿态轴、油门/刹车、质量/表面、转向目标、
  漂移输入与 trigger/linger/slip 状态、`acc_x/y/z`（每步清 0）、集气
  `gauge/gauge_elapsed` 与 `gauge_flag_188/gauge_mode_1cc/drift_max_gauge`，
  以及本段新增的 `miniboost_latch/miniboost_window/drift_event`。后三个字段
  本来就存在于 canonical 588 B 中，本段只是把它们从“原生历史独占”改为每步
  同步，避免共享核与活动核从不同的窗口/事件起点出发。
- **99 个不每步写字段**：73 个初始/调校/几何/表面常量（`max_steer_deg`、
  `front_grip/rear_grip`、`rec_*`、`g_*`、`c634/c638/b63c` 等）和 26 个动态
  原生字段：`slip_force_640`、`drivetrain_branch/status`、
  `field_b44`、`phase_e00`、`flag_6b9`、`drift_cnt/rate/limit`、`steer`、
  `time_prev_drift`、`front_force`、
  `rear_force`、`lateral_force`、`yaw_torque`、`roll_torque`、`corner_draw`、
  `drift_intensity`、`lateral_status`、`drift_event_fired`、`blend_a30/a34`、
  `timer_ac4`、`gauge_charge/branch/status`。这些动态值由共享内存持有；其中
  `acc_*` 例外，它每步由宿主清零后在 C 内重新累加。
- **27 个读取字段**：11 个横向字段、4 个纵向/timer 字段、5 个集气字段、
  3 个 `acc_*` 和 4 个额外状态。当前明确比较的是横向 11、纵向 4（仅旧纵向
  WASM 时）、集气 5（仅旧集气 WASM 时）、累加器 6，以及新增的
  `nativeState` 3（latch/window/event，仅横向参考为 WASM 时）。**未比较**的
  读取字段剩 4 个：`drift_cnt`、`lateral_status`、`drivetrain_branch`、
  `drivetrain_status`。旧路径 fallback 时纵向/累加器参考不存在，不能把 TS
  值填进去冒充比较。

本段把 QA 的 **184 个 ±0** 独立复算出来并单列：`exact`（`Object.is` 相等）、
`signedZero`（数值相等但 `-0`/`+0` 位型不同）、`numericMismatch`（数值不等）
三个计数器互斥。九组严格对照共 103,724 项：103,540 exact、184 signedZero、
0 numericMismatch；184 项全部位于 `airborne` 组的横向 `roll_torque` 92 项和
`corner_draw` 92 项。`firstDivergence` 不包含 ±0，另设 `firstSignedZero`。
因此九组不再是“全字段 bit-exact”，但没有任何数值分歧。

## 4. 对照结果

### 4.1 归档 oracle 回放

重建后重跑：

```bash
node experiments/gf3044-shared-state/replay-vectors.mjs
```

结果：三核合计 **66,017 / 66,017** 项逐位一致（`Object.is`，含 -0；NaN==NaN），
与独立三模块和归档 native 输出一致。集气分支：gated 15、`3×` 32、`1.5×` 46、
reciprocal 60、maxGauge 捷径 4。

### 4.2 连续子步与场景

`experiments/gf3044-core-shadow/run.mjs` 使用正常 `KartVehicle` 路径（旧三核
WASM 打开、影子打开），结果在 `playback-results.json`：

| 场景 | 子步 | 横向比较 | 纵向比较 | 集气比较 | 累加器比较 | nativeState | 最早分歧 |
|---|---:|---:|---:|---:|---:|---:|---|
| 直线 | 300 | 3300/3300 | 1200/1200 | 未调用 | 1800/1800 | 900/900 | 无 |
| 入漂 | 200 | 2200/2200 | 旧路径 fallback | 1000/1000 | 未比较（纵向 fallback） | 600/600 | 无 |
| 松漂 | 820 | 9020/9020 | 2800/2800 | 1505/1505 | 4200/4200 | 2460/2460 | 无 |
| 二次入漂 | 970 | 10670/10670 | 2800/2800 | 2255/2255 | 4200/4200 | 2910/2910 | 无 |
| 重开隔离 | 80 | 880/880 | 320/320 | 未调用 | 480/480 | 240/240 | 无 |
| 低速停车 | 3420 | 37620/37620 | 13200/13200 | 1505/1505 | 19800/19800 | 10260/10260 | 无 |
| 窗口消费 | 169 | 1859/1859 | 32/32 | 845/845 | 48/48 | 507/507 | 无 |

松漂在释放开始后的第 181 个子步离开 `active`，最终 `driftPhase="none"`；二次
入漂仍逐位一致。入漂/松漂期间旧纵向路径按设计 fallback，故累加器不做虚假对照；
直线和松漂退出后的累加器均精确。窗口消费场景是“入漂→抬油 8 步→补油 40 步”：
影子记录到 `windowGrant=2`、`host.windowConsumed=1`、`miniBoostCount=1`，
`boostKind="drift"`，活动的 A39040 与影子窗口转换计数完全一致。

### 4.3 真实浏览器练习房输入

`tests/gf3044-core-shadow.spec.ts` 的浏览器用例启动独立 Vite（随机 loopback
端口，避开 5173 与 4178），用正常菜单 F5 进入城镇 `village` / `cotton1` 练习房，
用真实 DOM 键盘事件：

- 直线：按住 `ArrowUp` 到约 105 km/h；
- 入漂：按住 `ShiftLeft` + `ArrowRight` 到 `drifting` 且 gauge > 0；
- 松漂：释放 Shift/Right，等待 `driftPhase="none"`；
- 重开：Escape 后点“重新开始”，再以 `ArrowUp` 起步。

代表性一次运行（`browser-practice-results.json`）：

| 检查点 | 子步 | 覆盖 | 比较结果 | 字节 |
|---|---:|---|---|---|
| 直线起点 | 291 | 横向 291 WASM / 纵向 291 WASM / 集气跳过 | 横向 3201、纵向 1164、累加器 1746、nativeState 873 全 exact | 364 / 824 |
| 直线末 | 800 | 同上 | 横向 8800、纵向 3200、累加器 4800、nativeState 2400 全 exact | 364 / 824 |
| 入漂 | 808 | 横向 808 WASM、纵向 5 fallback + 803 WASM、集气 5 WASM | 横向 8888、纵向 3212、集气 25、累加器 4818、nativeState 2424 全 exact | 364 / 824 |
| 松漂结束 | 1108 | 横向 1108 WASM、纵向 9 fallback + 1099 WASM、集气 301 WASM + 807 skipped | 横向 12188、纵向 4396、集气 1505、累加器 6594、nativeState 3324 全 exact | 364 / 824 |
| 重开后 | 208 | 横向/纵向各 208 WASM（新实例） | 横向 2288、纵向 832、累加器 1248、nativeState 624 全 exact | 364 / 824 |

真实输入下车辆子步数与影子步数 **509/509**（采样段差 < 1 子步），所有检查点
`firstDivergence = null`，`signedZero = 0`。重开瞬间旧 `vehicle` 已替换、
影子尚未步进，统计为 `null`；随后新车辆从 0 开始，`resets=1`、208 步、
比较次数严格等于 `208×11` / `208×4` / `208×3`，没有旧计数残留。

另有一条真实键盘窗口消费用例：入漂后抬油 20 ms 再补油，窗口授予 2 次、
`host.windowConsumed=1`、`miniBoostCount=1`、`boostKind="drift"`；833 子步的
各分区全 exact（横向 9163、纵向 3228、集气 220、累加器 4842、nativeState
2499），0 错误。

### 4.4 九组严格全字段对照

`experiments/gf3044-core-shadow/strict-analysis.mjs` 用同一组正常 `KartVehicle`
脚本，把参考（旧 Web 路径）与影子（共享 C 三核）分成 `lateral`、`drivetrain`、
`gauge`、`accumulator`、`nativeState` 五个分区。结果写入
`strict-results.json` / `strict-results.csv`：

| 组 | 子步 | compared | exact | signedZero | numericMismatch |
|---|---:|---:|---:|---:|---:|
| straight | 300 | 7200 | 7200 | 0 | 0 |
| driftRelease | 1200 | 28305 | 28305 | 0 | 0 |
| fullGauge | 700 | 16805 | 16805 | 0 | 0 |
| fullGaugeBoundary | 20 | 480 | 480 | 0 | 0 |
| driftReleaseDev | 820 | 19985 | 19985 | 0 | 0 |
| restart | 80 | 1920 | 1920 | 0 | 0 |
| airborne | 400 | 8404 | 8220 | 184 | 0 |
| collision | 400 | 9600 | 9600 | 0 | 0 |
| collisionDrift | 500 | 11025 | 11025 | 0 | 0 |
| **合计** | 4,420 | **103,724** | **103,540** | **184** | **0** |

九个场景的车辆 `state` JSON 逐步对照也是 0 mismatch。`airborne` 的 184 个 ±0
定位到横向 `roll_torque` 92 项、`corner_draw` 92 项；这是旧 TS fallback 与共享
C 在腾空/零值路径上的符号位差异，不是数值误差。严格口径没有把 ±0 折进 exact，
也没有把任何数值不等项藏进 signedZero。

参考仍是旧 Web 路径（含可选 WASM 核），不是 GF3044 原生整车 oracle；`nativeState`
参考来自活动独立 A39040 的输出，不是 GF3044 原生 A39040 的逐位 oracle。

### 4.5 P3563 代理实态补充

P3-A 的 `feat/gf3044-p3-telemetry@a739110b` 已提交 P3563 实机 trace；GF3044
客户端仍卡登录验证码，不能用 P3563 的 RVA/字段当 GF3044 oracle。本分支另做
`experiments/gf3044-core-shadow/p3563-proxy.mjs`：

- 取 `straight_town` seq 5336、`corner11` seq 52466/52467 的真实速度/转向/
  漂移/轴向状态；`v_lat` 是已知无效的 +0xAE0 denormal，按provenance用
  `dot(velocity, right)` 计算横向速度；
- 调校仍用 GF3044 cotton6，输入送入已验收的 GF3044 C 三核；
- 只对照“共享单实例 vs 三个独立模块”，不冒充 GF3044 native oracle。

结果：3 行共 **62/62** 项一致，0 mismatch；直线行覆盖横向/纵向/累加器/
nativeState，两行入漂覆盖横向/集气/nativeState（纵向按旧路径 fallback）。证据写入
`p3563-proxy-results.json`。这组只能说明真实状态量级下共享接线没有破坏已验收
内核，不能证明 P3563 与 GF3044 物理同版。

## 5. 力累加与清零顺序

共享 trace 显示原生顺序是：

```text
A387C0: drive_acc_*（并写 timer_a00）
A39040: lateral_acc_* = drive_acc_* + 本步横向/阻力累加
A35D60: gauge 只读本步状态
```

影子在直线/松漂段把 `acc_x/y/z` 与旧路径“纵向力 + 横向独立累加器”的合成逐位
比较，均 exact。入漂/自动滑移时旧纵向路径本来 fallback，不能用 TS 驱动值填入
累加器参考，因此覆盖统计明确记为 `oldDrivetrainFallback`，累加器不比较；这不是
把缺失数据当成通过。

宿主侧本切片没有应用或清零 `+0x5fc`；真实 apply/reset 仍是后续帧链工作。共享
核内部每步会清零并累加自己的调试 trace，但不影响旧路径。48 个写字段中的
`acc_x/y/z` 每步由宿主清零后，在 C 内按 `A387C0 -> A39040` 的顺序重新累加；
漂移/集气状态每步从同一子步快照同步，不把上一子步的 TS 值当作新输入。

## 6. 窗口/latch/事件：授予、清除、消费与所有权

| 状态 | 授予/置位 | 清除/消费 | 本切片所有者 |
|---|---|---|---|
| `+0xadc` latch | A39040 在 `was_active_or_slip` 退出且当前无漂移输入时，按当前 `v_forward` 重写 | A39040 低速/自动滑移换面路径清零；TS 漂移按下时按 `v_forward` 锁存 | 共享 C canonical；TS `entryWasForward` 是每步镜像 |
| `+0xad0` 窗口 | A39040 仅在旧窗口精确等于 0 时写 `0.5 s` | A39040 自动滑移换面写 0；TS 绝对截止时刻倒计时；油门按下边沿在 A39040 之前清窗口并启动小喷 | 授予/清除：A39040；倒计时/消费：TS |
| `+0xa9c` `drift_event` | A39040 在 trigger 过期/低速度等路径写入 | A39040 清零 | 共享 C canonical，每步由活动核历史同步 |
| 集气 `driftEvent=1` | Web 集气适配器在 `driftPhase != none` 时传入 | — | Web `inferred` 接线，不是原生 A39040 事件 |

统计分开记录，不把不同所有者的动作混成一个数：

- `transitions.reference` / `transitions.shadow`：两侧各自看到的 latch
  grant/clear、window grant/clear、driftEvent set/clear。九组离线场景、真实
  浏览器直线/入漂/松漂/重开检查点和窗口消费用例中，两侧计数全部相等。
- `transitions.host`：TS 侧 `latchSetByInput`、`windowConsumed`、
  `windowExpired`、`windowClearedLowSpeed`。真实键盘窗口消费实测
  `windowGrant=2`、`windowConsumed=1`、`miniBoostCount=1`；TS 的消费不会被
  误计为 A39040 的窗口清除。
- 低速度清窗仍是旧 TS 行为，没有 A39040 `+0xad0` 清零的静态证据；本切片保留
  旧行为并标 gap，不把它写成原生窗口清除。

## 7. 隔离与默认路径

- `resetPose` / `restorePhysicsSnapshot` 调用影子 `reset()`，canonical slot 清零，
  stats 的 `steps`、比较计数、转换计数、最早分歧/±0 清零；`resetCount` 保留
  用于诊断。
- 正常“重新开始”会替换车辆实例；浏览器实测新实例从 0 累计，旧实例的 1108 步
  不会带入；新实例 208 步、`resets=1`，比较次数严格等于 `208×11`/`208×4`/
  `208×3`。
- 默认 off 的单测把阴影开关开/关两辆车跑同一 800 步脚本，车辆 `state` JSON
  完全相同；`?gf3044CoreShadow=1` 解析为仅 `shadow=true`，旧三核开关仍为 false。
- 影子适配器当前只使用一个 canonical slot；当前单人练习房只有一个活动车辆。
  若未来同页多车同时开启影子，必须分配独立 slot，不能共用同一 base。

## 8. 版本差异、inferred 与未验证项

- 基线 `7253fab7` + `decbed26` 是 Web 正常练习房接线，不是 GF3044 原版帧循环；
  影子比较的是“当前 Web 旧三核/TS 路径”与“共享 C 三核”，不是 GF3044 原生
  整帧。
- 原生相对顺序 `A387C0 -> A39040 -> A35D60` 与 Web `横向 -> 纵向 -> 集气` 不同；
  影子按原生顺序，旧路径不改。
- `nativeState` 的参考是活动独立 A39040 的输出，不是 GF3044 原生 A39040 的
  逐位 oracle；它证明共享接线与活动核同输入同输出，不证明原生函数已在此
  场景逐位对照。
- 集气 `driftEvent=1` 的 trigger 期覆盖来自 Web 适配器的 inferred 接线；原生
  A39040 的 `drift_event` 在 trigger 期仍为 0。
- `gauge_mode_1cc`、`+0x188`、`+0xe00` 的精确相位语义仍是 `inferred`；影子使用
  适配器当前中性值。`+0xe00` 的完整写入链未定位，`+0xa1c` 刹车消费路径未接入。
- `+0x6bc` 同时被 A387C0 fixture 当作折叠驱动力量、被集气调研记录为漂移入口
  快照 6000；本实验仍只保留一个 canonical 字段，集气核不读它，桥接未解决。
- 悬架/接地、四轮支撑、位置/朝向/速度、调校、路线/碰撞、boost/N2O 库存、
  满槽入账/HUD、力 apply/reset 仍由 TS/宿主持有；共享 canonical 不是完整车辆对象。
- 九组严格对照含合成的腾空/撞墙状态，且 A39040 自动滑移换面清窗有独立用例；
  但 surface 1/2 与碰撞后的完整实车状态迁移仍需同版 trace。
- 尚无 GF3044 真实同版 trace；P3-A 的 P3563 数据已在 §4.5 以代理方式使用，
  不能替代 GF3044 实机 oracle。

## 9. 复跑命令

```bash
node wasm-src/build-core-shared.mjs
node experiments/gf3044-shared-state/replay-vectors.mjs
node experiments/gf3044-core-shadow/run.mjs
node experiments/gf3044-core-shadow/strict-analysis.mjs
node experiments/gf3044-core-shadow/p3563-proxy.mjs
npx playwright test tests/gf3044-core-shadow.spec.ts --workers=1 --reporter=line
npx playwright test tests/gf3044-drift-window.spec.ts --workers=1 --reporter=line
npx tsc --noEmit
npm run build
```

本分支实测：`tsc --noEmit` 通过；`npm run build` 通过；影子用例 9/9；
漂移窗口 6/6；三核回归 18/18；默认路径 10/10；
`kart-tuning`/`kart-runtime`/`boosts` 34/34；归档回放 66,017/66,017；
P3563 代理 62/62；九组严格 103,540 exact + 184 ±0，0 numericMismatch。
三核回归里的 drivetrain native oracle 用例需要外层
`work/playtests/BV1aXfJBREz6/camera-study/web-downhill-early/telemetry.json`；
SNDK 工作树用工作树上层临时 `work` 软链复跑，fixture 不入库。

浏览器用例使用随机 loopback 端口和独立 Vite cache，不占用 5173，不启动或干扰
Windows 上的 KartRider。
