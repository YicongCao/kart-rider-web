# GF3044 内核状态字段 ↔ TypeScript 映射（P2-C）

状态：P3-A 进行中。surface 1/2 路径已按 A39040 反汇编落入 WASM 并通过
Unicorn oracle 226 状态 bit-exact（含 46 状态角 11 遥测组）；实机全状态
取证（frida）待完成，完成后回填「oracle 必采」项。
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
| `+0xad0` miniboost window | float（时间组件，`0x6684c0`/`0x822470` 读写） | `0xa39558`：A39040 漂移中强制 surface 0 时置 0；`0xa3abfa`：窗口授予时置 0.5（`0xfeea3c`） | A39040 `0xa3abb3` 读，>0 时窗口仍有效 | `miniBoostWindowUntil`（`vehicle.ts`，绝对时刻型）。原生是「剩余时长」浮点，TS 是「到期时刻」，表示法相反；两者都按 0.5 s 窗口工作 | `asm` |
| `+0x640` slip force | float | `0xa4659f`：构造时置 0.05（`0x102acbc`）；`0xa368aa`：表面初始化置 0（spawn 后状态）；`0xa39db8`：仅 surface-1 漂移/linger 路径经 `0x603500(value−dt,0)` 衰减并写回；`0xa2ed4e`：surface==1 且漂移释放时写 `10*(world_speed/120)^2`（`0xfe6a9c=10.0`、`0xff5f98=120.0`） | A39040：`>0` 即进入漂移/linger 分支 | 原生是带 dt 衰减的力值（spawn 后 0，surface-1 释放回填），TS 只有布尔 `slipDetected`。P3-A WASM 已按 float 贯穿：初值 0、surface-1 释放回填公式进适配层 | `asm` |
| `+0xa00` reverse timer | float（输入对象头部的空闲 float；油门/刹车/转向 getter 均以 `+0xa00` 为对象基址，其子组件在 `+0x04` 等） | A387C0：`0xa38ca4` 置 0；`0xa38d27` `+= dt`；`0xa38d4e`（`v_forward<−0.5` 时）置 1.0；`0xa3902c` `+= dt`；函数尾清零 | A387C0 倒车门控：`>0.2`（`0x102acc0`）允许倒车牵引 | `reverseReadySeconds`（`vehicle.ts:539`）。阈值 0.2/0.5/1.0 与 TS `GF3044_REVERSE_DELAY_SECONDS=0.2` 等一致 | `asm` |
| `+0x614` speed-limit selector | byte | `0xa2d9f1` 置 0（力累加器重置函数内）；`0xa2f0fa` 置 1 后调 `0xa2ee40(1,0x3e8)`（表面变更事件） | A387C0 `0xa388ab`：=0 时按 `+0x938` 相位选择 `+0x80c` 或 `+0x818` 限速组件 | **无**。TS 无表面切换限速双表 → A387C0 纯子段按 fixture 输入 stub | `asm` |
| `+0x80c` / `+0x818` speed-limit components | float / int | 配置类构造 `0x8de960`：`+0x80c=30.0`（`0x10155b8`）、`+0x818=[0x1196d94]=0`；车辆侧由 `+0x614` 门控选择 | A387C0 `0xa388ed`：`getter(+0x80c/+0x818)` 得 `fStack_18`，乘入驱动力 | **无**。TS 无每表面限速表；30.0 m/s 数值与 TS 无明显对应 → 列为 P2-B oracle 必采 / fixture | `asm` |
| `+0x5a4` start-boost flag | byte | setter `0xa2cea0`（`this+0x5a4 = arg`，thiscall ret4）；清零 `0xa254d3`/`0xa2599a`/`0xa2dfe3` | A387C0 `0xa389xx`：为 1 时 `fStack_14 = getter()`，若 `+0x144 ≤ getter()` 再 `×2.0`（`0xff0fc0`），乘入驱动力 | **候选**：`boostKind`/`boostActive`（`vehicle.ts`）与 `startBoostAccelFactor`。写入者语义未与 TS 逐状态验证，只可作候选，不能直接断言 | `inferred` |
| `+0xe70` drive multiplier | int | `0xa2dc83` 置 0（漂移/首入标志区初始化函数内，与 `+0xe74/+0xe7c/+0xe7d` 同簇） | A387C0：非 0 时 `fStack_10 = getter() × fStack_10` | **候选**：`boostMultiplier`（`vehicle.ts`）。无车辆类写入证据 → P2-B stub 为 fixture，oracle 采样 | `inferred` |
| `+0x6b8` game-mode flag | byte（也有 dword 拷贝路径） | `0xa2fe13`：配置字节 `+0x28`（`0x6d4d40`）；`0xa2b69a`：服务返回 dword 拷贝 | A387C0：相位非 0 且 `+0x6b8≠0` 时走道具相关门控（`0x4de400`/`0x949100`） | **无**。TS 无游戏模式/道具相位 → stub | `asm` |
| `rec_front_add` `+0xcc8` | float（=表行 `+0x30`） | mode 2 静态 −2.0（`0xa36a62`，`0x102ae88`）；mode 0/1 无静态写入者 | A39040 前轴抓地加数（`0xa39dfc` 起 `[row+0x2c+4]`） | **无**。mode 0 钉 0（P1/P2 遥测验证）；mode 1 → **oracle 必采** | `asm` |
| `rec_rear_add` `+0xccc` | float（`+0x34`） | mode 2 静态 −2.0（`0xa36a89`）；mode 0/1 无写入者 | A39040 后轴抓地加数（`0xa39e8a` 读 `[row+0x2c+8]`） | **无**。mode 0 钉 0；mode 1 → **oracle 必采** | `asm` |
| `rec_drift_mul` `+0xcd0` | float（`+0x38`） | 无静态写入者 | A39040 漂移滑移乘数（`0xa39b5f` 读 `[row+0x2c+0xc]`；surface-2 漂移路径 `0xa39f07/0xa39f4f`） | **无**。mode 0 钉 1（P2 遥测验证）；mode 1/2 → **oracle 必采** | `asm` |

## 二、surface 记录表初始化（`0xa36890`，thiscall 无参）

表基址 `this + 0xc98 + mode*0x58`（mode 0: `0xc98`，mode 1: `0xcf0`，mode 2: `0xd48`）。
行内分两组：组 1 从 `+0x00` 起，组 2 从 `+0x2c` 起（A39040 用 `0x2c` 步长访问组 2）。

| 偏移 | mode 0 值 | mode 1 值 | mode 2 值 | 常量地址 | 说明 |
|---|---|---|---|---|---|
| `+0x00`（组1） | 未写 | 340.0 | 180.0 | `0x102fc64` / `0x1000d24` | 速度除数（grip blend `0xa3a29f`；mode-1 drift `0xa3998d`） |
| `+0x04`（组1 row[1]） | 未写 | −1.0 | 未写 | `0xffc964` | A39040 不读（非 rec_front_add 偏移） |
| `+0x08`（组1 row[2]） | 未写 | −1.0 | 未写 | `0xffc964` | A39040 不读 |
| `+0x0c`（组1 row[3]） | 未写 | 未写 | 0.5 | `0xfeea3c` | grip-blend 乘数（`0xa3a413`） |
| `+0x1c`（组1 row[7]） | 未写 | 0.6 | 0.6 | `0xffb440` | 自动滑移门（`0xa394ec` 比较） |
| `+0x2c`（组2 row[11]） | 未写 | 未写 | 未写 | — | mode-1 drift 除数 → oracle 必采 |
| `+0x30/+0x34/+0x38`（row[12..14]） | 未写 | 未写 | −2.0 / −2.0 / 未写 | `0x102ae88` | rec_front_add / rec_rear_add / rec_drift_mul → mode 1 与 mode 2 drift_mul 必采 |
| `+0x3c/+0x40/+0x44`（row[15..17]） | 未写 | 未写 | 未写 | — | mode-1 linger 加数/乘数（`0xa39bfc/0xa39c23/0xa39c4a`）→ oracle 必采 |
| `+0x48`（row[18]） | 未写 | 0.85 | 未写 | `0x102fc3c` | A39040 不读；`0xa394ec` 比较的是组 1 `+0x1c`（gate） |
| `+0x50/+0x54`（row[20..21]） | 未写 | 未写 | 未写 | — | 漂移/linger 转向比例（`0xa39aea`/`0xa39bd5`）→ oracle 必采 |

注意：组 1 的 `+0x04/+0x08` 与组 2 的 `+0x30/+0x34`（rec_*）不是同一字段；
`0xa36890` 写 mode 1 的 row[1]/row[2]=−1.0 但 A39040 不读。`+0x1c` 为组 1
auto-slip gate（0.6）。mode 0 行 `0xa36890` 完全不写（构造零初始化），
其 rec_front_add/rear_add/drift_mul 的 0/0/1 中性值由 P1/P2 遥测位点验证。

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
- `+0x634`/`+0x638`/`+0x63c`：表面初始化写 2.0/0.5/1.0（`0xa368d9`/`0xa368f5`/`0xa46571`）。
  0x9529e1 起有转向函数读 `+0x634`；TS 无等价 → 记录，不进力核 ABI。
- `+0xac4`：时间组件，A39040 漂移中强制 surface 0 时置 0.5（`0xa39574`）。TS 无等价 → P3。
- `+0x644`：构造置 1.0（`0xa465b2`），配置应用路径以 `config+0x2c`（float setter `0x822470`）覆盖（`0xa2fe59`）。即转向角相关可调项，P1 ABI 已把 `+0x6ec` 作 MaxSteerDeg、`+0x644` 作 max-steer 对象基址，与本次证据一致。

## 五、结论与阻塞（P3-A 更新）

- 可映射且证据充分：`+0xadc→entryWasForward`、`+0xa00→reverseReadySeconds`、
  `+0xad0→miniBoostWindowUntil`（表示法相反）、`+0x640→slipDetected`（布尔 vs 衰减力，surface-1 回填公式缺口）。
- 无 TS 对应物、A387C0 纯子段需 stub：`+0x6b9`、`+0x614`、`+0x80c/+0x818`、`+0x6b8`、
  `+0x5a4`（候选 `boostActive`）、`+0xe70`（候选 `boostMultiplier`）、`+0xb0c`、`+0x144`、
  `+0x6f4/+0x6f8`、`+0x188/+0xe7c/+0xac4`。
- 静态证据修正：`0xa36890` 的 340.0 是 mode 1 除数、180.0 是 mode 2 除数；
  −2.0/−2.0/0.5 属于 mode 2 行（frontAdd/rearAdd/blendMul）；mode 1 的
  row[1]/row[2]=−1.0 不被 A39040 读取；`+0x640` spawn 后为 0（构造 0.05
  被 `0xa368aa` 清零）。
- oracle 必采项（静态无写入者）：mode 1 的 `rec_drift_div(+0xcc4)`、
  `rec_front_add(+0xcc8)`、`rec_rear_add(+0xccc)`、组 2 `+0x3c/+0x40/+0x44/+0x54`
  与 mode 1/2 的 `rec_drift_mul(+0xcd0)`、`rec_drift_steer_scale(+0xce8)`。
- P3-A 已落地：surface 1/2 可计算路径、`+0x640` 浮点贯穿、记录表静态初值；
  WASM 对 Unicorn oracle 226/226 状态 bit-exact。实机 frida 采样（直线/角 11/
  surface 1/2）进行中，完成后回填本节 oracle 必采项与 `docs/` 引用。

## 六、P3563 实机代理（P3-A，2026-12-10）

GF3044 客户端仍卡在登录验证码，P3-A 的实机 trace 来自 P3563（SHA-256
`93f6b26f…c5a36`）。**P3563 只作行为代理，不能当 GF3044 oracle。** 下表是
`corner11_v3` 这一局的逐帧实测值（`experiments/gf3044-p3-telemetry/capture/
corner11.summary.json`），用于说明哪些 GF3044 字段在 P3563 上没有同义物。

采样点：route `s` 由 `public/assets/tracks/village/route.json` 投影；t=0 是驱动
脚本按下 Right+Shift 的帧（route s=3549.3，离中线 0.09 m）。

| 字段 | t=0 入弯 | t=+0.39 s（深漂） | t=+0.439 s（首碰） | P3563 结论 |
|---|---:|---:|---:|---|
| `flag6B9` / `+0x6b9` | 0 | 0 | 0 | P3563 为 0；GF3044 `flag6B9` 仍需自有实机 |
| `+0x614`（按 u8 读） | 46 | 125 | 129 | 是 f32 拷贝区的字节，随速度变化；**不是 GF3044 限速选择器** |
| `+0x80c`（f32） | 2.06e-31 | 2.06e-31 | 2.06e-31 | denormal；**不可当 GF3044 限速分量 30.0** |
| `+0x818`（u32） | 505806878 | 505806878 | 505806878 | 指针/句柄形态；**不可当 GF3044 限速表** |
| `+0x640`（f32） | 0 | 0 | 0 | P3563 全程 0；**不可当 GF3044 slip force 0.05→0 衰减** |
| `+0x65c`（f32） | 0 | 0 | 0 | surface-1 保持计时器；本组 surface=0 |
| `flag6E5` / `+0x6e5` | 0 | 0 | 0 | 本组 0；straight 组同 |
| `+0x6f4` / `+0x6f8`（f32） | 4.23e-41 / 1.98e-25 | 同 | 同 | denormal；语义未确认 |
| `+0x144`（f32） | 239.99 | 226.31 | 182.64 | **P3563 是 km/h 速度**（t=0 世界速度 235.6 km/h，读数 239.99），与 GF3044 的 start-boost 阈值不是同一字段 |
| `+0x5a4`（u8） | 1 | 1 | 1 | P3563 全程 1；GF3044 语义仍需实机 |
| `+0xe70`（u32） | 27774 | 27774 | 27774 | 常量/句柄形态；语义未确认 |
| `surface` / `+0x1d0` | 0 | 0 | 0 | 整组全 0 |

P3563 `rec_*` 表（`+0xd20 + mode*0x58`，22×f32）在 straight 与 corner11 两局完全
一致：

| mode | 22×f32 |
|---|---|
| 0 | `120,0,0,1,0,0,1,1,1,1,1,120,0,0,1,0,0,1,1,1,1,1` |
| 1 | `340,-1,-1,1,0,0,1,0.6,1,1,1,120,0,0,1,0,0,1,0.85,1,1,1` |
| 2 | `180,0,0,0.5,0,0,1,0.6,1,1,1,120,-2,-2,1,0,0,1,1,1,1,1` |

注意 P3563 的 mode 顺序与 GF3044 静态表相反（P3563 mode0 首项 120、mode1 首项
340；GF3044 mode0 首项 340、mode1 首项 180），**不能按 mode 序号直接拷贝**。

结论：

- 任务要求的 `+0x614/+0x80c/+0x818/+0x640/rec_*/flag6B9/+0x6F4/+0x6F8/+0x144/
  +0x5a4/+0xe70` 在 P3563 上均不是 GF3044 的同义字段，无法用 P3563 实测值回填
  GF3044 语义。
- 本表可作为“字段在运行时会变/不变”的时序参考，以及后续 GF3044 实机采集的
  对照模板；GF3044 oracle 仍必须来自 GF3044 进程。
