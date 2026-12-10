# GF3044 / 韩服早期 HUD 全量对照审计

- 日期：2026-12-10
- 分支：`docs/gf3044-hud-diff-audit`
- worktree：`.worktrees/gf3044-hud-diff-audit`
- 基线：`origin/main = 0ebfe63c`（任务下发时为 `5aea1c11`；本审计已 rebase 到当前 main）
- 范围：只读审计。未改产品代码、未改 5173 dev server、未停止或占用现有服务。
- 并行分支说明：`6b7cc3ae` 负责早期 HUD 接入、`5a5dad6b` 负责艺术字；本报告以 main `0ebfe63c` 的现状评级，不代替其实现验收。

> **状态注记（2026-12-10，集成分支）**：本文件是**针对旧 main `0ebfe63c`** 的差异审计，其中 P0-1（早期参照 HUD）与 P0-2（起跑 0/2、000、无赛道卡）已由 `feat/reference-early-race-hud` + `feat/gf3044-hud-era-art` 的集成处置，不能当作当前分支现状。保留本文件作为差异证据；当前实现、复验与时长口径见 [参考图早期 HUD 调查](gf3044-reference-early-race-hud.md) 的集成章节。

## 0. 结论摘要

当前 Web 的 `early` **不是玩家两张参照图里的韩服早期拟物 HUD**，而是 GF3044 国服 classic；`late` 是 GF3229/P3415/P3563 后期扁平族。这个时代口径必须先分清，否则会把“GF3044 的阴性结论”误当成“所有客户端都没有”。

| 版本线 | 证据 | Web 对应 | 结论 |
| --- | --- | --- | --- |
| A. 玩家参照：韩服 L3 早期拟物 HUD | `work/playtests/BV1aXfJBREz6/execution/product/ref-frames/ref_11.5s.png`、`ref_67.0s.png`，均为 960×720 游戏区裁片 | `early` 的目标外观，但 main 尚未实现 | 头像、金色/白色名次、英文 LAPS/TIME/BEST、银蓝红指针表、粉色 FINAL LAP 均未落地 |
| B. GF3044 国服 classic | `work/gf3044-ui/original/16-live-racing.png`、`33-native-finish-sequence.jpg` | 当前 `early` | 结构、字体和数字表大体一致；但 GF3044 本身也没有玩家参照里的 HUD 头像 |
| C. GF3229 / P3415 / P3563 后期扁平 | GF3229 `stage_00000.rho5`；P3563 60 秒实录；`work/playtests/hud-audit/2026-12-10-p3563-hud-audit/` | 当前 `late` | 资产族一致；但 `late` 未覆盖 P3563 实录中的“迅”仪表/迅槽位，起跑时机也不同 |

### P0（下一批必须先解决）

1. **早期 HUD 没有按玩家参照实现**：main 的 `early` 仍是 GF3044 classic，左上不是“名次 + 头像条”，右上不是英文 LAPS/TIME/BEST，右下不是银蓝红指针表，FINAL LAP 也不是粉色英文。工作量：3–5 人日（不含头像素材定位）。
2. **起跑状态错误**：玩家参照在倒计时“2”时已是 `0/2`、指针表 `000`、空 N₂O；Web 在 `Hud.show()` 就写死 `1/2`，并用赛道预览卡盖住仪表。`src/ui/hud.ts:441-442`、`src/ui/hud.ts:466-470`、`src/ui/race-hud.css:390`。工作量：0.5–1 人日。
3. **手机竖屏没有验收门槛**：390×844 时比赛仍在运行、计时继续、触控可用，没有“请横屏游玩”提示、没有输入拦截、没有暂停；转回 844×390 能恢复同一局。工作量：0.5 人日。

### P1（影响观感或语义）

1. FINAL LAP 艺术字、持续时间和位置不对；且被 2200 ms 的“最佳单圈/第 N 圈”通知遮挡。玩家参照为粉色英文，约 66.75–67.75 s；GF3044 BML 为 700 ms，Web 为 1100 ms。工作量：0.5–1 人日（艺术字由 `5a5dad6b` 并行处理）。
2. START 展示时间：GF3044/GF3229 `action2d` 的 `start@zz` 明确 `showLength 3900`、`fadeIn 100`、`fadeOut 300`；Web 只有 1250 ms 动画、1.3 s 后强制隐藏。工作量：0.25 人日。
3. 普通圈提示：原版 `2lap/3lap/4lap/5lap` 均为 700 ms 面板；Web 用 2200 ms 文本通知，且会与 FINAL LAP 重叠。工作量：0.5 人日。
4. “迅”（Xun）仪表缺失：`KART_INSTRUMENT_SKINS` 没有 `xun`，`hud.ts:395-404` 会回退到 GF3044 classic；P3563 实录看到的就是“迅”仪表和迅槽位。工作量：2–4 人日（取决于原包 BML/贴图是否完整）。
5. 车手名写死“车手”、名次写死 `1st/1`：`src/ui/hud.ts:216-220`；GF3044 原生显示真实玩家名（如实录的 `Yeny`），P3563 显示 `2nd/2`。当前单人计时赛不暴露，但接口层没有排名/名字数据。工作量：0.5–1 人日。
6. 早期 N₂O 右侧灰色 N₂O 牌和双图标装饰未实现；Web 只有 GF3044 的底部长条 `n2o_solo*`。工作量：0.5 人日。

### P2（精修）

- 小地图：Web 是 SVG 道路 + 红色箭头 + 统计条（自绘投影）；玩家参照是近乎透明的框 + 黄色箭头，GF3044 原生是透明底 + 红箭头。箭头颜色/透明度/地图道路表现需按时代切换。
- 赛道预览卡：Web 只有赛道名、图片、难度；GF3044 原生还有模式、BGM、纪录等信息。玩家参照在倒计时阶段没有这张卡。
- 撞击：classic 只用 CSS 环闪，没有使用原包 `tacho_TF1/TF2.png`；V1 已使用 `tacho_v1_crushBG_1.png`。
- 完美起步：Web 是 1300 ms 文本“完美起步”（`src/game/game.ts:736`）；原包有 `PERPECT.png`/`퍼펙트@cn.1s` 艺术资源。
- 重置闪烁：Web 的 400/460 ms 冷白闪是自绘；`stage/speedIndiGame/action.bml` 只列出 wrongway，未找到原版 reset 视觉动作；`reset.flac` 音频与原文一致。
- 暂停/完赛/回房：暂停窗使用原版 frame/caption，结构接近；完赛统计是 Web 自排版，自动回房 8.15 s，原版 `finish카운트` 为 9.9 s。
- 后期 START：P3563 实录为白色中文“开始”；Web `late` 仍用共享的 `public/assets/ui/countdown/start.png`（169×77，提交 `3c6c81a5` 标注为 GF `stage_00000.rho5` 切片），与 P3563 实录取样不一致；该 PNG 本身没有版本 manifest，不能仅凭文件名断言属于 GF3229。
- 加载/重试：Web 是自绘加载面板；原版只有 0.90 s/1.05 s 的转场采样，没有独立加载画面可做像素对照。
- 缩放：`--native-unit` 以 1024×768 为基准；P3563 是 1602×927，尚未做逐元素比例校准。

### 已经一致或基本一致

- GF3044 classic 的数字表、速度数字、19 格灯位、V1 仪表、HT/9/dual(X) 专用仪表，均使用原包贴图；截图 `skins-1024/20-classic.png`、`20-v1.png`、`20-nine.png`、`20-dual-x.png` 可对照。
- N₂O 底条 `n2o_solo*.png`（198×26）与 GF3044 `boostGauge.bml` 的资源族一致；填气/满槽结构存在。
- 小地图 180×180 的三种锚点、M 键循环、地图按钮禁用/启用，已有 Playwright 覆盖并通过。
- 暂停窗的原版 frame/caption、完赛自动回房、加载失败重试的状态机，结构存在。
- 逆行图 `wrongway.png` 与 `restricted area.png` 逐字节一致（128×128，SHA-256 `115e81ea…`）；`wrongway.flac`、`reset.flac` 与 `work/sound-probe/etc` 一致。
- GF3044 的 12 px 位图小字、数字图集、计时标签图集，Web 当前 classic 基本按原样使用；字体文件 `ui-bitmap-12.woff2`（35,556 B）和粗体（31,508 B）已接入。

## 1. 证据、旧结论作废与版本口径

### 1.1 玩家两张图就是 BV 源帧

- `ref_11.5s.png`：SHA-256 `b60a8f2d8c6cec46a627688cfefa1806a4f09c4e4e638ae243d5fe054449817a`。
- `ref_67.0s.png`：SHA-256 `78bae4d5d10078e51bb95eb58cf559fe35620ba8212d3eb3c985840a05a8979f`。
- 两图都是 960×720，来自 BV 原片 1280×720 的 `x=160..1119` 中心裁切；`runtime.json` 的 `frameCrop` 为 `{x:160,y:0,width:960,height:720}`，裁切后逐像素相等。
- 原片：`work/playtests/BV1aXfJBREz6/BV1aXfJBREz6.mp4`，1280×720、30 fps、131.3 s，SHA-256 `63b76323a8d19e71dd5ad7580f896ff5a7f407f982f5f9ec29d2b45442bca49f`；标题标注“韩服 L3 城镇高速公路 1:44:64 棉花糖 SR”，上传时间 2026-02。

### 1.2 旧“无头像”结论作废

旧调查在 `x<160` 的黑色信箱区域做像素差分，得到的“左上无头像”无效。正确游戏区内，11.5 s 和 67.0 s 都有车手半身像；`avatar-analysis/face-states.jpg`、`turn-vs-avatar-*.jpg` 是从正确区域重新裁的连续帧。单帧只能证明“可见”，不能证明动画同步；本报告第 3 节单独说明。

### 1.3 版本矩阵

| 客户端/资料 | 归档或证据 | HUD 族 | 备注 |
| --- | --- | --- | --- |
| 玩家参照（韩服 L3） | BV `ref_11.5s` / `ref_67.0s` | 早期拟物 | 地区为韩服；客户端构建/年份未知，不能把上传时间当客户端年份 |
| GF3044 国服 classic | `work/gf3044-ui/archives/stage_00000.rho5`，SHA-256 `ab7b2e3a709fc0cc3d35d6c8ff21d0fa44a58be5ef27bdf77ce97644b3da6b14` | 国服 classic | Web `early` 的现行来源 |
| GF3229 宽屏 | `work/hud-era-survey/remote/gf3229/stage_00000.rho5`，SHA-256 `c5c1f46626572114132bb48604a9793fe7bfd06cd507d9c843e262cba5a0a62b` | 后期扁平 | `late` 的导出基准 |
| P3415 Launcher V2 | `work/hud-era-survey/remote/p3415/` | 后期扁平 | `stage` 与 GF3229 同源条目一致，`gui` 与 P3563 一致 |
| P3563 专版 | 实录 + `work/gf3044-ui` 现有包 | 后期扁平 + 迅仪表 | 本轮 60 s 短片来源；窗口 `PopKart Client 1602×927`，RDP session 2；交接记录为刀锋 V1 房间，但画面仪表明确是“迅”，车辆元数据未从客户端读取 |
| 深海之城 2020 | 调查包 | 混合 | 仅交叉参照，不作为时代基准 |

> 口径限制：以上“未定位到头像”只对已枚举的 stage/gui/rank BML 成立，不等于所有国服包绝对没有。旧调查的阴性结论不得泛化到 P3563、深海或未枚举的早期韩服资源。

## 2. 逐元素审计

以下“差异等级”是相对 **玩家参照 A** 与 **对应客户端 B/C** 分别判断的；同一项可能出现“对 GF3044 一致，但对早期参照不一致”。这正是本报告要避免的混淆。

### 2.1 倒计时 3/2/1/START、GO

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| 3/2/1 数字 | `src/ui/hud.ts:358` 生成 `<img data-signal>`，路径 `/assets/ui/countdown/{3,2,1}.png`，169×77；`src/style.css:211` 960 ms 弹入 | GF3044 `stage_00000.rho5` → `stage/speedIndiGame/s_03@cn.png`（169×308，4 个纵向 169×77 切片，SHA-256 `1a5c69ff…`）；玩家参照为黄白描边 3/2/1 | GF3044 一致；早期参照 **P1** | GF3044 继续用 `s_03@cn`；早期模式需独立 `3count.1s`/韩服艺术，不要给 GF3044 图集改色 |
| START/GO | `src/ui/hud.ts:358` 的 `start.png`；`src/game/game.ts:657` 在 GO 时 `showCountdown("开始")`；`src/game/game.ts:709-712` 在 `state.time >= 1.3` 隐藏；`src/style.css:218-219` 动画 1250 ms | GF3044/GF3229 `stage/speedIndiGame/action2d@cn.bml` 的 `start@zz`：`fadeInLength 100`、`showLength 3900`、`fadeOutLength 300`；玩家参照 13.5 s 仍显示白色 `START`，计时 0:00:62、车速 78 | **P1**（两版都偏短） | 把 START 的展示/隐藏改成按 `showLength 3900` 的数据驱动；玩家早期另用白色 `START` 艺术，不要在 1.3 s 硬编码隐藏 |
| 起跑圈数 | `src/ui/hud.ts:441-442` 在 `show()` 里 `setGridPreview(true)` + `setLap(1)`；`src/ui/hud.ts:466-470` 用 `Math.max(1, …)` 把 0 夹成 1；`src/game/game.ts:654` GO 时又 `setLap(1)` | 玩家参照 11.5 s：`LAPS 0/2`；13.5 s 过起点后：`1/2`。GF3044 原生 12-launch-c：`1/2`；P3563 实录：`1/3` | 早期参照 **P0**；GF3044/P3563 基本一致 | 增加显式“pre-start 0 圈”状态；在起跑线事件里从 0→1；`setLap` 不要无条件夹到 1；按版本决定起跑显示 0 还是 1 |
| 右下仪表/赛道卡时机 | `src/ui/hud.ts:441` 起跑即显示 `.grid-preview`；`src/ui/race-hud.css:390` 在卡片可见时隐藏 `.race-tacho`；`src/ui/race-hud.css:455` 同时隐藏 `.race-kart-skin`；卡片结构 `src/ui/hud.ts:252-260`，样式 `src/ui/race-hud.css:280-311` | 玩家参照 11.5 s：右下指针表 `000`、`LAPS 0/2`、空 N₂O，无赛道卡；GF3044 原生 12-launch-c：有赛道卡、无仪表；P3563 实录 START 0.93 s：仪表、EX 条、迅槽、赛道卡同时可见 | 早期参照 **P0**；P3563 late **P1**；GF3044 一致 | 做成版本化起跑编排：早期 = 仪表常显、无卡；GF3044 = 卡显示、仪表隐藏；P3563 = 卡 + 仪表 + 槽同时显示。不要用一条 `:has(.grid-preview)` 规则覆盖所有版本 |
| 赛道卡内容 | `src/ui/hud.ts:252-260` 只有赛道名、图片、难度；`src/ui/race-hud.css:280-311` 自绘黑底面板 | GF3044 原生卡片含“标准速度/计时赛/个人赛”、BGM、赛道名、难度、预览图；玩家参照无卡 | **P2** | 若保留 GF3044 卡，按原 BML/贴图补模式/BGM/纪录；早期模式直接不显示 |

### 2.2 左上名次、车手名、头像条

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| 名次数字/分母 | `src/ui/hud.ts:216-218` 固定 `1st /1`；`race-place::before` 取 `big_num.png` 43×52，`race-place i` 取 `small_num.png` 20×25；没有 `setRank()` | GF3044 `rankBoard.bml`、`ranklist_mySpot.bml`（SHA-256 `a2ecef7f…`、`f5ec7c0b…`）；P3563 实录显示 `2nd/2` | 当前单人计时赛 P2；接 AI/幽灵或 P3563 模式时 **P1** | 增加 `rank`/`fieldSize` 输入；早期/GF3044/P3563 分别用各自的名次图集；分母动态化 |
| 车手名 | `src/ui/hud.ts:220` 硬编码 `<span>车手</span>`；`race-hud.css:135-139` 用 12 px `BitmapUi12` + 1 px `text-shadow` | GF3044 原生 `16-live-racing.png` 显示真实名 `Yeny`；P3563 实录显示 `Yeny`；玩家参照不显示文字名，只有头像 | **P1** | 从 session 注入玩家名；GF3044/P3563 显示名字，早期参照可隐藏文字名、改为头像条；描边按 BML `outline` 处理，不要只靠 text-shadow |
| 头像/半身像 | Web 没有头像元素；`src/ui/hud.ts:216-221` 只有名次块和“车手”；`race-driver i` 是 24×24 徽章，不是肖像 | 玩家参照 11.5 s、67.0 s 均有名次下方半身像；同一角色在 10 fps 裁片中持续存在，表情/眨眼变化 | **P0**（早期参照） | 新增早期头像条组件：位图序列或 Three.js 肖像；位置在名次下方；先做待机/眨眼，转向映射需证据后再接 |
| 头像是否随转向 | 未实现，无法谈同步 | 现有连续帧只证明同一角色、表情/姿态随时间变化；直线和转向段都能看到变化，**没有稳定的“转向→换脸/换姿态”映射** | 未验证；不要写“已证明不随转向” | 先标注为待测；若要做，需全帧率 + 输入/转向角同步录制，至少覆盖左转、右转、直线、漂移四类 |
| 位置/锚点 | `.race-standing` `top: max(50% - 205.5em, 105px)`，1024×768 下约 y=155；960×720 下约 y=155 | 玩家参照：左上，`1st` 约 y=30–50，头像在其下；GF3044：中左，y≈247；P3563：中左，y≈250 | 早期参照 **P0**；GF3044/P3563 一致 | 早期模式把整条移到 top-left，并给头像留出高度；不要用 GF3044 的中左锚点 |
| 字体/描边/字号 | 名字 12 px，`max(10px, 12*native-unit)`；`BitmapUi12`；`text-shadow: 1px 1px #161820` | GF3044 `ranklist_mySpot.bml` 的 `rid` 使用 outline 滤镜；12 px `nsimsun_9` 位图；玩家参照是更大的黄/白描边字 | GF3044 P2；早期参照 **P1** | 早期模式按参照字号/描边重做；GF3044 保持 12 px，但把描边改为原 BML 的 outline 结果 |

### 2.3 右上圈数、比赛时间、最佳单圈

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| 圈数数字 | `src/ui/hud.ts:466-470` `setLap`；`big_num.png` 43×52（early）、64×80（late）；`race-hud.css:151`、`:831-841` | GF3044 `big_num.png` 430×52；GF3229 `big_num.png` 512×160（8×2）；玩家参照为黄色斜体大字 `1/2` | GF3044/GF3229 一致；早期参照 **P1** | 早期模式换黄色斜体字/描边；GF3044/GF3229 保持原图集 |
| 标签 | `src/ui/hud.ts:225-226` 中文“比赛时间/最佳单圈”；`race-hud.css:160-162` 用 `laptime_time@cn.png`、`laptime_best@cn.png` 80×22 | GF3044 `timeInfo.bml`（SHA-256 `c15ac35c…`）、`laptime_*@cn.png` 80×22；GF3229 `timeInfo@cn.bml`（`6e139cf5…`）、84×22；玩家参照是英文 `LAPS/TIME/BEST` | GF3044/GF3229 一致；早期参照 **P1** | 早期模式使用英文标签/韩服艺术；不要把中文标签硬编码进 DOM 文本，按版本数据选择 |
| 时间/最佳单圈数字 | `src/ui/hud.ts:473-479`；`time_num.png` 15×17（early）、18×22（late）；`raceClock()` 输出 `mm:ss:cc` | GF3044 `time_num.png` 165×17；GF3229 198×22；玩家参照 `0:00:00`、`1:08:52`、`0:58:76`，黄色数字 | 数字图集 GF3044/GF3229 一致；早期格式/颜色 **P1** | 早期模式输出无前导零的 `m:ss:cc`、黄色字；GF3044/P3563 保持 `00:00:00` |
| 数字对齐/字距 | `race-hud.css:164-168` 用 `-4em`/`-7em` 字距微调 | GF3044 `timeInfo.bml` 的数字步进；GF3229 各自 BML | P2 | 逐版本校验冒号/百分秒字距；现有截图未发现明显错位，保留现状 |
| 锚点 | `.race-score` `top: max(20em, safe-area)`、`right: safe-area`；960×720 下约 y=20 | GF3044/P3563 都在右上；玩家参照也在右上 | P3 | 保持；早期模式只需换字/标签，不动锚点 |

### 2.4 右下仪表盘、底部 N₂O、道具槽

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| GF3044 classic 数字表 | `hud.ts:492-514`；`tacho.png` 146×32、`speed_num.png` 38×44、`tacho_light.png` 33×14；`race-hud.css:367-405` | GF3044 `tachometer.bml`（SHA-256 `4897b62d…`）、`tacho.png`、`속도_num.png` 380×44、`tacho_light.png` 33×14 | **已一致** | 保持原图集；只修起跑时机和撞击态 |
| GF3229/P3563 late classic | `race-hud.css:860-879` 使用 `hud-late/tacho.png`、`speed_num.png`；素材来自 GF3229 | GF3229 `stage/speedIndiGame` 与 P3415/P3563 关键条目同源；P3563 实录的迅表位置更靠中 | 资产一致；布局 **P1**（尤其 Xun 局） | 先补 Xun 仪表；late classic 锚点待 GF3229/P3415 实机截图，P3563 迅表按实录单独标定 |
| V1 | `hud.ts:403-404` 对 `v1_exceed` 走 `data-instrument="v1"`；`race-hud.css:391-427` 使用 `tacho_v1_*` | GF3044 `v1_exceed/tacho.bml`、`tacho_v1_baseBG_1.png`、`tacho_v1_number_1.png`、`tacho_v1_crushBG_1.png`；实机 `28-v1-gauge.png` | **已一致** | 保持；补 `Space/X` Exceed 充能提示另列任务 |
| HT | `KART_INSTRUMENT_SKINS.ht` 256×200，`ht@zz.png` 内嵌指针/刻度/数字 | GF3044 `gui/tachometer/ht` BML/PNG | **已一致** | 保持；本轮未单独截 HT 实机图，资源清单/SHA 见 `skins/manifest.json` |
| 9 / nine / nine_lodi | `KART_INSTRUMENT_SKINS.nine` 200×74；`nine_lodi` 共用布局，贴图目录不同 | GF3044 `boostGaugeNine`、`nine` 贴图；实机/截图 `20-nine.png` | **已一致** | 保持 |
| dual(X) | `KART_INSTRUMENT_SKINS.dual` 343×…；`Play1SPanel` + `X_*` 图层；`kart-instrument-dual.scene.json` 来自原包 | GF3044 `dual/tacho.bml`、`타코_*`、`booster_*`；`20-dual-x.png` | **已一致** | 保持；氮气开合 433 ms 曲线可另做逐帧验收 |
| 迅/Xun | `KART_INSTRUMENT_SKINS` 没有 `xun`；`hud.ts:395-404` 找不到 skin 时 `name === "v1_exceed" ? "v1" : "classic"`，所以 Xun 车会回退 classic | 119 辆 `xun` + 6 辆 `Xun` + 韩文变体在 `public/assets/karts/*/kart_meta.json`；P3563 实录的仪表明确写“迅”，EX 条、迅槽位同时存在 | **P1** | 导出 Xun 的 BML/贴图，补 `KART_INSTRUMENT_SKINS.xun`；按 P3563 截图标定中下锚点、EX 条和迅槽 |
| 复古 L3 指针盘 | `src/ui/retro-speedometer.ts:31` `RETRO_DIAL` 是手写 SVG；`race-hud.css:460-468` | 玩家参照是银蓝红机械指针表；现有调查未找到同款原包 PNG；GF3044 `gui_tachometer/default/tachometer.png` 是黑青底电子表，不是同款 | 早期参照 **P1**（且违反“不重绘”原则） | 继续定位早期表盘原包；未找到前保留 SVG 作为临时，但报告中必须标“自绘非原版” |
| N₂O 底条 | `hud.ts:277-286`；`n2o_solo.png` 198×26、`n2o_solo_bar.png` 198×26、`n2o_solo_full.png` 198×26、`n2o_solo_marker.png` 8×22；`race-hud.css:357-366` | GF3044 `boostGauge.bml`（`d4d88812…`）与同尺寸 PNG；玩家参照底部 N₂O 条 + 右侧灰牌 | 底条 GF3044 一致；右侧灰牌/双图标早期 **P1** | 早期模式增加右侧 N₂O 灰牌和两个图标；GF3044 保持现状 |
| 集气/满槽动画 | `hud.ts:521-536` `setGauge`；`hud.ts:663-687` `showNitroAcquired`；flash 460 ms、槽位 380 ms | GF3044 `boostGauge.bml` 的 charge/full 定义；原版时序未在本轮逐帧量测 | P2（时序未验证） | 用原版 BML/实机逐帧核对 charge/full 的持续时间和闪烁；不要在未测前改数值 |
| 左上槽位 | `hud.ts:207-213` 最多 4 个 `race-slot`，使用 `slot.png` 128×128；`race-hud.css:57-76` | GF3044 原生左上 2 个 `ctrl` 槽；P3563 实录左上 2 个“迅”槽；玩家参照无左上槽位 | 早期参照 **P1**（多出 ctrl 槽）；P3563 **P2**（迅槽缺失） | 早期模式隐藏槽位；GF3044 保留 ctrl；P3563/Xun 用迅槽贴图 |
| 道具槽 | 练习计时赛没有道具；`race-slots` 是 N₂O 容量槽，不是道具图标 | 玩家参照/GF3044/P3563 均非道具赛；用户口径记录为不适用 | **不适用** | 报告中保留 N/A；不要用道具槽差异冒充 HUD 差异 |

### 2.5 小地图、三态、赛道卡

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| 地图窗口 | `hud.ts:229-256`；`race-hud.css:176-208`；窗口 180×180 缩放，`minimap_arrow_self.png` 红色箭头 | GF3044 `stage/timeAttack/mq_window@cn.bml` 180×180；实机 `16-live-racing.png` 透明底红箭头；玩家参照透明底黄箭头 | GF3044 结构一致；早期箭头/底 **P2** | 早期模式换黄箭头/更透明底；GF3044 保持红箭头；不要把 SVG 自绘道路当成原版地图像素 |
| 三态锚点 | `hud.ts:42-47` `MAP_ANCHORS` 三个锚点；`race-hud.css:184-193`；`tests/race-hud.spec.ts:197-` 覆盖 outer-right → inner-right → inner-left | GF3044 `mq_window@cn.bml` 的三个位置；实机 `49-native-m-cycle.jpg` | **已一致** | 保持；补 1602×927/late 的锚点回归 |
| 地图按钮/禁用 | `hud.ts:606-609` `setMapEnabled`；`hud.ts:611-620` `toggleMap`；倒数期间禁用 | GF3044 `M` 键与按钮同逻辑 | **已一致** | 保持 |
| 赛道预览卡 | 见 2.1；Web 只有赛道名/图片/难度 | GF3044 原生完整卡；玩家参照无卡 | **P2** | 见 2.1 |

### 2.6 中上 callout：最后一圈、完成、新纪录、完美起步、撞击

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| FINAL LAP | `hud.ts:12-23` `RACE_CALLOUTS["last-lap"]`：1100 ms、exitLead 260 ms、`finallap.png` 248×67、中文“最后一圈”；`hud.ts:690-692` 触发；`hud.ts:758-785` 显示；`race-hud.css:561-595` top 30% | GF3044/GF3229 `action2d@cn.bml` 的 `finallap@zz`：`showLength 700`、`fadeIn 100`、`fadeOut 300`、`adjust 0 -230`（约 20% 高）；玩家参照 66.75 s 圈数翻 2/2，67.0 s 粉色英文 FINAL LAP，67.75 s 前消失 | **P1**；位置 P2 | 艺术字由 `5a5dad6b` 处理；TS 侧改为 700 ms、20% 高、退出 300 ms；确保不被圈时通知遮挡 |
| 普通 2/3/4/5 圈 | `hud.ts:650-660` `noticeLap` 文本“第 N 圈 / 最佳单圈”，2200 ms | GF3044/GF3229 `2lap/3lap/4lap/5lap` 面板各 700 ms，`adjust 0 -230` | **P1/P2** | 用原版 `2d_1S_통합@cn` 切片；700 ms；与 FINAL LAP 共用版本化 callout 队列 |
| FINISH/完成 | `hud.ts:24-30` `finish` 无 duration、`finish.png` 143×67、中文“完成”；`game.ts:74` `FINISH_CALLOUT_END=1.2`；`game.ts:964` `showFinish()` | GF3044/GF3229 `finish@zz`：700 ms、`adjust 0 -80`（约 40%）；玩家参照白色 `FINISH`，117.57 s 起 | 早期参照 **P1**；GF3044 时长 P2 | 早期模式用白色 FINISH 艺术；GF3044 改 700 ms；finish 位置应在 40% 而不是 30% |
| 新纪录 | `hud.ts:32-36` `NEW_RECORD_ART` 192×70；`hud.ts:710-740` 在 stats 阶段显示；`game.ts:75` stats 2.8 s | 玩家参照 121.0 s 出现青色 `NEW RECORD` + BEST/TIME；GF3044 原生 `33-native-finish-sequence.jpg` 有金色新纪录 | 早期参照 **P1**；青色英文源缺失 | 早期模式换青色 NEW RECORD（源缺失，暂用有据可查的 CN 金色切片）；GF3044 保留原切片；统计出现时机可按原版 `finish카운트` 复核 |
| 完美起步 | `src/game/game.ts:736` `hud.notice("完美起步", 1300)`，纯文本 | GF3044 `stage/common/action/PERPECT.png`（15,945 B）与 `퍼펙트@cn.1s`（190,150 B）；玩家参照未见该帧 | **P2**（自绘文本非原版） | 接入原包 PERPECT 图/1s 动画；保留文本仅作无障碍 |
| 撞击 | `game.ts:755` 播放 crash/collide；`hud.ts:551-555` `flashImpact` 加 `is-impact` 240 ms；V1 用 `tacho_v1_crushBG_1.png`，classic 只有 CSS 环 `race-hud.css:484-490` | GF3044 `tacho_TF1.png`/`tacho_TF2.png` 146×32 两态；V1 crush 贴图 | **P2** | classic 接入 `TF1/TF2` 原贴图；V1 保持；240 ms 需按原版时序量测 |

### 2.7 逆行警告、重置闪烁

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| 逆行图标 | `hud.ts:262-264` `<img src="/assets/ui/gf3044/hud/wrongway.png" width=128 height=128>`；`hud.ts:591-593` `setWrongWay`；`race-hud.css:520-536` 1 s `wrongway-pulse` | GF3044 `stage/speedIndiGame/action.bml` 将 `wrongway` 列为 layer 2；`stage/common/action/wrongway.1s`（1,525 B，SHA-256 `8b748f09…`）引用 `restricted area.png`（4,512 B，SHA-256 `115e81ea…`），0–433 ms 全亮、1000 ms 归零循环 | **已一致** | 保持；P3563 短片未捕获明确逆行图标，需独立复验 |
| 逆行音效 | `src/game/audio.ts:29` `wrongWay` → `/assets/audio/wrongway.flac` | `sound_fx_etc.rho` 的 `wrongway.flac`，SHA-256 `e39e6394…`，与 Web 文件一致 | **已一致** | 保持；本轮录像无音轨，无法做音画同步验收 |
| 重置音效 | `audio.ts:30` `reset` → `/assets/audio/reset.flac` | `reset.flac` SHA-256 `33aa1928…`，与 Web 文件一致 | **已一致** | 保持 |
| 重置闪烁 | `hud.ts:557-580`：400 ms 冷白 overlay + 460 ms HUD class；`race-hud.css` reset 相关规则 | `stage/speedIndiGame/action.bml` 只列 wrongway，未见原版 reset 视觉 action；原包只有 `reset.flac` 音频 | **P2**（自绘视觉） | 标注为 Web 自绘；若找不到原版 reset 视觉，保留但不要声称“原版闪烁”；P3563 短片未捕获确认 |

### 2.8 暂停、完赛统计、自动回房、加载/重试

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| 暂停菜单 | `hud.ts:855-862` `showPause/hidePause`；`practice-transitions.css` 弹窗；`01-pause.png` 原版对照 | GF3044 `stage/timeAttack/mq_window@cn.bml` 的 `메뉴` 面板、230×160 CaptionDialog、frame 九宫格；实机 `01-pause.png` | 结构接近；**P2** 细节 | 保留原版 frame/caption；逐项对齐按钮文案、焦点、关闭键；现有 Playwright 已覆盖打开/恢复 |
| 完赛统计 | `hud.ts:710-740` `showFinishTimes`：总时间、最佳单圈、撞击、氮气；`game.ts:75` 2.8 s；`hud.ts:694-705` `showFinish` 隐藏 HUD | GF3044 `33-native-finish-sequence.jpg`：新纪录 + BEST/TIME 小面板，随后回房；原版 `finish카운트` 9.9 s | 结构存在；**P2** 布局/时序 | 早期模式按玩家参照的 BEST/TIME 排版；GF3044 按原版 finish 序列；撞击/氮气计数可作为练习赛附加信息，但需明确非原版 |
| 自动回房 | `game.ts:76` `FINISH_ROOM_AT=8.15`；`game.ts:1038` 到点 `quitToMenu()` | GF3044 `finish카운트` showLength 9.9 s；实机 `33` 序列 40 s 内回房 | **P2**（8.15 vs 9.9） | 按版本数据化回房时间；当前 8.15 s 先保留，作为可调常量 |
| 加载/重试 | `hud.ts:822-853` `showLoading`/`hideLoading`/`showLoadError`；`menu` 失败重试 | 原版转场采样：F5 后 0.90 s 仍是房间、1.05 s 已进发车镜头（`docs/ui/gf3044-race-transitions.md`）；没有独立加载画面截图 | **P2 / 未验证** | 保留现有状态机；补原版 0.90/1.05 s 对照和失败/取消复验；不要伪造原版加载截图 |

### 2.9 字体、描边、字号、锚点、缩放、移动端布局

| 元素 | Web 现状（file:line + 资源） | 原版证据 | 差异等级 | 建议修法 |
| --- | --- | --- | --- | --- |
| HUD 字体 | `src/style.css:24-29` `BitmapUi12`/`BitmapUi12Bold`；`public/assets/ui/gf3044/fonts/ui-bitmap-12.woff2` 35,556 B、bold 31,508 B；`bitmap-ui-font.ts:24-25` 从正常入口安装 | GF3044 `gui/font/font@cn.bml` → `nsimsun_9.bmh/.bmx`；名称栏用 outline，统计用 bold；12 px 位图 | **已一致**（GF3044 表面） | 保持；补缺字 fallback 回归；早期模式另用韩服艺术字，不混用 GF3044 字体 |
| 描边 | 名字用 `text-shadow: 1px 1px #161820`；标签/数字用原图集 | GF3044 `ranklist_mySpot.bml` 的 outline 滤镜；数字/标签是烘焙像素 | GF3044 **P2**；早期 **P1** | GF3044 名字描边改为 outline 滤镜结果；早期按参照黑描边重做 |
| 字号 | 名字/统计 12 px；390×844 下 10 px；`--native-unit` clamp `.52px..2px`；速度数字 38×44 或 34×42；计时 15×17 | GF3044 12 px `nsimsun_9`；数字图集固定像素；P3563 1602×927 下字号更大 | GF3044 基本一致；跨分辨率 **P2** | 以 1024×768 为基准保留；加 1602×927/960×720 的逐元素 bbox 断言，避免只靠 clamp |
| 锚点 | 名次中左、右上计时、右下仪表、底部 N₂O、callout 30%；`race-hud.css:98-100,141-143,367-373,561-575` | 玩家参照：名次左上 + 头像、右上英文计时、右下指针表、底部 N₂O；GF3044：名次中左、右下数字表；P3563：名次中左、中下迅表 | 早期 **P0**；GF3044 一致；P3563 late **P1** | 时代化锚点表；不要用一个全局 `top/right` 同时服务三版 |
| 缩放 | `--native-unit: clamp(.52px, min(100vw/1024, 100vh/768), 2px)`；`--hud-scale` 另一套 clamp | GF3044 1024×768 原生坐标；P3563 1602×927；玩家参照 960×720 | **P2** | 记录每版基准分辨率/缩放；关键元素用原生 bbox 校准 |
| 横屏 844×390 | `race-hud.css` 的 `@media (pointer: coarse), (max-width: 600px)` 打开触控、缩小间距；实拍 `01-landscape-844x390-racing.png`；探头 `probe-log.json` 显示 `.race-tacho` 在 t=1.198 s `visibility:hidden` | 用户新口径：手机实际游玩只验横屏（如 844×390） | 可玩；起跑仪表隐藏 **P1** | 横屏保留；起跑时不要用赛道卡盖仪表；给 844×390 补 FINAL LAP/暂停/结算截图 |
| 竖屏 390×844 | `race-hud.css:928-934` 只有 `@media (max-width:600px) and (orientation:portrait)` 的两条位置调整，没有“请横屏游玩”覆盖层、没有输入拦截、没有暂停；实拍 `03-portrait-390x844.png`，探头显示 phase `racing`、time 2.778、`overlayTexts=[]` | 用户新口径：竖屏只验“请横屏游玩”引导、输入拦截、计时暂停、转回同局恢复 | **P0** | 增加 orientation gate：portrait 时暂停比赛、遮罩提示、禁用驾驶输入；转回横屏恢复同一局，不清计时/圈数；旧 390×844 布局截图保留为历史证据，不再作为游玩验收 |
| 转回恢复 | `04-landscape-844x390-restored.png`：同局恢复，time 4.044，lap 0；探头 `metrics-844x390-restored` | 用户要求“转回恢复” | 目前可用；加 gate 后需回归 | 写 Playwright 用例：portrait → 断言暂停/遮罩 → landscape → 断言同一局继续 |

## 3. 头像专项四问

### 3.1 该画面可见头像？

是。玩家参照 960×720 的 `ref_11.5s.png` 和 `ref_67.0s.png` 都在左上名次下方显示车手半身像；正确区域裁片 `avatar-area-11.5s.png`、`avatar-area-67.0s.png`、`face-011.5.png`、`face-067.0.png` 可见。旧调查的“无头像”是测在黑边，已作废。

### 3.2 是否随转向动作？

现有证据**不能证明**随转向切换。`avatar-analysis/avatar-10fps-*.jpg` 是 131 s、10 fps 的连续裁片；同一角色在比赛行驶段持续存在，表情/眨眼/头部姿态随时间变化。`turn-vs-avatar-30.4.jpg`、`turn-vs-avatar-54-58.jpg`、`turn-vs-avatar-70-74.jpg`、`turn-vs-avatar-90-94.jpg` 把转向段和头像并排，但没有出现“左转=某张脸、右转=另一张脸”的稳定映射；直线段也有同样的表情变化。

因此本报告的结论是：

- **可见性：已证实。**
- **待机/表情动画：有证据。**
- **转向驱动：无证据；不能写成“已证明不随转向”，也不能写成“随转向”。**
- **单帧不能证明动画同步**；上述结论来自连续帧，但仍不是输入同步录制。

### 3.3 来源/地区/年份

- 地区：视频标题标注韩服 L3；参照画面是韩服早期拟物 HUD。
- 年份/构建：未知；视频上传时间 2026-02，不能当作客户端年份。
- 素材来源：未在已枚举的 GF3044/GF3229/P3415/P3563/深海 `stage`/`gui`/`rank` 条目中定位到同款 HUD 半身像。
- 已排除的近似项：GF3044 `character_00000.rho5` 的 Bazzi 脸部贴图（如 `work/hud-era-survey/png/faces/character/bazzi/costume/face/bazzi_org/f00_0.png`，64×32）是模型脸部 atlas，不是 HUD 半身像；`rank_observer_box.png` 229×255 是观察者框，也不是玩家头像。
- 可能性：早期韩服客户端专用 2D 图集，或运行时 3D 车手渲染；现有包不能定论。

### 3.4 是否在所查国服包中

**没有定位到同款。** 已查：

- GF3044：`rankBoard.bml`（`a2ecef7f…`）、`ranklist_mySpot.bml`（`f5ec7c0b…`）、`ranklist_spot.bml`、`rank_observer_box.png`；名次槽只有 18×18 方块。
- GF3229/P3415/P3563：`rankBoard.bml`（`a32fa602…`）、`ranklist_mySpot.bml`（`a49fc3a9…`）；名次槽 30×30 方块。
- 深海之城：混合版，rank/tacho BML 另有版本；同样未定位到玩家参照的半身像。

口径：这是“已枚举条目的阴性”，不是“所有国服包绝对没有”。若后续找到早期韩服安装包或专用 HUD 图集，应优先按原包导出，不要重绘。

## 4. 倒计时时机专项：0/2、1/2、仪表和赛道卡

### 4.1 玩家参照

- 11.5 s：倒计时“2”，`LAPS 0/2`、`TIME 0:00:00`、`BEST 0:00:00`、指针表 `000`、空 N₂O、头像可见、无赛道卡。
- 13.5 s：START 可见，`LAPS 1/2`、`TIME 0:00:62`、车速 78；说明圈数是在起跑线事件从 0 翻到 1，不是起跑前就写 1。
- 16.4 s：START 已消失，`LAPS 1/2`、`TIME 0:02:08`；START 的完整消失点需全帧率测量，样点只能说明它至少覆盖 0.62 s。
- 67.0 s：FINAL LAP 帧，`LAPS 2/2`、头像/表盘/气槽/计时仍然存在。

### 4.2 Web 现状

- `Hud.show()` 一开始就 `setGridPreview(true)`、`setLap(1)`（`src/ui/hud.ts:441-442`）。
- `setLap` 把 0 夹成 1（`src/ui/hud.ts:466-470`），所以即使调用方想显示 `0/2` 也显示不出来。
- GO 时又 `setLap(1)`（`src/game/game.ts:654`），没有“过线才 1”的事件。
- 赛道卡可见期间 `.race-tacho` 被隐藏（`src/ui/race-hud.css:390`），skin 仪表也被隐藏（`src/ui/race-hud.css:455`）；直到 `state.time >= 1.3` 才 `setGridPreview(false)`（`src/game/game.ts:709-712`）。
- 现有 960×720 早期截图 `work/playtests/reference-early-hud/6d63d6b5-fpdxSw/countdown-2.png` 实测为 `1/2`，右下是赛道卡，仪表不可见。

### 4.3 GF3044/P3563 对照

- GF3044 原生 `12-launch-c.png`：起跑卡显示时就 `1/2`，仪表被卡片取代；这与 Web classic 一致。
- P3563 实录 t=10（约 START 0.93 s）：`1/3`、仪表 `0 km/h`、EX 条、迅槽、赛道卡同时可见；这与 Web 的“卡显示就隐藏仪表”不一致。
- GF3044/GF3229 `action2d@cn.bml` 的 `start@zz` 都是 3900 ms；Web 的 1.3 s 明显偏短。

### 4.4 修法

1. 把“起跑前/发车/过线”拆成三个显式状态；圈数从 0 开始，过起跑线才 +1。
2. 把赛道卡和仪表做成版本化编排，而不是用一条 `:has(.grid-preview)` 规则全局隐藏。
3. START 的显示时间用 `showLength` 数据（GF3044/GF3229 为 3900 ms），GO 事件与艺术字淡出解耦。
4. 玩家早期模式使用独立时间线：2 时显示 `0/2` + 表 + 空槽；START 后过线才 `1/2`。

## 5. FINAL LAP 时机专项

### 5.1 玩家参照

- 66.75 s：圈数翻 `2/2`。
- 67.0 s：粉色英文 `FINAL LAP` 出现；同帧头像、2/2、比赛时间 `1:06:80`、最佳单圈 `0:58:76`、指针表 `273`、满 N₂O、LUCCI `998950` 都仍在。
- 67.75 s 前消失。
- 说明：FINAL LAP 是叠加在完整 HUD 上的短提示，不是替换 HUD 的独立画面。

### 5.2 Web 现状

- `src/game/game.ts:788-796`：过线后 `setLap(currentLap+1)`，在 `currentLap === laps-1` 时 `showFinalLap()`。
- `src/ui/hud.ts:690-692` → `showRaceCallout("last-lap")`。
- `src/ui/hud.ts:758-785`：`duration 1100`、`exitLeadMs 260`，总可见约 1100 ms。
- `src/ui/hud.ts:650-660`：同一时刻的 `noticeLap` 持续 2200 ms，生成“最佳单圈 / 第 N 圈”文本。
- `src/ui/race-hud.css:561-595`：callout `top:30%`；`.race-notice` `top:34%`（`race-hud.css:540-548`），二者重叠。
- 现有 `10-last-lap.png` 可见“最后一圈”被“最佳单圈 00:44:01”遮住大半。

### 5.3 GF3044 BML

`stage/speedIndiGame/action2d@cn.bml`：

- `finallap@zz`：`fadeInLength 100`、`showLength 700`、`fadeOutLength 300`、`adjust 0 -230`、`windowSize 248 67`。
- `2lap/3lap/4lap/5lap`：同样 700 ms、`adjust 0 -230`。
- `finish@zz`：700 ms、`adjust 0 -80`、`windowSize 143 67`。

### 5.4 修法

1. FINAL LAP 改为 700 ms（100 ms 入、300 ms 出），位置约 20% 高；不要在 30% 与 notice 重叠。
2. 圈时通知缩短到 ≤700 ms，或在 FINAL LAP 显示期间让路；两者共用同一 callout 队列，后到者排队而不是覆盖。
3. 早期模式换粉色英文 FINAL LAP；GF3044 保留中文 `finallap@cn` 切片；不要把两版艺术混用。
4. 2/3/4/5 圈用原版面板各 700 ms；不要再用 2200 ms 文本代替。

## 6. 移动端验收口径

用户 2026-12-10 更新：**手机实际游玩只验横屏（如 844×390）；竖屏只验“请横屏游玩”引导、输入拦截、计时暂停、转回同局恢复。** 旧 390×844 竖屏布局截图只保留历史含义，不再作为实际游玩验收。

### 6.1 现有证据

- 横屏 844×390：`work/playtests/hud-audit/2026-12-10-mobile-landscape/01-landscape-844x390-racing.png`；探头 `metrics-844x390-racing`：phase `racing`、time 1.198、`.race-hud` 全屏、`.race-tacho` `visibility:hidden`（被起跑卡遮挡）、`.touch-controls` 可见。
- 竖屏 390×844：`03-portrait-390x844.png`；探头 `portrait-before` time 1.578 → `portrait-state` time 2.778，phase 仍 `racing`，`overlayTexts=[]`；说明没有暂停、没有横屏引导、计时继续。
- 转回横屏：`04-landscape-844x390-restored.png`；探头 `metrics-844x390-restored` time 4.044，同局继续；说明“恢复”本身可用，但缺少“竖屏暂停”门槛。
- 暂停：`02-landscape-844x390-pause.png`；探头 phase `paused`，暂停窗正常。

### 6.2 差异

- 竖屏没有 orientation gate，属于 **P0**。
- 横屏起跑前仪表被赛道卡隐藏，属于 **P1**；如果按玩家早期参照，2 时就应该有 `000` 表。
- 横屏触控按钮尺寸/间距可用；但 844×390 的顶部计时、名次、气槽和地图都较小，需在后续版本做可读性回归。
- 目前没有 844×390 的 FINAL LAP/完赛统计/自动回房截图；旧 390×844 的完赛证据不满足新口径。

### 6.3 修法

1. 用 `matchMedia("(orientation: portrait)")` 或等价监听：进入竖屏时 `pause()`、显示不可关闭的“请横屏游玩”遮罩、`inert` 驾驶/触控区；不要只是移动 DOM。
2. 转回横屏时 `resume()`，保留同一场比赛的 `state.time`、圈数、气槽和排名；不要重建 Game。
3. 竖屏遮罩期间不推进计时/物理；指针表、N₂O、地图可以隐藏，减少误判。
4. 更新 Playwright：844×390 正常游玩；390×844 断言 phase=`paused`、overlay 可见、输入无效；转回 844×390 断言 phase=`racing` 且时间从暂停点继续。

## 7. 已一致 / 缺失 / Web 自绘但不是原版

### 7.1 已一致（GF3044 classic 或对应后期资产）

- GF3044 classic 数字表、速度数字、19 格灯位、V1 仪表、HT/9/dual(X) 仪表。
- GF3044/GF3229 的 `big_num`、`small_num`、`time_num`、`laptime_*` 标签和计时数字图集（按对应时代）。
- N₂O 底条 `n2o_solo*` 的资源族和基本填气/满槽结构。
- 小地图 180×180、三态锚点、M 键/按钮循环。
- 暂停窗原版 frame/caption、自动回房状态机、加载失败重试状态机。
- 逆行图标/音频、重置音频与原文一致。
- GF3044 12 px 位图小字的字体文件和主要表面。

### 7.2 缺失

- 玩家参照的 HUD 半身像及其待机/表情动画。
- 玩家参照的左上“名次 + 头像条”布局；当前 Web 名次在中左。
- 玩家参照的银蓝红机械指针表 + LUCCI 区。
- 早期英文 `LAPS/TIME/BEST` 标签、黄色数字、无前导零格式。
- 玩家参照右下的 N₂O 灰牌和双图标。
- 粉色英文 FINAL LAP、白色 FINISH、白色 NEW RECORD。
- Xun“迅”仪表、EX 条、迅槽位。
- GF3044 原版 2/3/4/5 圈面板（Web 用文本通知代替）。
- 竖屏“请横屏游玩”引导、输入拦截、计时暂停。

### 7.3 Web 自绘但不是原版

- `RETRO_DIAL` 手写 SVG 指针盘（`src/ui/retro-speedometer.ts:31`）。
- 赛道预览卡的黑底面板、难度条（`race-hud.css:280-311`）。
- 小地图的 SVG 道路投影、mask、统计条（`hud.ts:229-256`；原版是 `mq_window@cn.bml` 的 180×180 地图资源）。
- “完美起步”和“第 N 圈”文本通知（`game.ts:736`、`hud.ts:650-660`）。
- 重置冷白闪屏（`hud.ts:557-580`；原包只找到 reset 音频）。
- 完赛统计的 Web 排版（`hud.ts:710-740`；原版是 finish 序列的小面板）。
- 触控方向盘/踏板、HUD 按钮图标和暂停窗的部分布局（原版暂停窗使用 frame/caption，但 Web 的按钮排布是自绘）。

## 8. 下一批修复优先级与预计工作量

| 优先级 | 工作包 | 预计 | 说明 |
| --- | --- | --- | --- |
| P0 | 定义“早期”并接玩家参照：头像条、左上锚点、英文标签、机械表、粉色 FINAL LAP | 3–5 人日 + 素材定位 | 与 `6b7cc3ae`/`5a5dad6b` 的分工合并；先确认头像来源/是否 3D 渲染 |
| P0 | 起跑状态机：0/2 → 过线 1/2；表/卡/槽版本化；START 3.9 s | 0.5–1 人日 | 先拆状态，再改 UI；不要用 CSS 临时遮挡 |
| P0 | 竖屏 orientation gate：暂停、遮罩、输入拦截、同局恢复 | 0.5 人日 | 844×390 横屏回归；390×844 旧布局仅历史 |
| P1 | FINAL LAP / 2-5 圈 / FINISH 的 700 ms 时序、位置、队列 | 0.5–1 人日 + 艺术字 | 与 `5a5dad6b` 艺术字解耦；TS 先按 BML 数值 |
| P1 | Xun 仪表/EX/迅槽导出与接入 | 2–4 人日 | 先确认原包 BML/贴图完整；否则需要实机/反汇编补证 |
| P1 | 车手名/排名数据接口 | 0.5–1 人日 | 单人计时赛可先隐藏分母，接口预留 |
| P1 | 早期 N₂O 灰牌/双图标 | 0.5 人日 | 与早期 HUD 素材一起做 |
| P2 | 小地图箭头/透明度、赛道卡内容、撞击 TF 贴图、完美起步、重置闪、暂停/结算排版、late START 白色“开始”、加载/重试、1602×927 缩放 | 2–3 人日 | 按截图逐项验收，不阻塞 P0/P1 |

**建议顺序**：先做 P0 的“时代定义 + 起跑状态机 + 竖屏 gate”，再做 P1 的 callout 时序和 Xun；P2 放到素材/排版批次。预计 8–14 工程师人日（不含头像原包定位和艺术字返工）。

## 9. Windows P3563 录屏材料

### 9.1 文件

- Windows 原件：`C:\Users\iDiot\gf3044-p3\hud-audit\p3563_hud_short_20261210_2041.mp4`。
- Mac 回传：`work/playtests/hud-audit/2026-12-10-p3563-hud-audit/raw/p3563_hud_short_20261210_2041.mp4`。
- 规格：1920×928、MPEG-4、30 fps、1800 帧、60.00 s、107,205,431 B、无音轨。
- SHA-256：`18a3f219700e5fb050acc4bf8cd9c9ce1cda20c45fd0d10a4a1b137cef02dc89`。
- 抽帧：`frames-accurate/`、`frames-r/`；1 fps contact sheet：`contact-sheet-1fps.jpg`。

### 9.2 场景时间点（约）

| 时间 | 画面 | 备注 |
| --- | --- | --- |
| 0–1 s | 练习计时房 | P3563 城镇运河；交接记录为刀锋 V1 房间，画面仪表为“迅”；窗口 `PopKart Client 1602×927` |
| 2–5 s | 加载/发车镜头 | 角色/起点，倒计时前 |
| 6–11 s | 倒计时 3→2→1→开始 | t=10 约 START 0.93 s；仪表、EX、迅槽、赛道卡可见 |
| 12–20 s | 正常行驶 | 车速升至 167 km/h；名次 2nd/2、LAPS 1/3、计时/最佳单圈、地图 |
| 21–23 s | 暂停菜单 | 计时停在 12.06；菜单窗“重新开始/菜单” |
| 24 s | 恢复 | 出现一次近距离角色镜头（未确认是复位还是相机过渡），随后继续 |
| 25–36 s | 低速/停车尝试 | 车速 20–37；未看到明确逆行图标，无法确认倒车 |
| 37–59 s | 低速/停车 | 计时 26–46 s；没有 FINAL LAP、冲线、结算或回房 |

### 9.3 已录到/未录到

- 已录到：练习房、F5 发车、倒计时、START、正常行驶、暂停/恢复、低速/停车尝试、地图/计时/气槽/仪表。
- 未明确录到：逆行警示图标/音效、R 重置闪烁、FINAL LAP、冲线、完赛统计、自动回房。短片没有音轨，不能做音画同步证明。
- 结论：这条录像用于 **P3563 late HUD 观察**（迅仪表/槽、起跑时机、地图/计时布局），不能用于早期 HUD 验收，也不能证明逆行/重置在 P3563 的运行时表现。

### 9.4 交接状态

- 交接时前台：P3563 城镇运河，2nd/2，LAPS 1/3，速度 0。
- 输入：无按键保持；无 Frida/capture/录屏进程占用。
- 本轮 60 s 短片录制完成后，已向 `a073b4d1` 发送明确释放回执并交回前台；后续 Windows 排程由赛道组接手。

## 10. 验证记录

在 `kart-rider-web` 主工作区（当前 `0ebfe63c`）运行，测试自起 Vite 端口，不占用 5173：

```sh
npx playwright test tests/race-feedback.spec.ts tests/race-hud.spec.ts \
  tests/gf3044-hud-wrongway-reset.spec.ts --workers=1 --reporter=line
```

结果：`9 passed (6.7m)`。覆盖：

- `race-feedback`：练习圈数、纪录、完赛/回房/车辆统计。
- `race-hud`：1024×768、1270×720、390×844 的 classic/V1 HUD、小地图三态、暂停、结算。
- `gf3044-hud-wrongway-reset`：1024×768、390×844 的逆行图/音、重置闪/音。

注意：这些测试断言的是 **GF3044 classic 的现行行为**，不包含玩家早期参照的头像/英文标签/粉色 FINAL LAP；因此“测试通过”不等于“早期 HUD 验收通过”。

## 11. 未验证项与下一步独立检查

1. **头像来源/年份**：未定位到韩服早期原包图集；是否 3D 渲染未知。下一步：查早期韩服客户端 `stage/gui`、角色 HUD 专用包，或在实机录像中做全帧率 + 输入同步。
2. **头像是否随转向**：现有 10 fps 序列不足以否证/证实；需左转、右转、直线、漂移四类输入同步录制。
3. **CN 包阴性结论边界**：只查了已枚举五版；未穷举全部国服/韩服包。下一步：对早期韩服安装包做完整 stage/gui 清单。
4. **P3563 完整比赛**：短片未录到 FINAL LAP/冲线/结算/回房/逆行/R；需下一位实机执行者补一条完整短赛道。
5. **Xun 仪表原包**：`xun` 在 kart meta 中存在，但 Web skin 未实现；需确认 BML/贴图是否齐全。
6. **音频同步**：本轮 P3563 录像无音轨；逆行/重置音效只做了文件哈希和 Playwright 请求断言，未做音画同步。
7. **移动端完赛/末圈**：844×390 只验了行驶/暂停/恢复；FINAL LAP、结算、回房未在横屏手机尺寸复验。
8. **加载/重试原版视觉**：只有 0.90 s/1.05 s 转场采样，没有独立加载画面；不能做像素对照。
9. **1602×927 late 缩放**：P3563 实录只做观察，没有逐元素 bbox 对齐；late 的锚点/缩放仍需实机截图校准。
10. **艺术字并行分支**：`5a5dad6b` 的产出未合入 main；本报告按 main 现状评级，合并后需重新对照 FINAL LAP/FINISH/NEW RECORD 的颜色、位置、时长。

## 12. 证据路径索引

- 对照 contact sheet（本报告入库）：`docs/research/gf3044-hud-diff-audit-evidence.jpg`（2×2：玩家参照 11.5 s/67.0 s vs Web countdown-2/last-lap）。
- 玩家参照：`work/playtests/hud-audit/player-refs/player-ref-start.png`、`player-ref-final-lap.png`；源帧 `work/playtests/BV1aXfJBREz6/execution/product/ref-frames/ref_11.5s.png`、`ref_67.0s.png`。
- 头像专项：`work/playtests/hud-audit/avatar-analysis/`（`face-states.jpg`、`turn-vs-avatar-*.jpg`、`avatar-10fps-*.jpg`）。
- 末圈时机：`work/playtests/hud-audit/final-lap-timing/f-*.png`、`sheet.png`。
- Web 现状截图：`work/playtests/hud-audit/2026-12-10-web-main-5aea1c11/`（`desktop-1024/`、`skins-1024/`、`mobile-390x844/`）。
- 主线 960×720 早期截图：`work/playtests/reference-early-hud/6d63d6b5-fpdxSw/`（`countdown-2.png`、`race.png`、`final-lap-visual.png`、`runtime.json`）。
- 移动端横/竖屏：`work/playtests/hud-audit/2026-12-10-mobile-landscape/`（`01`–`05`、`probe-log.json`）。
- GF3044 原机：`work/gf3044-ui/original/`（`01-pause.png`、`12-launch-c.png`、`16-live-racing.png`、`33-native-finish-sequence.jpg`）。
- P3563 录像：`work/playtests/hud-audit/2026-12-10-p3563-hud-audit/`（`raw/`、`frames-accurate/`、`frames-r/`、`contact-sheet-1fps.jpg`、`recording-checklist.md`）。
- 原包/清单：`public/assets/ui/gf3044/hud/manifest.json`、`public/assets/ui/gf3044/hud-late/manifest.json`、`public/assets/ui/gf3044/skins/manifest.json`；`docs/ui/gf3044-race-hud-sources.json`。
- 既有调查：`docs/research/gf3044-hud-era-survey.md`、`docs/ui/gf3044-race-hud.md`、`docs/ui/gf3044-ui-polish-assets.md`、`docs/ui/gf3044-small-ui-font.md`。

## 13. 集成分支复验（2026-12-10）

本节只记录本审计下发后，在 `integration/reference-early-hud-art`（基于 `feat/reference-early-race-hud@e42f2c7d`，合并 `feat/gf3044-hud-era-art@60805f06`）上实际复现与处置的条目。未在集成分支复现的旧 main 差异不再修改。

| 审计项 | 集成分支实际表现 | 处置 / 证据 |
| --- | --- | --- |
| 倒数 2 的圈数 | 普通入口选「早期」，真实倒数 2 时显示 `0/2` | `Hud.show()` 对 `early-ref` 使用 `setLap(0, targetLaps)`；`hud-era.spec.ts` 自然入口用例在 960×720、1024×768、844×390 断言 |
| 倒数 2 的仪表/气槽/赛道卡 | 速度 `000`、N₂O `aria-valuenow=0`、无赛道预览卡 | 同一自然入口用例断言；早期外观隐藏 `.grid-preview` |
| 早期 layout 比例 | 倒数中心 50.50%；START 宽 56.50%、中心 50.70%、按 542/78 渲染（960×720 为 542.39×78.05）；素材裁去透明边距后 alpha 内容为 222×68，可见字铺满容器；FINAL LAP 宽 45.00%、中心 30.00%；FINISH 宽 39.60%、中心 30.90% | 三档视口 Playwright 断言、alpha bbox 测试与 `metrics.json` 均命中；START 与圆表 `overlapPx=0`，844×390 圆表下移到 449em 且不压触控踏板；960×720 QA 由 `qa-integration.mjs` 补 |
| GO 后圈数 | GO 后自然变为 `1/2`，跨过起点线后为 `2/2` | `game.ts` 原有起点事件链未改；自然入口用例断言 0→1，再用真实路线位置注入跨线到 2（不是完整跑完一圈） |
| 末圈英文 vs 最佳单圈通知 | 集成前两者可同时出现；集成后在 `showFinalLap()` 清除圈时通知 | `hud.ts` 的 `showFinalLap()` 清 `noticeTimer` 并移除 `is-visible`；自然入口用例断言 `[data-race-notice]` 隐藏 |
| FINAL LAP 时长 | 早期 1000 ms（参照帧 66.75–67.75 s），后期 700 ms + 300 ms 退出（GF3229/P3415/P3563 `action2d` BML） | `RACE_CALLOUTS["last-lap"]` 按 `hudEra` 取 `duration`/`lateDuration`；Playwright 用 MutationObserver 实测可见时长 |
| Xun 仪表 | 未在集成分支复现，按主 Agent 口径单列 | 不扩入本批；保留本审计 P1 记录 |

`START` 显示时长本批未改：早期参照只能证明 GO 后 0.62 s 仍可见，没有消失帧；后期 BML 的 `showLength 3900` 与 Web 1.3 s 隐藏仍是不一致项，留待单独按版本时序验收。

复验命令与结果：`npx tsc --noEmit` 通过；早期清单 `--check --rerender`
37/37、后期清单 `--check` 27/27；`hud-era` 14/14；`race-hud`、
`practice-transitions`、`race-feedback`、`gf3044-ui-polish` 合计 16/16
（`race-feedback` 首次合跑暴露测试内重复 `listen()`，修正后单跑通过）。
截图和 `metrics.json` 在
`work/playtests/reference-early-hud/integration-2026-12-10/`；
FINISH 颜色仍为蓝青近似，NEW RECORD 仍缺青色英文源（正确参考帧 121.0 s）。
