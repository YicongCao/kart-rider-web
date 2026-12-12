# GF3044 方向弹射面

练习房选图后按 F5。地址加 `?gf3044DirectionJump=1` 时，场景加载器把已绑定的
原包 `road.surface=DJ…` 面交给车辆四轮支撑。默认开关关闭。

## 原生调用和字段

在 SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`
的 GF3044 镜像中，玩家帧 `0xA34B40` 先调 `0xA37420` 做四轮探测，随后在
`0xA352ED` 调 `0xA3B0E0(dt)`。`0xA37420` 将第一个命中物的属性写至
`+0x18C`，虚表槽 `+0x64` 的 `0x9563C0` 读取它。该路径位于普通纵向和横向力累加之后。

| 原生位置 | 已核实行为 |
|---|---|
| `0xA3B0F3–0xA3B150` | 每次进入调用先扣该子步 `dt`，剩余值钳至 0；仍非 0 时提前返回 |
| `0xA3B433–0xA3B58F` | 检查 `DJ` 前缀，截掉两个字符，按 `/` 分隔并读取前三个 f32 |
| `0xA3B5E4/0xA3B5F9/0xA3B60D` | 覆盖世界速度 `+0xC0/+0xC4/+0xC8` |
| `0xA3B616–0xA3B638` | `+0x630` 单字节非零时，三轴各乘 f32 `1.2` |
| `0xA3B717–0xA3B731` | `+0x62C` 赋 f32 `0.3` 秒，调用 `0xA30930(0, 6)` |
| `0xA309BE–0xA30A01` | 活动车辆转入状态 6，`+0xBE0` 赋 f32 `0.1` |

资源和世界的轴映射都是 `(native X, native Z, -native Y)`。数值作为世界速度，单位
m/s。`DJ0/80/82` 映射 `(0, 82, -80)`，缩放分支映射 `(0, 98.4000015, -96)`。
GF3044 的 `0xA2DA4A` 初始化 `+0x630` 为零。Web 车辆入口提供显式
`directionJumpScaleFlag` 以复验两个分支，普通房使用零值。原生条件写入者仍需取证。
`JM` 和 AI 的 `0x0f`/3000 ms 状态有各自的调用路径。

## 来源和 Web 接入

`scripts/gf3044/export_direction_jumps.py` 从有效纹理属性的 `<road surface>`
取值，通过 `collision_evidence.export` 将源点与发布的 glTF POSITION、索引逐段核对。
生成的 `src/game/gf3044-direction-jump-ranges.json`（格式版本 2）记录 33 图的
136 段静态源面，共 920 个源三角形；另有 1 段移动对象属性暂待运动路径取证。
每图保存 `track.1s`、`track.gltf`、`track.bin` 的 SHA-256、组级
`rangeCount`/`triangleCount` 和 `ranges`。每段记录 `mesh`、`first`（索引偏移）、
`count`（索引数量）、`surface`、源节点 `node`、发布节点 `gltfNode`、`texture`
及 `property`。`gltfNode` 用于区分 `transparency` 等同名发布节点，运行时不只按
纹理名猜来源。原静态场景生成基线为 `412b29d4`。nemo `track.1s` 的 SHA-256 为
`f6c5369db4a40f29516c52d13bcb241cbd89e4e83095863234ab81d6600949d1`，
发布 `track.bin` 为 `f40c4c7937178271b288160f3d88e2c42f2929f8f669d0f6463522584f25d8c4`。

导出器要求每个源段都有非空纹理名、源节点和唯一的发布节点；否则直接失败，不写
猜测值。清单修改后可用 `--check` 与仓库内文件逐字节比较：

```sh
python3 scripts/gf3044/export_direction_jumps.py \
  --data <GF3044-unpacked-Data> --assets public/assets --check
```

Web 复用当前支撑探针。按固定四轮顺序，在首个有效轮的 XZ 上，将源 DJ 三角形与
已选地面及该轮探测上限比较。三角面覆盖并处于该轮可接触区间时才触发。随后覆盖
速度、交给现有悬架和顶面扫掠积分。普通支撑步先扣冷却，腾空步保留冷却。落地后
继续接触同一面时，冷却归零可以再次触发。复位清除当前车辆的冷却和诊断记录。
原生状态 6 的姿态、着地退出、音效和玩家特例仍是待验边界。Web 的近似探测以已有
支撑高度和上限为准，原生依据三维轮射线拾取，结果需要同帧实机核对。

```sh
python3 scripts/gf3044/export_direction_jumps.py --data <GF3044-unpacked-Data>
```

## 赛道机制 WASM

正常练习房同时打开 `?gf3044DirectionJump=1&gf3044WasmTrackMechanics=1`。
省略 WASM 开关、设置 `gf3044WasmPhysics=0`、模块缺包或缺少 DJ 导出时，
由原 TypeScript 赋值和扣减冷却。普通入口仍默认关闭 DJ。

分支从 `96d763c2` 起步，复用 `7c664062` 的赛道机制 C、构建、布局、共享注册和
浏览器安装入口。`gf3044TrackMechanicsStep` 的原 76 字节状态保持兼容。

| 同一实例的导出 | 调用顺序和数据 |
|---|---|
| `gf3044DirectionJumpCooldown` | 有剩余冷却且接地时，先按 2 ms 子步扣减。两个 f32 参数、一个 f32 返回值、无内存读写 |
| `gf3044DirectionJumpAssign` | 冷却归零且首个支撑命中 DJ 时，传入三个原生 f32 和倍率标志。将 Web X/Y/Z 和 `0.3f` 写到偏移 76–91，从同一块内存读回 |

TS 持有车辆接触、冷却持久值、支撑和积分。赋值直接写回车辆 X/Z 速度和悬架
垂直速度，随后走现有积分。计数按车辆记录实际完成的 WASM 与 TS 调用，复位
保留累计值，新开比赛重建计数。读取 `vehicle.directionJumpExecution` 返回
冻结副本。无来源面时不会安装该计算路径。

在原验证分支 `feat/gf3044-wasm-direction-jump@484f6f1b` 运行逐位对照：

```sh
node wasm-src/build-track-mechanics.mjs
npx playwright test tests/gf3044-direction-jump.spec.ts --reporter=line
```

## 单写者竞赛内核接线

单写者竞赛内核 `?gf3044WasmRaceCore=1&gf3044DirectionJump=1` 另有独立接线：
`TrackCollision.mechanicGeometry()` 把 DJ 源面转换成世界空间三角形和三个原生 f32
参数，`MechanicCommit` 上传到内核；检测、世界速度写回、接地清除和接地期 0.3 秒
冷却都在 WASM 内完成，TS 不再调用旧的 `gf3044DirectionJumpAssign`。两条路径都以
`?gf3044DirectionJump=1` 为前提，但竞赛内核不需要 `gf3044WasmTrackMechanics`。
上传前会核对清单组级行数和总三角形数、每段范围与发布节点身份，并按非退化源三角形
逐一计数；任一段为空、变短、缺失、越界、重叠或来源不符都让整组拒绝安装，不能以
剩余面启用。
`world_I03` 的 `DJ0/128/110` 定点测试和 ABI 细节见
[`docs/gf3044-race-core.md`](gf3044-race-core.md#静态赛道机关)。

## 现服后继候选

产品构建来自 `9e127bba592199d8023133db21eb55c4af52155d`，树
`5aff37c50e15da5c219361b59289f4a61b4bf888`。现服 `d455d807` 的直接后继
`151802fd7f6ddbdd8a31c527b5865429a3664522` 已推送为
`integration/gf3044-map-ground-skid-start`。本分支接入 `150bd0ae` 和已经独立
验收的 `fd13d458` 产品改动。保留现服子步时长、触控发车、三核、相机、胎痕和
已发布的赛道路面。生产包中的机制 WASM 单独按哈希取包，统一驾驶开关
`gf3044Wasm=0` 也会让 DJ 走 TS。新的 DJ 参数保持默认关闭。

局域网候选地址为
`http://192.168.50.210:55374/?gf3044Wasm=1&gf3044WasmCamera=1&gf3044DirectionJump=1&gf3044WasmTrackMechanics=1`。
去掉两项 DJ 参数可复跑在服双参数路径。保留弹射参数、将
`gf3044WasmTrackMechanics` 改为 `0` 可单独走 TS。候选采用静态生产构建，
从普通练习房选图后按 F5，使用棉花糖 C1、`cn-s7` 和键控司机 `34ed5b54`。
观测器来自 `484f6f1b`，生产构建无需开启源码实时插桩。

| 生产构建对照 | 圈门及结果 | WASM / TS 的赋值和冷却 |
|---|---|---|
| 四参数 `nemo_I01` | 80.062 / 159.210 / 237.940 s，4 撞、0 复位，成绩后回房 | WASM 6/900，TS 0/0 |
| 同 URL 只中止新 `.wasm` | 80.296 / 159.776 / 238.390 s，0 撞、0 复位，成绩后回房 | WASM 0/0，TS 6/900 |
| 同 URL 将 `.wasm` 响应替换为父版 HTTP 200 HTML | 79.912 s 过第一圈，试跑到 100.078 s，1 撞、0 复位 | WASM 0/0，TS 2/300 |
| 原双参数 `nemo_I01` | 0/3，旧缺口附近 4 次复位，首次约 s1204.34 | 两边均为 0/0，新包请求 0 |
| 四参数 `beach_I01` | 103.912 / 206.758 / 309.520 s，0 撞、0 复位，成绩后回房 | 两边均为 0/0，新包请求 0 |

第一圈 43.432 s，0 号轮命中 mesh 60 first 93，`DJ0/80/82` 赋速度
`(0,82,-80)` m/s，积分后为 `(0,81.8824,-80)`，45.480 s 落到 y85。
69.834 s，0 号轮命中 mesh 60 first 84，`DJ0/-43/90` 赋速度 `(0,90,43)`，
积分后为 `(0,89.8824,43)`，71.912 s 落到 y130。初始冷却均为 `0.3f` 秒。
自然行驶未压到 y85 的 `DJ80/0/32`。GF3044 实机的上层入口、状态 6 和玩家倍率
标志写入条件仍待核对。

独立上下文的请求检查确认四参数正常访问一次 `application/wasm`，断包中止的唯一
目标为该文件。两组旧入口对照和无源面赛道均不取新文件，原本的 WASM 相机和驱动仍在执行。
资源检查记录了浏览器主动取消 `music.ogg`，未记录非预期失败。比赛轨迹、截图、
请求与完整发布清单位于 `/Volumes/SNDK/private-tmp/gf3044-live-direction-jump-evidence`。
`build.json` 保存 index、CSS、各 JS 和新增 WASM 的 SHA-256，`dist.sha256` 逐文件记录
18,814 项（1,581,219,098 B），清单 SHA-256 为
`51990c19060865319784838ed585817f97f04294828c4787ba8788c8f9c7d258`。
