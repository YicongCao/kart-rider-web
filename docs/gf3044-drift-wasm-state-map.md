# GF3044 内核状态字段 ↔ TypeScript 映射（P2-C）

状态：集成分支已接 surface 1/2 C/WASM，并通过 GF3044 Unicorn oracle
226/226 状态 bit-exact；mode 2 可执行，GF3044 运行期 `rec_*` 与 row 1
仍未直接采样，mode 1 保持完整 TS 回退。
P3563 实机映射见 `docs/gf3044-drift-wasm-p3563-map.md`。两版 surface
行号不同，不能按同号直接复用；P3563 只作行为代理，不是 GF3044 oracle。
证据来源：`/private/tmp/gf3044_dump.bin`（flat 布局，VA−0x400000=文件偏移）
capstone 反汇编、`/private/tmp/rea/out/A387C0.c`（Ghidra 反编译）、
`experiments/gf3044-state-map/scan_disp_writes.py` 全代码段 disp32 写扫描
（`disp-writes.out`，402 命中，含 1 字节错位重叠解码，已逐条甄别）。

约定：`+0xNNN` 均指 GF3044 车辆对象（ECX/this）字段偏移。
证据等级：`asm` = 有指令级地址证据；`ghidra` = 仅 Ghidra 反编译推断；
`inferred` = 由读取点语义推断，未逐状态与原生对照。

## 一、字段映射总表

| 原生字段 | 类型 | 写入者（asm 证据） | 读取/用途 | TS 对应物 | 等级 |
|---|---|---|---|---|---|
| `+0x6b9` flag6B9 | byte | `0xa2fe27`：`mov [ecx+0x6b9], al`，值来自配置对象 `+0x29`（`call 0x6d4d40`），位于车辆配置应用构造函数（`0xa2fcc0` 起）内 | A39040 漂移触发/计数分支 | **无**。TS 无逐卡配置字节；P1 适配层钉 0 | `asm` |
| `+0xadc` miniboost latch | byte | `0xa2ecd8`：漂移输入 latch 函数（`0xa2ec60`，`+0xa78≤0` 且输入按下时 `+0xa74=1,+0xa88=1`）内写 `(v_forward>0)`；`0xa3ac32`（A39040 窗口刷新后重设）；清除点 `0xa3a854`/`0xa3abdc`（漂移事件触发）、`0xa3144c`/`0xa31f97`/`0xa32575`/`0xa3c6fe`/`0xa3d5e9`/`0xa3f3bd` | A39040 miniboost 判定（`0xa3ab6a` 读） | `driftState.entryWasForward`（`lateral-physics.ts` `setOriginalDriftInput`：`forwardVelocity > 0`）。语义等价：漂移按下沿 latch；差异：原生在漂移事件触发时即清，TS 在漂移退出时复位 | `asm` |
| `+0xad0` miniboost window | float，秒（时间组件，`0x6684c0`/`0x822470` 读写） | 授予：`0xa3abfa` 置 0.5（`0xfeea3c`）；清除：`0xa39558`（自动滑移换面）、`0xa2e8e9`（油门按下消费）、`0xa2eb30`（`+0xa1c` 刹车分支）；倒计时：`0xa361e3` 每帧 `0xA43130(window, dt)` 后 `max(0,x)` | A39040 `0xa3abb3` 精确等于 0 才授予新窗口；`0xa361b3` 倒计时；`0xa2e89e` 油门消费 | `miniBoostWindowUntil`（`vehicle.ts`，绝对时刻型）+ ABI `miniBoostWindowSeconds`。原生是「剩余时长」浮点，TS 是「到期时刻」；WASM 路径现在把真实剩余值送进 A39040 并读回授予/清除。倒计时与油门消费仍在 TS（`0xA36180`/`0xA2E860` 不在 A39040 内）。详见 `gf3044-drift-wasm-mini-window.md` | `asm` |
| `+0x640` slip force | float | `0xa4659f`：构造时置 0.05（`0x102acbc`）；`0xa368aa`：表面初始化置 0；`0xa39db8`：A39040 每步经 `0x603500(value−dt)` 衰减并写回；`0xa2ed4e`：surface==1 且漂移释放时写 `10*(world_speed/120)^2`（`0xfe6a9c=10.0`、`0xff5f98=120.0`） | A39040：`>0` 即进入漂移/linger 分支（强制 surface 0 的路径 `0xa3952c` 起） | `driftState.slipDetected`（布尔）。原生是带 dt 衰减的力值（初值 0.05，衰减至 0），TS 只有布尔状态；surface-1 释放回填公式 TS 无等价实现 → **缺口** | `asm` |
| `+0xa00` reverse timer | float（输入对象头部的空闲 float；油门/刹车/转向 getter 均以 `+0xa00` 为对象基址，其子组件在 `+0x04` 等） | A387C0：`0xa38ca4` 置 0；`0xa38d27` `+= dt`；`0xa38d4e`（`v_forward<−0.5` 时）置 1.0；`0xa3902c` `+= dt`；函数尾清零 | A387C0 倒车门控：`>0.2`（`0x102acc0`）允许倒车牵引 | `reverseReadySeconds`（`vehicle.ts:539`）。阈值 0.2/0.5/1.0 与 TS `GF3044_REVERSE_DELAY_SECONDS=0.2` 等一致 | `asm` |
| `+0x614` speed-limit selector | byte | `0xa2d9f1` 置 0（力累加器重置函数内）；`0xa2f0fa` 置 1 后调 `0xa2ee40(1,0x3e8)`（表面变更事件） | A387C0 `0xa388ab`：=0 时按 `+0x938` 相位选择 `+0x80c` 或 `+0x818` 限速组件 | **无**。TS 无表面切换限速双表 → A387C0 纯子段按 fixture 输入 stub | `asm` |
| `+0x80c` / `+0x818` speed-limit components | float / int | 配置类构造 `0x8de960`：`+0x80c=30.0`（`0x10155b8`）、`+0x818=[0x1196d94]=0`；车辆侧由 `+0x614` 门控选择 | A387C0 `0xa388ed`：`getter(+0x80c/+0x818)` 得 `fStack_18`，乘入驱动力 | **无**。TS 无每表面限速表；30.0 m/s 数值与 TS 无明显对应 → 列为 P2-B oracle 必采 / fixture | `asm` |
| `+0x5a4` start-boost flag | byte | setter `0xa2cea0`（`this+0x5a4 = arg`，thiscall ret4）；清零 `0xa254d3`/`0xa2599a`/`0xa2dfe3` | A387C0 `0xa389xx`：为 1 时 `fStack_14 = getter()`，若 `+0x144 ≤ getter()` 再 `×2.0`（`0xff0fc0`），乘入驱动力 | **候选**：`boostKind`/`boostActive`（`vehicle.ts`）与 `startBoostAccelFactor`。写入者语义未与 TS 逐状态验证，只可作候选，不能直接断言 | `inferred` |
| `+0xe70` drive multiplier | int | `0xa2dc83` 置 0（漂移/首入标志区初始化函数内，与 `+0xe74/+0xe7c/+0xe7d` 同簇） | A387C0：非 0 时 `fStack_10 = getter() × fStack_10` | **候选**：`boostMultiplier`（`vehicle.ts`）。无车辆类写入证据 → P2-B stub 为 fixture，oracle 采样 | `inferred` |
| `+0x6b8` game-mode flag | byte（也有 dword 拷贝路径） | `0xa2fe13`：配置字节 `+0x28`（`0x6d4d40`）；`0xa2b69a`：服务返回 dword 拷贝 | A387C0：相位非 0 且 `+0x6b8≠0` 时走道具相关门控（`0x4de400`/`0x949100`） | **无**。TS 无游戏模式/道具相位 → stub | `asm` |
| `rec_front_add` `+0xcc8` | float（=表行 `+0x30`） | 无静态写入者（全代码段无 `[+0xcc8]` 写；表初始化 `0xa36890` 只写 `+0x00/+0x04/+0x08/+0x0c/+0x1c/+0x48`） | A39040 前轴抓地加数（`0xa39dfc` 起 `[row+0x2c+4]`） | mode 0 用 P3563 代理 0；mode 2 静态 −2.0；mode 1 未采样 → **oracle 必采** | `asm`/`trace` |
| `rec_rear_add` `+0xccc` | float（`+0x34`） | 同上，无写入者 | A39040 后轴抓地加数（`0xa39e8a` 读 `[row+0x2c+8]`） | mode 0 用 P3563 代理 0；mode 2 静态 −2.0；mode 1 未采样 → **oracle 必采** | `asm`/`trace` |
| `rec_drift_mul` `+0xcd0` | float（`+0x38`） | 同上，无写入者 | A39040 漂移滑移乘数（`0xa39b5f` 读 `[row+0x2c+0xc]`） | mode 0 用 P3563 代理 1；mode 2 用 P3563 代理 1；mode 1 未采样 → **oracle 必采** | `asm`/`trace` |

## 二、surface 记录表初始化（`0xa36890`，thiscall 无参）

表基址 `this + 0xc98 + mode*0x58`（mode 0: `0xc98`，mode 1: `0xcf0`，mode 2: `0xd48`）。
行内分两组：组 1 从 `+0x00` 起，组 2 从 `+0x2c` 起（A39040 用 `0x2c` 步长访问组 2）。

| 偏移 | row 0（`+0xc98`） | row 2（`+0xd48`） | 常量地址 | 说明 |
|---|---|---|---|---|
| `+0x00`（组1） | 340.0 | 180.0 | `0x102fc64` / `0x1000d24` | 速度除数（A39040 `0xa39de2`：`speed / row[+0x00]`） |
| `+0x04` | −1.0 | −2.0 | `0xffc964` / `0x102ae88` | 未在 A39040 读取；语义未验证 |
| `+0x08` | −1.0 | −2.0 | 同上 | 同上 |
| `+0x0c` | 未写（0） | 0.5 | `0xfeea3c` | 仅 row 2 |
| `+0x1c`（`0xcb4`） | 0.6 | 0.6 | `0xffb440` | 自动滑移门（A39040.c:276 作指针用，组件值 0.6） |
| `+0x2c`（`0xcc4`） | 未写 | 未写 | — | A39040.c:309 作除数读取 → 初值 0 或 oracle 必采 |
| `+0x30/+0x34/+0x38` | 未写 | 未写 | — | rec_front_add / rec_rear_add / rec_drift_mul，见上表 → oracle 必采 |
| `+0x3c/+0x40/+0x44` | 未写 | 未写 | — | A39040 `0xa39bfc/0xa39c23/0xa39c4a` 读取，语义未验证 → oracle 必采 |
| `+0x48`（组2+0x1c） | 0.85 | 未写 | `0x102fc3c` | 转向自动滑移阈值（`0xa394ec` 比较） |
| `+0x54`（组2+0x28） | 未写 | 未写 | — | A39040 `0xa39bd5` 读取 → oracle 必采 |

注意：初始化器写 row 0 与 row 2，row 1（`+0xcf0`）未被静态写入；
`0xa36890` 的基址计算已按指令复核。组 1 的 `+0x04/+0x08`
（−1.0/−2.0）与组 2 的 `+0x30/+0x34/+0x38`（rec_*）不是同一字段。
旧 P1 ABI 注释把 `+0x1c` 称为 auto-slip gate 是对的（组 1）。
`rec_*` 仍无静态写入者，运行期值仍未直接采样。

## 三、A387C0 纵向链路输入清单（交给 P2-B 的纯子段边界）

以下字段在 `0xa387c0`（`/private/tmp/rea/out/A387C0.c` + `A387C0.asm`）中读/写，
P2-B 切纯子段时按「fixture 输入 / 可真实执行 / 交 TS」三类处置：

| 原生字段 | A387C0 行为 | TS 对应 | 处置 |
|---|---|---|---|
| `+0xb1c` | ≠0 直接 return | 无 | fixture（置 0） |
| `+0xa38`+`+0x9c8` | `0x660130` 组装旋转矩阵 | `orientation`/`bodyAxes` | 真实执行（恒等或 TS 矩阵入参） |
| `+0xa5c` v_forward | 全函数速度条件 | `forwardSpeed` | 直接映射 |
| `+0x144` | `+0x5a4` 分支的 2× 阈值 | 无 | fixture / oracle 必采 |
| `+0x1c0`/`+0x1a8`/`+0x938`/`+0xe00` | 相位查询（`0x51d1d0`） | `BoostKind` 等局部状态，无完整相位机 | fixture stub |
| `0x9564b0(this)` | 阻塞查询 | 无 | fixture stub |
| `+0x6bc`/`+0xb44`/`+0x7e8` | 时间/值 getter（`0x6684c0`） | `elapsedSeconds` 候选 | 组件可真实执行（P1 组件编码），值由 fixture 提供 |
| `+0x80c`/`+0x818` | 限速组件（30.0 / 0） | 无 | fixture（初值见上） |
| `+0x614` | 限速选择器 | 无 | fixture |
| `+0x6b8` | 道具/模式门 | 无 | fixture |
| `+0x5a4` | 起步加速 ×2 | `boostActive` 候选 | fixture |
| `+0xe70` | 驱动乘数 | `boostMultiplier` 候选 | fixture |
| `+0xb0c` | ≤0 直接 return | 无 | fixture / oracle 必采 |
| `+0x6f4`/`+0x6f8` | 坡度投影两分支的系数 | 无 | fixture / oracle 必采 |
| `+0x970` | 质量（倒车分支） | `mass` | 直接映射 |
| `+0xa50` | 速度向量（倒车分支 `0x66fa0` 入参） | `velocity` | 直接映射 |
| `+0xa70` | world 速度（`0x603520` 入参） | `worldSpeed` | 直接映射 |
| `+0xa00` | 倒车计时器 | `reverseReadySeconds` | 直接映射（进出均写回） |
| 油门/刹车 getter（`0x67ddd0`/`0xa434a0`） | 输入 | `throttle`/`brake` | fixture 或直接映射 |
| 力发射 `0x678a40`/`0xa43170` 目标（`+0x5fc`/`+0x608`） | 世界力写回 | TS 力积分 | **交 TS**：oracle 捕获参数，不进 TS |

## 四、补充发现（未列入主表）

- `+0x188`（byte）：漂移输入 latch 里「首入」标志（`0xa2ece1` 读，=0 时写 `+0xe7c=1`）。
  TS 无等价（`entryWasForward` 只覆盖方向 latch）→ P3。
- `+0xe7c`/`+0xe7d`（byte）：首入/漂移事件标记，初始化 `0xa2dc9d/0xa2dca7` 置 0。TS 无等价 → P3。
- `+0xa74`/`+0xa88`/`+0xa78`/`+0xa7c`：漂移输入/触发/linger/slip 字节，对应
  `driftState.inputActive`/`triggerActive`/`lingerTimer`/`slipDetected`（P1 已映射，此处仅确认写入者 `0xa2ecd8` 等）。
- P3563 `corner11` 4096B 快照：`+0xb1c` 在漂移/linger 期间为 1，松漂后
  保持到 104.132 s 才归 0；与 GF3044 `+0xa7c` 的“漂移/滑移活跃”语义
  相符，但 P3563 写入指令未定位，暂按 `trace + inferred` 处理。WASM
  ABI 只在打包时把 TS 的输入/linger 活跃折入 `slip_state`，不新增 TS
  字段；详见 `gf3044-drift-wasm-mini-window.md`。
- `+0x634`/`+0x638`/`+0x63c`：表面初始化写 2.0/0.5/1.0（`0xa368d9`/`0xa368f5`/`0xa46571`）。
  0x9529e1 起有转向函数读 `+0x634`；TS 无等价 → 记录，不进力核 ABI。
- `+0xac4`：小喷实际持续时间计时器，秒。`0xa2e946` 油门消费时写
  `+0x67c/1000`（缺省 1.0），自动滑移换面 `0xa39574` 和刹车分支
  `0xa2eb4c` 写 0.5；`0xa36180` 每帧扣 dt。TS 的 `miniBoostDuration`
  对应车型 `driftBoostTick/1000`，但 `+0xac4` 本身未进入力核 ABI。
- `+0x644`：构造置 1.0（`0xa465b2`），配置应用路径以 `config+0x2c`（float setter `0x822470`）覆盖（`0xa2fe59`）。即转向角相关可调项，P1 ABI 已把 `+0x6ec` 作 MaxSteerDeg、`+0x644` 作 max-steer 对象基址，与本次证据一致。

## 五、结论与阻塞

- 可映射且证据充分：`+0xadc→entryWasForward`、`+0xa00→reverseReadySeconds`、
  `+0xad0→miniBoostWindowUntil`（表示法相反）、`+0x640→slipDetected`（布尔 vs 衰减力，surface-1 回填公式缺口）。
- 无 TS 对应物、A387C0 纯子段需 stub：`+0x6b9`、`+0x614`、`+0x80c/+0x818`、`+0x6b8`、
  `+0x5a4`（候选 `boostActive`）、`+0xe70`（候选 `boostMultiplier`）、`+0xb0c`、`+0x144`、
  `+0x6f4/+0x6f8`、`+0x188/+0xe7c/+0xac4`。
- oracle 必采项（静态无写入者）：`rec_front_add(+0xcc8)`、`rec_rear_add(+0xccc)`、
  `rec_drift_mul(+0xcd0)`、组 2 的 `+0x2c/+0x3c/+0x40/+0x44/+0x54`。
- GF3044 row 2 初值已在 `0xa36890` 静态定位（180.0 / −2.0 / −2.0 / 0.5 / 0.6）；
  P3563 实机 row 0/1/2 值见新映射文档。
- P3-A 已落地 surface 1/2 可计算路径与 `+0x640` 浮点贯穿；Unicorn oracle
  226/226 状态 bit-exact。GF3044 row 1 未静态写入，TS 适配层对 mode 1
  保持回退，待实机采样后启用。
