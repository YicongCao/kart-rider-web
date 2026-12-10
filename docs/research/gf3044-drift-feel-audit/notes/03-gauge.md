# 集气（漂移集气节奏/速度 + 满槽动画）调研笔记 — 定案：WASM 移植原版填充逻辑

满槽动画归 HUD/TS；若动画状态字段来自原生则列出字段与时序。TS 只负责显示，
填充公式由 WASM 输出。本笔记按【实现规格 + 证据】收敛。

## 1. 证据

### 1.1 每车参数（参数序列化函数 `0x7aa600` 一带，名串引用点如下）

参数结构基址 = `[ebp+0xc]`（KartSpec 对象），逐字段 `mov ecx,[ebp+0xc]; add ecx,X;
call 0x599ce0`（float）/`0x6d4d40`（bool/int）读值后格式化输出 `name=value`：

| 参数名 | 名串 VA | 引用点 | 字段偏移 |
|---|---|---|---|
| `driftMaxGauge` | `0x1012454` | `0x7ab34c` | `+0x08` |
| `slipBrake` | `0x10123b8` | `0x7aa81e` | `+0x44` |
| `driftSlipFactor` | `0x1012410` | `0x7aaea0` | `+0x70` |
| `chargeInstAccelGaugeByBoost` | `0x1012584` | `0x7ac709` | `+0xd0` |
| `chargeInstAccelGaugeByGrip` | `0x10125a0` | `0x7ac7fd` | `+0xd4` |
| `chargeInstAccelGaugeByWall` | `0x10125bc` | `0x7ac8f1` | `+0xd8` |
| `instAccelGaugeCooldownTime` | `0x10125e8` | `0x7acabe` | `+0xe0` |
| `instAccelGaugeLength` | `0x1012604` | `0x7acbb2` | `+0xe4` |
| `instAccelGaugeMinUsable` | `0x101261c` | `0x7acca6` | `+0xe8` |
| `instAccelGaugeMinVelBound` | `0x1012634` | `0x7acd9a` | `+0xec` |
| `instAccelGaugeMinVelLoss` | `0x1012650` | `0x7ace8e` | `+0xf0`（int） |
| `wallCollGaugeCooldownTime` | `0x1012688` | `0x7ad034` | `+0xf8` |
| `wallCollGaugeMaxVelLoss` | `0x10126a4` | `0x7ad128` | `+0xfc` |
| `wallCollGaugeMinVelBound` | `0x10126bc` | `0x7ad21c` | `+0x100` |
| `wallCollGaugeMinVelLoss` | `0x10126d8` | `0x7ad310` | `+0x104` |

数值口径（`docs/handling.md`）：`DriftMaxGauge` S4 强制 1，其余 `SpeedType + raw`；
GF3044 `KartSpec.xml` 与 `kart_/cotton6/param@cn.xml` 给出 cotton6 S7 的
`DriftMaxGauge=6000`（与全局常量 `0x102fc6c = 6000.0` 一致）。

### 1.2 漂移开始时的快照（A34B40 帧函数内，asm 字节级）

- `0xa34d53–0xa34d6a`：漂移入口把 **`this+0x6e0 := 0.5`**（`0xfeea3c`）；
- `0xa34d6f–0xa34d86`：**`this+0x6bc := 6000.0`**（`0x102fc6c`）——本次漂移的集气
  上限快照；
- `0xa37d4e / 0xa37dff / 0xa37e88 / 0xa3885d`（A387C0 牵引函数）读取 `+0x6bc`：
  `getter(+0x6bc) × getter(+0xb44)` 乘入牵引/逃逸力——**集气余量实时参与牵引物理**，
  这是原版“集气→手感”耦合的静态证据。

### 1.3 gauge 累加 helper 与调用点

- helper **`0x9627a0`**：`gauge += arg`（读 `0x6685f0`，写 setter `0x5204e0`，
  固定点精度 4）。全代码段 13 个调用点：
  `0x95bca7/0x95bdcb/0x95c25a`（inst-accel 三段，含 `>0.1` 阈值比较
  `0xffe790` 与 `param+0x2c` 比较）、`0xa2df25`（团队/事件槽 +0xdd8 累加）、
  `0xa33e90`（+0xa90 加常量 0x10249f8 后按油门 0x67dd10 钳制）、`0xa35aa1`
  （帧尾时间比例充能：`(t−t0)·getter(+0xdd8)·0.0004` 累入 +0xde4，门控
  `+0xdf0/+0xdf4`）、`0xa35f3d/0xa35f8c/0xa35fcb`（**漂移集气主候选**，见下）、
  `0xa3611b/0xa36136`、`0xa41380`（+0xec0 钳制 +0x8d4）、`0x14ec079`（壳区）。
- **漂移集气主候选**：`0xa35d60`（A34B40 每帧调用，参数 `&dt,&driftFlag`）内
  `0xa35f3d` 起三分支：按阈值 `0.5`（`0xfeea3c`）与速度档选择
  `getter×dt`（普通）或 `dt/getter/2.0`（`0xff0fc0=2.0`）累加到 **`this+0xaac`**，
  阈值读自 `this+0xaa0`。结构 = 常量系数 × 滑移/速度量 × dt，**没有 Web 的
  elapsed-weight 分段曲线**。三分支的精确系数与 `+0xaa0` 初值（候选=漂移入口
  `+0x6bc` 的 6000 快照）需 P3-A 逐帧确认。

### 1.4 视频实测（参考片首弯漂移，HUD 气槽逐帧测量）

- 帧序列 `data/` 对应样张与 `scripts/gauge_video_measure.py` 可复现；
- 气槽条 300 px，TIME≈5.0–8.75（视频 t≈17.9–21.65，30 fps）内填充 0→94%
  （28→282 px），≈**1500 gauge 单位/s（6000 标度），满槽 ≈3.2–3.8 s**（压缩噪声
  与滑移波动造成 ±20%）；
- **满槽动画实测**：25 fps 抽帧 t=21.32–21.56：满槽瞬间填充渲染跳变
  （18→256→270→18 px，~0.15–0.3 s 闪烁），随后 21.56 起槽量回到 ~6%（N₂O 入账），
  右侧 N₂O 图标在 t=22.40–22.48 亮度 105→116、高亮像素 7.5%→19%（点亮动画）。
  即原版满槽动画 = 槽体满闪 + 图标点亮，**总时长 ~0.3 s**。

## 2. Web 现状与差距数值

- Web 公式（`src/game/vehicle.ts` `fillDriftGauge`，约 1714–1730 行）：
  `charge = vLat(m/s)² × dt(s) × driftGaugeScale(3.7) × weight × surfaceMultiplier`；
  `weight = elapsed<0.2 ? 3 : elapsed<0.5 ? 1.5 : 1/(2·elapsed)`；
  `surfaceMultiplier = surface.driftGauge`（沥青 1）。漂移结束 `finishDrift` 才入账。
- Web HUD（`hud.ts setGauge` + `race-hud.css:364`）：纯 CSS 宽度填充
  （`n2o_solo_bar.png` 精灵）+ `is-full` class，**无满槽动画**。
- 同工况数字（`web-first3/telemetry.json`，脚本复刻首弯，漂移 2.18 s，
  侧滑峰值 26 m/s）：Web 累加 5644/6000 = 94%（≈2585 单位/s，满槽 ≈2.3 s）；
  视频里原版同弯（更浅的滑移）≈1500 单位/s、满槽 ≈3.2–3.8 s → **Web 明显更快、
  且前 0.5 s 的 weight=3/1.5 前载让起手跳跃感强**（节奏差异来源之一）。
- 公式级对照（同一 vLat）：原版候选结构 ≈ 常数 × vLat² × dt，无 weight 曲线；
  Web 的 `1/(2·elapsed)` 使 1 s 后速率衰减到 1/2、2 s 后 1/4。**结构差**
  （分段衰减曲线 + 表面乘数 + 结束才入账）与**参数量级差**并存，按定案口径
  直接移植原版公式，不做 TS 调参。

## 3. WASM 实现规格（原版内存布局模拟）

- 状态块：`[in] dt_ms, vLat_kmh, speed_kmh, driftFlag, phase, surface, boostKind;
  [state] gauge(+0xaac 对齐), gaugeCap(+0xaa0), per-drift cap(+0x6bc), 阈值快照;
  [out] gaugeUnits, gaugeRatio, fullFlag f32/u32`（尾部追加，ABI v2）。
- 宿主接口：无外部时间源（dt 由 TS 传入）；kernel 内完成三分支系数与钳制。
- 移植步骤：P3-A 确认三分支系数与字段（§4）→ Ghidra 清理为纯 C → 编译 WASM
  （沿用 `experiments/gf3044-core` 链）→ Unicorn oracle 逐帧 bit-exact（对照点：
  漂移入口、三分支切换、满槽沿、inst-accel/wall 路径）→ TS 侧
  `vehicle.ts` 用 WASM 输出替换 `fillDriftGauge`（保留表面采样输入），`hud.ts`
  增加满槽动画（0.3 s 满闪 + 图标点亮，帧序列以 `data/` 样张为准）。
- 满槽动画若状态来自原生：字段 = `fullFlag` 置位沿 + 原版 gauge 容器状态机
  （GaugeContainer/V1GenFlatGaugeCont RTTI 存在，壳化区无法静态还原动画曲线，
  需 P3-A 抓 HUD 对象的满槽状态字段与时序；Web 侧按实测 0.3 s 实现，属 HUD/TS）。

## 4. 风险 / 工作量 / 待确认

- 风险：漂移集气三分支系数静态未定（壳化数据），P3-A 未出前 WASM 不能开写；
  `+0xaa0/+0xaac` 与 `+0x6bc` 的关系是候选推断，需 trace 确认。
- 工作量：P3-A 取证 1 天；C→WASM+oracle 2 天；TS 接线+HUD 动画 1 天。
- 待用户确认：满槽动画严格按原版 0.3 s 复刻还是允许更短（移动端节奏）；N₂O
  自动入账时机是否保持“漂移结束结算”（原版视频显示漂移尾段即满即入账）。

## 5. P3-A 接口清单

- trace schema 增补：`gauge{t_ms, gauge, gaugeCap, driftCap6bc, aac, aa0, vLat_kmh,
  phase, surface}` 逐帧；
- A39040 状态口径不变，追加 `front_slip/rear_slip(rad)`、`drift_intensity`；
- ABI 扩展点：字段只允许末尾追加（同镜头线约定）。
