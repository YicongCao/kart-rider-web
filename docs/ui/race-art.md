# GF3044 竞速提示艺术字资产调研与导出规格

> 状态：原始位图资产与精确切片已从 GF3044 客户端导出至 `public/assets/ui/race/callouts/`；本分支不修改 `src/` 运行时代码，供开发部按本文规格接入。

![GF3044 竞速提示艺术字对照图](./race-art-comparison.png)

## 1. 核心结论

1. **GF3044 的竞速提示文字是预渲染 RGBA 位图图集，不是客户端字体实时渲染**。
   - **最后一圈 / 第二～五圈 / 新纪录 / 完成 / 比赛结束 / 未完成 / 胜利 / 平局 / 金旗战** 全部存放在 `stage_speedIndiGame.rho` 的三张 512×512 RGBA 图集中：`2d_1S_통합@cn.png`、`2d_1S_통합2@cn.png`、`2d_1S_통합3@cn.png`。
   - **起跑 3/2/1/开始 倒计时** 属于**同一套 `action2d@cn.bml` 系统**，贴图为 `stage_speedIndiGame.rho/s_03@cn.png`（250×392 纵向 4 帧，每帧 250×98）。当前 Web 的 `public/assets/ui/countdown/{3,2,1,start}.png` 已与该图集 4 帧像素逐一完全一致（`pixel_identical=True`）。
   - **冲线后 10 秒 / 20 秒结束倒计时** 同属 `action2d@cn.bml`，贴图为 `digit_count@zz.png`（480×252，120×84×10 帧）与 `digit_count2@zz.png`（480×420，120×84×20 帧）。
   - **逆行提示（`wrongway`）** 在 `stage_speedIndiGame.rho/action.bml` 中声明为 `<action name="wrongway" layer="2"/>`，实际引用 3D 动作场景 `stage_common.rho/action/wrongway.1s` 及其 128×128 RGBA 禁行标志贴图 `stage_common.rho/action/restricted area.png`（不是纯中文文字）。
2. **为什么当前 Web 画面与原作差异巨大**：
   - `src/ui/hud.ts` 与 `src/ui/race-hud.css` 用 CSS 文本渲染 `最后一圈`（棕橙渐变 + 厚描边 + 深蓝斜切横幅底板）和 `比赛完成`（青绿渐变 + 厚描边 + 深蓝斜切横幅底板）。
   - 原版 **没有任何暗色斜切背景条**；`最后一圈` 与 `第二～五圈` 是 **半透明纯白斜体细灰边（最大 Alpha = 179/255 ≈ 70%）**，刻意放高在屏幕上方（`adjust="0 -230"`），避免遮挡前方赛道视野；而原版完赛提示是金黄外发光两字 **“完成”**（`finish@zz` / `clear@zz`）或纯白四字 **“比赛结束”**（`raceover@zz`），**客户端图集中不存在“比赛完成”四字图元**。

---

## 2. 导出资产清单与原始来源映射

全部元数据机器可读清单见 [`public/assets/ui/race/callouts/manifest.json`](../../public/assets/ui/race/callouts/manifest.json)。为避免 macOS APFS 对韩文文件名做 NFD 规范化导致跨平台 URL 失效，Web 导出文件使用 ASCII 文件名，原始字节与 SHA-256 逐位保留，原始 UTF-16LE RHO 条目路径完整记录在下表与 `manifest.json`。

### 2.1 原始未修改图集（Bit-Exact）

| Web 导出路径 | 来源 RHO | 原始条目路径 | 尺寸 / 通道 | 字节数 | SHA-256 | 用途 |
| --- | --- | --- | --- | ---: | --- | --- |
| `public/assets/ui/race/callouts/action2d_atlas1_cn.png` | `stage_speedIndiGame.rho` | `2d_1S_통합@cn.png` | `512×512` RGBA | 121,455 | `2abf09c50b35dda9d56511caaa7ac8394d5c0b8cdb3f23d5d2f1b04d33b3cf69` | 完赛/结算提示图集（比赛结束、未完成、平局、完成、胜利） |
| `public/assets/ui/race/callouts/action2d_atlas2_cn.png` | `stage_speedIndiGame.rho` | `2d_1S_통합2@cn.png` | `512×512` RGBA | 87,633 | `af67c78c5ff58486a4e72a0fecdd28631b38d2a7f04a07c51433ad435a8ccdc6` | 圈数/纪录提示图集（新纪录、最后一圈、第二/三/四圈） |
| `public/assets/ui/race/callouts/action2d_atlas3_cn.png` | `stage_speedIndiGame.rho` | `2d_1S_통합3@cn.png` | `512×512` RGBA | 106,145 | `54bbc650a45b9744203fdf845a666ced54785a4b91710b0bdf50a487974730bd` | 扩展圈数与夺旗胜利图集（第五圈、金旗战、胜利、开始） |
| `public/assets/ui/race/callouts/action2d_countdown_cn.png` | `stage_speedIndiGame.rho` | `s_03@cn.png` | `250×392` RGBA | 27,653 | `6ac8e4c8df9982fc58da8cafde2f98e1f06296500e921abda92df79e79b32797` | 起跑倒计时 4 帧图条（3/2/1/开始，每帧 250×98） |
| `public/assets/ui/race/callouts/action2d_finish_count10.png` | `stage_speedIndiGame.rho` | `digit_count@zz.png` | `480×252` RGBA | 35,015 | `0846417c60aefdb49210b4de6e585a034efca0f4d2e892aa665e3407a2635fc1` | 10 秒冲线倒计时数字（10..1，每帧 120×84） |
| `public/assets/ui/race/callouts/action2d_finish_count20.png` | `stage_speedIndiGame.rho` | `digit_count2@zz.png` | `480×420` RGBA | 69,037 | `45cfde4db4d9ee1b0f1e7de1c0e025d83712e9692bc8ff04914fa0fbf562f40d` | 20 秒冲线倒计时数字（20..1，每帧 120×84） |
| `public/assets/ui/race/callouts/wrongway_restricted_area.png` | `stage_common.rho` | `action/restricted area.png` | `128×128` RGBA | 4,512 | `115e81ea9e085f9dfcd5bbb9e641a711959dd4d1099a85c92ceff1da766c00eb` | 逆行禁行牌贴图（被 `action/wrongway.1s` 引用） |

### 2.2 按 `action2d@cn.bml` 精确 `uvRect` 无损切片（零重绘 / 零缩放）

以下单图直接按 `stage_speedIndiGame.rho/action2d@cn.bml` 的像素矩形裁剪保存为无损 RGBA PNG，开发部可直接作为 `<img>` 使用，或改用 2.1 的原图集按 `uvRect` 裁切：

| 切片文件 (`public/assets/ui/race/callouts/slices/`) | BML `ControlWindow` | 中文内容 | 源图集 | `uvRect` (`x0 y0 x1 y1`) | 尺寸 (`windowSize`) | 有效像素 Alpha 边界 (`alphaBbox`) | 峰值 RGBA / 透明度特征 | 字节数 | SHA-256（前 16 位） |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | --- |
| `finallap.png` | `finallap@zz` | 最后一圈 | `2d_1S_통합2@cn.png` | `0 109 363 204` | `363×95` | `[54, 13, 309, 81]` | max `[255,255,255,179]`（内置 ~70% 半透） | 8,077 | `58b1af7e7bc91dc2` |
| `finish.png` | `finish@zz` / `clear@zz` | 完成 | `2d_1S_통합@cn.png` | `0 322 210 432` | `210×110` | `[0, 0, 210, 110]` | max `[255,248,152,255]`（金黄 + 外发光） | 22,068 | `5028d03ae0606d6a` |
| `raceover.png` | `raceover@zz` | 比赛结束 | `2d_1S_통합@cn.png` | `0 0 374 106` | `374×106` | `[0, 0, 374, 106]` | max `[254,254,254,255]`（纯白斜体灰描边） | 26,020 | `1c524bdc91150222` |
| `retire.png` | `retire@zz` | 未完成 | `2d_1S_통합@cn.png` | `0 106 292 216` | `292×110` | `[0, 0, 292, 110]` | 纯白斜体灰描边，不透明 | 19,925 | `931d030508edb48e` |
| `winner.png` | `winner@zz` | 胜利 | `2d_1S_통합@cn.png` | `210 322 420 432` | `210×110` | `[0, 1, 210, 110]` | 金黄外发光，不透明 | 18,961 | `1f67032a8f83d9f7` |
| `newrecord.png` | `newRecord@zz` | 新纪录 | `2d_1S_통합2@cn.png` | `0 0 297 109` | `297×109` | `[0, 0, 297, 109]` | max `[255,248,163,255]`（金黄外发光） | 32,184 | `691ae798705d8d8f` |
| `lap2.png` | `2lap@zz` | 第二圈 | `2d_1S_통합2@cn.png` | `0 204 286 300` | `286×96` | `[43, 13, 243, 80]` | max `[255,255,255,179]`（~70% 半透） | 6,764 | `df14384654e3fb19` |
| `lap3.png` | `3lap@zz` | 第三圈 | `2d_1S_통합2@cn.png` | `0 300 286 396` | `286×96` | `[43, 13, 243, 80]` | max `[255,255,255,179]`（~70% 半透） | 7,029 | `cdbd59887b2198a0` |
| `lap4.png` | `4lap@zz` | 第四圈 | `2d_1S_통합2@cn.png` | `0 396 286 492` | `286×96` | `[43, 13, 243, 80]` | max `[255,255,255,179]`（~70% 半透） | 8,120 | `a5185fa1e4d9cf36` |
| `lap5.png` | `5lap@zz` | 第五圈 | `2d_1S_통합3@cn.png` | `0 0 286 96` | `286×96` | `[43, 13, 243, 80]` | max `[255,255,255,179]`（~70% 半透） | 10,302 | `921672c3c0bcfa4a` |
| `flag_draw.png` | `flag_draw@zz` | 平局 | `2d_1S_통합@cn.png` | `0 216 193 322` | `193×106` | `[0, 0, 193, 106]` | 纯白斜体灰描边 | 10,604 | `814d87af9c67fa50` |
| `goldenflag_start.png` | `goldenflag_start@zz` | 金旗战 | `2d_1S_통합3@cn.png` | `0 96 298 206` | `298×110` | `[0, 0, 298, 110]` | 金黄外发光 | 32,862 | `ddc0bbddf0d657d9` |
| `victory.png` | `victory@zz` | 胜利（金旗战） | `2d_1S_통합3@cn.png` | `298 96 508 206` | `210×110` | `[0, 1, 210, 110]` | 与 `winner.png` 像素一致 | 18,961 | `1f67032a8f83d9f7` |

> 说明：`2d_1S_통합@cn.png` 中 `(193,216,403,326)` 区域还画有另一枚几乎相同的“完成”（沿用韩版 `action2d@zz.bml` 中 `finish@zz` 的占位格），但国服 `action2d@cn.bml` 明确将 `finish@zz` 和 `clear@zz` 同时指向 `(0, 322, 210, 432)`。

---

## 3. 原版 BML 布局坐标、动画时序与混合模式证据

### 3.1 `stage_speedIndiGame.rho/action2d@cn.bml`（16,996 B，SHA-256 `28a2752f731123577dd4b08be9cfce9495d8e03fbd2ffd88ebc78ea68c65c61e`）

所有竞速提示均挂在 `windowRect="fullscreen"` 的根容器下，以客户端 800×600 / 1024×768 HUD 逻辑坐标系居中定位（`align="center"`，`adjust="dx dy"` 向上为负），渲染属性统一为 `textureOp="modulate" color="255 255 255 255" alphaBlend="true"`：

| `ControlWindow` | `windowSize` | `align` / `adjust` | `fadeInLength` | `showLength` | `fadeOutLength` | `panelAnimPack` | 总时长（含淡出） |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: |
| `start@zz` | `250×98` | `center`, `0 -80` | 100 ms | 3900 ms | 300 ms | `start`（`autoScrollTick=1000`） | 4300 ms |
| `finallap@zz` | `363×95` | `center`, `0 -230` | 100 ms | 700 ms | 300 ms | `pop` | 1100 ms |
| `2lap@zz`..`5lap@zz` | `286×96` | `center`, `0 -230` | 100 ms | 700 ms | 300 ms | `pop` | 1100 ms |
| `finish@zz` | `210×110` | `center`, `0 -80` | 100 ms | 700 ms | 300 ms | `pop` | 1100 ms |
| `clear@zz` | `210×110` | `center`, `0 -80` | 100 ms | 2700 ms | 350 ms | `pop` | 3150 ms |
| `raceover@zz` | `374×106` | `center`, `0 -80` | 100 ms | 2700 ms | 350 ms | `pop` | 3150 ms |
| `retire@zz` | `292×110` | `center`, `0 -80` | 100 ms | 2700 ms | 350 ms | `pop` | 3150 ms |
| `winner@zz` | `210×110` | `center`, `0 -80` | 100 ms | 700 ms | 1000 ms | `pop` | 1800 ms |
| `newRecord@zz` | `297×109` | `center`, `0 -140` | 100 ms | 2700 ms | 12000 ms | `pop` | 14800 ms |
| `finish카운트` | `120×84` | `center`, `0 -80` | 100 ms | 9900 ms | 300 ms | `count`（`autoScrollTick=1000`） | 10300 ms |

### 3.2 `gui_winmation.rho` 缩放动画包

| 动画包 | 原始文件（字节 / SHA-256） | 关键帧（`ScaleTon`） |
| --- | --- | --- |
| `pop` | `gui_winmation.rho/pop.bml`（320 B / `bcf9f70df8ac497c...`） | `tick=0 → scale(0,0,0)`；`tick=100ms → scale(1,1,1)`（线性弹出至 1.0，无夸张回弹） |
| `start` | `gui_winmation.rho/start.bml`（1,366 B / `a5f9f451be700d1a...`） | 每 1000ms 重复一次：`0→100ms` 从 `0` 缩放到 `1.0`，保持至 `1000ms`，`1001ms` 归零切下一帧，共 4 帧（3/2/1/开始） |
| `count` / `count2` | `gui_winmation.rho/count.bml`（3,276 B）、`count2.bml`（6,516 B） | 同 `start.bml` 节拍，分别持续 10 秒 / 20 秒 |

### 3.3 `stage_common.rho/action/wrongway.1s`（1,525 B，SHA-256 `8b748f09ff4158e3...`）

- 网格：`Plane03`（128×128 四边形，`[-64..64]`），贴图 `"restricted area"`（即 `action/restricted area.png`，红白禁行标志），`AlphaProperty(blendEnable=1, srcBlend=5 SRCALPHA, dstBlend=6 INVSRCALPHA)`。
- 闪烁动画：`alphaController` 周期 `1000 ms`（`cycleMode=0` 循环）：`0ms → 1.0`，`433ms → 1.0`，`1000ms → 0.0`。

### 3.4 字体配置核验（`gui_font.rho/font@cn.bml`）

`gui_font.rho/font@cn.bml` 仅定义常规界面字体：`nsimsun_9` 点阵字体，以及 `SourceHanSansCN-Medium.otf`（16px）和 `SourceHanSansCN-Bold.otf`（14/16/20/24px，带 `stroke="1"` 变体）。**不存在用于竞速大字提示的字体样式定义**，印证大字提示完全来自位图图集。

---

## 4. 已检索包与排除证据

除主源包 `stage_speedIndiGame.rho`（129 项）、`stage_common.rho`（1,509 项）、`gui_winmation.rho`（24 项）外，本次还全量扫描了以下包并确认无更替版本的竞速提示艺术字：

- `stage_speedTeamGame.rho`（16 项）：仅含组队集气条（`n2o_team*`、`teamBoostGauge*.bml`），复用 `stage_speedIndiGame.rho` 的 `action2d@cn.bml`。
- `stage_timeAttack.rho`（63 项）：含计时赛结果页背景/数字/评级（`resultGrade_1..5.png`、`newrecord_01@zz.png`、`lapinfo_*@cn.png`），不含跑圈/冲线浮动提示图集。
- `stage_gameFinalIndi.rho`（764 项）/ `stage_gameFinalTeam.rho`（33 项）：领奖台与结算榜单资源，不含赛道中艺术字。
- `stuff.rho`（18,551 项）：主要为气球/头饰/道具模型贴图，无 `2d_1S_`、`action2d`、`finallap`、`raceover` 条目。
- `zeta_cn_ppl.rho`（710 项）/ `zeta_cn_stage.rho`（588 项）：主要为国服活动按钮与频道入口图，无竞速 HUD 艺术字。
- `gui_tachometer.rho`（348 项）/ `gui_windowTemplate.rho`（522 项）/ `gui_font.rho`（40 项）/ `effect.rho`（2,498 项）：分别负责码表、弹窗模板（`raceOverMeister@cn.bml` 为结算框）、字体与 3D 粒子/推进特效，均无竞速艺术字。
- 全部 64 个 `DataPack1..4_*.rho5`（22,745 项）：零匹配 `action2d` / `2d_1S_` / `finallap` / `s_03`。

---

## 5. 给开发部与测试部的接入与验收建议

### 5.1 开发部接入要点（对应 `src/ui/hud.ts` & `src/ui/race-hud.css`）

1. **移除 `.race-callout` 的 CSS 伪艺术字与深色斜切背景条**（`race-hud.css:276-337`），改为直接渲染原版切片 `<img>`（保留 `.sr-only` 供无障碍朗读）：
   - 最后一圈：`showFinalLap()` → `/assets/ui/race/callouts/slices/finallap.png`（`363×95`）
   - 计时赛完赛：`showFinish()` → `/assets/ui/race/callouts/slices/finish.png`（`210×110`，对应原版 `clear@zz` / `finish@zz` 的“完成”），或多人/结束阶段使用 `raceover.png`（`374×106`，“比赛结束”）；若打破纪录可叠加或衔接 `newrecord.png`（`297×109`，`adjust="0 -140"`）。
   - 多圈赛中间圈（如 3 圈赛进入第 2 圈）：可选接 `lap2.png`～`lap5.png`（`286×96`）。
   - 逆行提示：可用 `/assets/ui/race/callouts/wrongway_restricted_area.png`（`128×128`）按 1000ms 周期（`0..433ms` 不透明 → `1000ms` 淡出至 0）闪烁，替代当前黄色斜体文字“逆行”。
2. **保留原版视觉层级与坐标比例**（基准 800×600 或 1024×768 逻辑高度，按 `--hud-scale` 缩放）：
   - **圈数类**（`finallap` / `2lap..5lap`）：`adjust="0 -230"`（偏画面中上部，约 `top: 15%..22%`），切勿额外降低 `opacity`，因为 PNG 已烘焙 `alpha=179`（~70% 透视感）。
   - **完赛 / 倒计时类**（`finish` / `clear` / `raceover` / `start`）：`adjust="0 -80"`（偏画面中央略上，约 `top: 30%..36%`）。
3. **保留原版 `pop.bml` 动效时序**：
   - 入场：`0 → 100ms` 同步 `opacity: 0 → 1` 与 `scale: 0 → 1`（`pop.bml` + `fadeInLength="100"`）。
   - 停留：`finallap` 保持 `700ms`（总计约 `1100ms`）；计时赛完赛 `clear@zz` 保持 `2700ms`（总计 `3150ms`），直至结果弹窗弹出。
   - 退场：`fadeOutLength` 内线性淡出（`300ms` / `350ms`）。

### 5.2 测试部验收条件

- 在 1280×720 桌面端与 390×844 竖屏移动端分别触发“最后一圈”和“完成”：
  - 画面显示真实位图资源，无 CSS 渐变描边文字、无深蓝斜切背板；
  - “最后一圈”位于赛道远景上方且半透明可读，不遮挡车体及前方弯道；
  - “完成”为金黄外发光两字，与起跑 `3/2/1/开始` 的风格和清晰度一致，无裁剪、无拉伸变形。
