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
| WASM 装载、校验、回退 | TS | 加载失败或运行异常不附加内核，车辆继续走原 TS 路径 |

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
```

完成一次比赛准备后，`stats` 包含帧数、子步数、赛道三角形、路线点、事件数和哈希。
`snapshot` 返回车辆、相机和比赛状态。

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

## 场景数据

`TrackCollision.coreGeometry()` 导出静态三角形、法线、分类和 surface：

- `0` 地面
- `1` 墙
- `2` 复位平面
- `3` overlay 地面

WASM 内部建立 4 m 空间哈希。地面查询按参考高度、抬升上限和层间距选面；墙面
查询在 XZ 平面上求最近点，先用真实边界距离排除哈希桶中的远端候选，再执行推出
和速度响应。

## 验证

`tests/gf3044-race-core.spec.ts`：

- ABI 尺寸、固定子步、路线进度、相机所有权和两次运行状态哈希一致；
- 矩形闭环自然驾驶触发圈门和冲线；
- 墙面推出和碰撞事件；
- `village` 起跑直道 210 m 内不把远端墙面平面误判为接触；
- 漂移腾空后 `driftPose` 延续，落地 0.45 秒内回收；复位立即清除；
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

## 边界

这是统一架构的可运行纵切，不等于 GF3044 原生函数链的 bit-exact 复刻。当前物理、
相机和比赛规则是本仓库的 WASM 实现，没有复用已有的原生力核 oracle。以下仍未完成：

- 跳板、加速带、rail、移动平台和动态机关尚未上传到该会话；含这些机制的赛道仍需
  使用 TS 路径或等待下一阶段。
- 相机尚未对齐 `A6CC20/A6A400` 的同版逐帧前态与落地收敛。
- 圈门目前基于路线里程跨越，不是从原版 ToRoad 门对象逐门读取。
- 尚缺 GF3044 同车、同图、同输入的原生完整比赛 trace 和整场 A/B。
- 默认开启、186 图完赛矩阵和独立测试部验收尚未执行。
