# GF3044 单写者竞赛内核

状态：可选纵切，2026-12-12。默认路径仍是 TypeScript；显式
`?gf3044WasmRaceCore=1` 时由一份 WASM 会话接管比赛模拟，并接入作者静态
`bcharge` 加速带和方向跳板触发器。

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
| 加速带、方向跳板检测与状态 | WASM | TS 只上传作者触发三角形和表现参数；触发计数、加速/赋速、冷却写回都在内核 |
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
kartGame.gf3044RaceCoreMechanics()
kartGame.gf3044RaceCoreSnapshot()
```

完成一次比赛准备后，`stats` 包含帧数、子步数、赛道三角形、路线点、事件数和哈希。
`gf3044RaceCoreMechanics()` 返回机关状态、触发计数和方向跳板冷却；`snapshot`
返回车辆、相机和比赛状态。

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
| `gf3044_race_mechanic` | 64 |
| `gf3044_race_event` | 16 |

固定内存区：

| 偏移 | 用途 | 容量 |
|---|---|---|
| `0x00100000` | 会话、车辆/相机/比赛快照、事件环 | 约 3 KiB |
| `0x00110000` | 配置提交槽 | 1 |
| `0x00200000` | 碰撞三角形 | 65,536 |
| `0x00600000` | 空间网格 bucket | 32,768 |
| `0x00620000` | 空间网格 entry | 262,144 |
| `0x00900000` | 路线点 | 8,192 |
| `0x00A00000` | 静态机关触发三角形 | 2,048 |

内核导出 ABI 版本、三个快照尺寸、全部区段偏移和容量，宿主在第一次读取前校验。
任何尺寸不匹配都会拒绝实例，而不是猜测布局。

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

## 边界

这是统一架构的可运行纵切，不等于 GF3044 原生函数链的 bit-exact 复刻。当前物理、
相机和比赛规则是本仓库的 WASM 实现，没有复用已有的原生力核 oracle。以下仍未完成：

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
