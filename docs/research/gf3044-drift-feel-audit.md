# GF3044 漂移体验三项差异审计（实现规格 + 证据）

- 分支 `docs/gf3044-drift-feel-audit`，基线 main `944c96ec`，只读调研：未改 `src/` 与
  资产，未启动 nvidia-yes 实机，未占用 5173。
- 定案口径（主 Agent 已拍板，本文不再给 TS/WASM 多选项）：
  胎痕 = **TS 渲染 + 原版贴图**；镜头 = **WASM 移植原版相机更新逻辑**；
  集气 = **WASM 移植原版填充逻辑**（满槽动画归 HUD/TS）。
- 原版镜像：`/private/tmp/gf3044_dump.bin`（SHA-256
  `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，flat RVA，
  文件偏移 = VA − 0x400000）。参考视频与 30 张参考帧见「证据路径」。
- 证据等级约定沿用 `docs/gf3044-drift-wasm-state-map.md`：`asm` = 指令级地址证据；
  `inferred` = 语义推断；`待P3-A` = 需实机取证。

## 结论速览

| 项 | 定案 | 关键证据 | 主要数字 |
|---|---|---|---|
| 胎痕 | TS + `theme/korea/texture/kor_tireline.png` | `SkidMarkManager`/`ReSkidMark` RTTI + 国服原机和韩服录像 | Web 候选采用 256×64 RGBA 胎面遮罩，payload SHA-256 `fa504325…cc` |
| 镜头 | WASM 原版更新逻辑 | ChaseCameraman 注册 stub `0xa74850`；vftable 被壳加密 | 原版 pitch 摆幅 5.6–6.6°、roll ±5.8°(std 2.1°)；Web 2.8°/单向 0–5° |
| 集气 | WASM 原版填充公式 | `0x9627a0` 累加 helper + 参数表 + 视频逐帧 | 原版满槽 ≈3.2–3.8 s（≈1500 单位/s）；Web 同工况 ≈2.3 s；满槽动画 ≈0.3 s |

---

# 1. 胎痕（漂移痕迹不保留）

## 1.1 证据

- **原版存在胎痕/贴花系统**：dump 类注册名 `.?AUSkidMarkManager@@`（文件偏移
  `0xd7f18c`，VA `0x117f18c`）与 `.?AUReSkidMark@@`（`0xd7f170`，VA `0x117f170`），
  相邻 `ReSmokeEffect`，说明胎痕与烟尘同属漂移批量生成的渲染对象（`asm`）；
  玩法层字符串 `CareerType_Count_IDSkidMark`（`0xbe501c`）把胎痕计数列为赛事统计
  （`asm`）。韩服参考视频 t=19.4 s（TIME≈6.5 s，首弯漂移）在车后出现深色胎痕
  （`data/ref-video-drift-skidmark-t19.4.png`、`data/ref-video-skidmark-crop.png`）。
- **贴图/材质条目**（GF3044 `theme_00000.rho5`，已解出 payload 校验）：

  | 字段 | 值 |
  |---|---|
  | 客户端镜像 | `bin/国服GF3044_经典画面版/KartRider_GF_3044.zip.001` + `.002` |
  | RHO 归档 | `KartRider_GF_3044/Data/theme_00000.rho5`（189,882,368 B） |
  | 内部 entry | `theme/korea/texture/kor_tireline.png` |
  | 尺寸/格式 | 256 × 64，RGBA PNG；RGB 全黑，alpha 通道为胎面 mask |
  | 解压字节 | 21,882 B |
  | payload SHA-256 | `fa5043253f34eb5d7322ae2a5d2fb00c586363984bb595384eb9770327cce1cc` |

  同包 `theme/common/texture/tire.dds` 与 `theme/village/texture/tire.dds` 内容相同，
  但它是 alpha 全 255 的轮胎皮肤图集，不是可用的胎痕笔刷；仅保留作来源对照。
  `data/theme_korea_texture_kor_tireline.png` 是本次取样源，`kor_tireline.png`
  的 RGB 全黑、alpha 平均约 134。Web 候选使用纹理 alpha 按比例压暗路面。
  注意：`ReSkidMark` 运行时绑定哪个纹理索引静态取不到（类指针区被壳加密），
  `kor_tireline.png` 由名称、尺寸、alpha mask 与韩服实拍形态确定为首版候选，
  待 P3-A 动态读 D3D 纹理指针后定死（`待P3-A`）。
- **触发条件**：静态可证的是输入侧滑移状态——A39040 计算前后轴滑移并做阈值比较，
  全局浮点表 `0xfe6db4=0.0`、`0xfe5744=1.0`、`0xff2d48=5.0`、`0xfe6a9c=10.0`、
  `0xff448c=15.0`、`0xfeea3c=0.5`（5/10/15 m/s 档与 0.5/1.0 因子档，`asm`，
  完整语义见 `docs/handling.md`）；车参数 `slipBrake`(+0x44)、`driftSlipFactor`(+0x70)
  决定滑移强度。**SkidMarkManager 自身的滑移角/速度/表面/轮胎阈值、单段长度、
  寿命、上限条数在 dump 里被壳藏匿，无法静态取出（`待P3-A`）**；GF3044 车参数表
  无 tire-type 字段，轮胎类型不参与胎痕条件（`inferred`）。
- **Web 旧版**：`src/game/kart-view.ts` `createTrail()` 是漂移时的环形缓冲
  拖尾飘带（`MAX_TRAIL_VERTICES=4200`，顶点循环覆盖），不落地、不持久、贴图用
  本地重绘 `public/local-assets/skidmark.png`；全库 `rg -i 'skid|decal'` 无任何
  世界空间持久胎痕代码（`asm`）。

## 1.2 根因

Web 没有实现原版的持久胎痕层；现有拖尾是跟随车的瞬态特效，跨圈自然消失。
物理侧滑移状态（`vehicle.ts` 的 `drifting/slipDetected`、前后速度分量与
`track-surface.ts` 表面表）已经足够驱动胎痕触发，缺失的是“世界空间 decal 渲染层”。

## 1.3 实现规格（定案：TS + 原版资源）

- **边界**：胎痕不改变物理，**不需要 WASM 再移植任何逻辑**。从 WASM 物理状态读取：
  `Gf3044KernelLateralResult.slipDetected`、`drift_intensity`、`lateral_force`
  （`src/game/gf3044-wasm-kernel.ts` 已有导出）；两后轮触点复用
  `kart-view.ts` 的 `REAR_TIRE_EDGES` 算法与 `groundHeight`；表面判定复用
  `track-surface.ts`（排除沙/冰/草）。触发阈值判断放 TS（几行比较），
  提案默认值：`drifting && 侧滑角>~5° && 车速>~15 km/h && 沥青`（待 P3-A 校准）。
- **渲染**：新建 `src/game/skid-marks.ts`，挂在 `world.ts` 的 `trackRoot` 下
  （世界坐标，切赛道销毁）；单 `BufferGeometry` 动态追加
  （`setDrawRange`），每段 2×2 顶点。候选采用 `y = groundHeight(x,z)+0.08`，
  `polygonOffset(-1,-1)` 防 z-fighting；贴图用 `theme/korea/texture/kor_tireline.png`
  原字节入 `public/assets/effects/skidmark-tireline.png`，`wrapS=Repeat`，
  U 沿行进方向、V 跨胎宽，alpha 作 mask，覆盖率上限取 0.55（`inferred`）。
  上限 4,096 段环形淘汰，顶点色 alpha 在 5.5 秒内衰减至零。比赛已有贴花时关闭旧飘带。
- **接口**：`world.ts` 增 `skidMarks`；`kart-view.ts` 公开
  `rearTreadWorldPositions()`；`vehicle.ts`/`track-surface.ts` 不改。
- 工作量 ≈ 1–1.5 人日；风险：贴图绑定待 P3-A 定死、寿命/上限常数先用提案值；
  贴花用 `groundHeight` 采样，跨层和陡坡需要额外验收。
- 待用户确认：胎痕是否“永不消失”（原版很可能有淡出寿命）；上限段数对应的
  显存预算；是否只画后轮两条痕。

---

# 2. 镜头（漂移镜头不一致）

## 2.1 证据（同工况量化）

参考片首弯漂移（TIME 4.99–6.59）vs Web `first-drift` 脚本回放，口径与数据见
`data/camera-quantification.json`：

| 指标 | 原版参考片 | Web main `944c96ec` | Web c6edab4f 前 |
|---|---|---|---|
| pitch 摆幅 | 5.6–6.6°（vFOV 50–60 假设） | 2.78°（−16.58…−13.8） | 2.5°（−15.74…−13.26） |
| roll | −5.84°…+4.63°，std 2.14° | 0–4.97°，std 1.83°（单向 bank） | 恒 0 |
| 地平线 y | 37–123 px | 168.5–198.7 px | ~179–208 px |
| FOV | 未知（P3-A） | 61.5–62.6° | 61.7–62.2° |
| yaw 跟随滞后 | 待 P3-A | 漂移中 ≤2.8°，松漂峰值 +10.5°/0.3 s | 同左 |
| look-ahead | 待 P3-A | 4.8–5.4 m | 4.8–5.4 m |
| 振动 | 有（roll std 2.14° 含高频分量） | 无独立振动（仅漂移 bank 弹簧） | 无 |

## 2.2 根因与静态定位

- **根因**：原版 pitch/roll 是漂移状态连续驱动的高频响应（摆幅大、含振动、地平线
  可压到 37 px）；Web 是 c6edab4f 手工加的两个临界阻尼弹簧（gain 0.058/0.026，
  max 5.6°/2.6°）+ 下坡地平线启发式——**结构差 + 参数量级差并存**。按定案口径
  不再调参，直接移植原版更新逻辑。
- **静态定位（`asm`）**：ChaseCameraman 类注册 stub `0xa74850`（注册全局槽
  `0x1194904`，工厂 helper `0x4e7240`）；车辆帧链：车辆 vftable `0x102f928`，
  槽 `+0x30` = 帧函数 `0xa34b40`（`/private/tmp/rea/A34B40.asm` 已有）。A34B40
  的 164 个 call 中无相机函数特征——相机更新位于游戏主循环渲染前阶段，与车辆帧
  同帧先后执行。
- **静态局限（必须写明）**：dump 的 `.rdata` 类指针区被壳加密（stub 引用的
  `0xa74500` 处是代码字节、全局槽 `0x1194904` 处为密文 `0x27520569`），
  **ChaseCameraman 的 vftable 与每帧更新函数地址无法从本 dump 静态读出**；
  P3563 解包镜像同样受壳（TD `0x125af34` 的引用是代码区假阳性），不能交叉恢复。
  替代路径是 P3-A 动态取证（§2.5），一步到位拿地址与字段。

## 2.3 实现规格（定案：WASM 原版逻辑）

- **状态块（原版内存布局模拟）**：WASM 线性内存开辟与原版 this 布局同构的相机
  状态块（偏移对齐 P3-A trace 结果）；TS 每帧写入车辆输入
  `dt_ms, x/y/z, yaw, speed, vLat, slipAngle, driftPhase, boostKind, grounded,
  routeGrade`，WASM 执行原版更新公式，输出 `posX/Y/Z, tgtX/Y/Z, roll, pitch,
  fov, yaw`（ABI 尾部追加，兼容现有 `gf3044-wasm-kernel.ts` 约定）。
- **宿主函数**：`time_now_ms`、`sqrt/sin/cos/atan2/exp`（或 kernel 内自实现）、
  `route_grade_sample`（可改为输入数组拷入）。
- **移植步骤**：P3-A 取证 → Ghidra 清理为纯 C（去 D3D/渲染调用）→ C→WASM
  （沿用 `experiments/gf3044-core` 构建链）→ Unicorn 原生 oracle f32 bit-exact
  （P1 口径 3320/3320、0 ulp；覆盖首弯漂移/下坡/直线/N2O/松漂尾段）→ TS 侧
  `chase-camera.ts` 改为纯挂接（position/lookAt/rotateZ(roll)/fov），删除 drift
  弹簧与 descent 启发式。
- **验收指标**：直接取原版参考片指标（pitch 摆幅 5.6–6.6°、roll std ~2.1°、
  地平线下限 ~37 px 档），不做中间拟合；`npx playwright test
  tests/camera-and-ride.spec.ts` + 移动端 390×844 不穿地不抖动。
- 工作量：取证 1 天 + 反编译/清理/ABI 2 天 + oracle 1 天 + TS 挂接 1 天。
- 风险：原版相机若依赖更多组件（碰撞射线/路线缓存），状态块与宿主接口需扩展；
  P3-A 未出前不能开写。

## 2.4 待用户确认

- 是否连 Start/Finish 演出机位（FinalCameraman/AttachCameraman）一起纳入范围。
- 移动端 390×844 是否要求逐帧对齐原版构图（原版为桌面比例）。

## 2.5 P3-A 接口

- `0xa74850` 注册断点 → 解出 vftable → update 槽断点 → 逐帧 dump 相机
  this+offset 字段与函数地址；与 `0xa34b40` 帧出口取时间戳确认调用顺序。
- trace schema 增补 `cam{t_ms,posX,posY,posZ,tgtX,tgtY,tgtZ,roll,pitch,fov,yaw}`，
  与 `kart{t_ms,…}` 同帧对齐；A39040 状态追加 `front_slip/rear_slip(rad)`、
  `drift_intensity`；ABI 字段只允许末尾追加。

---

# 3. 集气（漂移集气节奏/速度 + 满槽动画）

## 3.1 证据

- **每车参数**（参数序列化函数 `0x7aa600` 一带，名串引用点，`asm`）：
  `driftMaxGauge` +0x08（引用 `0x7ab34c`）、`slipBrake` +0x44（`0x7aa81e`）、
  `driftSlipFactor` +0x70（`0x7aaea0`）、`chargeInstAccelGaugeByBoost/Grip/Wall`
  +0xd0/+0xd4/+0xd8、`instAccelGaugeCooldownTime/Length/MinUsable/MinVelBound/
  MinVelLoss` +0xe0/+0xe4/+0xe8/+0xec/+0xf0、`wallCollGauge*`
  +0xf8/+0xfc/+0x100/+0x104。数值口径：cotton6 S7 `DriftMaxGauge=6000`
  （`docs/handling.md` 与全局常量 `0x102fc6c=6000.0` 一致）；S4 强制 1。
- **漂移入口快照**（A34B40，`asm`）：`0xa34d53` `this+0x6e0 := 0.5`、
  `0xa34d6f` `this+0x6bc := 6000.0`（本次漂移集气上限）；A387C0
  （`0xa37d4e` 等）读 `+0x6bc` 乘入牵引/逃逸力——**集气余量实时参与牵引物理**。
- **累加 helper `0x9627a0`**（`gauge += arg`，读 `0x6685f0`/写 `0x5204e0`，
  `asm`），全代码段 13 个调用点；漂移集气主候选为 `0xa35d60` 内 `0xa35f3d` 起的
  三分支（阈值 `0.5`/`2.0` 档，累加到 `this+0xaac`，阈值读 `this+0xaa0`），
  **无 Web 的 elapsed-weight 分段曲线**；帧尾另有 `0xa35aa1` 的时间比例充能块
  （`+0xde4` 累加器、`+0xdd8` 速率、`+0xdf0/df4` 门控）。三分支精确系数与
  `+0xaa0/+0xaac` 与 `+0x6bc` 的关系为候选推断（`inferred`，`待P3-A`）。
- **视频实测**（`scripts/gauge_video_measure.py` 可复现）：首弯漂移
  TIME≈5.0–8.75 填充 0→94%（28→282 px / 300 px），≈**1500 单位/s，
  满槽 ≈3.2–3.8 s**（±20%）；**满槽动画**：25 fps 帧 t=21.32–21.56 满槽闪烁
  （18→256→270→18 px，≈0.15–0.3 s），随后槽量回 ~6%（N₂O 入账），N₂O 图标
  t=22.40–22.48 点亮（亮度 105→116、高亮 7.5%→19%）。动画总时长 ≈0.3 s。
- **Web 现状**：`vehicle.ts` `fillDriftGauge`（≈1714–1730 行）
  `charge = vLat(m/s)²×dt×3.7×weight×surfaceMultiplier`，
  `weight = <0.2s?3 : <0.5s?1.5 : 1/(2·elapsed)`，漂移结束才入账；
  HUD（`hud.ts setGauge` + `race-hud.css:364`）为 CSS 宽度填充，
  **无满槽动画**（`asm`）。

## 3.2 差距数值

- 同工况（`web-first3/telemetry.json` 脚本复刻首弯，漂移 2.18 s，侧滑峰值 26 m/s）：
  Web 累加 5644/6000 = 94%，≈2585 单位/s，**满槽 ≈2.3 s**；视频中原版同弯
  ≈1500 单位/s、满槽 ≈3.2–3.8 s → **Web 更快且前 0.5 s 的 3×/1.5× 前载造成
  起手跳跃感**（用户“节奏/速度不一致”的直接数字）。
- 公式级（同一 vLat）：原版候选 = 常数 × vLat² × dt（无时间衰减）；Web 的
  `1/(2·elapsed)` 使 1 s 后速率衰减 1/2、2 s 后 1/4；另有表面乘数差异。
  结构差（衰减曲线/结算时机/表面乘数）+ 参数量级差并存，按定案直接移植原版
  公式，不调 TS 参数。

## 3.3 实现规格（定案：WASM 原版填充 + HUD/TS 满槽动画）

- **状态块**：`[in] dt_ms, vLat_kmh, speed_kmh, driftFlag, phase, surface,
  boostKind; [state] gauge(+0xaac), gaugeCap(+0xaa0), driftCap(+0x6bc);
  [out] gaugeUnits, gaugeRatio, fullFlag`（尾部追加，ABI v2）。
- **移植步骤**：P3-A 确认三分支系数与字段语义 → Ghidra 清理为纯 C → C→WASM →
  Unicorn oracle（对照点：漂移入口、三分支切换、满槽沿、inst-accel/wall 路径）→
  TS 侧用 WASM 输出替换 `fillDriftGauge`（表面采样仍由 TS 提供），`hud.ts` 增
  满槽动画（满闪 + 图标点亮，实测 ≈0.3 s，帧样张见 `data/`）。
- 满槽动画状态若来自原生：`fullFlag` 置位沿 + GaugeContainer/V1GenFlatGaugeCont
  状态机（RTTI 存在但壳化，动画曲线需 P3-A 抓 HUD 对象字段与时序；Web 按实测
  0.3 s 实现，归 HUD/TS）。
- 工作量：取证 1 天 + C→WASM/oracle 2 天 + TS 接线与动画 1 天。
- 风险：三分支系数静态未定，P3-A 未出前 WASM 不能开写；`+0xaa0/+0xaac` 与
  `+0x6bc` 的关系是候选推断。

## 3.4 待用户确认

- 满槽动画严格复刻 0.3 s 还是允许缩短（移动端节奏）。
- N₂O 入账时机：保持 Web 现“漂移结束结算”，还是改为原版“满即入账”
  （视频显示漂移尾段满即入账）。

## 3.5 P3-A 接口

- trace schema 增补 `gauge{t_ms, gauge, gaugeCap, driftCap6bc, aac, aa0,
  vLat_kmh, phase, surface}`；A39040 状态追加 `front_slip/rear_slip(rad)`、
  `drift_intensity`；ABI 字段只允许末尾追加。

---

# 4. 交付与未验证项

- **未验证**：① ChaseCameraman vftable/更新函数地址（壳加密，待 P3-A 动态取证）；
  ② 漂移集气三分支精确系数与字段关系（`inferred`，待 P3-A）；③
  `SkidMarkManager` 的滑移/表面阈值、寿命、上限条数与 D3D 纹理绑定（待 P3-A）；
  ④ 原版垂直 FOV（pitch 换算按 50–60° 区间假设）；⑤ 参考片与 Web 下坡段位置级
  对齐（旧报告已注明仅首弯对齐）；⑥ 本文未重跑 Playwright/构建（未改 `src/`）。
- **冲突/需主 Agent 裁决**：本次调研与 P3-A 实机线共享 dump 与参考视频，未发现
  文件冲突；需要主 Agent 协调的是 P3-A 取证顺序（相机 vftable dump 是镜头线
  WASM 的前置条件）。

# 5. 证据路径

- 参考视频/参考帧：`work/playtests/BV1aXfJBREz6/BV1aXfJBREz6.mp4`、
  `work/playtests/BV1aXfJBREz6/execution/product/ref-frames/`、
  `work/playtests/BV1aXfJBREz6/camera-study/`（遥测与地平线 JSON）。
- 二进制产物：`/tmp/gf3044_dump.bin`、`/tmp/gf3044_strings.txt`、
  `/private/tmp/rea/{A34B40,A387C0,A39040}.asm`、`/private/tmp/rea/out/*.c`。
- 本分支新增证据与脚本：
  `docs/research/gf3044-drift-feel-audit/notes/{01-skid-marks,02-camera,03-gauge}.md`、
  `…/scripts/{skid_assets_and_xrefs.py,camera-probe-v2.mjs,gauge_video_measure.py}`、
  `…/data/`（胎痕 DDS 与样张、镜头量化 JSON、视频测帧样张）。
