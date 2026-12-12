# GF3044 单写者竞赛内核

状态：可选纵切，2026-12-12。默认路径仍是 TypeScript；显式
`?gf3044WasmRaceCore=1` 时由一份 WASM 会话接管比赛模拟。

## 所有权

| 层 | 所有者 | 说明 |
|---|---|---|
| 输入、时间戳 | TS | 键盘、触控、HUD 按钮；每个渲染帧把输入交给内核 |
| 固定子步、时间累计 | WASM | `gf3044RaceStepFrame` 以 2 ms 子步推进，单帧最多 50 步 |
| 车辆位置、朝向、速度、角速度 | WASM | TS 只读取快照 |
| 四轮支撑、接地、腾空、重力 | WASM | 使用上传的静态碰撞三角形 |
| 纵向、横向、漂移、集气、氮气、小喷 | WASM | 本内核的 Web 物理实现 |
| 地面、墙面和复位平面查询 | WASM | 内部空间哈希；TS 不再参与该会话的碰撞写回 |
| 追车相机 | WASM | 比赛阶段直接写 Three.js 相机；倒计时和完赛构图仍由表现层负责 |
| 路线进度、圈门、逆行、冲线 | WASM | TS 只把圈/冲线状态同步到 HUD、纪录和回房流程 |
| 完赛滑行与停车 | WASM | `BeginFinishCoast`/`Park`；成绩与回房编排仍在 TS |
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
kartGame.gf3044RaceCoreSnapshot()
kartGame.gf3044RaceCoreFault()
```

完成一次比赛准备后，`stats` 包含帧数、子步数、赛道三角形、路线点、事件数和哈希。
`snapshot` 返回车辆、相机和比赛状态。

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

## ABI v1

头部：`wasm-src/gf3044_race_core_abi.h`。绑定：
`src/game/gf3044-race-core.ts`。所有值是小端 32 位字。

| 记录 | 字节 |
|---|---:|
| `gf3044_race_vehicle` | 212 |
| `gf3044_race_camera` | 64 |
| `gf3044_race_state` | 152 |
| `gf3044_race_triangle` | 64 |
| `gf3044_race_route_point` | 32 |
| `gf3044_race_event` | 16 |

固定内存区：

| 偏移 | 用途 | 容量 |
|---|---|---|
| `0x00100000` | 会话、车辆/相机/比赛快照、事件环 | 约 3 KiB |
| `0x00110000` | 配置提交槽 | 1 |
| `0x00200000` | 碰撞三角形 | 65,536 |
| `0x00600000` | 空间网格 bucket | 32,768 |
| `0x00620000` | 空间网格 entry | 262,144 |
| `0x00800000` | 路线点 | 8,192 |

内核导出 ABI 版本、三个快照尺寸、全部区段偏移和容量，宿主在第一次读取前校验。
任何尺寸不匹配都会拒绝实例，而不是猜测布局。

提交顺序：

```text
Reset
ConfigCommit
TrackCommit
RouteCommit
SetPose
StepFrame / StepSubstep ...
```

`StepFrame` 接受毫秒；有效输入被钳到 100 ms，然后以 2 ms 固定步推进。宿主在
暂停、转屏、重开时调用 `ResetFrameAccumulator`，避免恢复比赛时消费暂停前余量。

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
查询在 XZ 平面上求最近点并执行推出和速度响应。

## 验证

`tests/gf3044-race-core.spec.ts`：

- ABI 尺寸、固定子步、路线进度、相机所有权和两次运行状态哈希一致；
- 矩形闭环自然驾驶触发圈门和冲线；
- 墙面推出和碰撞事件；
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
- 生产入口 F5 真实加载一次 WASM、车辆移动、相机 writer 为 `race-core-wasm`；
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

这是统一架构的可运行纵切，不等于 GF3044 原生函数链的 bit-exact 复刻。当前物理、
相机和比赛规则是本仓库的 WASM 实现，没有复用已有的原生力核 oracle。以下仍未完成：

- 跳板、加速带、rail、移动平台和动态机关尚未上传到该会话；含这些机制的赛道仍需
  使用 TS 路径或等待下一阶段。
- 相机尚未对齐 `A6CC20/A6A400` 的同版逐帧前态与落地收敛。
- 圈门目前基于路线里程跨越，不是从原版 ToRoad 门对象逐门读取。
- 尚缺 GF3044 同车、同图、同输入的原生完整比赛 trace 和整场 A/B。
- 默认开启、186 图完赛矩阵和独立测试部验收尚未执行。
