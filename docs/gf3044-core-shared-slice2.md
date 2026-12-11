# GF3044 共享核心第二段

`?gf3044CoreShadow=1` 从普通练习房 F5 启用一个 WASM 实例及其线性内存。`KartVehicle` 在同一次更新中传入车辆快照，依次运行纵向驱动、横向力（其中调用漂移窗口）、集气。核心只向 TS 回传诊断。默认由 TS 处理整局，独立旧核开关仍可用于对照。

## 指针与字段翻译

| 调用或数据 | WASM 地址与约束 |
|---|---|
| 四个阶段的原生 `this` | 同一个 `gf3044_core_state*`。合法槽为 `0x20000 + slot × 588`，`slot` 为 0～5。当前练习房使用槽 0。C 校验每个公开阶段及 reset 的完整槽地址。 |
| 逐子步阶段记录 | `0x20f10` 起 35 个 f32，共 140 B。四个阶段的地址在 f32 的精确整数范围内。此区记录最近一次调用，读取后才可推进另一辆车。 |
| 每车事件 | `0x21000 + slot × 36`。每槽前三个 u32 为上次信号、基线状态、记录数，之后有三条 `{ kind: u32, step: u32 }`，每条 8 B。 |
| 场景 | `0x23000` 保存已提交面数。暂存面从 `0x24000` 开始，已发布面从 `0x2a000` 开始，两个区间各容纳 384 个 64 B 记录。已发布末端为 `0x30000`。 |

| 原生偏移或现有独立 ABI 别名 | canonical 字段及槽内相对地址 |
|---|---|
| `+0xa5c / +0xa60` | `v_forward / v_lateral`，`+0x0c / +0x10`，f32 |
| `+0xa74`（drive `a74`）及 `+0xa7c`（drive `st_a7c`） | `drift_input / slip_state`，`+0x34 / +0x48`，f32。纵向先按整数标志读，入横向前折叠当前输入和 linger。 |
| `+0xa00` 及 `+0xc0` | `timer_a00 / c0_x…z`，`+0x114 / +0x148…0x150`，f32 |
| `+0x6bc / +0xb44`（drive `g_6bc / g_b44`） | `field_6bc / field_b44`，`+0x1b0 / +0x1b4`，f32。规范化的驱动力和标量来自现有 Web 桥接。 |
| `+0xe00`（drive `st_e00`、lateral `e00_phase`、gauge `gauge_state_e00`） | `phase_e00`，`+0x1b8`，i32 |
| `+0x5fc…+0x604`（lateral `acc5fc_x…z`） | `acc_x…z`，`+0x1c0…0x1c8`，f32。纵向写回后横向原地累加。 |
| `+0xa9c / +0xadc / +0xad0` | `drift_event / miniboost_latch / miniboost_window`，`+0x1bc / +0x1d0 / +0x1d4`，f32 |
| `+0xaa0 / +0xaac` | `gauge_elapsed / gauge`，`+0x238 / +0x23c`，f32 |

[字段表](../wasm-src/gf3044_core_shared_abi.h)标明每个字段的类型和证据范围，[布局与追踪索引](../experiments/gf3044-shared-state/layout.mjs)给出全部偏移。原生调用相对顺序据 `0xA34B40` 反汇编，窗口函数来自现有 A39040 的 `0xA3AB67…0xA3AC32` 逻辑。集气的 Web 对照入口将宿主积分后的速度和现有集气门控作为标量参数传入，逐阶段记录保留 canonical `drift_event` 和集气实际收到的值。跨对象绝对指针、vtable 和完整帧链仍待映射。

`kartGame.gf3044CoreShadowStats()` 给出阶段调用次数、四阶段同址子步数、有效集气次数及交接差异。每次比较纵向输出与横向输入的三轴累加器、窗口后 latch 和窗口秒数、横向输出至集气前后的 canonical 漂移事件。漂移窗口是横向的内部调用，横向返回 unsupported 时不会进入该段。地面、滑行、退漂辅助等宿主判定可跳过纵向。典型 2 ms 子步写状态 192 B，读取状态和阶段记录 248 B，核心阶段间车辆副本为 0 B。独立旧核与原版归档向量对照共 66,017 项逐位一致。

## 场景、事件与回放

场景记录依序存放三个顶点（9 个 f32）、法线（3 个 f32）、`surface`、`objectType`、`stroke` 和保留位（4 个 i32），均为小端。Node 测试从 `village` 已导出的有索引路面取四面，算法线并以 `-1` 表示三个缺失的原生属性。WASM 逐字回读 64 项。测试覆盖首尾、满容量、未对齐指针、越界索引、非法计数、非有限浮点和拒绝上传时保留已发布场景。比赛选面仍走 TS。

WASM 将信号上升沿转成结构化事件。接地首样本建立基线，离地后再接地才会发 `landing`。正常 F5 路径记录到真实漂移小喷 `boost`，它来自现有车辆加速状态，由 WASM 判定边沿。`collision` 和 `landing` 的交付证据为合成信号。事件记录只用于诊断，TS 继续驱动 HUD、音效及其余反馈。

确定性用例每次实例化独立 WASM，从 25 m/s 的固定初态运行 720 个 2 ms 子步，暂停时取消待消费起步喷边沿，恢复再跑一步。用 SHA-256 比较每步 588 B 原始状态，两次完整序列一致。重新开始时新车辆的第一步哈希与最初第一步相同。浏览器另从普通 F5 复核暂停及重新开始。

```sh
TMPDIR=/Volumes/SNDK/private-tmp node wasm-src/build-core-shared.mjs
GF3044_EVIDENCE_DIR=/Volumes/SNDK/private-tmp/gf3044-core-slice2-evidence node experiments/gf3044-shared-state/replay-vectors.mjs
TMPDIR=/Volumes/SNDK/private-tmp npx playwright test tests/gf3044-core-slice2.spec.ts tests/gf3044-core-shadow.spec.ts --workers=1 --reporter=line --output=/Volumes/SNDK/private-tmp/gf3044-core-slice2-evidence/acceptance
```

[`gf3044-core-slice2.spec.ts`](../tests/gf3044-core-slice2.spec.ts) 包含回放、场景、事件、指针保护及默认和单实例 F5 测试。[`gf3044-core-shadow.spec.ts`](../tests/gf3044-core-shadow.spec.ts) 覆盖独立核对照、窗口消费和 F5 暂停重开。JSON、截图和命令见 `/Volumes/SNDK/private-tmp/gf3044-core-slice2-evidence`。

后续验收包括正式场景接管、碰撞与落地逐帧、比赛事件扩展、同版原生整车 trace、完整比赛回放和独立检出验证。

姿态影子的分区、版本和开关见[共享核心姿态影子](gf3044-core-attitude-shadow.md)。
