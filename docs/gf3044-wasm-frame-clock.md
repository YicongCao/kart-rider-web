# GF3044 帧时钟、2 ms 子步与输入边沿回放

状态：首个可运行切片（`feat/gf3044-wasm-frame-clock`）
范围：GF3044 车辆帧时间边界；不含完整 RACE-E01、整车物理或比赛规则。

## 证据与边界

同版本 GF3044 PE32 内存快照（SHA-256
`7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`）的
`0xA34B40` 已离线复核到 `asm` 级，细节见
[原版帧边界](gf3044-driving-boundary.md#帧时钟离线复核2026-12-10)：

1. 帧间差是**无符号整数毫秒**；只有 `param_2 > lastTime` 才产生正差值，
   否则为 0；差值超过 **500 ms** 时截到 500 ms，等于 500 ms 时不截断；
2. 剩余整数毫秒按 `min(remaining, 2)` 拆步，循环到 0；1 ms 尾步作为
   独立子步消费，不补成 2 ms，也不留到下一帧；
3. 每步把整数毫秒转成 f32 秒，乘数是同快照 `0x102ACB8` 的 `0.001f`；
4. 非 0 状态分支重复同一拆步边界；`0x102FC30` 是另一条独立累加分支的
   `1/60f`，不是暂停量。

该证据足以实现时间边界，但不足以宣称完整车辆帧：

- 未逐项核实子步内 33 个被调函数和虚表目标的对象语义；
- 没有 GF3044 同版本逐子步原生 trace 来对照步长序列；
- 原生暂停分支尚未定位；本分支的暂停/恢复行为是浏览器宿主契约；
- 输入边沿按事件时间戳拆分是浏览器回放契约（CORE-A08 切片），不是原生
  输入采样规则的证据；原生帧循环在自己的步边界采样输入。
- Web 内核以 f64 毫秒返回步长，宿主再除以 1000；原生每步做 f32
  `* 0.001f`。步长边界可以独立验证，但接入原生 f32 车辆核前不能宣称
  子步时长的逐位等价。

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

这里的 `pending` 是 Web 内核的浮点积压，用来承接 rAF 小数毫秒；原生整数
路径每帧 push 后立即拆完，不会跨帧留下小数尾数。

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

## 步长序列

证据分三层：原生整数毫秒（`asm`）、浏览器 rAF 小数扩展（宿主契约）、
暂停/重开（宿主契约）。三者不能混写。

### 原生整数毫秒（`asm`）

`0xA34B40` 的 `param_2` 是整数毫秒。下表是同一 PE 快照反汇编可直接推出的
期望；`tests/gf3044-frame-clock.spec.ts` 的
`native integer-ms boundaries match the 0xA34B40 step partition` 用例逐项断言。

| 场景 | 原生输入 | 步长序列（ms） | 消费 | 丢弃 | 边界 |
|---|---|---:|---:|---:|---|
| 空帧/重复时间 | 0 | 无 | 0 | 0 | `delta <= 0` 不产生零长步 |
| 单个短步 | 1 | `1` | 1 | 0 | 短尾步独立消费 |
| 一个完整子步 | 2 | `2` | 2 | 0 | 不拆成两个 1 ms |
| 正常帧 | 16 | `2×8` | 16 | 0 | 无尾步 |
| 正常帧 + 1 ms | 17 | `2×8, 1` | 17 | 0 | 1 ms 尾步当帧消费 |
| 上限前 1 ms | 499 | `2×249, 1` | 499 | 0 | 尾步不补 2 ms |
| 恰好上限 | 500 | `2×250` | 500 | 0 | 500 ms 保留 |
| 超过上限 1 ms | 501 | `2×250` | 500 | 1 | 超出部分丢弃，不带到下一帧 |

原生 500 ms 是闭区间上界：`jbe` 在等于 500 时跳过钳制。大于 500 ms 的
差值在进入循环前被截断，循环仍把 500 ms 全部消费；被截掉的毫秒不会出现
在下一帧。每条循环都以 `remaining == 0` 结束，原生没有“余 1 ms 留到下一
帧”的状态。

### 浏览器 rAF 小数毫秒（宿主扩展）

浏览器 `requestAnimationFrame` 给出小数毫秒，WASM 内核用浮点 `pending`
支持这一路径；这不是原生采样证据。以下用例同样在
`tests/gf3044-frame-clock.spec.ts` 中精确断言：

| 场景 | 浏览器输入 | 步长序列（ms） | 消费 | 余量 |
|---|---|---:|---:|---:|
| 60 Hz 渲染帧 | 16.667 ms | `2×8, 0.667` | 16.667 | 0 |
| 非整 2 ms | 5.001 ms | `2, 2, 1.001` | 5.001 | 0 |
| 子 2 ms | 0.25 ms | `0.25` | 0.25 | 0 |
| 499.999 ms | 499.999 ms | `2×249, 1.999` | 499.999 | 0 |
| 超 500 ms | 500.5 ms | `2×250` | 500 | 丢 0.5 |

小数尾步会作为真实短步消费；小于 `1e-9 ms` 的浮点残差清零，避免零长
物理步。原生整数毫秒路径没有这种浮点尾数。

### 暂停/恢复/重开（宿主契约，非原生证明）

`0xA34B40` 内没有已定位的原生暂停分支，因此这里只声明 Web 宿主契约：

- `pause()`：`resetRacingClock(false, true)` 清空帧时钟 `pending`，把
  `lastFrame` 重置到当前 `performance.now()`，并 `releaseAll()` 清掉按住
  的键和尚未消费的边沿；暂停期间 rAF 可以继续，但不向物理时钟推送帧时间。
- `resume()`：先把 `lastFrame` 重置到当前时间，再执行同一重置；恢复首帧
  只消费新的帧时间，不补跑暂停时长。
- `restart()`/`quitToMenu()`：重建车辆或回房时重置时钟与统计；重开后从零
  累计。
- 竖屏/转屏分支也使用同一入口：挂起和恢复两侧都
  `resetRacingClock(false, true)`，但不改变手动暂停 `phase`。

纯时钟用例 `the host pause contract discards backlog and does not catch up
suspended time` 断言 `pending` 清零后只消费恢复后的 0.5 ms；浏览器入口用例
另行断言暂停时物理时间/帧数冻结、恢复后按住的 W 不会被重放。

### 输入边沿回放（CORE-A08，宿主契约）

原生帧循环在自己的步边界采样输入；浏览器在帧间收到带时间戳的按键沿，
必须按事件时间拆分，不能把每个沿都凑成一个完整 2 ms。以下序列在
`tests/gf3044-frame-clock.spec.ts` 中精确断言：

| 场景 | 输入 | 步长序列（ms） | 消费 | 边界 |
|---|---|---:|---:|---|
| 一帧内按/放 | 16.667 ms，5.0 按，5.5 放 | `2, 2, 1, 0.5(按), 2, 2, 2, 2, 2, 1.167` | 16.667 | 0.5 ms 输入状态有自己的子步 |
| 非整 + 边沿 | 5.001 ms，2.5 按 | `2, 0.5, 2, 0.501` | 5.001 | 不把 0.5 ms 补成 2 ms |
| 500 ms 后事件 | 600 ms，50 按，550 放 | `2×250`（前 25 步松开，后 225 步按下） | 500 | 550 的释放折叠到下一帧输入状态 |

“一帧内按/放”中按下只持续 0.5 ms，仍得到自己的 0.5 ms 子步；没有为了凑
2 ms 而偷用释放后的时间。500 ms 钳制之后的输入沿不模拟物理时间，只折叠
成下一帧的初始输入状态。

## 两个时钟与跨刷新率

- **物理时钟**：本帧时钟；`state.time`、圈时、比赛计时 HUD 读它。
- **界面/表现时钟**：`Game.frame` 的 `rawDelta` 仍是 `min(0.1 s, elapsed)`，
  继续驱动音频、世界更新、相机、胎痕和脱轨累计；倒计时也用渲染
  `elapsed`，不读物理步。默认体验不变。
- **时间源差异**：原生 `0xA34B40` 的 `param_2` 是整数毫秒；浏览器用
  `performance.now()` 的小数毫秒。界面时钟不进入 500 ms 物理积压。
- **同一刷新率/同一帧序列**：同一输入边沿和帧时间序列得到相同步长序列，
  可确定性重放。
- **跨刷新率**：总消费时间保持（各自钳到 500 ms），但帧切分不同，步长序列
  不同。例如 16.667 ms 单帧是 `2×8, 0.667`；拆成两个 8.3335 ms 帧是
  `2×4, 0.3335` 两次。原生 GF3044 的窗口/刷新节奏与逐子步实际序列尚未采集，
  不能宣称跨刷新率与原生一致。

## 仍由 TS 驱动

本切片没有替换以下外部依赖：

- `Game.frame` 的 rAF 接线、`InputController` 的时间线、
  `KartVehicle.stepSubstep` 内部的 TS 车辆物理；
- 车辆力核（横向 `0xA39040`、纵向 `0xA387C0` 仍按各自开关）；
- 四轮支撑/悬架/接地、碰撞 pick 与响应、自动复位；
- 漂移/集气/氮气状态机；
- 圈门、逆行、冲线、滑行、纪录与完赛相机；
- HUD、音频、资源加载与 Three.js 渲染。
- 原生输入采样边界、暂停分支和子步内 33 个对象/虚表调用仍未接线；
- 原生每步 f32 秒转换与 Web 的 f64 毫秒换算尚未逐位对齐。

因此“同一输入、同一轨迹”的整车 A/B 仍未完成。

## 手机竖屏/转屏合流点

`main@6d63d6b5` 的 AGENTS 规则要求：竖屏只验提示、输入拦截和转回横屏后的
同局恢复；转屏期间计时暂停，手动暂停状态保留。综合候选 `79309a9c` 已带
手机横屏 gate（`src/ui/orientation-gate.ts`）、`Game.suspendForOrientation()`
和 `Game.resumeFromOrientation()`。本次在
`integration/gf3044-frame-clock-landscape` 把两个边界接到唯一时钟重置点：

```ts
Game.resetRacingClock(resetStats?, releaseInput?)
```

- 清空帧时钟 `pending`；
- 把 `lastFrame` 重置到 `performance.now()`；
- 清空 `KartVehicle` 旧路径的 2 ms 累加器余量（默认关闭帧时钟时同样生效）；
- `releaseInput = true` 时调用 `InputController.releaseAll()`，清掉按住的键
  和尚未消费的边沿；
- 不改手动暂停 phase（由转屏分支决定）。

实际接线：

```ts
suspendForOrientation() {
  if (this.orientationSuspended) return;
  this.orientationSuspended = true;
  this.input.setBlocked(true);
  this.resetRacingClock(false, true);
}

resumeFromOrientation() {
  if (!this.orientationSuspended) return;
  this.orientationSuspended = false;
  this.input.setBlocked(false);
  this.resetRacingClock(false, true);
}
```

挂起期间 `Game.frame` 在 `orientationSuspended` 处提前返回，物理、倒计时和
界面时钟都不推进。只在进入时 reset 一次不够：若 rAF 继续跑，时钟会继续消费
新的帧时间。进入和恢复两侧都 reset 后：

- 挂起 gate 拦住 racing 物理分支，恢复首帧从零积压开始，不补跑挂起时长；
- 进入和恢复两次 `releaseAll` 清掉按住的键与尚未消费的边沿，恢复时不重放；
- 转屏本身不推进 `state.time` 或比赛计时。

不要用 `pause()`/`resume()` 复用转屏挂起：它们会切换 `phase` 和暂停 HUD，
破坏“手动暂停状态保留”。转屏前若已手动暂停，保持 `phase === "paused"`，
恢复横屏时也不要自动解除；`resetRacingClock` 只清积压和输入，不改 phase。

时钟开关与三核开关相互独立：`?gf3044Wasm=1&gf3044WasmFrameClock=1` 同时开启
三核和帧时钟；`?gf3044WasmFrameClock=0` 即使 `?gf3044Wasm=1` 也走旧 TS 帧
路径。默认无参数仍保持旧路径。

### 本次合流验证

- `tests/gf3044-frame-clock.spec.ts`：15 项，包含原生整数步长、浏览器小数
  尾步、500 ms 边界、时间戳输入沿、暂停契约、`stepSubstep` 不重复积分、
  短尾步传入支撑/悬架，以及默认旧路径的累加器余量清零。
- `tests/gf3044-frame-clock-entry.spec.ts`：2 项，正常练习房 F5 发车后帧时钟
  实际激活，暂停/恢复不补时，默认入口不安装时钟。Vite 实际监听
  `http://127.0.0.1:58123/`，测试结束已释放。
- `tests/gf3044-frame-clock-landscape.spec.ts`：6 项，`844×390` 与 `667×375`
  各跑“三核+帧时钟”“默认”“三核+显式关闭时钟”；倒计时与 racing 竖屏冻结、
  恢复不补时、无幽灵按键、手动暂停保留。Vite 实际监听
  `http://127.0.0.1:58544/`，测试结束已释放。
- `tests/mobile-landscape.spec.ts` 与 `tests/input-steering.spec.ts`：15 项通过；
  `npx tsc --noEmit` 与 `npm run build` 通过。用户主线 `5173`（PID 60801）
  未触碰。
- 相机合流分支 `integration/gf3044-camera-landscape` 另跑
  `tests/gf3044-frame-clock-camera-landscape.spec.ts`：`844×390`/`667×375`
  各测“三核+时钟”“三核+镜头”“三核+时钟+镜头”三组，共 6 项普通 F5 通过；
  时钟关闭时走旧帧路径，相机关闭时保持 `wasmCameraPath="ts"`。该分支回归
  23 项时钟用例、7 项相机函数用例、15 项手机/输入和 6 项 HUD。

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
启动 Vite；不使用 `port: 0`，避免 Vite 回退到用户的 5173；测试结束关闭该
端口，实际 URL 以日志为准。

纯时钟用例覆盖原生整数毫秒 `0/1/2/16/17/499/500/501` 的步长序列、消费
时间和 501 ms 的丢弃不结转；另覆盖 rAF 小数扩展、输入沿拆分和暂停 reset
契约。

浏览器用例从练习房正常 `F5` 发车，使用真实键盘驾驶，检查：

- `active/moduleReady` 为真，`maxStepMs ≤ 2`；
- `state.time` 与累计消费毫秒一致（20 ms 容差）；
- 暂停时物理时间/帧数冻结；恢复后不再重放按住的 W；
- `重新开始` 后计数器/物理时间从零重新累计；
- 无参数页面不安装帧时钟，旧路径继续推进。
