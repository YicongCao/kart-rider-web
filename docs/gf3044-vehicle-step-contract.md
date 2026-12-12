# GF3044 车辆子步 ABI 与 Phase 1b 离线验收

基线 `ed25baa2ca7f45ae7856ea7096e88e6574ae9f7d`，tree `f518f45a49eb874d6ce746ea01c93e9155e98dc6`。范围限同版离线实验。本文的 `asm` 是 GF3044 指令与调用点，`oracle` 是在该映像上运行的 Unicorn 合成或归档用例，`inferred` 是拟议宿主边界。没有新增 Windows `trace`。以下计数仅覆盖列明的字和分支。

## 1b 的最小边界（inferred，尚未接入）

正常入口为 `Game.frame` → `input.advanceFrame` → `KartVehicle.step`。保留 [Phase 1a](gf3044-kernel-port-program.md) 的显式 `gf3044WasmVehicleStep=1` 和 `gf3044Wasm=0`、`gf3044WasmPhysics=0` 总关优先级。1a 在 TS 推进后调用一次 v1 `replay`。该时点的末态不能充当前态。1b 的取样点应在 `KartVehicle.step` 改写物理状态之前，锁定本帧输入和首步前态。每一步都需要相同时间点的原生前态或有来源的快照。只支持一个子步时应限制到 2 ms，直到跨步生产者闭合，不能反复使用首步快照。

建议拆成两个可独立拒绝的只读实验，writer 暂缓。

1. **1b-A** 以 `A37240(dt)` 为首入口，生成基向量、投影、初始 F/T 和四条有序探针。允许比对已捕获的 `969720` 调用实参。没有候选时只能报告这一段。
2. **1b-B** 接受同一步四次查询的已验证返回，或从同版完整候选重算查询，执行 `A37420` 普通接触归约和有接触的 `A38550`。离线注入命中只能标记为注入回放。输出止于支撑后 F/T。纵横向、阻力、碰撞和姿态另行验收。

| 最小记录 | 必需内容 |
| --- | --- |
| 帧头 | ABI 版本、实际字节数、帧序、原始起止 ms、分段、前后累计余量、步数、有效位、拒绝状态 |
| 步头 | 帧内序号、起止 ms、`dt` 秒原字、锁存输入、车及场景身份、来源和字段存在位 |
| 入口前态 | `+90/+9C/+C0`，`+AF4/+B00`，`+188/+1CC/+AF0/+DB0`，`+20C/+218` 缩放块，`+650/+654`，`+974..993`，`+9D4` 四前压缩，rest、探测倍率及相关 getter 结果，`+5EC`、解码 `+644`、`+794/+798/+79C` |
| 查询 | `+68` 对应的场景记录、轮序、起点/方向/模式、返回状态、有效命中点与法线，重算时另需有序候选、变换、属性和对象身份 |
| 比较输出 | 前置 28 字、探针 4×7 字、接触 15 字、可选支撑 6 字。输出另带逐段有效位、来源及首差。全 miss 的支撑无结果 |

建议独立、版本化的 `begin/step/end` 暂存区。保留 v1 六个 588 B 槽及 `0x20f10`、`0x21000` 到 `0x30000` 的既有内存约定。原生指针只作身份关联，禁止把进程地址当 WASM 偏移。先验版本、长度、边界、对齐、步数与来源，再执行，整帧结束才发布比对结果。任何拒绝都丢弃本帧候选状态，TS 照常推进，绝不写回。

**失败门禁**

- 保留 1a 的正向递增正 u32 毫秒时间、偶数间隔且 ≤100 ms、单段、段起点与时长等于原区间、前后余量均为零的限制。原生计时可钳到 500 ms、250 步并带 1 ms 尾步。离线 1 ms 用例不扩大宿主适用域。
- 缺字段、缺有效位、非有限 f32、非正质量或步长、时间断裂、跨车或跨场景、轮序错误、查询缺测、返回类型未知、无对应生产者，一律 `unsupported`。已执行且返回 0 才是 miss。合法零必须有来源。
- 首批仅接受普通已验证模式及尺度。特殊模式、强制支撑、未覆盖的 getter、抬升、事件或对象副作用需独立证据。四条查询必须与本步前置结果对应。候选不全不能声称场景重算成立。
- 非正常返回、读到未初始化字节、触及防御桩、越界或首个不等字均阻止通过，保留阶段、向量、字序、双方十六进制原字和 ULP。不能用误差阈值放行。下表分段成功不解除这些门禁。

## 调用与字段（asm）

映像基址 `0x400000`。下文无前缀地址及 `+` 偏移均为十六进制。车辆方法 `ECX=kart`，指针 32 位，小端。常规单参数调用栈 `[ESP+4]=dt`（f32 秒），`ret 4`。`A37420` 另有 `[ESP+8]=special`，`ret 8`，只取返回的 `AL`。场景方法 `969720` 的 `ECX=scene`。世界 XYZ，Z 向上，位置与长度用 m，速度 m/s，车体角速度 rad/s，方向无量纲。`+9C` 为行主序 3×3，列依次为右、后、上。F/T 表示世界力和车体力矩累加器，保留原生倍率，未标定的系数与计时量按原字保存。

| 调用点 → 入口 | 读取与前态 | 写出及下游 |
| --- | --- | --- |
| `A35205 → A37240` | `+AF4/+B00` 上步留存 F/T，`+9C` 姿态，`+C0` 速度 | 覆盖 `+5FC/+608`，清两组源及 `+B10`。列 0、列 2、负列 1 写 `+A38/+A44/+A50`。前、右、上投影及速度模长写 `+A5C/+A60/+A6C/+A70`。`+A60` 经保护 setter |
| `A3521D → A37420` | `special=(+1CC==3)`，`+68` 场景，`+90` 位置、缩放、尺寸、符号、前压缩、接地及跳跃状态 | `+994` 四法线、`+9C4` 四字节命中、`+9C8` 平均法线、`+9D4/+9E4` 四压缩及差，`+188/+AE8` 接地与落地沿，`+AF0` 跳跃位。特殊路径清 `+AE8` 并走 `A37A30` |
| `A3527A → A38550` | 非特殊且 `AL` 或 `+DB0` 满足接触分支，读取本步接触、上向量、F/T、尺寸、轮符号、弹簧阻尼及重力质量 | 累加 `+5FC/+608`，供纵横向及后续速度积分。全 miss 且无强制条件跳过 |
| `A3528D → A387C0` | 前向、投影、输入、规则、倍率、旧滑移相位、纵向质量 `+970`、旧 `+A00/+C0/+5FC` | 观察 `+A00`、`+C0`、`+5FC`。若 `+E7C` 置位，调用者清位并调用 `A2EC60(1)`，再进入横向 |
| `A352C2 → A39040` | 本步累加器、投影、转向、漂移、表面与计时前态 | 更新转向、滑移、漂移、表面状态和 F/T。新 `+A7C` 只能供后续消费者读取 |
| `A35360 → A3BF10` | `+B2C` 附加力、`+5FC/+608`、解码 `+644`、`+944` 矩阵、`+C0/+CC` | 附加力进入 `+5FC`，更新 `+C0/+CC`。下游碰撞仍可改变速度 |
| `A35558 → A3E2B0` | 碰撞后 `+C0/+CC`、`+90/+9C`，另查 `+63C/+AC4/+9C8/+A38/+20C/+1CC/+1D0/+AF0` | 输出 `+90` 位置、`+9C` 基矩阵，重算分支还会改角速。下一步 `A37240` 消费已更新的矩阵 |

普通有接触路径在横向之后还有 `A3B750/A3AC60/A3AE60/A3B0E0`。无接触路径经 `A3B990` 清 `+A74/+A7C/+A88`。汇合后有 `A3BBA0` 阻力、`A3BEA0`，普通路径还有 `A362E0/A365B0`。模式 2/3 的 `A3C050` 另分支处理。两次积分之间的 `A3C250/A3CF80/A3DE90/A3E030` 可改变速度，包括补轮 `+C8 += 0.18`。删去这些调用会破坏跨阶段对照。

### 探测与支撑

按右前、左前、右后、左后取 `+974` 起四对符号。单位尺度实验的起点依次累加 `position + up*rest + right*halfWidth*probeScale*signX + forward*halfLength*probeScale*signY`，方向为 `up*0.5*(-2)`，常数来自 `[102AE88]`，模式 0。按指令逐次舍入。该式只用于本组 `rest=0.5` 的探针比较。

`969720` 查询有限线段，返回 0/1/2，命中点位于结果起始处，法线在 `+C`。`9682D0` 的静态优先容器 `+70` 命中即停，否则走 `+24` broadphase，同 t 后者优先。`969620` 对象 `+230/+250` 同 t 首项优先。静态与对象同距时选静态。flag 0 要求 `abs(normal.z) ≥ 0.65`。详见[场景查询](gf3044-scene-ray-compute.md)。本实验截获调用并注入结果，未重跑完整候选遍历。

压缩为 `dot(point,up) − (dot(position,up) − rest)`，`A26110==1` 时另加 f32 `0.001`，钳到 `[0,2*rest]`。差值取本步减前步。miss 清该轮压缩和差。三轮或四轮命中清 `+AF0`。支撑原量为 `K*compression + delta/dt*damping`，`K=+794`，差为正用 `+798`，否则用 `+79C`。正载荷再乘 `dot(normal,up)`，车体臂 `(±halfWidth,∓halfLength,0)` 与投影载荷叉乘后乘 `0.1`。尺寸在 `+650/+654`，重力项取 `+5EC × decoded(+644)`。详见[支撑计算](gf3044-native-support-compute.md)。

### 力核与姿态

`A387C0` 检查 `+B1C` 早退，`+A1C` 在 `+A04/+A10` 选择油门和刹车输入。保留 `+1C0/+580` 阻塞、`+1A8` 身份、`+938` 倍率、`+E00` 规则、`+A74` 手漂及上一步 `+A7C`。`+64 → ReKart+27C` 动画槽和 `+E70` draft tick 的生产者须另验。纵向 `+970` 不能替代 `+644`。逐字段输入见 `experiments/gf3044-drivetrain/layout.mjs` 和[原生相位](gf3044-a387c0-native-phase.md)。Web 225 早退样本不能证明有效驱动路径。

`A39040` 输入包括 `+A20/+A2C` 转向幅值与符号、`+D4` yaw rate、`+74C/+750` 抓地、`+6FC/+708/+714` 漂移、`+72C/+730` 倾斜、`+740` corner draw、`+6EC/+6F0` 转角约束、`+B38` 倍率、`+5A8` 漂移计数上限。比较顺序按下表逐行展开，含需保留的前态。整数、字节和保护字段经原 oracle 解码后按 ABI f32 比较。

| kart 偏移 | ABI 字段 |
| --- | --- |
| `A24 A28 A78 A88 A8C` | `steer steer_prev linger trigger trigger_timer` |
| `5B0 5B8 5BC 5B4` | `drift_cnt drift_cnt_rate drift_intensity time_prev_drift` |
| `ADC AD0 A9C A74 A7C 1D0` | `miniboost_latch miniboost_window drift_event drift_input slip_state surface_mode` |
| `610 60C 640 A30 A34 AC4` | `yaw_torque roll_torque slip_force_640 blend_a30 blend_a34 timer_ac4` |
| `5FC 600 604` | `acc5fc_x acc5fc_y acc5fc_z` |

`A3BF10` 的线速度增量为 `F / decoded(+644) × dt`。角速项以 `+944` 乘旧角速，力矩扣除角速叉积项，再经同一矩阵积分。`A3E2B0` 内部四元数为 wxyz，`up.z < 0.5` 触发至多四次重算，前三次 `+CC/+D0` 乘 `0.1`，末次清零。跳跃、模式 4/6 和非单位尺度另有条件。详见[姿态 oracle](gf3044-native-attitude-oracle.md)。本次只比较两段主输出，未验证所有副作用。

## 同址来源与离线对照

`experiments/gf3044-vehicle-step-contract/replay.py` 复用 `gf3044-native-attitude/{oracle,wasm_vectors}.py`、`gf3044-support/native-oracle/compute.py` 和 `gf3044-{core,drivetrain}/native-oracle/oracle.py`。以下统计只覆盖同版 Unicorn 执行的指定路径。合成状态、归档状态和被拦截的依赖均不具备 Windows 实车 trace 的证据等级。

`ProbeVehicle` 以 `0xa5` 填充车辆内存，按字节跟踪已注入和已写入区域，拒绝读取来源不明的车辆字节。普通 sweep 取 1 或 2 ms，单位 model scale 和探测倍率，rest 为 0.5，基底在单位阵和绕 Z 轴转 90° 间切换，速度分量为 3、4、12。`0x6684C0` getter 按地址返回注入值，含 rest `decoded(+9F4)`、probeScale `decoded(+4D8)`、支撑质量 `decoded(+644)`。`0x822470` 只截取 `+A60` setter 参数。`0x969720` 入口栈 `ESP+4` 指向结果，`+8/+C` 指向起点、方向，`+10` 为 mode。记录调用实参后注入场景返回。四轮命中掩码覆盖全部 16 种取值。

86 条向量在同一车辆地址连续执行 `A37240 → A37420`，其中 80 条按 AL 继续 `A38550`，6 条全 miss。中间没有重填车辆。`native.json` 的 `reads` 汇总 403 个来源元组，下表合并连续字节，端点均含，偏移为十六进制。拦截 getter 的返回另计，未覆盖路径不能据此删字段。

| 消费者 | 最近写入者 | 已读取的车辆字节 |
| --- | --- | --- |
| A37240 | 注入 | `9C–CB AF4–B0B` |
| A37420 | A37240 | `A38–A5B B10–B1B` |
| A37420 | 注入 | `68–6B 90–9B 188 20C–223 650–657 974–993 9D4–9E3 AF0 DB0` |
| A38550 | A37240 | `5FC–613 A44–A4F` |
| A38550 | A37420 | `994–9C7 9D4–9F3` |
| A38550 | 注入 | `5EC–5F7 650–657 794–79F 974–993` |

### 比较布局

`compare.mjs` 按小端 u32 比较，区分正负零。有限 f32 的负数原字按位取反转 u32，非负原字加 `0x80000000` 后求距离。整数只计 exact。`actual.json` 保存输入 JSON、四份 WASM 的 SHA-256、各阶段统计与每条向量的实际字。

- `pre` 对照独立 JS 计算的 28 字。依次为外载 F、T、9 个清零字、基底列 0、列 2、负列 1、速度分别点乘负列 1、列 0、列 2，以及速度模。`rays` 按前文单位尺度公式逐步 `fround`，四次各比较起点 3 字、方向 3 字、mode 1 字。
- `row.slot` 是 `gf3044-support/gf3044-native-support.wasm` 的 324 B 块前 62 字。前 59 字是 f32 原字。起始索引依次为 `0 position[3]`、`3 up[3]`、`6 dt`、`7 rest`、`8 halfExtents[2]`、`10 K/bump/rebound`、`13 mass`、`14 gravity[3]`、`17 force[3]`、`20 torque[3]`、`23 signs[8]`、`31 priorCompression[4]`、`35 points[12]`、`47 normals[12]`。整数为 `59 mask`、`60 priorGrounded`、`61 raised=0`。miss 槽用 `[701,702,703]` 毒值，掩码排除。缺测不得编码成 miss。
- 支撑块索引 62 起依次为压缩 4、差值 4、meanNormal 3、F/T 6、contactMask 和 landing。`row.contact` 比前 11 字、contactMask、landing、AL（mask 非空）和 AF0（命中数大于 2 时为 0，否则保留 jump_flag）。`row.support` 只比 F/T，全 miss 为 `null`。
- `drivetrain` 用两档 dt、三值 E00、两种旧 A7C 和油门、刹车、空档组合生成 36 条。按 `gf3044-drivetrain/layout.mjs` 展开，`withVectors` 要求字段齐全。`gf3044A387C0Drivetrain(0)` 比 `timer_a00 c0_x c0_y c0_z acc_x acc_y acc_z`。这里的 `mass` 来自 `+970`，与支撑质量分开。
- `core` 取 `gf3044-core/native-oracle/states.json` 的 226 条中前 180 条 synthetic，固定单位基底、`+608=0`、`+5AC=0`、`B1C/A1C=0`。每条清空 stub 记录，普通 `EVENT_STUBS` 派发仍跳过。`DEFENSIVE_STUBS` 触发时保存标签、状态和原因，拒绝计分。索引 82–93 触发漂移事件消费（依赖 `+AB8/+AAC` 对象），168、172、175、177 触发表面变化事件。其余 164 条以 `gf3044A39040Surface0(0)` 比 `lateralFields` 的 24 字，排除推算的 `lateral_force` 和 `corner_draw`。未抵达停止地址即失败。
- `motion` 取 `wasm_vectors.py` 的 400 组输入，分别独立运行 `gf3044-native-attitude/gf3044-native-attitude.wasm` 两段。208 B 块前 48 个 f32 为位置 3、基底 9、线速 3、角速 3、F 3、T 3、extra 3、惯量矩阵 9、mass、dt、timer、modelScale 3、probeNormal 3、cachedRight 3。后 4 字为 flags、mask、vehicle_mode、surface_mode。模式 1 比速度和角速 6 字，模式 2 比位置和基底 12 字。两段从各自给定前态开始，未串接力核或碰撞。

### 逐阶段结果

| 阶段 | 向量数 | exact 字 / 总字 | max ULP | 首差 |
| --- | ---: | ---: | ---: | --- |
| A37240 | 86 | 2408 / 2408 | 0 | 无 |
| A37420 探针 | 86 | 2408 / 2408 | 0 | 无 |
| A37420 接触 | 86 | 1290 / 1290 | 0 | 无 |
| A38550 | 80 | 480 / 480 | 0 | 无 |
| A387C0 | 36 | 252 / 252 | 0 | 无 |
| A39040 | 164 | 3936 / 3936 | 0 | 无 |
| A3BF10 | 400 | 2400 / 2400 | 0 | 无 |
| A3E2B0 | 400 | 4800 / 4800 | 0 | 无 |
| 合计 | 按阶段重复使用输入 | 17974 / 17974 | 0 | `null` |

负例见 `negative.json`，四项均退出 1。`chain[0].pre[0]` 最低位翻转后首差为 `sweep-0` 字 0，原生 `0xc10a55c0`、实际 `0xc10a55c1`，2407/2408，max ULP 1。删除 `drivetrain[0].state.g_6bc` 拒绝 `unsupported drivetrain-0 g_6bc`，`motion[0].input[47]=0x7fc00000` 拒绝 `nonfinite word`，首个非空命中 kind 改为 3 拒绝 `unsupported hit kind`。

## 证据与复跑

从本分支仓库根目录运行。原始映像在 `/private/tmp/gf3044_dump.bin`，基址 `0x400000`，20541440 B，SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`。使用 Python 3.15.2、Unicorn 2.1.4、Capstone 5.0.7、jsonschema 和 Node v26.13.1。保留目录中的 `deps` 是本机依赖，映像与证据均不进 Git。

```sh
evidence=/Volumes/SNDK/private-tmp/gf3044-step-contract-RbVn6l
export PYTHONPATH="$evidence/deps"
python3 -B experiments/gf3044-vehicle-step-contract/replay.py "$evidence/final.json"
node experiments/gf3044-vehicle-step-contract/compare.mjs "$evidence/final.json" "$evidence/final-actual.json"
cmp "$evidence/native.json" "$evidence/final.json"
cmp "$evidence/actual.json" "$evidence/final-actual.json"
```

`native.json` SHA-256 为 `06e419675b4bcc38e5ca49bd07499d6c91ff72e34476686f2cdae6a7c9a73250`，`actual.json` 为 `6b37896fd4b44dc6f258642fa2e6c3ab5ca392376395164c32cc8e09a9f3a68c`。同目录 `a351d0.asm` 从 `0xA351D8` 起可信，另有 `a37240.asm`、`a37420.asm`、`a38550.asm`。参考材料位于 `/Volumes/SNDK/private-tmp/` 下的 `gf3044-native-attitude-oracle-vSHIsQ`、`gf3044-native-attitude-wasm-evidence`、`gf3044-support-compute-dRHmTJ`、`gf3044-scene-ray-compute-X3Jzqg`、`gf3044-a387c0-phase-TUjf1e` 和 `gf3044-a387c0-phase-writers-FxsWI6`。最后一项用 `REPRO.md` 和 `step-callers.asm` 补充指定基线缺少的 phase-writers 文档。

## UNVERIFIED 与 Windows 最小采集

同版实车的跨阶段生产者、事件副作用、碰撞和下一步消费仍未闭合。一次采集须以帧号、车辆地址和子步序号对齐，保留原字、地址和先后顺序，避免把相邻步混为一条。

1. 在 GF3044 记录帧头时间、输入锁存、每次调用的 ECX、ESP、栈参数、AL、车辆字段前后原字和 getter 解码值。至少包含稳定 2 ms 与 1 ms 尾步。
2. 保留场景完整候选，按轮序记录四次 `969720` 的起点、方向、mode 和返回类型（0 无命中、1 静态、2 对象）。命中时采集 `out+0` 点、`out+C` 法线、`out+1C` 属性字及 `out+20/+2C` 两组附带向量原字。同步记录车辆 `+189/+18C/+190` 与 `+B10` 附带响应。覆盖全 miss、部分命中、跳跃、落地、特殊面、强制与抬升路径。
3. 同步采集纵向动画槽、Draft、旧 A7C、事件对象，横向漂移和表面切换事件，贴墙及碰撞前后的 F/T、速度、姿态与下一步前态。P3563 只作行为代理。

本轮未验实车、菜单 F5、整圈、产品回归和独立 QA。只能放行离线分段对照。1b-A 先核对推进前状态与四条探针，1b-B 仅在可信命中记录或同版完整候选可用时验证普通接触与支撑，止于 F/T。两者均无写回授权。
