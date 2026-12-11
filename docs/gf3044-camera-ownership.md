# GF3044 计时赛相机所有权

状态：**所有权审计与帧级回放完成；追车由可选 WASM 接管，倒计时开场与完赛仍由 TS。**
默认关闭，`?gf3044WasmCamera=1` 只替换追车位姿；没有新增相机公式、WASM ABI
或外部 import。

## 1. 结论

| 阶段 | 默认路径 | `?gf3044WasmCamera=1` | 实际 writer | 依据/处理 |
|---|---|---|---|---|
| 菜单、加载、回房 | 不更新 | 不更新 | `none` | 没有相机更新 |
| 发车倒计时开场（约 0–3.6 s） | TS `placeCamera` | TS `placeCamera` | `countdown-grid-ts` | 只有 P3563 代理构图，没有 GF3044 同版开场相机 trace；保留原路径 |
| 倒计时追车（开场切镜后） | TS `ChaseCamera.step` | WASM `0xA6CC20`；缺包回退 TS | `chase-wasm` / `chase-ts-fallback` | 切镜点仍是宿主 `GRID_INTRO_SECONDS`；WASM 公式有四组 750 帧静态对照 |
| racing 追车 | TS | WASM | `chase-wasm` | 正常比赛主路径 |
| 撞墙 | TS | WASM | `chase-wasm` | 碰撞帧不改变相机 writer；帧回放实测 collisionCount `0→1` 时 owner 不变 |
| 复位 | TS reset 后下一帧追车 | native reset 槽 + 下一帧 WASM 追车 | `reset-hold` → `chase-wasm` | 复位当帧只清 `this+0x90`，不伪造 teleport 镜头；下一帧恢复追车 |
| 暂停/竖屏挂起 | 冻结 | 冻结 | `frozen` | 相机位姿不更新 |
| 冲线/结算 | TS `placeCamera` | TS `placeCamera` | `finish-ts` | GF3044 完赛镜头函数未定位；保留原路径 |
| reduced-motion 完赛 | 冻结在最后追车位姿 | 冻结在最后追车位姿 | `frozen` | 没有完赛相机更新 |

`wasmCameraPath` 仍然只表示 **追车** 路径，因此完赛阶段它可能残留 `wasm`；
判断实际渲染 writer 必须读 `kartGame.snapshot().cameraOwner`。

## 2. 帧级回放

新增调试接口：

- `kartGame.snapshot().cameraOwner`：当前实际 writer。
- `kartGame.cameraTrace()`：最近 480 次相机写入，含 `serial/phase/owner/
  chasePath/time/collisionCount/position/quaternion/fov`。

`tests/gf3044-camera-ownership.spec.ts` 在 `844×390` 上从普通 `startTrack`
入口发车，取消 rAF 后逐帧调用游戏更新，得到：

```text
off: countdown-grid-ts, chase-ts, chase-ts, chase-ts,
     frozen, chase-ts, reset-hold, chase-ts, finish-ts, finish-ts
on:  countdown-grid-ts, chase-wasm, chase-wasm, chase-wasm,
     frozen, chase-wasm, reset-hold, chase-wasm, finish-ts, finish-ts
```

回退回放把相机 WASM 请求 abort 后，追车 writer 全程为
`chase-ts-fallback`，完赛仍为 `finish-ts`。撞墙回放使用已审计的
`AUDIT-013` 冰墙线段，真实 `collisionCount` 从 `0` 增到 `1`，writer 始终
为 `chase-wasm`；随后 `resetVehicle()` 得到一帧 `reset-hold`，下一次追车
更新回到 `chase-wasm`。

## 3. 切换边界

- `updateGridCamera()` 在开场进度 `<1` 时走 TS `placeCamera`；进度到 `1`
  或 reduced-motion 时改走 `updateChaseCamera(0, state, true)`。这是显式的
  开场/追车切镜点，不是逐帧混合。
- 倒计时到 racing 时，最后一次倒计时追车和第一帧 racing 都使用同一
  `ChaseCamera` 实例；WASM 开启且模块已就绪时 writer 保持 `chase-wasm`。
- 复位不立即重摆相机；`resetVehicle()` 标记 `reset-hold`，下一 racing
  帧的 `0xA6CC20` 更新消费 native reset 槽。
- 完赛立即进入 `finish-ts`，不调用追车 WASM；结算阶段仍由 TS 轨道镜头
  更新，直到回房。

## 4. 未验证与风险

- GF3044 的倒计时开场相机、完赛/结算相机、撞墙抖动/冲击镜头尚未从同版
  实机 trace 定位；这些阶段保留 TS，不能宣称原版。
- 倒计时切镜时间 `GRID_INTRO_SECONDS=3.6 s` 是现有宿主/ P3563 代理边界，
  不是 GF3044 原生常量。
- `cameraOwner` 是诊断字段，不改变相机数值；默认 off 的 `ChaseCamera`
  输出仍由既有 golden 和 `camera-and-ride` 回归保护。
- P3-A 仍缺 `camera_vtable.json` 与四组 `camera_*.jsonl`；需要补同帧
  `this`、out pos/orientation/fov、车辆姿态和撞墙/复位事件。

## 5. 复现

```sh
npx playwright test tests/gf3044-camera-ownership.spec.ts --workers=1 --reporter=line
npx playwright test tests/gf3044-wasm-camera.spec.ts tests/camera-and-ride.spec.ts \
  --workers=1 --reporter=line
npx tsc --noEmit
```
