# GF3044 ChaseCameraman WASM 相机

状态：默认关闭的过渡实现；**CAM-D02/D05/D06 尚未完成，未勾选**。

本文记录 `feat/gf3044-wasm-camera` 已完成的可执行部分、证据边界和 P3-A 还缺什么。
当前 C/WASM 不是 GF3044/P3563 实机 update 的转写，不能把本文的公式误差当作
CAM-D05 的逐帧验收结果。

## 1. 结论

- 已把 2004 demo 中已解包的 `ChaseCameraman` mode-0 update（`0x00444C30`）按
  反编译转写为无 import 的 WASM，并建立了与 demo `this` 前缀同构的状态块。
- TS 侧新增 `?gf3044WasmCamera=1`。默认 off 时现有 `chase-camera.ts` 逻辑不变；
  on 时只替换相机位姿，Three 相机挂载、暂停、回放、HUD 路径保持原样。
- 缺 WASM、加载失败、ABI 不符、运行时异常或 NaN 时自动回退到 TS 相机。
- 四组公式 trace（直线/漂移入弯/松漂/下坡）对独立双精度参考的最大误差在
  `2.5e-5` 世界单位、`7.1e-5` 度以内；这是 **C/WASM 对 demo 公式参考** 的误差，
  不是对 GF3044 原生函数的 bit-exact/trace 误差。
- P3-A 的 P3563 vftable、update 地址、逐帧相机状态仍未到；已向主 Agent 发出精确
  采集请求，收到后必须重新定位并替换当前 demo 过渡实现。

## 2. 地址与证据

### 2.1 GF3044 静态证据

- `ChaseCameraman` 注册 stub：`0xA74850`。
- 注册结果全局槽：`0x1194904`。
- dump 的 `.rdata` 类指针区被壳加密，静态读出的 vftable/槽位不可信；必须由
  P3-A 在 P3563 运行时解出实例和 vftable。
- 车辆帧链和相机调用顺序的静态证据见
  `docs/research/gf3044-drift-feel-audit/notes/02-camera.md`。

### 2.2 demo 反编译（仅作过渡旁证）

以下是 2004 demo 已解包 PE 的证据，不是 GF3044：

| 项 | 地址 |
|---|---:|
| PE SHA-256 | `812FB0FFD032A05C1F89478EA809B781E22EBEF12320D0A2BCE3745CFBFFB58C` |
| `ChaseCameraman` RTTI Type Descriptor | `0x005998A8` |
| vftable | `0x00572650` |
| vftable slot 7：reset / select mode | `0x00444C00` |
| vftable slot 8：update | `0x00444C30` |
| vftable slot 9：display name | `0x00445320` |
| constructor | `0x00444B80` |
| quaternion from matrix | `0x00482180` |
| matrix from quaternion | `0x0042B640` |
| quaternion interpolate | `0x00481CD0` |
| interpolation weight | `0x00482590` |
| quaternion normalize (fast rsqrt) | `0x00482490` |
| rotation X | `0x0047EE40` |
| elapsed/follow alpha | `0x00447510` |
| kart position accessor | `0x004122E0` |
| kart rotation matrix accessor | `0x00412300` |
| kart velocity accessor | `0x00412360` |
| kart speed magnitude | `0x004136F0` |
| vector negate | `0x00413650` |
| matrix column extract | `0x0042B330` |
| matrix multiply | `0x0042B370` |
| vector scale / subtract / add | `0x00418790` / `0x00418750` / `0x00418710` |
| wide-view flag | kart vftable slot 26，`0x0042A1C0` / `0x00431B00` |

证据来源：`Star1ight/kartriderdemophysics @ e6d71a7` 的
`analysis/CAMERA_RECOVERY_NOTES.md`、`analysis/reports/camera-class-decompilations.c`、
`analysis/reports/camera-helper-decompilations.c`、`analysis/reports/camera-projection-disassembly.txt`。

## 3. WASM ABI

头文件：`wasm-src/gf3044_camera_abi.h`；JS 布局镜像：
`experiments/gf3044-camera/layout.mjs`。状态块 `0x00..0x4F` 对齐 demo
`ChaseCameraman this` 前缀，宿主输入/输出从 `0x50` 末尾追加，ABI v2，总大小
`0xD4`。宿主把状态块放在线性内存 `0x1000`。

### 3.1 原版前缀

| 偏移 | 字段 | 类型 | 说明 |
|---:|---|---|---|
| `+0x00` | `vtable_mirror` | u32 | 仅占位，WASM 不调用 |
| `+0x04` | `refcount_mirror` | u32 | 仅占位 |
| `+0x08` | `reset_flag` | u32 | 原版是 byte；低字节语义，0 表示已复位 |
| `+0x0C` | `kart_ref_mirror` | u32 | 原版 kart 指针占位 |
| `+0x10` | `pad_0x10` | u32 | reset 时清 0 |
| `+0x14..0x20` | `orientation_w/x/y/z` | f32×4 | 相机持久四元数 |
| `+0x24` | `filtered_speed` | f32 | 非对称速度滤波状态 |
| `+0x28..0x30` | `camera_position_x/y/z` | f32×3 | 上一帧相机位置（Z 平滑） |
| `+0x34` | `fov_deg` | f32 | 持久 FOV，reset 为 75 |
| `+0x38` | `previous_ms` | u32 | 上一帧时间 |
| `+0x3C` | `extra_pitch` | f32 | demo 中保持 0 |
| `+0x40..0x48` | `kart_position_x/y/z` | f32×3 | kart 位置缓存 |
| `+0x4C` | `mode` | u32 | 当前只实现 0（overhead chase） |

### 3.2 宿主追加区

| 偏移 | 字段 | 类型 | 说明 |
|---:|---|---|---|
| `+0x50` | `abi_version` | u32 | 必须为 2 |
| `+0x54` | `time_now_ms` | u32 | 宿主仿真的绝对毫秒时间 |
| `+0x58..0x60` | `kart_in_x/y/z` | f32×3 | 原版坐标系 kart 中心 |
| `+0x64..0x6C` | `kart_right_x/y/z` | f32×3 | 原版坐标系 kart right |
| `+0x70..0x78` | `kart_forward_x/y/z` | f32×3 | 原版坐标系 kart forward |
| `+0x7C..0x84` | `kart_up_x/y/z` | f32×3 | 原版坐标系 kart up |
| `+0x88` | `kart_speed` | f32 | 世界速度模长（m/s） |
| `+0x8C` | `wide_view` | u32 | boost 类标志；当前由 TS `state.boosting` 提供 |
| `+0x90` | `host_flags` | u32 | bit0 = initialized |
| `+0x94..0x9C` | `out_position_x/y/z` | f32×3 | 相机位置 |
| `+0xA0..0xA8` | `out_right_x/y/z` | f32×3 | 原版相机 right 轴 |
| `+0xAC..0xB4` | `out_up_x/y/z` | f32×3 | 原版相机 up 轴 |
| `+0xB8..0xC0` | `out_forward_x/y/z` | f32×3 | 原版相机前向（看向 kart） |
| `+0xC4` | `out_fov_deg` | f32 | FOV，度 |
| `+0xC8` | `status` | i32 | 0=`OK` |
| `+0xCC` | `out_elapsed_ms` | u32 | 本次 update 的 `uint32(now - previous)` |
| `+0xD0` | `reserved_0xd0` | u32 | 保留 |

导出：

```text
gf3044CameraStep(ptr) -> i32
gf3044CameraAbiVersion() -> i32
gf3044CameraStateSize() -> i32
memory
```

模块无外部 import。`status` 取值：`0` OK、`-1` BAD_ABI、`-2` BAD_INPUT、
`-3` MODE_UNSUPPORTED。

## 4. 实现公式与边界

```text
target = quat_from_matrix(columns [right, -forward, up])

reset:
  camera_orientation = target
  filtered_speed = |kart_speed|
  fov = 75
  extra_pitch = 0
  camera_position = kart_position
  out = geometry(camera_orientation, filtered_speed, smooth_z=false)

non-reset:
  if dot(camera_orientation, target) < 0: camera_orientation = -camera_orientation
  alpha_follow = min(uint32(now - previous_ms) / 400, 1)
  camera_orientation = interpolate_polynomial(camera_orientation, target, alpha_follow)
  alpha_speed = min(uint32(now - previous_ms) /
                    (filtered_speed <= |speed| ? 10000 : 100), 1)
  filtered_speed = |speed|*alpha_speed + (1-alpha_speed)*filtered_speed
  alpha_fov = min(uint32(now - previous_ms) / (wide ? 1000 : 1500), 1)
  fov = (wide ? 110 : 75)*alpha_fov + (1-alpha_fov)*fov

pitch = max(0, filtered_speed)/400 + 0.25 + extra_pitch
distance = max(5.5, 5.5 + filtered_speed*0.015 + filtered_speed*0.03)
height = filtered_speed/60 + 3
position = kart_position - forward*distance + up*height
if non-reset: position.z = position.z*alpha_z + previous_z*(1-alpha_z),
              alpha_z = min(uint32(dt)/100, 1)
out_orientation = camera_orientation * RotationX(pitch)
```

插值不是真 slerp，而是原版 `0x00482590` 的多项式权重：

```text
base = 1 - 0.8227968811988831*cosine
k = 0.5854921936988831*base*base
weight = ((2*t - 3)*k*t + 1 + k)*t
```

当 `t > 0.5` 时用 `1 - weight(1-t, cosine)`，然后分量混合并归一化。

数值边界：

- 原版四元数归一化用 `0x00482490` 的 fast reciprocal-square-root 表；当前用精确
  `sqrtf`，差量约 `1e-7`，是唯一有意保留的数值偏离。
- 原版用 x87 `fsin/fcos`；当前用归约到 `[-pi/2, pi/2]` 的 double 多项式，再落
  f32，最终 f32 舍入误差约 `1e-7`。
- 时间 `dt` 不在 TS 里预除：TS 传绝对 `time_now_ms`，WASM 内按原版
  `uint32(now - previous_ms)` 计算，避免帧率/暂停时丢失原版钳制语义。

## 5. 坐标与 Three 映射

原版坐标：X 右、Y 后、Z 上。Web/Three：Y 上。

```text
original (x, y, z) = web (x, -z, y)
web      (x, y, z) = original (x, z, -y)
```

原版相机输出是 D3D 左手视空间基（right/up/forward，forward 指向 kart）。Three
相机是右手系，直接 `makeBasis(right, up, -forward)` 会得到反射矩阵，
`setFromRotationMatrix` 会产生镜像。TS 边界翻转 X 轴：

```text
three_forward = M * out_forward
three_up      = M * out_up
three_right   = -(M * out_right)
three_back    = -three_forward
camera.quaternion = fromBasis(three_right, three_up, three_back)
```

`ChaseCamera` 的 TS 输入基：

- 有 suspension 时，KartView 的 body root 保持平地；suspension 的 ground
  pitch/roll 通过 model 的 X/Z 旋转叠加到车身上。因此 WASM 输入只叠加
  `-suspension.pitch`、`suspension.roll` 和视觉 drift bank，不再重复叠加
  route grade。
- 没有 suspension 时，才用 route grade/route forward 倾斜 root。
- 视觉 drift bank 取 `clamp(-lateralSpeed*0.009, -0.11, 0.11)`；KartView 对该值
  有 8/s 低通，当前 WASM 适配层用瞬时值，是已知边界差。

## 6. 四组公式对照

参考实现是 `experiments/gf3044-camera/reference.mjs`，独立于生产 TS 相机，用
double 精度重写 demo mode-0 更新。WASM 通过 `experiments/gf3044-camera/verify.mjs`
逐帧对照。单位：位置/目标为世界单位，角为度。

| 场景 | 帧数 | position | target | FOV | roll | pitch | yaw |
|---|---:|---:|---:|---:|---:|---:|---:|
| straight | 240 | 2.05e-6 | 2.54e-6 | 0 | 0 | 7.09e-6 | 0 |
| drift-entry | 180 | 2.08e-5 | 2.45e-5 | 0 | 5.89e-5 | 2.54e-5 | 7.04e-5 |
| drift-release | 150 | 3.63e-6 | 1.75e-6 | 0 | 6.33e-5 | 3.09e-5 | 8.58e-6 |
| downhill | 180 | 9.83e-6 | 1.03e-5 | 0 | 0 | 5.01e-6 | 0 |

总体最大值：position `2.0817e-5`、target `2.4533e-5`、FOV `0`、roll
`6.3253e-5`、pitch `3.0861e-5`、yaw `7.0410e-5`。WASM SHA-256：
`861b3629ecc80417634d62c2ff30754e7a099270b626e26ed9abf205bbbefdd3`。

**这些数字不满足 CAM-D05 的验收定义**，因为参考物是 demo 公式而不是 GF3044/P3563
原生 update；它们只证明 C/WASM 与所转写公式一致。

## 7. TS 接入与默认 off

- `src/game/game.ts` 在构造时检查 `?gf3044WasmCamera=1`；只有显式开启才动态
  import `gf3044-wasm-browser` 并安装模块。
- 默认 off：`GF3044_WASM_CAMERA_QUERY` 为 false，`chaseCamera.setWasmCamera`
  不会被调用，`wasmCameraEnabled=false`；`chase-camera.ts` 的原 TS 分支和
  off golden 逐位一致。
- on：`ChaseCamera.step` 组装原版坐标输入，调用 WASM，返回完整相机基；
  `Game.updateChaseCamera` 用 `Matrix4.makeBasis` 设置相机 quaternion，保留
  原有 FOV 更新、暂停/回放调用链和 HUD。
- 缺包/异常：`getSharedGf3044Camera()` 为空、模块构造失败、`step` 抛错、
  状态非 OK 或输出非有限值时，均继续执行原 TS 路径。
- 暂停/回放：WASM 状态在暂停期间不推进；`reset`/snap 会重置 WASM 的持久
  四元数/速度/FOV 状态。

## 8. 测试

本次验证（2026-12-10）：

```text
node wasm-src/build-camera.mjs
node experiments/gf3044-camera/verify.mjs
npx tsc --noEmit
npm run build
npx playwright test tests/gf3044-wasm-camera.spec.ts --workers=1 --reporter=line
npx playwright test tests/camera-and-ride.spec.ts tests/race-hud.spec.ts --workers=1 --reporter=line
```

结果：

- WASM 构建成功，`WebAssembly.Module.imports()` 为空，状态大小 `0xD4`，ABI 2。
- 相机专项 7/7 通过：构建/ABI、off 黄金逐位一致、四组公式 trace、缺包/抛错回退、
  FOV 漂移/boost 无 NaN、390×844 投影与右手系侧向符号。
- `camera-and-ride` + `race-hud` 15/15 通过。
- `tsc --noEmit` 通过；`npm run build` 通过（仅 Vite 原有 chunk size warning）。
- 默认 off 浏览器检查：`?gf3044WasmCamera` 缺省时 `wasmCameraEnabled=false`；
  `?gf3044WasmCamera=1` 时在 390×844 实际安装，`wasmCameraActive=true`，FOV 75，
  position/quaternion 全部有限。

## 9. P3-A 还缺什么

已在分支 `feat/gf3044-p3-telemetry` 检查：最新 `c5c1ec51` 只有
`straight_town` 车辆 trace，没有 ChaseCameraman vftable/逐帧相机字段。

需要 P3-A 在 P3563 实机补采并提交到 `experiments/gf3044-p3-telemetry/capture/`：

1. 在注册 stub `0xA74850` 下断，记录模块基址/大小/SHA-256；返回后读全局槽
   `0x1194904` 的实例指针、vftable 指针，dump vftable 前 40 个 dword
   （槽地址+目标地址）。
2. 对每个 code 槽下断，定位每帧被调用、参数为
   `(this, now_ms, out_pos*, out_orientation*, out_fov*)` 的 update；记录
   update 绝对地址、函数字节/反汇编。
3. 逐帧抓：`now_ms`；`this+0x00..0x100` 原始字节；至少单独记录 `+0x08` reset、
   `+0x14..0x20` quaternion、`+0x24` filtered_speed、`+0x28..0x30` camera pos、
   `+0x34` fov、`+0x38` previous_ms、`+0x3C` extra_pitch、`+0x40..0x48` kart pos、
   `+0x4C` mode；`out_pos` 3×f32、`out_orientation` 9×f32、`out_fov`。
4. 同帧抓 kart position、3×3 rotation matrix、velocity/planar speed、kart vftable
   slot 26 的 wide-view 返回值、drift/boost 状态、脚下 route grade/ground normal。
5. 场景至少直线、漂移入弯、松漂、下坡；每组 5–10 秒、带毫秒时间戳，JSONL 同帧
   对齐，并附 capture 脚本版本和 provenance。

建议文件名：`camera_vtable.json`、
`camera_{straight,drift-entry,drift-release,downhill}.jsonl`。

拿到数据后要做的事：

- 用 GF3044 update 的真实地址和反汇编重新转写 C；如果 `this` 偏移与 demo 不同，
  更新 ABI 前缀和 P3-A 请求里的字段表。
- 用同帧 kart 状态驱动原生 Unicorn/trace，和 WASM 逐帧比较 position/target/FOV/
  roll/pitch/yaw；目标按 P1/P2 的 f32 口径给出 bit-exact 或明确的 ULP/容差。
- 只有四组实机 trace 通过后，才勾 CAM-D02/D05；CAM-D06 默认上线仍需独立测试部
  验收和 kill switch，不在本分支打开默认。

## 10. 未验证项与风险

- **GF3044/P3563 vftable/update 未验证**：当前地址表来自 2004 demo；GF3044 的
  `.rdata` 被壳加密，P3-A 运行时数据是唯一可信来源。
- **GF3044 `this` 偏移未验证**：ABI 前缀是 demo 布局；如果 P3563 的
  orientation/filtered_speed/fov 偏移不同，必须改 ABI，不能沿用。
- **kart basis 来源未验证**：TS 用 yaw+suspension+visual bank 合成，不是原版
  `Kart_GetRotationMatrix` 的 3×3 矩阵；P3-A 必须提供同帧 rotation matrix。
- **wide_view 语义未验证**：当前把 `state.boosting` 当作 kart vftable slot 26；
  原版 slot 26 返回 `(this+0xE5) || (this+0x2D4)`，需要实机确认 boost 事件映射。
- **extra_pitch 写入方未定位**：当前保持 0。
- **mode 1 未实现**：`Front Chase Cameraman` 走 `MODE_UNSUPPORTED`；GF3044 计时赛
  是否只用 mode 0 仍需实机确认。
- **视觉 bank 平滑差**：KartView 对 visual drift bank 有 8/s 低通，WASM 适配层用
  瞬时值；可能在松漂瞬间造成小幅构图差。
- **手性转换是推断**：D3D 左手视空间到 Three 右手相机的 X 翻转已在投影测试中验证
  侧向符号，但仍需实机画面对照。
- **FOV 视觉回归**：WASM 按原版 75–110°，旧 Web 为约 60°；默认 off，开启后
  需要测试部按原版参考片检查构图/地平线。
- **场景/D3D 依赖**：demo 的 mode-0 数学路径不依赖 D3D/场景对象；GF3044 update
  若包含路线/碰撞/相机碰撞查询，需要切出纯数学子段并扩展 ABI，当前未覆盖。
