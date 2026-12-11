# GF3044 漂移松手、小喷窗口与油门消费（PHYS-B06）

第 1–7 节记录可选 WASM 接线和主线基线。默认 TS 的手动松漂修复与复测见[第 8 节](#8-默认-ts-路径的手动松漂修复)。

状态：**可选 WASM 路径已接真实 `+0xadc/+0xad0`**。A39040 负责窗口的
授予/清除，TS 负责窗口倒计时和下一次油门按下的消费。默认仍关闭。

证据源：`/private/tmp/gf3044_dump.bin`（SHA-256
`7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，
flat VA−0x400000）Capstone 反汇编。P3563 `straight.jsonl` 只有直线，没有
漂移输入；`corner11.jsonl.gz` 的逐帧记录和 4096B 快照提供漂移/linger
旁证，但没有记录 `+0xad0/+0xac4` 等同版窗口字段。

## 1. 字段与单位

| 字段 | 类型/单位 | 写入者 | 读取者 | 语义 |
|---|---|---|---|---|
| `+0xadc` | byte 0/1 | `0xA2ECD8`（漂移按下，`+0xa78 <= 0` 时按 `v_forward > 0` 锁存）；`0xA3AC32`（窗口授予后按当前 `v_forward` 重写）；`0xA3A854` 等清零 | `0xA3AB6A` | 漂移/小喷方向 latch。A39040 只在 latch 非 0 时允许授予窗口 |
| `+0xad0` | f32，秒 | `0xA3ABFA` 写 `0.5`；`0xA39558`（自动滑移换面路径）写 0；`0xA2E8E9`（油门按下消费）写 0；`0xA2EB30`（刹车按下另一分支）写 0 | `0xA3ABB3`（精确等于 0 才授予）；`0xA2E89E`；`0xA2EB04`；`0xA361B3` | 小喷资格窗口的剩余时间。授予值固定 `0.5 s`，与车型无关 |
| `+0xac4` | f32，秒 | `0xA2E946`：`+0x67c > 0 ? +0x67c/1000 : 1.0`；`0xA39574` / `0xA2EB4C` 写 `0.5` | `0xA394FA`（换面路径要求 `<= 0`）；`0xA3622D` | 小喷实际持续时间计时器。`0xA36180` 每帧扣 dt，归零后 `0xA2EE40(0,0)` |
| `+0x67c` | int，毫秒 | `0xA2FD86`：配置 `+0x5c` → `0x51D030` | `0xA2E8F7` | 小喷持续时间。与 TS `driftBoostTick` 的 XML 语义一致（`driftBoostTick/1000`） |
| `+0xe00` | 组件 byte/phase | 未在车辆侧定位到完整写入链 | `0xA2E860`、`0xA2EC60`、`0xA2EE40`、`0xA387C0` | 小喷/漂移输入门。油门消费和 type-2 小喷都要求它为 0。业务名称仍是 **未定** |

常量：`0xFEEA3C = 0.5f`，`0xFE5744 = 1.0f`，`0x100187C = 1000.0f`，
`0xFE6DB4 = 0.0f`。

P3563 `corner11` 的 4096B 快照给出一个旁证：`+0xb1c` 在
102.570–103.726 s 的漂移/linger 期间保持 1，松漂后仍为 1，直到
104.132 s 才归 0。该字节与 GF3044 `+0xa7c` 的“漂移/滑移活跃”语义
相符，但 P3563 写入指令未定位，不能当作独立同版字段；适配层只在
ABI 边界把它折入 `slip_state`，见 §4。证据等级 `trace + inferred`。

## 2. 原生写入/消费路径

### 2.1 漂移按下

`0xA2EC60(arg)` 在 `+0xe00 == 0` 时处理漂移键：

```
0xA2EC8E  cmp 0.0, [this+0xa78]      ; linger <= 0
0xA2EC9D  [this+0xa74] = 1           ; drift input
0xA2ECA7  [this+0xa88] = 1           ; trigger window
0xA2ECB1  v_forward = [this+0xa5c]
0xA2ECD8  [this+0xadc] = (v_forward > 0)
```

### 2.2 漂移松开

同一函数的释放分支（arg=0）不回写 `+0xadc`，只清 `+0xa74` 和 `+0xe7c`。
窗口要等 A39040 在同一帧末尾看 `was_active_or_slip`、当前输入和 slip 状态
后决定。

### 2.3 A39040 授予窗口

```
0xA3AB67  if [this+0xadc] == 0 -> end
0xA3AB79  if was_active_or_slip == 0 -> end
0xA3AB85  if [this+0xa74] != 0 -> end
0xA3ABA0  slip getter [this+0xa7c] != 0 -> end
0xA3ABB9  window = getter(+0xad0)
0xA3ABCC  if window != 0 -> end       ; 精确 0 才允许重新授予
0xA3ABDC  [this+0xadc] = 0
0xA3ABF1  window component = 0.5
0xA3AC02  [this+0xadc] = (v_forward > 0)
```

因此：

- 只有“曾经有手按漂移或上一子步仍有自动滑移”且现在两者都已退出时才授予；
- latch 非 0 才看 `v_forward`；latch 为 0 不会授予；
- 授予后 latch 按**当前**前向速度重写，所以反向松手会拿到 0.5 s 窗口但
  latch 归 0；
- 已有正窗口时不会把 0.5 s 重新续满。
- 自动滑移换面路径（`0xA39558`）会把 `+0xad0` 写 0；新增的
  `surfaceMode=2` 直接用例验证输入窗口 `0.3 s` 在换面后输出为 0。

### 2.4 窗口倒计时

`0xA36180(dt)` 在每帧横向/纵向力之前运行（调用点 `0xA351BC`，A39040 在
`0xA352C2`）：

```
0xA361B3  window = getter(+0xad0)
0xA361C6  if window > 0:
0xA361E3    window = 0xA43130(window, dt)   ; component -= dt
0xA3620B    max(0, window)                  ; 0x603500
0xA36225    setter(+0xad0, window)
0xA3622D  ac4 = getter(+0xac4)
0xA36273  ac4 -= dt；clamp 0；若 phase(+0x1a8)==2 则 0xA2EE40(0,0)
```

单位是秒，扣减量就是本帧 `dt`。TS 固定 2 ms 子步用绝对截止时刻保存，
ABI 边界换算成剩余秒数传给 A39040。

### 2.5 下一次油门按下消费

`0xA2E860(arg)` 是油门键 setter。按下分支：

```
0xA2E88C  setter(+0xa04, 1.0)
0xA2E894  [this+0x63c] = 1
0xA2E8A4  window = getter(+0xad0)
0xA2E8B1  if window > 0:
0xA2E8C7    if getter(+0xe00) == 0:
0xA2E8E9      setter(+0xad0, 0)
0xA2E8F7      ms = getter(+0x67c)
0xA2E946      setter(+0xac4, ms > 0 ? ms/1000 : 1.0)
0xA2E969      call 0xA2EE40(0, 2)       ; type-2 小喷
```

消费发生在输入 setter，不在 A39040 内。A39040 只能“授予”窗口，不能
“消费”窗口。`+0xe00 != 0` 时不消费。

刹车 setter `0xA2EAC0` 另有一条 `+0xa1c != 0 && +0xad0 > 0` 的消费路径，
但 `+0xa1c` 业务语义未定位；本增量不接入这条路径。

### 2.6 N₂O 边界

`0xA2EE40(amount, type)` 在 type=2 且 `+0xe00 != 0` 时不会启动小喷；
`0xA2E860` 也在同一相位门下不消费窗口。也就是说，已有加速/道具相位时，
小喷资格窗口保留但不会被油门消费。`+0xe00` 的完整写入链未定位，TS 以
`boostKind !== "none"` 作保守代理，标 **inferred**。

## 3. 同一步事件顺序

GF3044 每帧：

1. 键事件 setter（油门 `0xA2E860` / 刹车 `0xA2EAC0` / 漂移 `0xA2EC60`）；
2. `0xA36180(dt)` 倒计时 `+0xad0/+0xac4`；
3. `0xA387C0` 纵向；
4. `0xA39040` 横向，末尾授予 `+0xad0`。

所以同一帧先松漂、后按油门时，油门 setter 看到的是**上一帧**的窗口；
A39040 在这一帧末尾授予的新窗口不会被这次油门消费。TS 的子步顺序
保持同样关系：油门消费在 kernel 调用之前，kernel 授予输出在调用之后
才写回 `miniBoostWindowUntil`。

## 4. 适配层接线

- ABI 不新增状态槽：复用 `experiments/gf3044-core/layout.mjs` 中已存在的
  `miniboost_latch`/`miniboost_window`，CORE-A05 共享布局的偏移无需改动；
- `Gf3044KernelStepInput.miniBoostWindowSeconds` 传 TS 剩余窗口；
- `miniboost_latch` 传 `driftState.entryWasForward`；
- kernel 输出 `miniboost_latch` 直接写回 `entryWasForward`；
- `slip_state` 在 ABI 边界使用
  `slipDetected || inputActive || lingerTimer > 0`，补上 P3563 `+0xb1c`
  显示的松漂活跃期；A39040 在 `0xA39347` 先清除该字节，再执行自动滑移
  与 `+0xad0` 授予。该折叠只影响可选 WASM 路径，不新增持久 TS 字段；
- kernel 输出 `miniboost_window`：
  - 输入 0 → 输出 >0：按 `now + output` 开窗；
  - 输入 >0 → 输出 0：关闭窗口；
  - 输入/输出都 >0：保留原截止时刻，避免 f32 每子步续期。
- WASM 路径不再调用 TS `armGf3044MiniBoost`；kernel `step` 失败回退 TS
  或未装载时仍调用 TS 版本。TS 回退保留原 `wasActiveOrSlipping` 逻辑，
  off 路径逐位不变；因此下面的“松漂后立即抬油/补油”连漂序列在回退中
  不触发（实测 0 次），作为已知回退缺口记录，不在本次改 TS 行为。
- 默认关闭、kill switch 和缺 WASM 路径不变。

## 5. 可重放场景

`tests/gf3044-drift-window.spec.ts` 用棉花糖 SR（`cn-s7`）在 40–42 m/s
分别跑 WASM 和 TS 回退；前四组走自动滑移出弯，连漂组走手动松漂：

| 场景 | 输入 | 期望 |
|---|---|---|
| 仅漂移 | 松漂后 700 ms 不再补油 | `miniBoostCount = 0` |
| 提前补油 | 松漂后 20 ms 松油门，再 10 ms 按下 | `boostKind = drift`，`miniBoostCount = 1` |
| 超时补油 | 松漂后 600 ms 才按下 | `miniBoostCount = 0` |
| 松漂中使用 N₂O | 窗口内按 `boost`（有 1 格） | `boostKind = nitro`，`miniBoostCount = 0`，窗口不被该次道具消费 |
| 连漂 | 三次独立漂移，每次松漂后 10 ms 内抬油/补油 | WASM `miniBoostCount = 3`、`boostCount = 3`；TS 回退保持旧逻辑为 0（已知缺口，off 路径未改） |
| 自动滑移换面 | `surfaceMode=2`、滑移中窗口 `0.3 s` | A39040 清窗口，输出 `miniBoostWindowSeconds = 0` |

前四组同时断言 WASM/TS 的离散计数一致；连漂单独记录两者差异：WASM
3 次、TS 回退 0 次。TS 回退结果只作为旧行为基线，不当作 GF3044 逐位
轨迹。连漂按“每次松漂立即消费窗口”的可执行时序设计，不采用“等 linger
结束再进下一漂”的旧 TS 链式假设。

当前 `tests/gf3044-drift-window.spec.ts` 共 6 个用例全部通过；自动滑移
换面用例只验证窗口清除，不把 `0xA2EE40(0,2)` 的小喷事件接到 TS 库存。

## 6. 未定与剩余风险

- **`+0xe00` 业务语义未定**：只确认它是小喷输入/消费的相位门。TS
  `boostKind !== "none"` 是代理，不是同版字段映射。
- **`+0xa1c` 刹车消费路径未定**：不接入。
- **低速率行为**：TS 在 `speed < driftStopSpeed` 时清窗口；原生
  A39040 低速分支清的是 latch（`0xA3A854`），没有静态证据表明 `+0xad0`
  也在这里清零。本增量未改这条旧逻辑，标 gap。
- **P3563 `+0xb1c` 的写入者未定位**：只有 `corner11` 快照的 trace 级
  证据；没有把它直接映射成 TS 状态字段，ABI 折叠是 `inferred`。
- **TS 回退的松漂即补油连漂仍为旧缺口**：回退的
  `wasActiveOrSlipping` 只看当前手按或上一子步自动滑移；本次未改 off
  路径。合成连漂序列实测 WASM 3 次、TS 回退 0 次。
- **自动滑移换面的小喷**：A39040 `0xA39558` 清窗口、写 `+0xac4=0.5` 并
  调 `0xA2EE40(0,2)`；当前适配层只更新 `timer_ac4` 历史，没有把这次
  事件变成 TS 小喷。需要在 surface 1/2 同版实车输入上单独验收。
- **没有 GF3044 漂移实车 trace**：P3563 straight 只覆盖直线；角 11 有
  漂移和 `+0xb1c` 快照，但没有 `+0xad0/+0xac4` 逐帧字段，也没有 GF3044
  同版漂移记录。以上授予/消费时序仍来自静态 asm，`+0xb1c` 仅作辅证。

## 7. 2026-12-11 主线复测

基线 `dd5ebacd` 已含 `decbed26`。`10963ec4` 的 `vehicle.ts` 在 Shift 释放子步先清 `inputActive`，随后才读取 `wasActiveOrSlipping`。当上一子步未自动滑移时，回退路径因此遗漏手动释放。当前 WASM 路径把尚在持续的 linger 纳入 A39040 的输入状态，读回该核给出的窗口。确定性回归从无窗口的 `KartVehicle` 开始，验证松 Shift、继续踩油、抬油均未点火，重新踩油才点火一次。既有三连漂回归仍记录 WASM 3 次、TS 0 次。

Web 练习房选 `village_R01`（Web ID `village`）、`cotton6`、`cn-s7`，用 F5 发车。三次短漂均以真实键盘边沿松 Shift、抬油、补油；以受控浏览器时钟记录第三次补油后的车速和仪表。三组均零碰撞，且未记录 console error、pageerror 或失败的资源响应。

| 路径 | 小喷 | 末速 km/h | gauge | N₂O |
|---|---:|---:|---:|---:|
| `?gf3044WasmKernel=1` | 3 | 191.85 | 0.05382 | 0 |
| 默认 | 0 | 167.23 | 0.04653 | 0 |
| `?gf3044WasmPhysics=0&gf3044WasmKernel=1` | 0 | 166.95 | 0.04585 | 0 |

两组关闭路径均无横向 WASM 执行。浏览器各组起漂速度约 118 km/h，取样点略有差异；回退逐位对照由 `gf3044-wasm-default.spec.ts` 覆盖。首轮使用更晚起漂和较长按键，第三漂碰墙，只得到 2 次小喷。两轮记录均保留。

### 城镇高速公路第 11 弯

复用 `scripts/camera-probe.mjs` 的 `downhill-early` 定点方案。从相同练习房 F5 进入后，探针在 s3430 定点放车，按既有 s3546 阈值起漂。两组首次取到 Shift 按下的帧均为 s3547.033、238.10 km/h；首次进入 `active` 相均为 s3561.309、约 230.4 km/h。结果为现有 Web 开关的 A/B，采样为逐渲染帧。

| 路径 | 首碰 s | 首碰横向偏移 m | 首碰前侧向分速峰值 m/s | 首次到 s3573 时横向偏移 m | 小喷 |
|---|---:|---:|---:|---:|---:|
| 默认 | 3563.772 | +13.473 | 46.64 | +0.569 | 0 |
| 横向 WASM | 3563.781 | +13.475 | 46.86 | +0.540 | 0 |

两组到达 s3573 时均已碰墙，之后才松 Shift。230 km/h 零碰墙目标仍待验证。现有 P3563 角 11 记录同样撞外墙，但版本不同；已有韩服视频的下坡段未与此弯对齐。需要 GF3044 同车同档、同一起漂位置的逐子步输入、世界位姿、前向与侧向分速、偏航率和首碰记录。[原诊断](playtests/town-highway/drift-camera-gf3044.md) · [P3563 采样说明](../experiments/gf3044-p3-telemetry/README.md)

### 仍待采样的字段

| 请求字段 | 已核实的边界和夹具缺口 |
|---|---|
| `+0x65C` | 这是 P3563 的偏移，对应 GF3044 `+0x640`。适配器已有衰减历史及模式 1 释放接点；需要 GF3044 接触切换和 Shift 释放前后的逐子步读数。 |
| `+0x6E5`、trigger ×1.08 | P3563 `+0x6e5` 对应 GF3044 `+0x6b9`。现有 C 核已有 ×1.08 分支（静态 asm `0xA3972F..0xA3974C`），生产适配器继续使用代理值。需要 GF3044 车型配置 `+0x29`、`+0x6b9` 写入与 trigger 力的同版配对，覆盖字节为零和非零的车型。 |
| `+0xFF8/+0xFEC`、`+0x5D0`、倒车转向符号、`+0xBB8` | 尚缺同版写入点、字段单位或调用者的配对样本。分别采左右漂移和反打、前进到倒车穿零、倍率变化前后，逐步记录字段、输入、有效舵角和力。 |
| 面级模式 1/2 | 解析器读到 `ToRoad.surfaceIndices`，生产 `Game` 仍用 `trackSurface(track.id)` 返回整图倍率。角 11 横向实验 3,235 次执行全为显式记录的模式 0 回退。模式 1/2 需 GF3044 同一轮探点的碰撞面身份、材质属性、原生模式写入及完整参数行，才能绑定生产选择并对照模式 0。 |

`50183616` 与主线的 `gf3044_a35d60_gauge.c` 相同。Web 集气适配器每次传入集气计时、未入账槽值、车体分速和宿主门状态，回写计时与槽值。它由车辆当前漂移相调度，既不读取 `+0xad0/+0xadc`，也不授予小喷窗口。`vehicle.ts` 的共用接点是漂移输入、横向力输出回写、集气调用及 `finishDrift`/满槽入账清零；共享状态归 CORE-A05。 [集气适配与证据](gf3044-drift-wasm-gauge.md)

本机轨迹、截图、命令与日志位于 `/Volumes/SNDK/private-tmp/gf3044-drift-pass-evidence`。

## 8. 默认 TS 路径的手动松漂修复

`decbed26` 为横向力实验保留关闭路径的旧行为，同时留下了手动松漂时丢失 `inputActive` 的缺口。无参数练习房走的正是这条路径，因此本次有意放弃对此序列的旧版逐位兼容。TS 在清除输入前记录实际生效的手动漂移状态，随后通过原有门槛和油门边沿授予、消费窗口。窗口已经打开、自动滑移尚未结束、退出后没有新的油门按下等情况仍由原门槛处理。成功执行的 A39040 路径继续读取内核的窗口输出。

确定性回归从空窗口起步，两个执行路径的三连漂各触发 3 次。单次用例覆盖持续踩油、提前补油、窗口内重新踩油和超时补油。跨路径的超时样本在侧滑结束后再等待 600 ms。另一次只从松 Shift 计时的试验中，既有 WASM 路径在 610 ms 补油仍取得 1 次小喷，这一时序差异单独保留在验证日志里，待同版实机对照。

普通练习房选 `village_R01`、`cotton6`、`cn-s7`，F5 发车后以相同键盘脚本完成三次松漂补油，再经暂停菜单回房。三组均零碰撞、零 console error、零 pageerror 和零失败资源响应。

| 路径 | 小喷 | 末速 km/h | gauge | N₂O |
|---|---:|---:|---:|---:|
| 默认 | 3 | 192.07 | 0.05369 | 0 |
| `?gf3044WasmPhysics=0` | 3 | 192.28 | 0.05392 | 0 |
| `?gf3044WasmKernel=1` | 3 | 192.23 | 0.05383 | 0 |

前两组横向 WASM 执行数均为零。浏览器采样时刻存在帧级差别。验证命令、JSON 和截图位于 `/Volumes/SNDK/private-tmp/gf3044-drift-pass-evidence/default-mini-fix`。
