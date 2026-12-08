# GF3044 SR 小喷与 N2O 变形推进特效调研与导出规格

> 状态：已完成 `effect.rho`、全量 1,424 辆已导出车辆参数及 `f00..f06` 序列核对，并导出 SR（`cotton6` 系）原始光焰/光晕贴图与 Web 可用 GLB 至 `public/assets/effects/sr/`；本分支不修改 `src/` 运行时代码，供开发部接入。

![GF3044 推进特效视觉对照图](./boost-effects-comparison.png)

## 1. 核心结论

1. **原版明确区分“非变形普通火焰（小喷 / `Port0..1`）”与“N2O 变形喷射光焰（`FirePort0..N`）”两套系统**。
   - 以标准 SR 车 `cotton6`（棉花糖 SR，`DataPack2_00007.rho5 :: kart_/cotton6/param@cn.xml`）为例，参数明确声明：
     ```xml
     UseTransformBooster='true'
     BoosterBlur='true'
     BoosterType='cotton6'
     BoosterType0='default'
     BoosterType1='default'
     Port0='mod1c'
     Port1='mod1d'
     FirePort0='mod1a1'
     FirePort1='mod1a2'
     FirePort2='mod1a3'
     FirePort3='mod2a'
     FirePort4='mod2b'
     ```
   - **挂点与加速类型的对应规则**（在 110+ 辆 SR 车如 `cotton6`、`burst6`、`saber6`、`cotton7` 中完全一致）：
     - **普通小喷 / 漂移小喷 / 非变形加速**：车身**保持 `f00`（不变形）**，此时仅 `Port0`（`mod1c`）、`Port1`（`mod1d`）可见，`FirePort0..4` 隐藏；在 `Port0/Port1` 播放 `BoosterType0/1 = 'default'`，即 `effect.rho/booster/default/booster.1s`（普通 Alpha 混合橙黄火焰）。
     - **N2O 氮气变形加速**：车身播放 `f01`（展开，666 ms）→ `f02`（循环）→ `f03`（收回，666 ms）。`f01` 在 `t=33ms` 隐藏 `Port0/Port1`，在 `t=566ms` 显示 `FirePort0..4`；在 `FirePort0..N` 上播放 `BoosterType = 'cotton6'` 对应的 **两层 Additive 发光叠加资产**：
       1. **喷射光焰锥**：`effect.rho/booster/cotton6/booster.1s`（`6buster000.png` 橙红锯齿等离子光焰；组队 `boosterTeam.1s` 为 `6buster0000.png` 蓝电光焰），其 `alphaController` 精确等待 `633ms` 后于 **`666ms`** 点亮，与 `f01` 展开完成严格同步！
       2. **喷口高光光晕**：`effect.rho/boosterFlare/cotton6/booster.1s`（`ReBillboard` 朝向相机广告牌，`6buster001.png` 白核橙晕；组队 `6buster002.png` 白核蓝晕），`633→833ms` 渐亮并在 `1000→1600ms` 膨胀至 `5.587×`。
2. **当前 Web 版的三处根因差异**：
   - `src/game/kart-view.ts:639` 把 `state.boosting`（任意 `boostKind !== "none"`，包含漂移小喷 `drift` 和起步喷 `start`）直接传给 `kartAnimator.update(...)`，导致 **SR 小喷也触发了 `f01/f02/f03` 变形**。
   - `src/game/exhaust.ts:168` 写死 `const flamePorts = firePorts.length ? firePorts : ports;`，丢弃了 `ports` 的火焰挂载，且对所有 `boostKind` 统一播放同一份 `default-booster.glb`（即普通火焰 `effect.rho/booster/default/booster.1s`），导致 **变形后仍喷普通橙火，而非 SR 锯齿光焰 + 喷口光晕**。
   - `src/game/exhaust.ts:221-227` 对所有 `boostKind`（含漂移小喷）均同时显示 `default-wave.glb` 车身气浪。

---

## 2. 当前 Web 既有特效资产对照审计（SHA-256 / 节点 / 材质）

| 当前 Web 文件 | 字节 / SHA-256 | 对应 GF3044 原始资产 | 节点 / 材质 / 内嵌贴图证据 | 实际归属与可复用性 |
| --- | --- | --- | --- | --- |
| `public/assets/effects/default-booster.glb` | 67,360 B<br>`8a7e76c15618a68f...` | `effect.rho/booster/default/booster.1s`（7,629 B，`bcee700f...`） | 15 节点（`Point01 → f03/f02/f01`, `Object01..03`），6 网格，3 材质均 `alphaMode=BLEND`（非 Additive），内嵌 3 张 PNG 的 SHA-256 与 `booster/default/{3,2,1}.png` **完全一致**（`380e84b9...`、`09072ee8...`、`9624be58...`） | **可直接复用为 C1–PRO 火焰及 SR 小喷（`Port0/Port1`）火焰**；不得继续用作 SR 变形后 N2O 光焰 |
| `public/assets/effects/default-wave.glb` | 52,612 B<br>`ff44053b366f7f3d...` | `effect.rho/boosterWave/effect.1s`（4,746 B，`cd133627...`） | 6 节点（`자기장03` 两侧气翼 + `Cylinder01` 车周气浪），2 材质均 `extras.additive=true`，内嵌 2 张 PNG 与 `boosterWave/부스터휙_x.png`（`4027ac13...`）、`boosterWave/부스터휙01.png`（`892294fe...`）**SHA-256 完全一致** | **可直接复用为 C1–SR 车 N2O 车身气浪**（SR 车 `param.xml` 未覆盖 `BoosterWaveType`，沿用默认 `effect.1s`） |
| `public/assets/effects/exhaust.png` | 2,272 B<br>`8af62902922efcc3...` | `effect.rho/exhaust/exhaust.png` | 64×64 RGBA，**SHA-256 逐位一致** | **直接复用**（常态尾气烟雾） |
| `public/assets/effects/boost-blur-mask.png` | 9,234 B<br>`61dc0af0c66ccdb6...` | `effect.rho/boosterBlur/blurMask.png` | 128×128 RGBA，**SHA-256 逐位一致** | **直接复用**（`BoosterBlur='true'` 屏幕径向模糊） |

---

## 3. 原版资源详细参数：普通火焰 vs SR N2O 光焰 vs 气浪 / 模糊

### 3.1 材质混合模式（Direct3D `D3DBLEND` 字段实测）

解析 `.1s` 节点 `slot[3]`（`AlphaProperty`）与 `slot[10]`（`ZBufProperty`）实得：

| 效果类别 | 源文件（`effect.rho/...`） | `srcBlend` / `dstBlend` | 对应 Three.js 混合 | `ZBuf enabled` | `BackFace cull` | 视觉表现 |
| --- | --- | --- | --- | :---: | :---: | --- |
| 普通火焰 / SR 小喷 | `booster/default/booster.1s` | `5` (`SRCALPHA`) / `6` (`INVSRCALPHA`) | `NormalBlending`（标准透明叠加） | `0`（不写深度） | `1`（双面） | 厚实卡通橙黄火焰（火球 `1.png` + 内焰锥 `2.png` + 4 片外焰 `3.png`） |
| 普通短喷 / 演播 | `booster/default/boosterPlay.1s` | `5` / `6` | `NormalBlending` | `f02:0`, `f01:1` | `1` | 仅保留 `f01 + f02` 两层内焰，1000ms 内带脉冲 Alpha 键（用于短促喷火/展示） |
| 普通组队蓝焰 | `booster/default/boosterTeam.1s` | 外焰 `5/2`；内焰 `5/6` | 外焰 `AdditiveBlending`，内焰 `NormalBlending` | `0` | `1` | 蓝白组队火焰（`팀부스터1..3.png`） |
| **SR N2O 变形光焰** | `booster/cotton6/booster.1s`（与 `boosterPlay.1s` 同 SHA） | **`5` (`SRCALPHA`) / `2` (`ONE`)** | **`AdditiveBlending`（加法发光）** | `0` | `1` | 单层 8 面光焰锥 `mod2L01`（24 顶点 / 8 三角形），`6buster000.png` 锯齿状高亮等离子射流 |
| **SR 组队 N2O 光焰** | `booster/cotton6/boosterTeam.1s`（与 `boosterTurtle.1s` 同 SHA） | **`5` / `2`** | **`AdditiveBlending`** | `0` | `1` | 同 `mod2L01` 几何，贴图换为 `6buster0000.png` 蓝电光焰 |
| **SR N2O 喷口光晕** | `boosterFlare/cotton6/booster.1s` / `boosterTeam.1s` | **`5` / `2`** | **`AdditiveBlending`** | `0` | `1` | **`ReBillboard`（`orientationMode=1`）** 始终面向相机的白核橙/蓝径向光晕（`6buster001/002.png`） |
| 车身气浪（默认/SR） | `boosterWave/effect.1s` | **`5` / `2`** | **`AdditiveBlending`** | `0` | `1` | 车体两侧蓝色气翼 `자기장03` + 车周扫过浅绿/白气浪 `Cylinder01` |
| 车身气浪（HT/9/X/V1） | `boosterWave/boost8.1s` | **`5` / `2`** | **`AdditiveBlending`** | `0` | `1` | 15 个网格（8 气流片 + 冲击环 + 球罩），`cycleMode=2` 3000ms 单次爆发 |
| 9代+ 漂移小喷气浪 | `boosterWave/driftBoost9.1s` | **`5` / `2`** | **`AdditiveBlending`** | `0` | `1` | 6 个网格（`9wave01..05.png`），166～500ms 短爆发（SR 车无此字段） |

### 3.2 UV 动画、生命周期与挂点几何对齐

1. **普通火焰 (`booster/default/booster.1s`)**：
   - `f01`（`1.png`，128×64，2×1）：UV U 在 `0.5 ↔ 1.5` 每 33ms 跳变（`uvScale=[0.5, 1.0]`，周期 133ms），PRS 缩放 `0..166ms` 循环抖动。
   - `f02`（`2.png`，256×64，2×2）与 `f03/Object01..03`（`3.png`，256×128，2×2）：UV 4 格每 33ms 步进（周期 166ms），`f02` 带 166ms 轴向拉伸缩放。
   - 轴向：所有节点经 `+90° X` 旋转后沿挂点局部 **`-Y`** 轴向后喷射，长度约 `0.08 ~ 0.31 m`。
2. **SR N2O 光焰 (`booster/cotton6/booster.1s`)**：
   - 节点层级：`root` → `mod2L01`（`pos=(0, -0.0836, -0.0009)`，`rot=180° Z`，`scale=(0.12, 0.12, 0.12)`）→ 匿名网格节点（`pos=(0, -2.3717, 0)`）。
   - 几何：24 顶点 8 三角形开口圆锥，顶角在 `(0, 4.113, 0)`，底圈半径 `~0.94` 位于 `Y=1.763`；叠加父变换后沿挂点局部 **`-Y`** 轴从 `-0.011 m` 延伸至 `-0.293 m`（与 `default-booster.glb` 轴向、尺寸完全一致）。
   - UV 动画：`uvControllers[0..1]`（153 键，`0..5066ms`，`cycleMode=2`）每 33ms 依次切换 2×2 四格：`(0,0) → (0,0.5) → (0.5,0.5) → (0.5,0) → (0,0)`（单周期 133ms）。
   - 生命周期（`alphaController`，`cycleMode=2`，`0..5000ms`）：`0ms: 0.0` → `633ms: 0.0` → **`666ms: 1.0`** → `4966ms: 1.0` → `5000ms: 0.0`。
3. **SR N2O 喷口光晕 (`boosterFlare/cotton6/booster.1s`)**：
   - 节点层级：`root` → `Plane01`（`ReBillboard orientationMode=1`，位于挂点原点 `(0,0,0)`）→ 4 顶点四边形 `[-0.075..0.075]`（基础直径 `0.15 m`）。
   - 生命周期（`cycleMode=2`，`0..5000ms`）：
     - `alphaController`：`0ms: 0.0` → `633ms: 0.0` → **`833ms: 1.0`** → `4966ms: 1.0` → `5000ms: 0.0`。
     - `PrsTontroller` 缩放：`0ms: 1.0` → `1000ms: 1.0` → **`1600ms: 5.587`**（约 `0.84 m` 光晕）→ `4866ms: 5.587` → `5000ms: 1.0`。
4. **与 `cotton6` 车身 `f00..f03` 的精确时序咬合**（证据见 `public/assets/karts/cotton6/kart_animations.json`）：
   - `f00`（idle / 小喷）：`mod1c, mod1d`（`Port0/1`）可见；`mod1a1..3, mod2a, mod2b`（`FirePort0..4`）与变形翼片 `mod2..mod5` 全部隐藏。
   - `f01`（N2O 变形展开，666ms）：`t=33ms` 隐藏 `Port0/1` 并显露变形外壳；`t=566ms` 显露 `FirePort0..4`；`t=666ms` 展开完成，正好衔接 `cotton6/booster.1s` 在 `666ms` 满额点亮光焰！
   - `f02`（N2O 维持，666ms）：`Port0/1` 隐藏，`FirePort0..4` 常显。
   - `f03`（N2O 回收，666ms）：`t=33ms` 隐藏 `FirePort0..4`；`t=666ms` 隐藏变形外壳并恢复 `Port0/1` 可见。

---

## 4. 全车型世代推进配置普查与资产完备度

扫描仓库内全部 1,424 辆已导出车辆的 `kart_meta.json`（源自 `DataPack2_00000..00021.rho5`），按世代归纳如下：

| 世代 | 代表车型 | `UseTransformBooster` | 小喷挂点 (`Port*`) & `BoosterType0/1` | N2O 变形挂点 (`FirePort*`) & `BoosterType*` | `BoosterWaveType` | `driftBoostEffectType` | Web 资产现状 |
| --- | --- | :---: | --- | --- | --- | --- | --- |
| **C1–PRO**（171 辆） | `cotton1`..`cotton5` | `false`/无 | `port0` / `default` | 无 | 默认 `effect.1s` | 无 | **已完备**（`default-booster.glb` + `default-wave.glb`） |
| **SR**（110+ 辆） | `cotton6`, `burst6`, `saber6`, `solid6`, `marathon6` | **`true`** | `Port0/1` → `default` | `FirePort0..N` → `cotton6`（+ `boosterFlare/cotton6`） | 默认 `effect.1s` | 无 | **本次已补齐**（见第 5 节 `public/assets/effects/sr/`） |
| **Z7**（~60 辆） | `zero5` 系 / 部分 `grade=7` | `true` | `Port0/1` → `default` | `FirePort*` → `zero5` / `cotton6` | `effect_zero` | 无 | **缺失**（原始文件在 `effect.rho/booster/zero5/`、`boosterFlare/zero5/`、`boosterWave/effect_zero.1s`，需开发后续批导） |
| **HT / New / 9 / X / V1 / 迅**（500+ 辆） | `cotton19`, `cottonV1`, `GstormXUN` | `true` | `Port0/1` → `8soon`/`9soon`/`10soon1`/`11soon`/`12soon`（韩文 `순간부스터` 即瞬喷/小喷） | `FirePort*` → `8main`/`85main`/`9main`/`10main1`/`11main1`/`12main1` + `*sub` | `boost8` | `driftBoost9`（9代+） | **缺失**（原始文件均在 `effect.rho/booster/*` 与 `effect.rho/boosterWave/{boost8,driftBoost9}.1s`，需开发按车型参数批导） |

> 注：经排查，`kart_/cotton6/flameRound.png`、`flameSkull.png`、`stripeWing.png` 是车身贴花/涂装纹理，不是喷射火焰特效。

---

## 5. 本次新增导出资产（SR `cotton6` 系，可直接用于 Web）

机器可读清单见 [`public/assets/effects/sr/manifest.json`](../../public/assets/effects/sr/manifest.json)。

### 5.1 原始未修改贴图（Bit-Exact from `effect.rho`）

| Web 路径 | 原始 `effect.rho` 路径 | 尺寸 / 通道 | 字节数 | SHA-256 | 用途 |
| --- | --- | --- | ---: | --- | --- |
| `public/assets/effects/sr/6buster000.png` | `booster/cotton6/6buster000.png` | `256×128` RGBA | 44,213 | `2e4c8639203d1bb309885a91a5267ab6448494e9874c891d8e7f1d96486dba10` | SR 个人 N2O 锯齿光焰 2×2 图集 |
| `public/assets/effects/sr/6buster0000.png` | `booster/cotton6/6buster0000.png` | `256×128` RGBA | 44,562 | `73edd5d51047b805a2f1f514b953f56d4dc3cac1fb25388c002bc2eac707d93f` | SR 组队 N2O 蓝电光焰 2×2 图集 |
| `public/assets/effects/sr/6buster001.png` | `boosterFlare/cotton6/6buster001.png` | `64×64` RGBA | 6,572 | `54a3e28f1834fea650e2839a5bc5355d5fc71d48ce134baa9d8f7b73336f2efe` | SR 个人 N2O 喷口白核橙光晕 |
| `public/assets/effects/sr/6buster002.png` | `boosterFlare/cotton6/6buster002.png` | `64×64` RGBA | 3,681 | `500224021fbdad07a3194de1a317a1da2ef98781d0a84ef08511f2e0129ae593` | SR 组队 N2O 喷口白核蓝光晕 |
| `public/assets/effects/sr/blurMask2.png` | `boosterBlur/blurMask2.png` | `128×128` RGBA | 8,489 | `8688604db0a2ce9470af310e2a97e966dbf6fd3044cbbb3e00906e7f0b1f6660` | 备用径向加速模糊遮罩 |

### 5.2 已转换 Web 可用 GLB 模型（沿用 `exhaust.ts` 扩展约定）

已通过 glTF 2.0 头部与 `bufferView` 边界校验，均使用 `KHR_materials_unlit`、`doubleSided: true`、`alphaMode: "BLEND"` 及 `material.extras`（`additive: true`、`uvFrames`、`uvPeriodMs`、`uvScale`、`opacityFrames`、`cycleMode: 2`）：

| Web GLB 路径 | 源 `.1s`（SHA-256 前 16 位） | 内嵌贴图 | 字节数 | GLB SHA-256（前 16 位） | 备注 |
| --- | --- | --- | ---: | --- | --- |
| `public/assets/effects/sr/sr-cotton6-booster.glb` | `booster/cotton6/booster.1s` (`465d77634067e15c`) | `6buster000.png` | 46,912 | `9f7e3cafdfdcfcdb` | 挂在 `FirePort0..N`，与 `exhaust.ts` `BoosterEffect` 契约兼容 |
| `public/assets/effects/sr/sr-cotton6-booster-team.glb` | `booster/cotton6/boosterTeam.1s` (`c0890ab4059c69ad`) | `6buster0000.png` | 47,268 | `5120714c7da8d001` | 组队蓝电版 |
| `public/assets/effects/sr/sr-cotton6-flare.glb` | `boosterFlare/cotton6/booster.1s` (`f8eb50d534b82992`) | `6buster001.png` | 9,100 | `db5a6ce02fa8be81` | 含 `flare` 缩放轨道（1→5.587×），`node.extras.billboard=true` |
| `public/assets/effects/sr/sr-cotton6-flare-team.glb` | `boosterFlare/cotton6/boosterTeam.1s` (`ac9a605302c58ee2`) | `6buster002.png` | 6,216 | `95b2805a89b82e53` | 组队蓝晕版，`node.extras.billboard=true` |

---

## 6. 给开发部与测试部的接入与验收建议

### 6.1 开发部接入要点

1. **变形条件拆分**（`src/game/kart-view.ts:639,658` & `src/game/kart-animator.ts`）：
   - 仅当 `state.boostKind === "nitro"`（后续如有组队氮气一并归入 N2O 类）时向 `kartAnimator.update(true, ...)` 触发变形；
   - `state.boostKind === "drift"`（漂移小喷）与 `"start"`（起步喷）**不触发变形**，保持 `f00` 姿态。
2. **喷口与效果双轨分离**（`src/game/exhaust.ts`）：
   - **轨道 A（普通/小喷火焰）**：挂载在 `rig.ports`（`Port0`, `Port1`），使用 `default-booster.glb`（`NormalBlending`）。在 `boostKind === "drift"` / `"start"`，以及无变形车（`!meta.transform.enabled`）的 `"nitro"` 时点亮。
   - **轨道 B（SR N2O 变形光焰 + 光晕）**：挂载在 `rig.firePorts`（`FirePort0..N`），当 `meta.parameters.BoosterType === "cotton6"` 且 `boostKind === "nitro"` 时点亮：
     - 播放 `sr-cotton6-booster.glb`（`AdditiveBlending`，按 `opacityFrames` 使用 `LoopOnce` + `clampWhenFinished = true`，或同步 `boostElapsed` 在 `666ms` 点亮并在 N2O 结束时熄灭）；
     - 同步在各 `FirePort` 原点渲染 `sr-cotton6-flare.glb`（或用 Three.js `Sprite` + `6buster001.png` + `AdditiveBlending` 复现 `ReBillboard` 面向相机特性及 `opacityFrames` / `1.0 → 5.587` 缩放曲线）。
   - **气浪与径向模糊**：`default-wave.glb` 与 `boostBlur` 仅在 N2O（或起步加速，视手感配置）启用，漂移小喷不触发全车气浪（9代+ 才引入独立短气浪 `driftBoost9.1s`）。
3. **未导出的高世代扩展**：当需要还原 Z7（`zero5` + `effect_zero.1s`）或 HT/9/X/V1/迅（`*soon` + `*main/*sub` + `boost8.1s` + `driftBoost9.1s`）时，建议开发部把 `effect.rho` 转换脚本纳入 `scripts/gf3044/`，按 `kart_meta.json` 的 `parameters.BoosterType*` 与 `BoosterWaveType` 按需批量导出。

### 6.2 测试部验收条件（以 `cotton6` 棉花糖 SR 为基准车）

- **漂移小喷测试**：驾驶 `cotton6` 完成漂移并触发小喷时，车体**完全不变形**（保持 `f00`），仅从 `mod1c/mod1d`（`Port0/Port1`）喷出 `default-booster.glb` 橙黄普通火焰，不出现变形翼片与 `FirePort` 光焰。
- **N2O 加速测试**：按 `Ctrl`/`Space` 释放 N2O 时，车体按 `f01`（666ms）展开露出 5 个 `FirePort`，随后从 5 个 `FirePort` 喷出 **Additive 发光叠加的锯齿状橙红等离子光焰** + **随时间膨胀的喷口白核光晕**，并伴随 `default-wave.glb` 车身气浪与径向模糊；N2O 结束后按 `f03`（666ms）平滑收回并熄灭光焰。
- **兼容性回归**：`cotton1`（无变形车，仅 `port0`）的小喷与 N2O 仍正常使用 `default-booster.glb`，无控制台报错或贴图丢失。
