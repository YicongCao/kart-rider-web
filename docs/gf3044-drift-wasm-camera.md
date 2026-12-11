# GF3044 ChaseCameraman WASM 相机

状态：可选实验路径，默认关闭。`CAM-D02` 静态定位完成；`CAM-D03` 的 GF3044
原生前缀与 ABI v3 完成；`CAM-D04` 已按 `0xA6CC20` 反汇编转写为无 import 的
C/WASM，并用 Unicorn 执行同一原生函数做逐帧对照；`CAM-D05` 只完成了合成
target 的四场景静态对照，实机相机 trace 与撞墙场景未到；`CAM-D06` 未开始。
`integration/gf3044-camera-landscape` 已把该可选路径叠加到帧时钟/手机合流
基线上，并用普通 F5、两种横屏尺寸和竖屏挂起/恢复验证三组开关组合；默认
体验不变。

本文的“原生”指 GF3044 dump 中的 `0xA6CC20`。P3563 实机数据只作为代理，
不冒充 GF3044/P3563 的相机逐帧验收。

## 1. 结论

- GF3044 `ChaseCameraman` 的注册、构造、vftable 与每帧 update 已从 dump
  静态定位：注册 stub `0xA74850`、factory `0xA74500`、constructor
  `0xA6CB70`、vftable `0x1030C18`、update `0xA6CC20..0xA6D690`。
- `wasm-src/gf3044_camera.c` 按该函数转写，导出
  `gf3044CameraStep/AbiVersion/StateSize`，模块没有任何外部 import。
- `experiments/gf3044-camera/oracle.py` 在 Unicorn 中直接执行
  `0xA6CC20`；只替换场景/时间/目标查询和 CRT 数学函数。四组 750 帧对照
  的最大 position/target/FOV/roll 误差为 `0`，rotation `5.96e-8`，
  pitch `1.39e-6°`，yaw `4.99e-6°`。
- TS 侧新增 `?gf3044WasmCamera=1`。默认关闭；关闭时原 `ChaseCamera` 路径
  与改动前 golden 逐位一致。开启时仅替换相机位姿，Three 相机挂载、暂停、
  回放、HUD 和比赛逻辑保持原调用链。
- 2026-12-10 追加**试玩构图校准**：原生 `out_fov` 75/110 不再直接写入
  Three 的纵向 FOV，而是按 4:3 参考解释为横向 FOV 后换算成 59.8404°/
  93.9329°。原生值以 `nativeFov` 保留，位置/朝向数学不变。见
  `docs/gf3044-camera-framing.md`。
- 缺模块、ABI 不符、运行时异常、状态非 OK 或输出非有限值时，单帧回退到
  原 TS 相机，并标记 `wasmCameraPath="ts-fallback"`。
- 默认计时赛的 writer 已在 `feat/gf3044-camera-ownership` 做帧级回放：
  倒计时开场与完赛仍走 TS，追车走 WASM；撞墙不改 writer，复位一帧 hold
  后回到 WASM。`wasmCameraPath` 只表示追车路径，实际 writer 读
  `cameraOwner`。矩阵见 `docs/gf3044-camera-ownership.md`。
- P3-A 最新的 `feat/gf3044-p3-telemetry`（复核时远端 `2fd68f84`）仍没有
  `camera_vtable.json` 或 `camera_{straight,drift-entry,drift-release,downhill}.jsonl`；
  因此本文不声称 GF3044/P3563 运行时相机已验收。

## 2. 静态证据

### 2.1 dump 与 vftable

| 项 | 值 |
|---|---|
| dump | `/private/tmp/gf3044_dump.bin` |
| SHA-256 | `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f` |
| 注册 stub | `0xA74850` |
| factory | `0xA74500`，分配 `0xBC` 字节 |
| constructor | `0xA6CB70`，在 `+0x12` 写 vftable `0x1030C18` |
| RTTI | `.?AUChaseCameraman@@` |
| vftable | `0x1030C18` |
| 运行时全局槽 | `0x1194904` |

vftable 槽位：

| 槽 | vftable 偏移 | 函数 | 语义 |
|---:|---:|---|---|
| 0 | `+0x00` | `0xA74C10` | 析构 |
| 8 | `+0x20` | `0xA6CBF0` | reset；只写 `this+0x90 = 0` |
| 9 | `+0x24` | `0xA6CC10` | 空实现，返回 0 |
| 10 | `+0x28` | `0xA6CC20` | 每帧 update |
| 11 | `+0x2C` | `0xA6D690` | 同族后续虚方法 |

旧调研笔记 `docs/research/gf3044-drift-feel-audit/notes/02-camera.md` §2.2
把“壳加密”写成所有类指针不可读；独立复核表明真正的 vftable 可静态读取，
该结论需要以本节为准。运行时实例与槽 10 是否真的被调用仍要 P3-A trace 对齐。

### 2.2 update 签名与范围

- 地址：`0xA6CC20..0xA6D690`，2672 B，`ret 0x10`。
- 签名：`void __thiscall update(this, uint32 timeMs, vec3* outPos,
  quat* outRot, float* outFov)`。
- 调用统计：62 个 `call` 站点、34 个唯一直接目标、0 个间接调用。
- 入口先调用 `0xA66E40` 帧时钟和 `0xA66EB0` effect 更新；后者不属于本纯数学
  子段，oracle 将其 hook 掉并由宿主提供 `this+0x10`。

### 2.3 目标对象

`0xA75010` 把 `target+0x218` 的三个 f32 拷到局部，update 读 `[eax+8]`，
即 `target+0x218.z`。该值在公式中作为高度/距离缩放标量，不是速度。

| 目标偏移 | 内容 |
|---:|---|
| `+0x90` | 位置，3×f32 |
| `+0x9C` | 行主序 3×3 basis，列为 `[right, back, up]` |
| `+0xC0` | 速度，3×f32；模长进入 filtered speed |
| `+0x218` | 三分量缩放；update 只消费 z |

P3563 代理快照在直线与角 11 的全程 `+0x218` 都是 `(1,1,1)`。因此当前
TS 宿主传入中性值 `1.0`。P3563 是代理，不是 GF3044 同帧证据；GF3044 的
实际值仍需 P3-A 的 target `+0x218` 字段。

## 3. ABI v3

头文件：`wasm-src/gf3044_camera_abi.h`；JS 布局镜像：
`experiments/gf3044-camera/layout.mjs`。状态块总大小 `0x160`，宿主放在
线性内存 `0x1000`。

坐标与单位：

- 原生世界：X right、Y back、Z up。
- 位置：引擎世界单位；速度：m/s；FOV：度；时间：毫秒。
- target basis：行主序，列为 `[right, back, up]`，与原生
  `quat_from_matrix/rotation` 约定一致。
- `this+0x10`：原生 effect 通道 dt，宿主当前传 0；effect 更新
  `0xA66EB0` 不在本核内。

### 3.1 原生前缀 `0x00..0xBB`

| 偏移 | 字段 | 类型 | 说明 |
|---:|---|---|---|
| `+0x00` | `vtable_mirror` | u32 | 仅占位 |
| `+0x04` | `refcount_mirror` | u32 | 仅占位 |
| `+0x08` | `effect_enable` | u32 | effect 路径由宿主管控 |
| `+0x0C` | `effect_channels[5][4]` | f32×20 | `[0][1]` 位于 `+0x10` |
| `+0x5C..0x77` | `reserved` | bytes | 原生布局空洞，WASM 不解释 |
| `+0x78` | `first_ms` | u32 | 首帧时间 |
| `+0x7C` | `previous_ms` | u32 | 上一帧时间 |
| `+0x80` | `elapsed_ms` | u32 | `now - previous` |
| `+0x84` | `target_array_mirror` | u32 | 仅占位 |
| `+0x88` | `target_count_mirror` | u32 | 仅占位 |
| `+0x8C` | `target_index_mirror` | u32 | 仅占位 |
| `+0x90` | `initialized` | u32 | 0=首帧，1=运行中 |
| `+0x94` | `filtered_speed` | f32 | 非对称速度滤波 |
| `+0x98` | `orientation` | f32×4 | `[w,x,y,z]` 持久四元数 |
| `+0xA8` | `position` | f32×3 | 上一帧相机位置 |
| `+0xB4` | `fov` | f32 | 持久 FOV |
| `+0xB8` | `lead_timer` | f32 | 目标前瞻计时 |

### 3.2 宿主块 `0xBC..0x15F`

| 偏移 | 字段 | 类型 | 说明 |
|---:|---|---|---|
| `+0xBC` | `abi_version` | u32 | 必须为 3 |
| `+0xC0` | `time_now_ms` | u32 | 宿主绝对仿真毫秒 |
| `+0xC4` | `dt_scalar` | f32 | 写入原生 `this+0x10` |
| `+0xC8` | `target_position` | f32×3 | 原生坐标 |
| `+0xD4` | `target_basis` | f32×9 | 行主序 `[right, back, up]` |
| `+0xF8` | `target_velocity` | f32×3 | 原生坐标，模长即速度 |
| `+0x104` | `target_scale` | f32 | 原生 `target+0x218.z` |
| `+0x108` | `wide_fov_a` | u32 | 原生 `0x67DFE0` 布尔 |
| `+0x10C` | `wide_fov_b` | u32 | 原生 `0x67E070` 布尔 |
| `+0x110` | `wide_fov_c` | u32 | 原生 `0xA29F90` 布尔 |
| `+0x114` | `reset_requested` | u32 | 镜像 reset 槽：只清 `+0x90` |
| `+0x118` | `out_position` | f32×3 | 相机位置 |
| `+0x124` | `out_rotation` | f32×9 | 行主序相机基 `[right, back, up]` |
| `+0x148` | `out_fov` | f32 | 度 |
| `+0x14C` | `status` | i32 | 0 OK，-1 BAD_ABI，-2 BAD_INPUT |
| `+0x150` | `out_elapsed_ms` | u32 | 本次 `now - previous` |
| `+0x154` | `out_initialized` | u32 | 写回后的初始化标志 |
| `+0x158` | `out_update_address` | u32 | 固定 `0xA6CC20` |
| `+0x15C` | `reserved` | u32 | 保留 |

导出：

```text
gf3044CameraStep(ptr) -> i32
gf3044CameraAbiVersion() -> i32
gf3044CameraStateSize() -> i32
memory
```

模块无外部 import；`WebAssembly.Module.imports()` 在测试中必须为空。

## 4. 更新公式

以下操作顺序按 `0xA6CC20` 的 f32 运算顺序保留。

### 4.1 时间与 reset

```text
now = time_now_ms
if first_ms == 0: first_ms = now
if previous_ms == 0: previous_ms = now
elapsed_ms = uint32(now - previous_ms)
previous_ms = now
this+0x10 = dt_scalar

next_lead = this+0x10 + lead_timer
if next_lead <= 0 and next_lead > -50:
  lead_timer = next_lead
```

计时器只在结果落入 `(-50, 0]` 时推进；结果在区间外时保留原值。这不是
把计时器钳到 `-50`。reset 槽 `0xA6CBF0` 只写 `this+0x90 = 0`，时间戳和
滤波器状态不清。

### 4.2 目标、首帧与滤波

```text
target_speed = length(target_velocity)
target_quat = quat_from_matrix(target_basis)
dir = -column1(target_basis)
dir.z -= 0.4
focus = target_position + lead_timer * dir
```

首帧（`initialized == 0`）：

```text
orientation = target_quat
filtered_speed = target_speed
position = focus
fov = 75
lead_timer = 0
```

运行中（`initialized == 1`）：

```text
if dot(orientation, target_quat) < 0:
  orientation = -orientation

orientation = quat_interpolate(
  orientation, target_quat, min(elapsed_ms / 400, 1))

alpha_speed = min(elapsed_ms / (filtered_speed <= target_speed ? 10000 : 100), 1)
filtered_speed = filtered_speed + (target_speed - filtered_speed) * alpha_speed

if wide_a or wide_b or wide_c:
  fov += (110 - fov) * min(elapsed_ms / 1000, 1)
else:
  fov += (75 - fov) * min(elapsed_ms / 1500, 1)
```

`0xEB9340` 不是标准 slerp：它用原版多项式权重和近似 reciprocal-sqrt
归一化。C 转写保留该近似，因此输出基向量长度/正交性在长时间滤波中会有
约 `10^-3` 量级的误差；这与原生输出一致，不能用精确归一化替代。

### 4.3 旋转、位置与 FOV

```text
rotation = matrix_from_quat(orientation)
pitch = max(filtered_speed, 0) / 400 + 0.25
camera_matrix = rotation * rotation_x(pitch)

base_distance = max(5.5, 5.5 + filtered_speed * 0.015 + filtered_speed * 0.03)

if target_scale >= 1:
  height = ((target_scale - 1) * 0.7 + 1) * 1.5 + 1.5
  distance_scale = (target_scale - 1) * 0.5 + 1
else:
  height = ((target_scale - 1.4) * 0.7 + 1) * 1.5 + 1.5
  distance_scale = (target_scale - 1.3) * 0.5 + 1
height += filtered_speed / 60

position_target =
  focus
  + column2(rotation) * height
  + column1(rotation) * (base_distance * distance_scale)
```

位置用**未叠加 pitch 的** `rotation` 的列 1/2，而不是 `camera_matrix`。
列 1 是 back，列 2 是 up。首帧直接采用 `position_target`；之后：

```text
if length(previous_position - position_target) > 180:
  position = position_target
else:
  position += (position_target - position) * min(elapsed_ms / 120, 1)
```

输出 `position/rotation(camera_matrix)/fov`，最后把 `initialized` 置 1。

## 5. Unicorn 对照

### 5.1 方法

`experiments/gf3044-camera/oracle.py` 将 dump 映射到 `0x400000`，在 32 位
Unicorn 中直接执行 `0xA6CC20`。只替换以下边界：

| 地址 | 处理 |
|---|---|
| `0xA66EB0` | 跳过；宿主写入 `this+0x10` |
| `0xA6A1F0` | 返回合成 target 对象 |
| `0x67DFE0/0x67E070/0xA29F90` | 由宿主 bool 返回 |
| `0x4DDED0` | 跳过智能指针析构 |
| `0xFAF770/0xFAFA40/0xFAF870` | CRT sqrt/cos/sin 用宿主 libm |

其他调用在 dump 中直接执行。输入场景为
`experiments/gf3044-camera/scenarios.mjs`，原生输出为
`native-trace.json`，WASM 对照为 `verify.mjs`。

### 5.2 场景与误差

四组共 750 帧。单位：位置/target 为世界单位，角度为度。

| 场景 | 帧数 | position | target | FOV | roll | pitch | yaw | rotation |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| straight | 240 | 0 | 0 | 0 | 0 | 9.75e-7 | 8.06e-7 | 5.96e-8 |
| drift-entry | 180 | 0 | 0 | 0 | 0 | 1.22e-6 | 2.82e-6 | 5.96e-8 |
| drift-release | 150 | 0 | 0 | 0 | 0 | 9.92e-7 | 2.57e-6 | 5.96e-8 |
| downhill | 180 | 0 | 0 | 0 | 0 | 1.39e-6 | 4.99e-6 | 5.96e-8 |

总体最大误差：position `0`、target `0`、FOV `0`、roll `0`、
pitch `1.3867e-6°`、yaw `4.9906e-6°`、rotation `5.96e-8`。

WASM SHA-256：

```text
a5f2ffe6c78004261c7da15f5dc43a843daf9f5265cebf10da2467c11ac207fb
```

原生 trace SHA-256：

```text
90933bceb0efe11e5218537efb67dae8978987d9da6b747dcc92ace1eb7b52af
```

**边界**：这是 GF3044 静态原生函数对 C/WASM 的数学对照，不是 P3563 实机
相机 trace，也不是 GF3044 运行时实例验证。target 由场景脚本合成，未使用
真实赛道车辆矩阵；撞墙/传送场景未覆盖。

## 6. TS 接入

### 6.1 开关与默认路径

- 默认没有 `?gf3044WasmCamera=1` 时，`Game` 不调用
  `setWasmCamera(true)`；`wasmCameraPath="ts"`，原 `ChaseCamera` 完整执行。
- 只有显式 query 才动态 import `gf3044-wasm-browser` 并安装共享模块。
- 开启后，模块不可用或尚未加载完成时，路径为 `ts-fallback`，几何仍走原
  TS 相机；模块安装后下一帧切换到 `wasm`。

### 6.2 坐标与输出映射

原版到 Three：

```text
original (x, y, z) = web (x, -z, y)
web      (x, y, z) = original (x, z, -y)
```

WASM 输出矩阵列 `[right, back, up]`。Three 相机局部 `-Z` 是 forward：

```text
forward = -map(back)
up      = map(up)
right   = -map(right)
camera.quaternion = makeBasis(right, up, -forward)
```

翻转 right 是为了把原版 D3D 左手视图基映射到 Three 右手系；不翻转会
产生反射矩阵。`ChaseCameraPose` 同时返回 position/target/FOV/roll/yaw，
供旧 HUD 与调试读取。

其中 `fov` 是供 Three 消费的**呈现纵向 FOV**，`nativeFov` 是
`0xA6CC20` 原样输出的诊断值。呈现换算按 4:3 参考：

```text
presentationVfov = 2 * atan(tan(nativeFov / 2) / (4 / 3))
```

该换算只改投影，不改相机 position/orientation；宽屏保持同一纵向 FOV，
以 hor+ 方式增加左右可见范围。证据等级为 `inferred`，不是已验证的原生
投影调用。

### 6.3 宿主输入

- `targetPosition`：`VehicleState` 的 world position 映射到原生坐标。
- `targetBasis`：由 `yaw`、无悬架时的 route grade、悬架 pitch/roll 和视觉
  drift bank 合成，列 `[right, back, up]`。这是宿主近似，不是 P3-A 同帧
  车辆矩阵。
- `targetVelocity`：`forward * worldSpeed`。
- `targetScale`：当前固定 `1.0`；P3563 代理快照为 `(1,1,1)`。
- `wideFovA`：当前只映射 `state.boosting`；B/C 为 false。三个谓词的精确
  语义尚未验证。
- `dtScalar`：当前为 0；原生 effect 更新不在本核内。
- `timeNowMs`：仿真时间乘 1000。

### 6.4 F5 与调试可见性

正常入口（菜单选车/选图后按 F5）启动比赛。`kartGame.snapshot()` 暴露：

```text
wasmCameraVersion = "gf3044-static-a6cc20"
wasmCameraPath    = "ts" | "ts-fallback" | "wasm"
wasmCameraActive  = wasmCameraPath === "wasm"
```

因此 F5 后可直接区分默认 TS、回退和真正 WASM 路径。浏览器专项会分别从
默认 URL 与 `?gf3044WasmCamera=1` 走菜单 + F5 进入，而不是只调用
`startTrack`。

## 7. 验证

### 7.1 专项

```bash
npx playwright test tests/gf3044-wasm-camera.spec.ts --workers=1 --reporter=line
```

覆盖：

1. WASM 无 import、ABI v3、状态大小 `0x160`；
2. 默认 TS 路径与 pre-WASM golden 逐位一致；
3. 四组原生 Unicorn trace 的 position/target/FOV/roll/pitch/yaw/rotation；
4. 缺模块与抛异常时 `ts-fallback` 且首帧逐位一致；
5. 速度/转向/boost 下无 NaN，`nativeFov` 在 75..110，呈现 FOV 在
   59.8404..93.9329；
6. 844×390 横屏下地平线与车身在画面内，基向量向右/向上投影正确；
7. 默认 URL 与 `?gf3044WasmCamera=1` 都从菜单按 F5 进入，分别得到
   `path="ts"` 与 `path="wasm"`。

### 7.2 回归与构建

本次已运行：

```bash
npx playwright test tests/camera-and-ride.spec.ts tests/race-hud.spec.ts \
  --workers=1 --reporter=line
npx tsc --noEmit
npm run build
```

结果：相机/竞速 HUD 回归 15/15 通过；`tsc` 通过；生产构建通过（仅有既有
chunk > 500 kB 警告）。

测试 Vite 不再使用 `port: 0`（Vite 7 会回落到默认 `5173`）。
`tests/support/isolated-vite.ts` 先让 OS 分配 loopback 空闲端口，再以
`strictPort: true` 启动，并断言 `httpServer.address()` 的地址与端口。
本次实测：相机专项 `http://127.0.0.1:53284/`，HUD 回归
`http://127.0.0.1:53743/`；主 Vite `5173` 与预览 `4178` 未被占用。

### 7.3 帧时钟、三核与手机边界合流

相机合流基于 `81094321`（`79309a9c` + 帧时钟/手机边界）。开关相互独立：

- `?gf3044Wasm=1&gf3044WasmFrameClock=1`：三核 + 时钟，镜头走 `ts`；
- `?gf3044Wasm=1&gf3044WasmCamera=1`：三核 + 相机，时钟走旧 TS 帧路径；
- 上述两个参数同时存在：三核 + 时钟 + 相机；
- 无参数：三核、时钟、相机全部关闭，保持旧体验。

`tests/gf3044-frame-clock-camera-landscape.spec.ts` 在 `844×390` 和
`667×375` 各跑以上三个开启组合（6 项）。每项从练习房普通 F5 发车，验证：

- 倒计时进入竖屏后物理、帧计数和相机位姿冻结，回横屏后正常进入 racing；
- racing 竖屏时 `state.time/x/z`、帧统计和相机 position/quaternion/FOV 不变；
- 恢复后只消费横屏后的新帧时间，不补跑挂起时长，且无幽灵油门/方向；
- 时钟模式 `frameClock().active=true` 且 `maxStepMs<=2`；相机模式
  `wasmCameraPath="wasm"`，关闭时保持 `"ts"`。

同版回归：`tests/gf3044-wasm-camera.spec.ts` 7/7、
`tests/gf3044-frame-clock*.spec.ts` 23/23、`tests/mobile-landscape.spec.ts`
与 `tests/input-steering.spec.ts` 15/15、`tests/race-hud.spec.ts` 6/6；
`tsc` 与生产构建通过。本次相机组合 Vite 监听
`http://127.0.0.1:65222/`，帧时钟入口
`http://127.0.0.1:49796/`，帧时钟转屏 `http://127.0.0.1:49978/`；测试
结束均已释放，用户主线 `5173`（PID 60801）未动。

### 7.4 横屏口径

用户指定手机只玩横屏，相机构图验收使用 844×390 与 667×375。竖屏只验
引导、输入拦截、物理/时钟/相机冻结和转回横屏后的同局恢复，不作为相机
构图证据。该验证在本机 Playwright Chrome 完成，尚未覆盖真实手机 GPU 和
不同 DPR 的逐像素取景。

### 7.5 构图校准（试玩）

`65b6ee51` 上玩家反馈追车镜头偏远。2026-12-10 新增
`tests/gf3044-camera-framing.spec.ts`，从正常练习房选 `village` +
`cotton6`，按 F5 发车并冻结同一帧，分别用原生 75° 与呈现 59.8404° 渲染：

| 视口 | 原生→呈现车身屏高 | 地平线 | 镜车距离 |
|---|---:|---:|---:|
| 1024×768 | 21.09% → 28.13% | 19.94% | 6.99 m |
| 844×390 | 21.03% → 28.21% | 19.94% | 6.99 m |
| 667×375 | 21.07% → 28.00% | 19.94% | 6.99 m |

同帧截图与 `metrics.json` 见
`/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/`（本机 evidence）。
默认关闭路径仍由 off golden 逐位保护；拦截 WASM 请求时真实 F5 回退到
`ts-fallback`。本次未改原生位置/朝向、ABI、宽视野 B/C 谓词或
`target+0x218.z`，也未做 P3-A 实机相机 trace 验收。

## 8. 仍需 P3-A 补采

目标分支与目录：

```text
feat/gf3044-p3-telemetry
experiments/gf3044-p3-telemetry/capture/
```

复核时远端最新为 `2fd68f84`，`capture/` 只有直线、角 11、钟楼、路径等
数据，没有相机文件。需要新增：

1. `camera_vtable.json`
   - 从 GF3044 全局 `0x1194904` 读实例；记录实例地址、vtable 指针、
     `0xBC` 字节 this dump、槽 10 函数指针、函数字节签名、build/script 版本。
   - 如果只能在 P3563 抓，文件名与字段明确标 `P3563`，不要标成 GF3044。
2. `camera_straight.jsonl`、`camera_drift-entry.jsonl`、
   `camera_drift-release.jsonl`、`camera_downhill.jsonl`。
   每帧至少：
   - `this+0x10`、`+0x78/+0x7C/+0x80`、`+0x90..0xBB`；
   - target `+0x90` 位置、`+0x9C` 3×3 basis、`+0xC0` 速度、
     `+0x218` 三分量；
   - update 的 out position/orientation/FOV；
   - 同帧车辆 position/yaw/basis/velocity、suspension、drift、boost；
   - route grade/normal、时间戳、调用顺序。
3. 触发场景：城镇直线、角 11 漂移入弯/松漂、下坡、撞墙。撞墙需要覆盖
   180 单位 teleport clamp 前后的位置。
4. 脚本版本与 provenance；P3563 是代理，GF3044 运行时仍要单独标。

在收到这些字段前，`CAM-D05` 不勾选，`CAM-D06` 不做默认上线。

## 9. 未验证项与风险

- GF3044 运行时实例/vftable/槽 10 调用未由实机确认；目前是静态 vftable
  与 Unicorn 直接调用。
- target basis 由 TS 合成，不是原生车辆矩阵；漂移视觉 bank 与悬架姿态的
  组合可能引入构图差。
- `target+0x218.z` 的 GF3044 实际值未采；当前用 P3563 代理 `1.0`。
- 三个 FOV 谓词的语义未定；当前 `A=boosting`、`B/C=false` 是实验映射。
- 75/110 的横向 FOV 解释是试玩校准（`inferred`），没有 dump 投影调用或
  P3-A 同帧数据直接证明；呈现值 59.8404°/93.9329° 不是“原版精确投影”。
- 构图校准只改 FOV，没有改镜车距离；`target+0x218.z` 仍固定 1.0，若实机
  证明该字段非 1，车体屏高和距离会再次变化。
- `this+0x10` effect dt 由宿主传 0，lead timer 不会像完整游戏那样由
  `0xA66EB0` 推进。
- 撞墙/复位/暂停边界已有 Web 帧级 writer 回放；仍没有 GF3044 原生相机
  trace 对照，完赛相机也没有原生函数证据。
- 相机模块是单实例共享状态；同一页面不要并行驱动多个 `ChaseCamera`。

## 10. 复现命令

```bash
shasum -a 256 /private/tmp/gf3044_dump.bin
python3 experiments/gf3044-camera/oracle.py
node wasm-src/build-camera.mjs
node experiments/gf3044-camera/verify.mjs
npx playwright test tests/gf3044-wasm-camera.spec.ts --workers=1 --reporter=line
```

静态 vtable/update 证据可用扩展版 `rea.py` 复核：

```bash
git show d032a4fa:experiments/gf3044-wasm-expansion/rea.py > /tmp/rea-extension.py
python3 /tmp/rea-extension.py vtable 0x1030c18 16
python3 /tmp/rea-extension.py find-vtable 0xa6cb70 16
python3 /tmp/rea-extension.py stats 0xa6cc20 0xa6d690
```
