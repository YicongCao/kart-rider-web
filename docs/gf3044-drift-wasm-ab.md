# P2-A：`gf3044WasmKernel` 全车 A/B（A39040 横向力核 on/off）

问题：只把 `0xA39040` surface-0 横向力/横摆力矩换成 WASM 内核（其余不变），
同一键沿下行为变化是否可测？如果 on/off 几乎相同，则 TS 横向路径已与内核
等价，剩余下坡大角度弯外抛差距不在 A39040。

## 方法与口径

- off = 生产默认 tuning（cn-s7 cotton6，含 `gf3044RoadForces: true`）；
  on = 同一 tuning + `gf3044WasmKernel: true` + 共享内核模块已装载。
  输入脚本逐 substep 完全相同（2 ms 固定步长）。
- 复现：`npx playwright test experiments/gf3044-ab/ab.spec.ts --workers=1`
  与 `node experiments/gf3044-ab/browser-ab.mjs`（浏览器生产入口 A/B）。
- 三组场景：village 原生速度夹具（Node）、downhill-early 角 11 脚本
  （Node + 浏览器）、downhill 高侧滑遥测回放（Node）。

## 1. village 原生夹具（Node）

`experiments/gf3044-ab/village-s7.csv`、`village-later-turn.csv`、
`village-later-turn-noassist.csv`。表格列：request / nativeKmh / offKmh /
off 与 on 相对原生误差 / on−off kmh。

- 校准窗口内（s7 ≤6.65 s，later-turn ≤9.5 s；即原生速度采样的有效范围）：
  - 抓地/直线段 on−off ≤ 1e-5 km/h（纯 f32/double 舍入级，不可测）。
  - 漂移窗口 on−off 最大 0.103 km/h（later-turn 7.5 s 窗口，约 0.08%）。
    该差异在关闭 TS drift-exit assist 后不变（noassist 表同样 0.103），
    说明不是 assist 旁路，而是 f32 舍入在不稳定漂移动态中的放大
    （首步分歧实测 1e-10 m/s 级，见下）。
- 校准范围之外（request>through，原生已刹车/碰撞的窗口）：off/on 对原生
  都误差巨大（30–150 km/h），这本身就是纵向/制动链路缺口的证据（P2-B）；
  on−off 在漂移窗口最大 0.75 km/h（13.7 s 窗口），仍远小于与原生差距。
- 首步分歧定位（记录在 `village-summary.json` 的 `firstDivergence`）：
  later-turn 回放第 2847 substep（t≈5.694 s）ΔworldSpeed=-1.12e-10 m/s、
  Δx=-7.96e-13 m——f32 与 double 的舍入级分歧，随后在高速自旋漂移中
  逐步放大到 7.5 s 窗口的 0.103 km/h。无离散状态分歧（触发/滑移/相位
  切换步一致）。

## 2. downhill-early 角 11 脚本回放

`experiments/gf3044-ab/downhill-early.csv`（Node，每 0.25 s 一行）与
`browser-downhill-ab.csv`（浏览器生产入口，逐渲染帧）。

- Node：off/on 首次碰墙都在 s=3563.21（相同 substep）；撞墙前 lateral
  峰值 12.958 m（off）/12.958 m（on，t=2.25 s，采样到撞墙停住为止），
  首次碰墙采样点 lateral 8.43 m；全段最大 |Δkmh|=1.7e-5、
  最大 |Δs|=1.4e-5 m。
- 浏览器：off/on 都在第 136 帧首次碰墙（s=3563.723 vs 3563.738，差
  1.5 cm；碰墙前最大 |Δkmh|=0.057 仅出现在接触前最后一帧。碰墙前
  s 差除第 101 帧一次性 0.136 m 分歧（随后回零）外 ≤0.014 m。
  碰墙后碰撞响应混沌放大到 6.3 km/h（无意义，碰撞后段）。
- 两组都把「外抛 +13 m 级撞外侧墙」原样复现（Node 撞墙前 lateral 峰值
  12.958 m；浏览器碰墙帧 lateralOffset 13.462 m off / 13.465 m on，
  在 +13.2～13.6 m 区间内），**开核不改变外抛与碰墙点**。

## 3. 高侧滑遥测回放（Node）

`experiments/gf3044-ab/telemetry-replay.csv`：以
`work/playtests/BV1aXfJBREz6/camera-study/web-downhill-early/telemetry.json`
逐帧 steer/throttle/drift 插值驱动。off/on 首次碰墙都在 s=3563.21（各 2
次碰撞），全段最大 |Δkmh|=2.8e-5、最大 |Δs|=1.0e-5 m。
注：该回放首次碰墙 s=3563.2123，与原始遥测首次碰墙 s=3563.781 差
0.57 m（输入事件粒度 2 ms vs 渲染帧 ~16.7 ms），因此只用于同脚本
off/on 对照，不作绝对标定。

## 结论

- **只替换 A39040 时行为变化可测但极小**：抓地/直线 ≤1e-5 km/h（不可测）；
  漂移窗口 ≤0.1 km/h（0.08%），来源是 f32/double 舍入在自旋漂移中的放大，
  不是公式差异（禁用 assist 后不变）。
- **TS 横向路径已与内核等价**（内核本身已与原生 166 状态 bit-exact）。
  角 11 外抛 +13 m 撞墙的行为在 on/off 下逐位一致。
- **剩余外抛差距不在 A39040**。归因方向留给 P2-B（`0xA387C0` 纵向
  牵引/制动）、surface 记录表、碰撞或路线/参数。不要把「WASM 已接入」
  表述为「漂移已修好」。
- 已知偏差点（供 P2 后续）：内核路径不使用 TS drift-exit assist（native
  无此辅助），漂移尾段 on/off 会有 ≤0.1–0.75 km/h 级差异；这是实验开关
  的预期行为差异。
