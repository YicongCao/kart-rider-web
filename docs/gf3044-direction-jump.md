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
生成的 `src/game/gf3044-direction-jump-ranges.json` 记录 33 图的 136 段静态源面。
另有 1 段移动对象属性暂待运动路径取证。记录格式为
`[mesh, firstIndex, indexCount, surface]`，其中偏移与数量均按索引计。原静态场景
生成基线为 `412b29d4`。nemo `track.1s` 的 SHA-256 为
`f6c5369db4a40f29516c52d13bcb241cbd89e4e83095863234ab81d6600949d1`，
发布 `track.bin` 为 `f40c4c7937178271b288160f3d88e2c42f2929f8f669d0f6463522584f25d8c4`。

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

```sh
node wasm-src/build-track-mechanics.mjs
npx playwright test tests/gf3044-direction-jump.spec.ts --reporter=line
```
