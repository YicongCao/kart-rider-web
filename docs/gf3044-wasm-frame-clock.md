# GF3044 帧时钟、2 ms 子步与输入边沿回放

状态：首个可运行切片（`feat/gf3044-wasm-frame-clock`）
范围：GF3044 车辆帧时间边界；不含完整 RACE-E01、整车物理或比赛规则。

## 证据与边界

`docs/gf3044-driving-boundary.md` 记录 GF3044 `0xA34B40` 的两层边界（Ghidra）：

1. 单帧表示毫秒数的累积量限制在 **500 ms**；
2. 按**最高 2 ms** 拆子步，余量短于 2 ms 时**当帧单独消耗**。

该证据足以实现时间边界，但不足以宣称完整车辆帧：

- 未逐项核实子步内 33 个被调函数和虚表目标的对象语义；
- 没有 GF3044 同版本逐子步原生 trace 来对照步长序列；
- 输入边沿按事件时间戳拆分是浏览器回放契约（CORE-A08 切片），不是原生
  输入采样规则的证据；原生帧循环在自己的步边界采样输入。

因此本交付只勾选“帧时钟/子步边界 + 输入回放”的可独立验证部分，**不勾选
RACE-E01/M6**。

## WASM 内核

源：`wasm-src/gf3044_frame_clock.c`
构建：`node wasm-src/build-frame-clock.mjs`
产物：`experiments/gf3044-frame-clock/gf3044-frame-clock.wasm`（474 B，无 import）
SHA-256：`0162bc29510dbd27ddfdda641d04f2e1937101c904c4047bb7bee9aeaf8e69e3`

线性内存布局（临时 ABI，待 CORE-A05 定稿）：

| 偏移 | 类型 | 含义 |
|---|---|---|
| `0x10` | `f64` | `pending_ms`：当前帧待消费积压 |

导出：

```text
gf3044FrameClockStateSize() -> i32          // 8
gf3044FrameClockReset(ptr)
gf3044FrameClockPush(ptr, elapsed_ms) -> f64  // 返回钳制后的积压
gf3044FrameClockTake(ptr, max_step_ms) -> f64 // 返回本次步长，0 表示耗尽
gf3044FrameClockPending(ptr) -> f64
```

语义：

```text
pending = min(pending + max(0, elapsed_ms), 500)
step   = min(2, pending, max_step_ms)
pending -= step
```

`max_step_ms` 用于在输入边沿处截断。短于 2 ms 的正余额作为真实短步返回，
不会被补成 2 ms，也不会留到下一帧。小于 `1e-9 ms` 的浮点残差被清零，避免
产生零长物理步。

## 浏览器接线

开关：`?gf3044WasmFrameClock=1`（默认关闭）。

普通练习房 `F5` 发车时：

1. 倒计时期间懒加载 WASM；加载完成后 `updateGrid` 在进入 `racing` 时锁定
   使用帧时钟。若倒计时结束仍未加载，本局继续走旧 TS 路径，不在局中换钟。
2. `Game.frame` 把**完整 rAF delta**（不先截 100 ms）交给帧时钟；
   内核钳到 500 ms 后按 ≤2 ms 拆步。
3. `InputController` 把带时间戳的按键沿插入时间线，每一步调用
   `KartVehicle.stepSubstep(dtMs/1000, keys)`。
4. `stepSubstep` 只执行一次指定时长子步，并清空旧 `accumulatorSeconds`，
   防止与旧路径重复积分。支撑力、悬架和路线飞行步进也接收同一个实际
   子步时长；短尾步不会在这些子系统里回到 2 ms。

调试回执：

```js
kartGame.frameClock()
// { enabled, moduleReady, active, loadFailed,
//   stats: { frames, steps, fullSteps, tailSteps, maxStepMs,
//            simulatedMs, droppedMs, lastStepsMs, ... } }
```

## 步长序列（测试证据）

同一组时间/边沿输入在 `tests/gf3044-frame-clock.spec.ts` 中精确断言：

| 场景 | 输入 | 步长序列（ms） | 消费 | 余量 |
|---|---|---|---:|---:|
| 正常帧 | 16.667 ms | `2×8, 0.667` | 16.667 | 0 |
| 非整 2 ms | 5.001 ms | `2, 2, 1.001` | 5.001 | 0 |
| 子 2 ms | 0.25 ms | `0.25` | 0.25 | 0 |
| 一帧内按/放 | 16.667 ms，5.0 按，5.5 放 | `2, 2, 1, 0.5(按), 2, 2, 2, 2, 2, 1.167` | 16.667 | 0 |
| 非整 + 边沿 | 5.001 ms，2.5 按 | `2, 0.5, 2, 0.501` | 5.001 | 0 |
| 500 ms 边界 | 500 ms | `2×250` | 500 | 0 |
| 超 500 ms | 500.5 ms | `2×250` | 500 | 丢 0.5 |
| 499.999 ms | 499.999 ms | `2×249, 1.999` | 499.999 | 0 |
| 500 ms 后事件 | 600 ms，50 按，550 放 | `2×250`（前 25 步松开，后 225 步按下） | 500 | 550 的释放折叠到下一帧输入状态 |
| 暂停/重开 | 0.75 ms 积压后 reset | 下一帧只消费新 0.5 ms | 0.5 | 0.75 丢弃 |

“一帧内按/放”中按下只持续 0.5 ms，仍得到自己的 0.5 ms 子步；没有为了凑
2 ms 而偷用释放后的时间。

## 两个时钟与跨刷新率

- **物理时钟**：本帧时钟；`state.time`、圈时、比赛计时 HUD 读它。
- **界面/表现时钟**：`Game.frame` 的 `rawDelta` 仍是 `min(0.1 s, elapsed)`，
  继续驱动音频、世界更新、相机、胎痕和脱轨累计；倒计时也用渲染
  `elapsed`，不读物理步。默认体验不变。
- **同一刷新率/同一帧序列**：同一输入边沿和帧时间序列得到相同步长序列，
  可确定性重放。
- **跨刷新率**：总消费时间保持（各自钳到 500 ms），但帧切分不同，步长序列
  不同。例如 16.667 ms 单帧是 `2×8, 0.667`；拆成两个 8.3335 ms 帧是
  `2×4, 0.3335` 两次。原生 GF3044 的窗口/刷新节奏与逐子步实际序列尚未采集，
  不能宣称跨刷新率与原生一致。

## 仍由 TS 驱动

本切片没有替换以下外部依赖：

- 车辆力核（横向 `0xA39040`、纵向 `0xA387C0` 仍按各自开关）；
- 四轮支撑/悬架/接地、碰撞 pick 与响应、自动复位；
- 漂移/集气/氮气状态机；
- 圈门、逆行、冲线、滑行、纪录与完赛相机；
- HUD、音频、资源加载与 Three.js 渲染。

因此“同一输入、同一轨迹”的整车 A/B 仍未完成。

## 手机竖屏/转屏合流点

`main@6d63d6b5` 的 AGENTS 规则要求：竖屏只验提示、输入拦截和转回横屏后的
同局恢复；转屏期间计时暂停，手动暂停状态保留。本分支提供唯一时钟重置点：

```ts
Game.resetRacingClock(resetStats?, releaseInput?)
```

- 清空帧时钟 `pending`；
- 把 `lastFrame` 重置到 `performance.now()`；
- `releaseInput = true` 时调用 `InputController.releaseAll()`，清掉按住的键
  和尚未消费的边沿；
- 不改手动暂停 phase（由转屏分支决定）。

现有点击/键盘暂停、恢复、重开和退出已走该点（`pause`/`resume`/
`resetRaceState`/`quitToMenu`）。转屏分支（8c09a084）合流时必须在
**进入竖屏挂起**和**恢复横屏**两个边界都调用：

```ts
this.resetRacingClock(false, true);
```

并且挂起期间要阻止 `Game.frame` 的 `phase === "racing"` 物理分支（例如转屏层
自己的 suspend gate，或在挂起期间停止 rAF）。只在进入时 reset 一次不够：
若 rAF 继续跑，时钟会继续消费新的帧时间。这样：

- 挂起 gate 拦住 racing 物理分支，恢复首帧从零积压开始，不补跑挂起时长；
- 进入和恢复两次 `releaseAll` 清掉按住的键与尚未消费的边沿，恢复时不重放；
- 转屏本身不推进 `state.time` 或比赛计时。

不要用 `pause()`/`resume()` 复用转屏挂起：它们会切换 `phase` 和暂停 HUD，
破坏“手动暂停状态保留”。转屏前若已手动暂停，保持 `phase === "paused"`，
恢复横屏时也不要自动解除；`resetRacingClock` 只清积压和输入，不改 phase。

`resetRacingClock` 是 `Game` 私有方法；8c09a084 在 `Game` 内接线时直接调用。
若转屏代码独立于 `Game`，合流时需增加一个最小内部入口，但不要复制时钟/
输入清理逻辑。

合流冲突位置：`Game.frame` 的 racing 分支、`Game.resetRacingClock`、
`Game.pause`/`Game.resume`，以及 `InputController.releaseAll`/
`InputController.advanceFrameWithClock`。转屏分支应只在这些点接线，避免另造
第二套输入释放或物理累积逻辑。

没有在 `Game.frame` 内另造竖屏判定或转屏 UI。

## 验证

```sh
npx tsc --noEmit
npx playwright test tests/gf3044-frame-clock.spec.ts --workers=1 --reporter=line
npx playwright test tests/gf3044-frame-clock-entry.spec.ts --workers=1 --reporter=line
```

entry spec 会先探测空闲的 loopback 端口，再以显式端口和 `strictPort: true`
启动 Vite；不使用 `port: 0`，避免 Vite 回退到用户的 5173。

浏览器用例从练习房正常 `F5` 发车，使用真实键盘驾驶，检查：

- `active/moduleReady` 为真，`maxStepMs ≤ 2`；
- `state.time` 与累计消费毫秒一致（20 ms 容差）；
- 暂停时物理时间/帧数冻结；恢复后不再重放按住的 W；
- `重新开始` 后计数器/物理时间从零重新累计；
- 无参数页面不安装帧时钟，旧路径继续推进。
