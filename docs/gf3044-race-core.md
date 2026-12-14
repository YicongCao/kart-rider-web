# GF3044 单写者竞赛内核

2026-12-14。默认路径仍是 TypeScript。显式开启 `?gf3044WasmRaceCore=1` 后，
一份 WASM 会话持有比赛和车辆状态，连续执行普通路面驾驶、静态 `bcharge` 加速带和方向跳板。
`?gf3044WasmPhysics=0` 优先关闭内核。

## 所有权

| 层 | 所有者 | 说明 |
|---|---|---|
| 输入、时间戳 | TS | 键盘、触控、HUD 按钮；每个渲染帧把输入交给内核 |
| 固定子步、时间累计 | WASM | `gf3044RaceStepFrame` 以 2 ms 子步推进，单帧最多 50 步 |
| 车辆位置、朝向、速度、角速度 | WASM | TS 只读取快照 |
| 四轮支撑、接地、腾空、重力 | WASM | 使用上传的静态碰撞三角形 |
| 纵向、横向、漂移、集气、氮气、小喷 | WASM | 普通路面复用 `A387C0`、`A39040`、`A35D60`，会话持有漂移与加速状态 |
| 地面、墙面和复位平面查询 | WASM | 内部空间哈希；TS 不再参与该会话的碰撞写回 |
| 追车相机 | WASM | 比赛阶段直接写 Three.js 相机；倒计时和完赛构图仍由表现层负责 |
| 路线进度、圈门、逆行、冲线 | WASM | TS 只把圈/冲线状态同步到 HUD、纪录和回房流程 |
| 完赛滑行与停车 | WASM | `BeginFinishCoast`/`Park`；成绩与回房编排仍在 TS |
| 加速带、方向跳板检测与状态 | WASM | TS 只上传作者触发三角形和表现参数；触发计数、加速/赋速、冷却写回都在内核 |
| Three.js、HUD、音频、菜单、设置、存档 | TS | 只读消费状态和事件 |
| WASM 装载、每帧输出校验、回退 | TS | 加载失败、坏 ABI、非法 owner 或非有限输出都不提交 WASM 状态 |

该拆分满足“每个子步只有一个物理 writer”。`KartVehicle.state`、
`physicsSnapshot`、`step`、`stepSubstep`、`resetPose`、起步喷和完赛滑行在附加
内核后都转发到同一份 WASM 状态。

## 入口与回退

```text
普通 F5                              -> TypeScript 内核
?gf3044WasmRaceCore=1                -> 单例 WASM 竞赛内核
?gf3044WasmRaceCore=1 且模块加载失败 -> TypeScript 内核
```

装载器位于 `src/game/gf3044-race-core-browser.ts`。只有显式开关会请求
`gf3044-race-core.wasm`；默认入口不请求、不实例化、不执行。模块没有 imports，
运行时没有 `libm` 依赖。

调试接口：

```js
kartGame.gf3044RaceCoreStats()
kartGame.gf3044RaceCoreMechanics()
kartGame.gf3044RaceCoreSnapshot()
kartGame.gf3044RaceCoreFault()
```

完成一次比赛准备后，`stats` 包含帧数、子步数、赛道三角形、路线点、事件数和哈希。
`gf3044RaceCoreMechanics()` 返回机关状态、触发计数和方向跳板冷却；`snapshot`
返回车辆、相机和比赛状态。

## 宿主输出提交门

`StepFrame`/`StepSubstep` 返回后，宿主先读取并校验完整输出，再允许 `Game` 更新
车辆模型、状态或 Three.js 相机。校验范围：

- 车辆 ABI 版本、整数子步、非负时间、位置/速度/力状态/车轮行程等全部有限；
  四元数长度必须接近单位值；
- 比赛进度、圈时、路线基和复位状态全部有限；
- 相机已初始化、`owner == 1`，位置、目标、up、yaw、distance 和 FOV 全部有限；
  FOV 必须在合法范围，前向与 up 不得退化或共线。

任一 owner 非法或任一字段非有限时，`KartVehicle` 当帧丢弃该输出，停止 WASM
writer，并用最近一次已提交的有限 frame 恢复 TS 车辆/漂移锁存，再以当前输入重放
这一帧的 TS step。`GF3044RaceCoreStats()` 和 `GF3044RaceCoreSnapshot()` 立即变为
`null`，相机 trace/debug owner 在同帧变为 TS，不再写入 WASM 位置或相机，也不会把
NaN/Infinity 复制进车辆状态。运行时导出抛错同样按 `step-exception` 回退。

相机仅 `initialized == 0` 时保留已通过车辆状态校验的 WASM 物理，但该帧相机由 TS
writer 负责；owner 非法或非有限输出则必须整帧回退，不能只替换相机。模块加载失败、
坏 ABI、错误尺寸和统一 kill switch 的既有回退不变。坏输出解除后，下一次比赛准备
可以重新附加共享内核；`gf3044RaceCoreFault()` 返回最后一次拒绝原因，再启用时清零。

## ABI v2

头部：`wasm-src/gf3044_race_core_abi.h`。绑定：
`src/game/gf3044-race-core.ts`。记录使用小端 32 位字。车型配置由 112 B 扩至 152 B，
包含转向约束、前后抓地系数乘 9.8、转弯阻力、漂移触发与滑移系数、脱离力、侧倾系数、
支撑半宽和半长。缺失支撑尺寸的车型沿用 `ORIGINAL_SUPPORT_DIMENSIONS`。
宿主校验 `gf3044RaceConfigSize()` 和提交返回值，拒绝 v1 模块及错误尺寸。
提交被拒绝时保留上一次配置。车辆、相机、比赛快照的尺寸及回放步幅保持不变。

| 记录 | 字节 |
|---|---:|
| `gf3044_race_config` | 152 |
| `gf3044_race_vehicle` | 212 |
| `gf3044_race_camera` | 64 |
| `gf3044_race_state` | 152 |
| `gf3044_race_triangle` | 64 |
| `gf3044_race_route_point` | 32 |
| `gf3044_race_mechanic` | 64 |
| `gf3044_race_event` | 16 |

固定内存区：

| 偏移 | 用途 | 容量 |
|---|---|---|
| `0x00100000` | 会话、车辆/相机/比赛快照、事件环、输入队列、回放输出 | 上限 64 KiB，编译期检查 |
| `0x00110000` | 配置提交槽 | 1 |
| `0x00200000` | 碰撞三角形 | 65,536 |
| `0x00600000` | 空间网格 bucket | 32,768 |
| `0x00620000` | 空间网格 entry | 262,144 |
| `0x00900000` | 路线点 | 8,192 |
| `0x00A00000` | 静态机关触发三角形 | 2,048 |

内核导出 ABI 版本、配置和三个快照尺寸、区段偏移和容量，宿主在第一次读取前校验。

提交顺序：

```text
Reset
ConfigCommit
TrackCommit
MechanicCommit
RouteCommit
SetPose
StepFrame / StepSubstep ...
```

`StepFrame` 接受毫秒；有效输入被钳到 100 ms，然后以 2 ms 固定步推进。宿主在
暂停、转屏、重开时调用 `ResetFrameAccumulator`，避免恢复比赛时消费暂停前余量。

## 普通路面连续驾驶

2026-12-14，代码 `7218dde3b31bf14fecdd1df955a313b737dfe1f8`，基线 `d03a7616`。
`gf3044-race-core.wasm` 为 48,634 B，无 imports，SHA-256 为
`99999590ca04436829b910f6f7861c06b1e8c860fa30e5314f1c5a272e5bce9f`。

`asm` 与函数级对照见[支撑和姿态](gf3044-native-attitude-oracle.md)、
[小喷窗口](gf3044-drift-wasm-mini-window.md)、[集气](gf3044-drift-wasm-gauge.md)
及[驾驶证据](handling.md)。`gf3044_core_kernels.h` 让竞赛内核和共享状态实验使用同一组
C 转写。每个会话持有 588 B 的 `gf3044_core_state`、四轮支撑和姿态积分状态。
每个接地子步在同一实例内完成以下更新，宿主不回填速度、相位或轨迹。

1. 按车型尺寸采样弹簧探点，计算四轮载荷，沿车身 up 合力。支撑相对位移与路面高度分开保存。
2. `A387C0` 使用上一步的自动滑移状态计算牵引。`A39040` 更新横向力、转弯阻力、
   漂移触发、低抓地延续和小喷窗口。松 Shift 后仍可延续低抓地。油门边沿先消费已有窗口，
   本步新授予的 0.5 s 窗口按子步号到期。
3. 将 Web 坐标映射为 `(x, -z, y)`，横向力沿车身右轴、`corner_draw` 沿后轴施加。
   `A3BF10`、`A3E2B0` 更新速度和姿态，`A35D60` 使用重新投影的车速计量。
   复位、重开和停车清除力核历史。

`trace`（Web）旧版直接放大转向并把横摆速度钳到 5 rad/s，另行衰减侧向速度。
`village / cotton6R` 初速 45 m/s，第 101 步起漂，300 ms 后横摆角绝对值由 47.59°
降至 13.73°，横摆速度由 286.48 降至 83.36°/s，车速由 155.24 升至 171.85 km/h。
先松油再松 Shift，补油在第 306 步触发小喷，第 402 步退出漂移，第 729 步首次碰撞。
这些值用于锁定 Web 回归，原机没有对应的同步横摆样本。

### GF3044 速度窗口

`trace`（既有 GF3044 HUD 与本轮 WASM）使用 `tests/fixtures/gf3044-village-cotton6-*.json`
两组输入、`cn-s7` 和生产起点。先静置 120 ms，按键沿向后取整到 2 ms。
按请求时刻筛选窗口，窗口边界和中点各取最近的子步。整窗通过要求从起点到终点的
所有样本相对该张截图读数均在 ±5 km/h 内。两组统计区间都要求零碰撞、零加速。

| 输入与最后请求时刻 | 基线整窗 | 本轮整窗 | 最大中点误差 | 最大整窗误差 | WASM 首撞，基线 → 本轮 | 原机首撞约值 |
|---|---:|---:|---:|---:|---:|---:|
| `s7`，6.65 s | 7/14 | 14/14 | 3.872 km/h | 4.577 km/h | 5.948 → 7.206 s | 6.65–7.00 s |
| `later-turn`，9.50 s | 4/15 | 15/15 | 3.593 km/h | 4.821 km/h | 6.394 → 12.366 s | 9.8 s |

两组首次超差的截图读数均为 193 km/h。请求时刻 5.62 s 的窗口中点由 145.21 变为
193.58 km/h，晚起漂 6.10 s 的窗口中点由 135.70 变为 192.71 km/h。
只接入三个力核时，中点通过 9/14 和 6/15。接入支撑与姿态后为 14/14 和 10/15。
补齐恢复抓地时沿车身后轴的转弯阻力后，两组整窗均通过。首撞仍偏晚，速度通过
不能证明轨迹或墙面选取正确。

### 独立反例

`trace`（GF3044 HUD 与 WASM）`work/gf3044-ui/web/art/sr-holdout.json` 中 Shift
按住约 0.1125 s，5.556 s 松油，5.680 s 补油。0.50–6.00 s 整窗仅 47/56 通过。
5.60、5.70、5.80 s 的原机速度依次为 168、157、147 km/h，WASM 中点为
177.44、173.26、170.59 km/h。此时 WASM 仍在自动滑移，未撞墙、未小喷。
将键沿向后量化到 30、60、120、144 Hz，每档遍历 32 种初相，5.80 s 中点仍快
23.02–25.57 km/h。另一组 `gf-opposite` 整窗 12/14 通过，9.00 和 9.50 s 已发生碰撞。

`inferred` 普通路面沿用 `rec_drift_mul[0]=1` 和 `flag_6b9=0`。部分默认值仅有
P3563 旁证。支撑探点、合力装配、漂移相位与窗口映射、满槽入库仍需同版逐帧核对。
下一次采集优先同步短按前后的 `+A5C/+A60/+A74/+A78/+A7C/+A88`、速度、位姿、
轮载和键沿，再对齐首次碰撞候选及法线。本轮没有新增原生客户端逐帧记录。

### 跨平台与整场复验

- `trace`（Web）七组共 21,720 步，在五种固定帧率和不规则分帧下，130,320 次
  428 B 子步快照比较一致。转向零值统一成正零，避免 JSON 序列化后回放出现符号位差异。
- Windows Edge 与本机 Node 分别执行 `s7`、`later-turn` 和短按组，各跑 30、144 Hz。
  每端共 32,610 步，逐组整段 SHA-256 与终态哈希一致。
- 生产构建 Chrome 从练习房选城镇高速、棉花糖 SR、标准速度，F5 后以合成键盘输入
  跑完两圈，成绩 270.786 秒，零碰撞、零复位，正常显示成绩并回房，无页面或资源错误。
  6,950 次输入变化在 30、60、120、144 Hz 均复演 135,394 步。四次回放的逐步快照
  串联 SHA-256 均为 `afb854bbd77063a78fde6fa40bffa4b036c48c012ba3cb756def0588b4297245`。
  浏览器仅核对终态，107 个字全部一致。23,194 次 `StepFrame` 耗时 P95 约 0.20 ms。
- `node wasm-src/build-race-core.mjs`、`node wasm-src/build-core-shared.mjs`、
  `npx tsc --noEmit` 和 `npm run build` 通过。共享状态实验归档对照 66,017/66,017，
  仅覆盖函数与字段。独立支撑和姿态模块检查了编译输出，因缺少 `wasm-ld` 未重新链接。
- 相关 Playwright 211 项通过，零值修正后复验 77 项，连续驾驶专项 13 项通过，
  各轮有重叠。圆道控制器改用 30 m/s 限速和径向纠偏，并检查道宽和复位。
  沙漠飞坡保留 `-0.22` 舵量的安全检查，原横摆和侧倾下限改在新增的满舵组验证，
  同时检查两组横摆峰值之比约为 0.22。未跑项目全套、186 图或独立验收。

证据在外层 `work/playtests/continuous-wasm-drift-20261214/`。`before.log`、
`continuous-v2.json`、`final-holdout-windows.json`、`holdout-timing.json` 记录速度对照，
`edge-{node,windows}.json` 记录跨平台结果。生产样本 `browser-village-38.json` 的
SHA-256 为 `1a9f4970f3a208c9d09ac2d377ed588696133ac659f79b556edcc80517b34573`。
在 `.worktrees/` 下的工作树根目录运行
`node ../../work/playtests/continuous-wasm-drift-20261214/recheck.mjs browser-village-38.json`
可复演。脚本先与历史受控试验比较，旧力模型的差异单列。整场结果见
`browser-village-38-replayed.json` 的 `summary`。仓库内可独立执行以下回归。

```sh
node wasm-src/build-race-core.mjs
npx playwright test tests/gf3044-continuous-driving.spec.ts tests/gf3044-race-core.spec.ts --workers=1 --reporter=line
```

## 连续驾驶回放

2026-12-14，`d3078986`。同一个无 imports 的 WASM 实例在初始化时接收车型、场景、
路线和起始姿态。`queueReplayInput(atStep, input)` 的 `atStep` 是已完成的子步数，
从 0 开始。第 100 步后提交的输入在第 101 步生效。每条记录给出完整按键状态，
同一步取最后一次提交，未变化的输入由内核保持。队列最多保存 256 条未消费记录，
允许边消费边追加。负数、过期、乱序、非有限输入与溢出会被拒绝。`reset()` 清空队列，
`resetFrameAccumulator()` 仅丢弃不足一步的时间。实时 `stepFrame` 或 `stepSubstep`
接管后撤销所有未消费的回放输入。

```ts
race.queueReplayInput(0, { throttle: 1 });
race.queueReplayInput(100, { throttle: 1, steer: -0.55, drift: true });
race.queueReplayInput(250, {});
for (let frame = 0; frame < 240; frame++) {
  const bytes = race.advanceReplay(1 / 60);
  const events = race.drainEvents();
}
```

`advanceReplay` 传入秒，返回本次调用完成的全部子步快照副本。底层
`gf3044RaceAdvanceReplay` 和 `gf3044RaceStepFrame` 共用时钟和车辆更新函数。
两者以 f64 接收毫秒，余量为 f64，边界容差为 1e-9 ms，超出 100 ms 的部分丢弃。
旧 `StepFrame` 的首参为 f32，直接使用 WASM 类型签名的调用方需更新。JS 入口仍传
`number`。v1 的车辆、相机、比赛及事件偏移保持兼容，宿主检查新增导出和回放步幅。
每步按车辆 212 B、相机 64 B、比赛 152 B 排列，最多 50 步。实时路径不复制回放快照。
事件从原有环单独读取。用于回放的步号已经完成键盘仲裁和采样，跨帧率实验不验证
不同设备收到相同物理按键的时刻。

### 时间与输入验证

以下三节记录 `d03a7616` 基线，保留原始回放和首次超差数据。当前结果见
[普通路面连续驾驶](#普通路面连续驾驶)。

`trace`（Web）基线 `0dc7e105` 在 60 Hz 第 3 帧只有 24 步，120 Hz 第 6 帧
同样少一步。帧余量改用双精度后，30、50、60、90、100、120、144、165、240、
500 Hz 各 4 秒的每一帧步数均正确，终点均为 2,000 步。原来反复累加 f32 秒数，
300,000 步读到 602.317261 秒。现在只在输出时将步号乘 2 ms 换算为 f32 秒，
6,000 个 100 ms 检查点与期望值按 f32 一致。物理步长和调校参数未变。

```sh
node wasm-src/build-race-core.mjs
npx playwright test tests/gf3044-continuous-driving.spec.ts --workers=1 --reporter=line
```

`trace`（Web）先用独立实例逐步执行 `stepSubstep`，再从相同初态把整段输入一次
提交到新实例。此后仅提供帧时长。30、60、120、144、240 Hz 和不规则帧序列各跑一遍，
逐步比较 428 B 快照，另比事件和最终机关状态。出现差异时报告首个步号与字偏移。
六组共 21,370 个基准子步，128,220 次回放子步比较无差异。

| 输入 | 子步 | 观察 |
|---|---:|---|
| `cotton6R`，45 m/s，先松油再松漂 | 2,000 | 第 101 步起漂、251 步退漂、487 步首次碰撞 |
| 先松漂再松油 2 ms | 2,000 | 仅第 254 步小喷 |
| `village` 双坡 | 2,600 | 第 523、1,334 步着地 |
| `desert` 漂移飞坡 | 3,000 | 第 351 步起漂、1,101 步着地 |
| `cotton6` 实机按键首组 | 4,574 | 包含撞墙后区间 |
| `cotton6` 实机按键晚起漂组 | 7,196 | 包含第二次起漂 |

原受控实验 `work/playtests/wasm-authority-controlled-1797170872927/race.json`
的前 700 步，移动起点须先 `primeThrottleHeld(true)`，否则误触发起步喷。以宿主
的 `gauge01` 口径比较，19 个非时间字段 13,300 项完全一致。时间字段 685 项因修正
累计误差而变化，700 项均与 `Math.fround(step / 500)` 一致。

### 实机速度差异

`trace`（GF3044 HUD + Web）复用 `tests/kart-tuning.spec.ts` 的两组采集窗口、
`cotton6`、`cn-s7`、`village` 生产起点及静置 120 ms 条件。按键取不早于键沿的
第一个子步起点。每个窗口用离中点最近的 2 ms 样本对照原机速度，另统计整个窗口。
截图没有同步世界坐标或完整隐藏状态。基线两组均未通过 ±5 km/h 的目标。

| 组别 | 中点在范围内 | 整窗在范围内 | 首个超差请求时刻 | 原机 / WASM (km/h) | WASM 首撞 |
|---|---:|---:|---:|---:|---:|
| 首组，统计至 6.65 s | 8/14 | 7/14 | 5.62 s | 193 / 145.21 | 5.948 s |
| 晚起漂，统计至 9.50 s | 5/15 | 4/15 | 6.10 s | 193 / 135.70 | 6.394 s |

基线测试仅报告 `NATIVE_SPEED_DIAGNOSTIC` 和逐窗附件，两组在首次碰撞前已超差。
`7218dde3` 起[两组整窗误差](#gf3044-速度窗口)、碰撞和加速计数均为硬性断言。

### 生产构建整场复演

`trace`（Web），代码 `92154ac9`，WASM SHA-256
`f9289edf203d797dda2f1cae7d6f1d742add1f6987edeb9eaaa7a229b2f382ef`。
Chrome 从练习房选择 `village`、`cotton6`、标准速度，显式开启竞赛内核，F5 发车。
使用 `scripts/audit-course-finish.mjs` 的键盘控制器，记录实际生效的按键及子步号。
发车后到冲线未重设位姿，未使用逐步状态回填。两圈 272.972 秒，零碰撞、零复位，
出现成绩页后回房，未见控制台错误、页面异常或 HTTP 4xx/5xx。

复演按步号分批输入 6,585 次变化。30、60、120、144 Hz 均完成 136,486 步，
四条回放每步 428 B 串联的 SHA-256 均为
`2f6453f3f81e0caac1919c291d53b9c6cb818973506c2083e04209cec5cb78e9`。
各次回放最后 107 个 32 位字与浏览器开始完赛滑行前的快照完全一致。
浏览器仅比终态，完整逐步哈希在四次离线回放间比较。22,960 次 `StepFrame` 调用耗时
P95 约 0.1 ms，合成键沿至首次观察到输入变化的调用 P95 约 17.1 ms。
按键合并、浏览器计时精度和渲染均影响该读数，未测实体键盘到屏幕延迟。

在前一次试跑中，内核 273.918 秒冲线，宿主使用同一渲染帧末尾的 273.922 秒，
多计 4 ms。现由 `finishTime`、`bestLap`、`lastLap` 和 `lapStart` 提供冲线和分圈
数据，按毫秒写入成绩。`tests/gf3044-race-core.spec.ts` 的 F5 回归单独注入上述
帧尾和冲线时刻，检查结果与本地纪录。整场回放没有注入这组时刻。

本机证据目录为外层 `work/playtests/continuous-wasm-driving-20261214/`。
在仓库根目录构建后，用该目录的 `production.mjs village 40` 采集新一场，再用
`recheck.mjs browser-village-40.json` 对照。运行两者均使用 Node。重新采集会产生
不同的按键时序，复验指定样本时仅运行后者。原 `browser-village-40.json` 的 SHA-256
为 `8e2f7fd23058827978ad7ca9aeb97dbcaa26b5fab1cdced04ec3f42d726edabf`。
逐窗结果在 `continuous.json` 的附件中，`browser-village-40-replayed.json` 保存
整场哈希及性能分布。自动驾驶只验证流程和确定性。原机同图整场轨迹、其他浏览器和
跨设备一致性未验。

## 比赛状态

- 路线查询使用本地点提示窗口，返回中心点、切向、右向、宽度、横向偏移和 `s`。
- 圈门只接受从 `s>0.7L` 到 `s<0.3L` 的正向跨越；倒车跨线会解除 armed。
- 逆行由车辆朝向和路线切向决定。
- 冲线后冻结圈数并停止自动复位；滑行和停车仍由同一 WASM 状态推进。
- 事件环记录碰撞、落地、起步/漂移/氮气、圈、逆行、冲线、复位、漂移沿和满槽。
  TS 当前消费复位事件驱动 HUD 和音效，其余表现由状态计数驱动。

## 腾空、落地与追车相机

2026-12-12 的飞坡收敛切片针对 `village` 末段双坡与 `desert` 末段飞坡：

- 四轮支撑改为接触平面 `front - slope * frontAxle`，并夹在中心面 ±0.09 m。前轮
  越过坡唇、后轮仍在上层甲板时，不再用四轮均值把车粘在坡顶。
- 接地后在新位置重新查询地面；只有下降且 `y <= projectedSurface + 0.005` 才允许
  落地，避免在已经离开的坡唇上重新接地。坡顶分离用滤波后的道路爬升速度与自由
  落体比较，达到阈值才以进入坡顶时的竖直速度起跳；离地后重力、空气阻力和落地
  冲击仍由同一内核推进。
- 车身姿态使用平滑目标：接地读取接触坡度和横向速度；腾空保留 `driftPose` 的
  侧倾，释放漂移后用有界 yaw spring 对齐水平速度。`yaw`/`roll` 没有被锁死，
  原有 `driftPose` 0.45 s 过渡保留。
- `setPose`/复位会重置 support surface、road climb、crest separation 和车身姿态，
  避免跨高度传送后把旧甲板高度误判成新坡顶。
- 路线查询在本地 ±48 点窗口命中边缘或距离超过 400 m 时全局重捕获。`setPose`
  或长腾空不再把进度钉在旧 hint 上累计逆行和复位。
- 追车相机移植 TS 的 slip/travel lead：漂移时 yaw 响应 5.5、平时 7.0，漂移侧倾
  增益 0.058、上限 ±5.6°；`up` 先由世界 up 对前向正交化，再按侧倾旋转。相机只
  消费车辆状态，不写车辆。`up` 的叉乘方向必须是 `forward × right`；反写会让水平
  追车相机上下颠倒（本轮真实 F5 截图发现并修复）。

### 常量来源

`FLIGHT_YAW_FREQUENCY = 5`、相机 yaw 响应 5.5/7.0、侧倾增益 0.058 和 ±5.6° 来自
仓库现有 TS Web 方案；TS 自身也把这组响应标为 `inferred`。WASM 额外使用的
1.25/s 空气 yaw 阻尼、3.5/s 释放漂移落地阻尼，以及 7/12 rad/s 姿态收敛率，是
2 ms 标量模型的 inferred 映射，不是 GF3044 原生常量。没有同版原生 trace 时不能
宣称逐帧一致。

### 双坡前后对照

两组输入都使用真实 `route.json` 与 `coreGeometry()` 碰撞导出，在 2 ms 子步上
确定性重放；不是原生 GF3044 trace。

- `village`：从 `x=363.760894, y=68.564201, z=-338.390374, yaw=-1.56506017`
  以 56.5 m/s 出发，`throttle=1, steer=0`。
- `desert`：从 `s=1730` 以 60 m/s 出发；`s>=1772` 起 `drift=1, steer=-0.22`
  到首次离地，离地后 `throttle=1, steer=0`；落地后 `brake=1` 并使用同一路线
  居中转向。

`before` 为 `main@1242feaa` 的竞赛内核用同一 clang/wabt 流程重建；
`after` 为本分支最终 WASM。相机 yaw 误差相对水平行进方向，pitch/roll 来自内核
返回的相机基。

| 指标 | village before | village after | desert before | desert after |
|---|---:|---:|---:|---:|
| 真实腾空次数 | 0 | 2 | 1（竖直速度 0，非真实弹道） | 1 |
| 腾空时长 | — | 0.764 / 0.366 s | 1.022 s | 1.244 s |
| 起跳竖直速度 | — | 1.73 / -2.34 m/s | 0 m/s | 11.93 m/s |
| 空中最大车身横滚 | — | 0° / 0° | 12.61° | 5.63° |
| 空中最大车身俯仰 | — | 26.84° / 15.21° | 28.65° | 28.45° |
| 空中最大 yaw rate | — | 0 / 0 °/s | 141.16°/s | 130.97°/s |
| 空中最小 body up.y | — | 0.892 / 0.965 | -0.976 | 0.879 |
| 落地首帧相机 yaw 误差 | 无落地 | 0.004° / 0.005° | -63.106° | -0.051° |
| 落地首帧相机 pitch | 无落地 | -25.92° / -18.88° | -45.57° | -32.40° |
| 落地首帧相机 roll | 无落地 | 0° / 0° | 0° | -0.062° |
| 落地 0–0.2 s 相机 yaw 最大误差 | 无落地 | 0.004° / 0.005° | 98.994° | 0.353° |
| 落地 0–0.2 s 相机 roll 最大误差 | 无落地 | 0° / 0° | 0° | 0.062° |
| 落地 0–2 s 相机 yaw 最大误差 | 无落地 | 0.005°（首坡；含第二坡） / 0.005°（次坡 0–1 s） | 176.876° | 3.367° |
| 落地 0–2 s 相机 roll 最大误差 | 无落地 | 0° / 0° | 0° | 0.099° |
| `driftPose` 清除 | 无腾空 | 不适用（无漂移） | 0.448 s | 0.448 s |
| 复位次数 | 0 | 0 | 1 | 0 |

`before` 的 village 没有离地，随后出现逆行进入/退出事件；desert 的 `minUpY=-0.976`
说明四元数姿态已经上下颠倒，落地相机 yaw 相对行进方向偏 63°，并在 2 s 内复位。
`after` 的 desert 在落地后制动，0–1 s 相机 yaw 误差最大 0.662°，到 2 s 因减速转向
为 3.367°，仍在 5° 以内；没有碰撞或复位。未制动版本在约 1 s 后驶出窄路，不能把
0–2 s 当作有效相机收敛指标。

最终产物：`experiments/gf3044-race-core/gf3044-race-core.wasm`，28,310 bytes，
SHA-256 `1cb03f169244c738b250f8835985bfa9049dd5d15c638d0e238e437703b15270`。

逐时点完整数据、前后原始日志和真实 F5 截图：

```text
/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/gf3044-race-core-air-camera/
  before-after.json
  before.log
  after.log
  f5-village-race-core.png
  f5-desert-race-core.png
  f5-smoke.json
```

## 场景数据

`TrackCollision.coreGeometry()` 导出静态三角形、法线、分类和 surface：

- `0` 地面
- `1` 墙
- `2` 复位平面
- `3` overlay 地面

WASM 内部建立 4 m 空间哈希。地面查询按参考高度、抬升上限和层间距选面；墙面
查询在 XZ 平面上求最近点，先用真实边界距离排除哈希桶中的远端候选，再执行推出
和速度响应。

## 静态赛道机关

`src/game/gf3044-track-mechanics-geometry.ts` 只把作者源面转换成世界空间三角形，
不参与触发、计时或速度写回：

- 加速带：`scripts/gf3044/export_boost_pads.py` 从 GF3044 `track.1s` 的
  `road.surface=bcharge` 导出静态面范围，绑定到已发布 `track.gltf` 的 mesh/index。
  当前生成 5 图 30 段静态范围（`beach_I03`、`beach_R01`、`beach_R02`、
  `beach_R03`、`village_R14`）。移动对象的 `bcharge` 范围明确排除，不猜测其运动路径。
- 方向跳板：复用 `src/game/gf3044-direction-jump-ranges.json` 的 `road.surface=DJx/y/z`
  面范围。仅当 `?gf3044DirectionJump=1` 时上传；逐面解析三个原生 f32 参数。

内核记录类型 `kind` 为 `1`（加速带）或 `2`（方向跳板），可选 `0x100` 位表示原生
`1.2` 倍方向跳板缩放。方向跳板参数按原生 `(X,Y,Z)` 存为世界速度 `(X,Z,-Y)`，
与 [方向弹射面](gf3044-direction-jump.md) 的轴映射一致。

检测顺序与 TS 支撑一致：先中心点，再按固定四轮顺序检查已命中的轮子。垂直接触带
为 `0.65 m`。加速带只在当前 boost kind 不是 `3`（氮气）或 `4`（已触发加速带）时
启动 `kind=4`，持续 `1.5 s`、`1.5x` 加速度，写 `boost_count` 并发出事件 `14`。方向跳板覆盖世界速度、
清接地、写 `0.3 s` 冷却并发出事件 `15`；冷却只在实际接地时按 2 ms 子步扣减。
Web 表现层暂把 `kind=4` 映射到现有 drift boost 特效；原生 `boosterZone` 特效和
音效尚未按事件 14 接线，属于表现层未验证项。

状态位：

| 位 | 含义 |
|---:|---|
| `0x1` | 已上传至少一个加速带面 |
| `0x2` | 已上传至少一个方向跳板面 |
| `0x4` | 玩家加速带完整链路未取证 |
| `0x8` | 方向跳板垂直/落地完整链路未取证 |
| `0x10` | rail 高速段 unsupported |
| `0x20` | 移动机关 unsupported |
| `0x40` | `bcharge` 到原生 `BS`/`0x952040` 的玩家映射未取证 |

源面缺失、mesh 不存在、索引越界、非 `bcharge` 的加速带 surface 或非法参数都会抛错。
加速带还要求每个导出范围的 `texture` 与发布 mesh 自身或父节点的名字一致，并要求
该范围实际产出的有效三角形数恰好等于 `count / 3`；节点身份不符、索引全退化、范围
重叠或只产出部分面时，整个机关组拒绝安装，而不是上传剩余范围。

方向跳板清单格式版本 2 为每图记录 `rangeCount`/`triangleCount` 和来源哈希，每段
记录 mesh、first、count、surface、源节点、发布节点 `gltfNode`、texture 和属性 ID。
运行时校验组级行数与三角形总数、`gltfNode` 必须等于 Three.js 关联节点且其名字命中
texture，并在朝向过滤前要求每段非退化源三角形数等于 `count / 3`。任一源段为空、
变短、缺失、越界、重叠、索引退化或来源节点不符，整组方向跳板拒绝安装；清单改短
`count` 会得到组级 `5/6 triangles`，删段会得到 `2/3 ranges`，均不以剩余面挂载。
`Game.attachRaceCore()` 捕获任一抽取错误后清空内核并继续已有 TypeScript 路径，
不保留半套状态机。

导出与核对：

```sh
python3 scripts/gf3044/export_boost_pads.py --data <GF3044-unpacked-Data>
python3 scripts/gf3044/export_boost_pads.py --data <GF3044-unpacked-Data> --check
```

`src/game/gf3044-boost-pad-ranges.json` 为每图记录 `track.1s`、`track.gltf` 和
`track.bin` 的 SHA-256、组级 `rangeCount`/`triangleCount`，以及每段的 mesh、
firstIndex、indexCount、surface、node、texture、propertyId，便于独立复核。运行时
先核对清单行数和总三角形数，删段或改短 `count` 会整组回退，不能靠剩余范围启用。
`src/game/gf3044-direction-jump-ranges.json` 使用同样的组级记录方式，并额外用
`gltfNode` 固定发布节点身份。

## 验证

`tests/gf3044-race-core.spec.ts`：

- ABI 尺寸、固定子步、路线进度、相机所有权和两次运行状态哈希一致；
- 矩形闭环自然驾驶触发圈门和冲线；
- 墙面推出和碰撞事件；
- `village` 起跑直道 210 m 内不把远端墙面平面误判为接触；
- 漂移腾空后 `driftPose` 延续，落地 0.45 秒内回收；复位立即清除；
- `setPose` 跨 60 个路线点后无需显式 hint 即可重捕获，进度不回退；
- 纯 yaw 四元数映射到车身 Y 轴，水平相机 `up.y > 0.8`；
- `setPose` 从 10 m 高台跨到低地后 support history 和姿态都被清除，不产生假坡顶；
- village 双坡固定键流产生两次真实腾空，空中不翻转，落地 0–0.2 s 相机 yaw/roll
  在 2°/1° 内；
- desert 漂移飞坡固定键流保留侧倾、不锁 yaw，落地 `driftPose` 0.45 s 清除，
  制动后 0–2 s 相机 yaw 误差 <5°、roll <1°，且落地后不按 Shift 不会重新进入漂移；
- 坏 WASM 响应下车辆仍由 TS 推进；village/desert 真实 F5 入口都保持
  `race-core-wasm` 相机 writer。
- 正式 F5 故障注入覆盖 camera owner=0、相机位置 NaN、车辆四元数 Infinity/NaN、
  相机 basis 退化、FOV 非法和运行时 step 抛错；断言注入后的首条 camera trace 即 TS
  owner、stats/snapshot 为空、后续所有位置/四元数/FOV 有限、车辆与漂移状态可正常
  退出，并在下一场比赛重新启用 WASM；
- 暂停余量清理、完赛滑行和停车；
- `village_R14` 真实 `bcharge` 面：同一初始位姿，上传机关后 WASM 触发
  `kind=4`、事件 14；1 秒时 boost 仍剩约 0.5 秒，1.5 秒内到期回到
  `kind=0/remaining=0` 且只触发一次，2 秒时前向速度仍高于无机关对照
  （44.54 vs 32.29 m/s），两侧碰撞数均为 0；
- `world_I03` 真实 `DJ0/128/110` 面：上传机关后 WASM 写入 110 m/s 垂直速度、
  清接地、冷却 0.3 秒、事件 15；继续 0.6 秒仍腾空且只触发一次，冷却保持
  0.3 秒，无复位和碰撞；正常组恰为 6 面；合成用例验证落地后冷却扣到 0；
- `world_I03` 把 mesh 141 首段 6 个源索引清零、把清单首段 `count` 从 6 改到 3、
  删除首段但保留 `rangeCount=3`、或改错 `gltfNode` 时，抽取整组抛错；生产入口 F5
  的竞赛内核统计与机关状态均为 `null`，相机为 `chase-ts`，车辆仍可驾驶；
- 非法机关 kind 在提交时被拒绝，不会留下已提交计数；
- 生产入口 F5 真实加载一次 WASM、车辆移动、相机 writer 为 `race-core-wasm`；
- 生产入口在 `village_R14` F5 上传非零加速带三角形，状态位 `0x1` 置位；
- 把 `village_R14` 的加速带范围改到不存在的 mesh 后，F5 仍能行驶，竞赛内核统计和
  机关状态均为 `null`，确认回退 TypeScript 且不保留半套 WAsm 会话；
- 把 `village_R14` 首个加速带范围改到存在但来源不符的 mesh 106、把第二个范围改到
  越界位置，或清空 mesh 105 的 69 个源索引时，抽取均整组抛错；F5 统计和机关状态为
  `null`，不会上传剩余 12 面或错绑面。正常数据仍绑定 35 面（23 + 12）；
- 把 mesh 105 的 `count` 从 69 改短到 66 时，清单组级总数校验得到 34/35 并整组
  回退，避免以 34 面自洽启用；
- 无参数 F5 与统一 kill switch 下的 WASM 请求和实例化均为零。

复跑：

```bash
node wasm-src/build-race-core.mjs
npx tsc --noEmit
npx playwright test tests/gf3044-race-core.spec.ts --workers=1 --reporter=line
npm run build
```

2026-12-12 输出门复验（生产 `dist` + 系统 Chrome，Web trace，无原生 GF3044 对照）：

- 生产 F5 在速度 >90 km/h、A+左 Shift 漂移中注入 owner=0、相机位置 NaN、车辆四元数
  Infinity/NaN、运行时 step 抛错，5/5 组首条 camera trace 即为 `chase-ts`，之后
  128–129 帧全部保持 TS；相机位置/四元数/FOV、车辆与比赛状态、内部漂移状态的
  非有限计数均为 0，stats/snapshot 同帧为空，松键前已回退；下一次 F5 重新启用
  `race-core-wasm`。
- village/desert 候选飞坡保持 337/337、607/607 步 `driftPose`，真实腾空
  0.674/1.214 s，落地后 0.448 s 清除，零无意图重入、零复位、零 respawn；落地
  0–2 s 行进方向相机 yaw 绝对峰值 0.869°/1.026°，2 s 时 -0.022°/-0.040°。
- 同管线 `main@1242feaa` 对照：desert 腾空 1.020 s、最低 body up.y -0.97592、
  落地 0–2 s 相机 yaw 绝对峰值 179.205°、roll 0.000°，落地 pitch 58.171°；
  baseline village 在该键流及 6 组降/反舵、提前松漂、75 m/s 变体下均未起跳，
  因此 village 落地改善量仍为 UNVERIFIED，不宣称前后逐帧一致。
- 证据：外层 `work/playtests/gf3044-race-core-output-gate/`（`fault-summary.json`、
  `after/before-{village,desert}-raw.json`、`ab-metrics.md`、截图与日志）。无原生
  同版起飞/落地/相机 trace，阻尼与收敛率仍为 `inferred`。

## 边界

普通路面已经复用有函数级对照的纵向、横向、集气、支撑和姿态代码。整车调用顺序、
隐藏字段及场景交互仍缺同版逐步验证。空中、落地、墙面响应、相机和比赛规则保留
Web 侧实现。除[独立反例](#独立反例)外，还有以下未完成项。

- 加速带把作者 `road.surface=bcharge` 映射到原生 `BS`/`0x952040` 的玩家链路仍是
  `inferred`；已证的是 AI 状态机 `1.5x/1500 ms`，玩家 `GoPlayKart` 对等实现未逐行确认。
  触发面来自真实 scene，速度与状态写回来自 WASM，但玩家速度曲线仍需同版实机 A/B。
- 方向跳板只验证了静态面触发、世界速度轴映射、接地清除和 0.3 秒冷却写回；原生
  状态 6 姿态、落地退出、音效和玩家倍率条件仍未同帧取证。`nemo_I01` 的
  `DJ0/80/82` 面与一张 0.22 m 下方的大复位平面重叠，会给该定点测试带来复位；
  本次真实图验证改用 `world_I03`，并不把 nemo 复位行为归因于机关。
- rail 高速段、移动平台和动态机关仍为 unsupported，状态位 `0x10/0x20` 始终置位。
- 相机尚未对齐 `A6CC20/A6A400` 的同版逐帧前态与落地收敛。
- 圈门目前基于路线里程跨越，不是从原版 ToRoad 门对象逐门读取。
- 尚缺 GF3044 同车、同图、同输入的原生完整比赛 trace 和整场 A/B。
- 默认开启、186 图完赛矩阵和独立测试部验收尚未执行。
