# 参考图早期 HUD 资产定位里程碑（只读调查 + 实现规格）

- 日期：2026-12-10
- 分支：`feat/reference-early-race-hud`（基于 main `6d63d6b5`）
- 目标口径：以用户两帧参考图为准，`early` 菜单项显示该“早期拟物 HUD”外观；`late` 保留 GF3229 扁平，不受速度频道/车型影响。全部工作只读：未改 `src/`、`public/assets/`、`scripts/`，未启动游戏客户端，未提交原版二进制。
- 前置更正：本文取代旧调研 `docs/research/gf3044-hud-era-survey.md`（docs 分支 `d65e2335`）中“GF3044 classic 即早期 HUD”的结论；该文档 §3/4/§8 残留口径由主 Agent 在主线集成时统一更正，本文不重复修改。

## 一、结论速览

每个 HUD 元素按三档定论：**match**（原版同款，可直接导出）、**approx**（原版同族/结构一致但非逐像素同款，需在清单注明差异）、**missing**（五个已安装版本内确无同款，需复现或另寻来源）。

| 参考图元素 | 结论 | 最可用原版来源（archive:entry） |
| --- | --- | --- |
| 左上名次 1st/2nd（橙黄渐变+描边） | **approx** | `stage_LeagueGameFinalTeam.rho:1st_yellow@zz.png`（金 1st，53×31）；`2nd_yellow@zz.png`（60×33）；同族备选 `stage_00000.rho5:stage/common/aw_02@zz.png` 中 1st–8th 橙色渐变字行、`stage/aiItemTeamGame/1st_01@zz.png`（银灰 1st STAGE，不匹配） |
| 名次下方圆形车手头像 | **missing（2D 同款）→ 3D 复现** | 无同款 2D 动态头像；用玩家实际装备的原版车手模型正面渲染+转向动画复现（见 §七）。2D 原版后备：`stage/gameFinalIndi/<char>2/3/F42/F43@zz.png`（64×64）、`stage/aiItemTeamGame/bazzi.png`（66×59） |
| 右上 LAPS/TIME/BEST 白字黑边标签 | **approx** | `stage/bossGame/aw_01@zz.png`（256×256）内含白色 LAPS/TIME/BEST 字样；`laptime_{lap,time,best}@zz.png`（80×22）为 GF3044 扁平版标签（字形不同） |
| 右上黄/橙数字（圈数/计时/最佳） | **approx** | `stage/common/aw_02@zz.png`（512×128）黄色数字行（0-9 / :）；`time_num.png`（165×17，五版同源）；`stage/common/big_num2.png`（473×52，白红）；`digit_rank_yellowb.png`（220×26） |
| 右下圆形机械指针表（银圈/蓝红弧/红针/0..300） | **missing（精确同款）** | 最近似原版：`stage/f1Game/aw_01@zz.png`（339×316 圆表，银圈+红针+KM/H，刻度 0..350）；`stage/bossGame/aw_01@zz.png`（256×256，含 LUCCI/km/h/LAPS/TIME/BEST）；反例：`gui/tachometer/default/tachometer.png`（239×198，五版同 SHA，黑青 BGP 电子表） |
| km/h 三位白数字 + km/h 黄字 | **approx** | 数字 `aw_02@zz.png` 白字行；km/h 字样 `bossGame/aw_01@zz.png`（黄字黑边） |
| LUCCI 黄字 + 黑色里程窗 | **approx** | `bossGame/aw_01@zz.png` LUCCI 黄字黑边（#ffce00 系，与参考 #f9b904 同族）；里程数字 `aw_02@zz.png` 白字行 |
| 底部 N₂O 槽（蓝底/橙红渐变/右端 N₂O 灰牌） | **match（结构）** | `stage/speedIndiGame/n2o_solo*.png`（198×26 四件套，五版逐字节同源，d8929d98/4017136a/39318958/bad781cd） |
| 透明黑底大地图 + 黄色自车三角指针 | **match（结构）** | `stage_00000.rho5:stage/common/minimap.1s`（me 三角/other 星形/kart00-07 标记/xt_minimap 纹理）；视频用黄色指针，gf3044 数据内 me 材质 emissive 为 0xFF2A00FF（蓝紫），颜色差异见 §3.6 |
| 金色 3D 倒数 “2” | **match** | 已由 `feat/gf3044-hud-era-art` 提供：`s_03@cn.png` 帧 2（169×77），见 §十三 |

## 二、参考图精确测量（960×720 帧坐标，x=160 偏移前的视口）

两帧 = `work/playtests/BV1aXfJBREz6/execution/product/ref-frames/{ref_11.5s,ref_67.0s}.png`（SHA 与用户附件逐字节相同，见旧调研第 0 节）。

| 元素 | ref_11.5s bbox (x,y,w,h) | ref_67.0s bbox | 关键颜色（fill/描边） |
| --- | --- | --- | --- |
| 名次文字 | (40,102,76,84) | (40,104,66,67) | 奶油白 #f8e09f / 黑描边 #000；11.5s 帧受绿色背景干扰测得橙绿混合 |
| 头像圆 | (42,160,76,80) | (42,160,76,80) | 两帧位置一致；11.5s 黄盔+墨镜、67s 黑发抬头，姿态不同 |
| LAPS 行标签/数字 | 标签 (685,42,95,20)；数字 (770,38,72,24) | 标签 (660,42,107,15)；数字 (784,38,58,18) | 标签白 #e5f7fc + 黑描边；数字橙黄 |
| TIME 行 | 标签 (663,60,97,30)；数字 (751,58,182,46) | 标签 (679,74,81,15)；数字 (751,70,189,34) | 同上 |
| BEST 行 | 标签 (620,107,120,43)；数字 (735,102,225,48) | 标签 (620,100,120,43)；数字 (735,102,225,48) | 同上 |
| 表盘外圈 | (739,494,162,162) | (764,437,185,185) | 同心白/黑/蓝环，右上红弧段 |
| 表盘面 | (762,517,116,116) | (779,452,154,154) | 刻度 0/60/120/180/240/300；面内深色 |
| km/h 数字 | (841,595,109,64) | 同区 | 白色 #fff + 黑描边 |
| km/h 单位 | (770,602,86,90) | (786,682,106,23) | 黄 #fbbc07 + 黑描边 |
| LUCCI 字样 | 表盘下方 | (780,560,102,139 区域) | 黄 #f9b904/#fbbc07 + 黑描边 |
| 里程窗 | (693,640,137,61) | (693,640,137,70) | 黑底白字 “998950/998960” |
| N₂O 槽 | (352,645,279,58) | 同区 | 蓝底、白描边、橙红渐变填充 #fc7f00→#fca406 |
| N₂O 右端灰牌 | (332,688,55,24) | 同区 | 灰牌 + 白 “N₂O” + 两个小图标（非 No.69） |
| 小地图黄三角 | (779,438,76,43) | (590,304,58,78) | 黄 #f08d52 系，半透明黑底大地图上 |
| 顶部左角面板 | (28,8,118,78) | (32,10,138,80) | 录像方水印与游戏 UI 面板重叠，不作为 HUD 资产 |

## 三、逐元素资产清单

所有 SHA-256 为归档内解压字节哈希；尺寸为 PNG IHDR。

### 3.1 名次 1st/2nd

| archive:entry | 尺寸 | 字节 | SHA-256 | 比对 |
| --- | ---: | ---: | --- | --- |
| `stage_LeagueGameFinalTeam.rho:1st_yellow@zz.png` | 53×31 | 2743 | `7b3f7b91dad9b8e3b11758b592a608f78e5b6a350e9e96d7f32f26dc2a73c4b2` | 金色 1st、白+橙描边；参考图为橙黄+黑描边，**approx**（描边色差） |
| `stage_LeagueGameFinalTeam.rho:2nd_yellow@zz.png` | 60×33 | 2935 | `2477a97dfc02709c242f35328a845109d31febf1624a44ac7fb0ea736822cafc` | 金色 2nd，同族；实装名次 1→2 用它 |
| `stage_LeagueGameFinalTeam.rho:1st_red@zz.png` | 53×31 | 2584 | `c8ffdba4291716db6a32e25ca3873219f42d86e19c50ae341764bdc83b765fa4` | 红 1st（同族色变体） |
| `stage_00000.rho5:stage/common/aw_02@zz.png` 中部 1st–8th 行 | 512×128（图集） | 41665 | `f74d2901fc822232cd864695cf7023d5367f279147d4daf59956ebf4a2bf4635` | 橙→黄渐变 + 黑描边 + 投影，与参考“1st”着色风格最接近；单字形约 56×65，比参考在屏尺寸大，**approx** |
| `stage_00000.rho5:stage/aiItemTeamGame/1st_01@zz.png` | 105×24 | 5356 | `423bb3b16fab2ebc…`（见 `/tmp/hud-era/early2/manifest.json`） | 银灰 “1st STAGE”，**不匹配** |
| `stage_00000.rho5:stage/bossGameFinal/rank1..4.png` | 49×49 | — | 见 manifest | 橙色 rank 徽章，供交叉参照 |

来源说明：`stage_LeagueGameFinalTeam.rho` 位于 `work/client/Data/`（P3563 时代单包）；`1st/2nd/3rd_{yellow,red,blue,green}@{zz,tw}` 共 24 张。参考帧的 1st 未随帧变化（非动画），只是位置固定的文字牌。

### 3.2 头像（区分三类）

1. **名次标记**：`digit_rank_*`、`playerSymbol1/2.png`（18×18）、`rank_slot_*`（18×18）——是排名槽标记，不是头像。
2. **2D 图**：原版确有按角色的 2D 脸：
   - `stage_00000.rho5:stage/aiItemTeamGame/bazzi.png` 66×59，9372 B，SHA `8fbb2d480b55c8e6944ae62f42b3480104c17b2c581349dd8498d61678508ce7`
   - `stage_00000.rho5:stage/gameFinalIndi/*` 738 张（含 81 张 64×64 角色脸：`<char>2/<char>3/<char>_F42/<char>_F43@{cn,tw,zz}`，如 `bazzi2@zz.png` 64×64 SHA `bb2fc834…`）
   - 这些是结算/展示用静图，**不是**视频中随姿态变化的头像。
3. **实际选装车手动态正面**：视频两帧头像姿态不同（11.5s 黄盔墨镜平视、67s 黑发抬头托腮），且头像内容随玩家角色变化 → 判定为 **3D 车手正面实时渲染**，2D 图集不存在。复现方案见 §七。

### 3.3 LAPS/TIME/BEST 标签与数字

| archive:entry | 尺寸 | 字节 | SHA-256 | 比对 |
| --- | ---: | ---: | --- | --- |
| `stage_00000.rho5:stage/bossGame/aw_01@zz.png` | 256×256 | 66341 | `a8ae62bb145f83ac233c9244f3b5108d10da9d4e5cd9d28b013231708a57a19e` | 内含白色 LAPS/TIME/BEST、黄字黑边 LUCCI/km/h；作为整套图集最接近参考风格，**approx** |
| `stage_00000.rho5:stage/speedIndiGame/laptime_time@zz.png` | 80×22 | 2438 | `7d85a6fb674cc6e4c1e4762bac671d31000f483277e3e44f4d98f8ccc9b193fb` | 扁平版 “TIME” 标签（白字黑边），字形与参考近似 |
| `stage_00000.rho5:stage/speedIndiGame/laptime_best@zz.png` | 80×22 | 2571 | `3326823ebf052d998a24fc448c5e72fbe68e91b81e6706610d0ddb63e2dc2429` | 同上 “BEST” |
| `stage_00000.rho5:stage/speedIndiGame/laptime_lap@zz.png` | 80×22 | 2537 | `b7054c7e9c2cdea194d4cf3f2c9f3dfe8d770b39f03667c39f7ac73c0f843c2c` | 同上 “LAP” |
| `stage_00000.rho5:stage/speedIndiGame/time_num.png` | 165×17 | 4893 | `09737a3bfb2bdbac5d8cc42c2e02fff96822497db50d2b09d61c46e95310d94b` | 计时数字条（15×17/字），五版同源 |
| `stage_00000.rho5:stage/speedIndiGame/big_num.png` | 430×52 | 16282 | `3de4eda4eac5d1838b2185959ae7b722716b3c52eaeff386eaa24c481d4f2633` | 大数字条（圈数 1/2） |
| `stage_00000.rho5:stage/common/aw_02@zz.png` 黄色数字行 | 512×128 | 41665 | `f74d2901…`（同上） | 黄色 0-9 + “/” + “:”，与参考 TIME/BEST 数字色调最接近 |
| `stage_00000.rho5:stage/common/big_num2.png` | 473×52 | 17635 | `5579cef375d758b81227ab594549e1a73932ca01f1d88dae5e901ead9c5c7e40` | 白红数字（竞速大字），备选 |

### 3.4 右下圆形仪表 + km/h + LUCCI + 里程窗

| archive:entry | 尺寸 | 字节 | SHA-256 | 比对 |
| --- | ---: | ---: | --- | --- |
| `stage_00000.rho5:stage/f1Game/aw_01@zz.png` | 339×316 | 73169 | `b09f90dbb46ec807f4500db1e984f57b14204696a578384e75db032c50f16690` | 最接近的圆表：金属银圈、红针、红色 0..350 刻度、KM/H、数字速度显示、N₂O 与 LAPS/TIME/BEST 菜单；面盘红黑 vs 参考深蓝白，刻度上限 350 vs 300，**approx** |
| `stage_00000.rho5:stage/bossGame/aw_01@zz.png` | 256×256 | 66341 | `a8ae62bb…`（同上） | 同心灰/蓝/青环+红紫标记圆表 + LUCCI/km/h/LAPS/TIME/BEST；参考表盘最近的结构件，**approx** |
| `gui_00000.rho5:gui/tachometer/default/tachometer.png` | 239×198 | 192295 | `88b052218a0950df875c44702a969c1e4532aebfbf17fbe7fb5d17eeabe487db` | **反例**：黑青底+BGP 字标+电子数字排，五版本逐字节同 SHA，不是参考表 |
| `gui_tachometer/{v1,xun,nine,nine_lodi}/*` | 多种 | — | 见 manifest | V1/XUN/NINE 皮肤均为扁平分件（gauge 弧段/数字条），无机械圆表 |
| `stage_00000.rho5:stage/speedIndiGame/tacho.png` | 146×32 | 4067 | `0abd8caa356b4ce4e78d2a2bf965aa45b3ad74931682b806415316c5613516fb` | 五版同源扁平数字条（现 Web early 用） |

定位结论：旧客户端的 `stage/speedIndiGame/aw_01@zz.png`（圆形表）与 `aw_02@zz.png`（数字图集）是经典仪表组合；五个已安装版本中 speedIndiGame 已不含 `aw_01`（只有 bossGame/f1Game 保留圆表，common 保留 `aw_02`）。**参考视频的精确表盘（0..300、蓝红弧、LUCCI 里程窗）在五版中未找到同款**；最近可导出原版为 f1Game/bossGame 两张 aw_01。

### 3.5 底部 N₂O 槽

| archive:entry（gf3044 `stage/speedIndiGame/`，其余四版同 SHA） | 尺寸 | 字节 | SHA-256 |
| --- | ---: | ---: | --- |
| `n2o_solo.png` | 198×26 | 4580 | `d8929d9855ab9990bb253e5c59ea6059a77d2236e2fe74bab13d173614dc7b96` |
| `n2o_solo_bar.png` | 198×26 | 3031 | `4017136a9fe6cf20d9127959f9f6f1251cd87d4bb826c193ab319ffc8392b42c` |
| `n2o_solo_full.png` | 198×26 | 4792 | `3931895852a30a333c00cf6c609fa3dcb0247cf6228035292832aa70632c4e12` |
| `n2o_solo_marker.png` | 8×22 | 1220 | `bad781cda1329c3ed0dd06d043d08b50a54ff50c678a4df72f66a9307c8e3d0d` |

比对：底槽深蓝、白描边、白→黄→橙→红→粉渐变填充，与参考槽同族；右端灰牌 N₂O（下带两个小图标）参考图尺寸约 55×24（屏内），原版四件套无该灰牌分件——灰牌来自参考图所在旧版本，属 **approx**（槽体 match，灰牌 missing）。

### 3.6 小地图与黄色自车指针

- 结构来源：`stage_00000.rho5:stage/common/minimap.1s`（5868 B）。解析得到：`me`=3 顶点自车三角（材质 emissive `0xFF2A00FF`，蓝紫）、`other`=10 顶点星形标记、`kart00..07`=8 个 15×15 纹理块（texture `aw_01`，UV 为横向条带）、`minimap`=2048×2048 面板（texture `xt_minimap`，alpha scalar 0.3，UV 8×8 重复）。
- 视频两帧（11.5s/67.0s）右中部都有半透明黑底大地图 + 黄色三角指针（bbox 见 §二）；与 `minimap.1s` 的 me/other/xt_minimap 结构一致，**结构 match**。
- 差异：视频指针为黄（#f08d52 系），gf3044 数据内 me 材质为蓝紫；黄色指针配色按视频复现并注明（或确认为旧版材质差异）。
- 赛道图：`xt_minimap.png` 按赛道存放，旧四图（gf3044 `track_00001.rho5`）village_R01 `5cffdf17…`、forest_R02 `c59c0095…`、desert_R01 `6078d667…`、ice_R01 `a7242d9b…`，均 256×256（Web 已按赛道加载 minimap）。
- `aw_01` 纹理引用未在 speedIndiGame 包中找到（仅 bossGame/f1Game 有同名字图），kart 标记条带需按 bossGame `aw_01@zz` 的对应 UV 或小方标记复现。

## 四、视频帧对照结论（哪一版含早期拟物 HUD）

- 参考视频的早期拟物 HUD（头像+圆表+LUCCI+黄指针小地图+金色倒数）**不是**五个已安装版本（GF3044 经典画面版/GF3229 宽屏版/P3415/P3563/深海之城）中的任何一套；五版的 `stage_speedIndiGame` 仪表族只有扁平数字条（`tacho.png`+`속도_num.png`），与参考圆表不符。
- GF3044 是**最接近的资产母体**：`stage/common/minimap.1s`（小地图结构）、`stage/common/aw_02@zz`（1st–8th+黄数字图集）、`stage/{f1Game,bossGame}/aw_01@zz`（圆表+LAPS/TIME/BEST+LUCCI 图集）、`n2o_solo*` 四件套，全部来自 GF3044（GF3229 同 SHA 保留）。因此推荐版本 = **GF3044 经典画面版**，按 §五 计划导出。
- 视频帧对照的逐元素 bbox/颜色证据在 §二 与 `/tmp/hud-era/compare/ref_analysis.json`、`ref_bboxes.json`；裁片在 `/tmp/hud-era/compare/ref-parts/`。

## 五、导出计划（不重绘，原版资源）

> 已按本节落地（见 §十二）。实际导出清单与本节初稿的差异：
> - `laps_labels.png`（f1Game `[200,92,240,132]`）像素级复验为斜向图形，废弃；
>   LAPS/TIME/BEST 三个竖排标签改裁自 `stage/bossGame/aw_01@zz.png` 的
>   `[168,176,233,194]`/`[158,194,233,212]`/`[158,212,233,233]`（灰字黑描边，透明底）。
> - `rank_ordinals.png` 初裁 `[244,34,508,88]` 只含 5th–8th；已改裁
>   `[0,34,508,88]`（508×54，完整 1st–8th，格宽 62，字形起点
>   x=[2,68,130,190,255,316,378,443]）。
> - 名次牌最终用 aw_02 序号行（橙渐变+黑描边，覆盖真实名次 1–8），未用
>   League 金色 `1st_yellow/2nd_yellow`。
> - 2D 头像只导出 `gameFinalIndi/<id>2@zz.png` 中确实存在的 14 个角色 id。

1. 在 `scripts/gf3044/export_ui.py` 同型清单文件中新增一个 manifest（建议 `public/assets/ui/gf3044/hud-early.manifest.json`），用现有 `package_entries` 机制引用（archive, entry, sha256, output, 可选 crop）：
   - `stage_00000.rho5`：`stage/common/aw_02@zz.png`、`stage/f1Game/aw_01@zz.png`、`stage/bossGame/aw_01@zz.png`、`stage/speedIndiGame/{n2o_solo,n2o_solo_bar,n2o_solo_full,n2o_solo_marker,laptime_*,time_num,big_num,digit_rank_*}.png`
   - `stage_LeagueGameFinalTeam.rho`（`work/client/Data/`）：`1st_yellow@zz.png`、`2nd_yellow@zz.png`
   - 输出到 `public/assets/ui/gf3044/hud-early/`（与原 `hud/`、`hud-late/` 并列，隔离）。
2. provenance：`docs/asset-provenance.md` 记录每一条的 archive SHA、entry、解压 SHA 与决策（match/approx/missing）；`public/assets/ui/gf3044/hud-early/manifest.json` 记录同表。
3. 缺省回退：early 资源整组加载（仿 `src/ui/hud-era.ts` 的 `HUD_LATE_ASSETS` 整组模式），任一张失败 → 整组回退现 early（GF3044 classic）或 late，不半混搭；见 §六。
4. 不导出：原版二进制不提交入库（`.rho/.rho5` 保持在 `work/` 缓存，仅导出 HUD 用 PNG 子集，按项目既有 `public/assets/ui/gf3044/` 惯例）。

## 六、赛前切换设计（不新增首屏）

1. **入口**：主线已有练习房“早期/后期”按钮（`src/ui/menu.ts` 练习房设置区，era 切换）。新实现只改 `early` 的皮肤内容为参考图外观；菜单文案/位置不动，不加新首屏。
2. **持久化 key**：沿用 `kart-rider-remake.menu-hud-era.v1`（`src/ui/hud-era.ts`），值 `"early"|"late"`。
3. **运行时换肤**：`Hud` 按 `session.hudEra` 在 `race-hud.css` 挂 `data-era="early-reference"` 样式域；early=新参考图皮肤（名次牌+头像+圆表+LUCCI+N₂O+小地图），late=现 GF3229 扁平，互不共享位图。
4. **隔离**：新皮肤 CSS 类前缀 `race-hud.era-early-ref`，所有背景图指向 `hud-early/`；不触碰 `hud/`（classic）与 `hud-late/`（late）现有文件与样式。
5. **加载与回退**：整组 `HUD_EARLY_REF_ASSETS` 预加载（仿 `HUD_LATE_ASSETS`），失败整组回退 classic early；`isHudEra`/存储格式不变。
6. **名次数据**：`1st/2nd` 使用共享接口 `Hud.setStandings(position,total)`（影子组 4e54fc76 已在 `.worktrees/time-trial-ghost/src/ui/hud.ts` 起草），不把参考帧的 “1” 写死。
7. **普通早期待发态**：显示 `000` 指针盘与 `0/2` 圈数，且层级在赛道缩略图之上。

## 七、动态头像：3D 原模型渲染复现（无 2D 帧序列）

- 证据：两帧头像内容随玩家角色、姿态不同（11.5s 黄盔墨镜、67s 黑发抬头托腮）；全库无同款 2D 头像帧序列（§3.2）。不能从两帧静图推断转向联动，但角色渲染管线已具备转向动画数据：
  - `src/game/character-model.ts`：`RIDER_CLIPS = { forward:"f40", steerLeft:"f41", steerRight:"f42", lookBackLeft:"f45", lookBackRight:"f46" }`，`loadCharacterModel()` 加载当前选装角色。
  - `src/game/kart-view.ts`：`visualSteer`（`-1..1` 平滑值）、`updateRider(state, steer, dt, snap)` 已按 steer 在 f40/f41/f42 间混合。
- 复现方案：HUD 头像 = 独立小视口渲染当前角色模型正面（相机在角色面部正前方），动画状态用 `KartView.visualSteer`（或 `InputController.snapshot().steer`）驱动 f40→f41/f42 权重：`|steer|<0.15`→f40；左→f41；右→f42，混合时间 ~0.12 s；起步/待发用 f40。标注为“原版模型+原版动画的复现件”（来源 GF3044 `character_00000.rho5` 导出管线）。
- 后备（低端路径）：`stage/gameFinalIndi/<char>@zz.png` 64×64 2D 脸 + 倾斜/翻转模拟转向，作为加载失败回退。

## 八、未找到/缺失与风险

- **缺失**：① 参考视频精确款圆形表盘（`stage/speedIndiGame/aw_01@zz.png` 旧版，0..300+蓝红弧+LUCCI 里程窗）；② N₂O 右端灰牌（N₂O+两图标）分件；③ 参考款名次牌的黑色描边版本（现有金色牌为白/橙描边）；④ 2D 动态头像帧序列（判定不存在，改 3D 复现）。
- 风险：圆表若用 f1Game/bossGame `aw_01` 拼装，面盘配色/刻度上限与参考不同（需标注为“同族原版分件复现”）；`minimap.1s` 的 aw_01 kart 标记纹理在五版中未定位到 speed 游戏包同款。
- 已排除：`gui_tachometer/default/tachometer.png`（五版同 SHA 88b05221…，黑青电子表）不再视为候选。

## 九、需要用户确认的点

1. 圆表接受“f1Game/bossGame aw_01 原版图集分件拼装复现”（面盘色/刻度 0..350 与参考 0..300 有差异），还是等待更旧客户端的 `aw_01`？
2. 名次牌：用金色 `1st_yellow/2nd_yellow`（白橙描边）还是从 `aw_02` 1st–8th 行裁剪（黑描边但字形大）？
3. 头像：优先 3D 复现（推荐）；2D 后备（64×64 静脸）是否需要在回退路径。
4. 小地图指针颜色：按视频黄色（推荐，标注材质差异）还是按 `minimap.1s` 蓝紫 emissive。

## 十、待补实机截图（等主 Agent 协调，本任务不启动客户端）

- GF3044 实机进任意竞速房，开地图模式，截小地图指针颜色与布局（核对黄/蓝紫）。
- GF3044 实机 f1Game/bossGame 模式截图，核对 `aw_01` 圆表实际渲染布局。
- GF3044 实机 gameFinalIndi 结算头像展示，核对 64×64 脸的选用逻辑。

## 十一、证据索引

- 参考帧与 QA：`work/playtests/BV1aXfJBREz6/execution/product/ref-frames/`、`work/playtests/reference-early-hud/6d63d6b5-fpdxSw/`
- 五版清单：`work/hud-era-survey/inventory/*.json`、`work/gf3044-ui/inventory/*.json`
- 本轮扫描与候选：`/tmp/hud-era/early2/{manifest.json,skins-bml.txt,gauge-candidates/,lap-candidates/,faces/,sweep.txt,sweep2.txt}`
- 参考帧测量：`/tmp/hud-era/compare/{ref_analysis.json,ref_bboxes.json,ref-parts/}`
- gui_tachometer cotton/bike 分件比对：`/tmp/hud-era/compare/cotton-bike/{verdict.json,compare_sheet.png,parts/,extra_metrics.json}`
- 本轮实现 QA：`work/playtests/reference-early-hud/era-early-ref/`（三分辨率 countdown/racing 截图、boxes.json、与参考帧并排 `compare-*.png`）与 `work/playtests/reference-early-hud/hud-early-assets-sheet.png`
- 旧调查（已被本文件修正）：`docs/research/gf3044-hud-era-survey.md`（docs 分支 `d65e2335`）

## 十二、实现落地（2026-12-10，只读约束内的运行时接入）

提交链（分支 `feat/reference-early-race-hud`，基线 main `6d63d6b5`，已普通 push）：

- `e1590c60` → `c0e738c9` → `88ac8782` → `a4f87ed9`：`public/assets/ui/gf3044/hud-early/`
  （30 张 PNG + `manifest.json`，来源/entry/crop/SHA 全量记录，`--check` 全绿）。
- `b35b4626`：运行时接入（`src/ui/hud-era.ts`、`src/ui/hud.ts`、
  `src/ui/race-hud.css`、`src/game/game.ts` 各 1 行会话字段与 steer 驱动）。

### 12.1 行为

- 菜单练习房“早期”不再显示 GF3044 classic，而是参考图外观
  （`data-hud-era="early-ref"` 样式域）；“后期”保持 GF3229 不变。
- `HUD_EARLY_REF_ASSETS` 整组预加载；任一张失败 → 整组回退 GF3044 classic
  early（无 `data-hud-era`，与 late 的 `textureState="missing"` 机制对称）。
  已验证：中断 `hud-early/gauge.png` 后进入比赛，`data-hud-era` 为 null 且
  名次板回到 `hud/big_num.png`。
- 名次板接 `Hud.setStandings(position, total)`（与影子组
  `.worktrees/time-trial-ghost/src/ui/hud.ts` 草稿同签名）；`show()` 默认
  `(1,1)`，1st–8th 用 aw_02 序号行，不写死参考帧的 “1”。
- 早期待发态：`setLap(0, targetLaps)` 显示 `0/2`、速度 `000`，表盘在赛道
  缩略图上方（early-ref 隐藏 `grid-preview` 卡片，与参考帧一致）。
- 头像：`RiderPortrait`（内置于 `hud.ts`）用原版车手模型 + f40/f41/f42 三
  个驾姿 clip 渲染正面视口，`Hud.setRiderSteer(steer)` 由
  `game.ts` 的 `input.snapshot().steer` 驱动（f40 直行、f41/f42 左右转向，
  `|steer|` 为混合权重，平滑时间 ≈0.07s）。模型不可用或非 exported 角色时
  回退 `hud-early/faces/<id>.png`（原版 64×64 gameFinalIndi 脸）。
- 右下仪表：bossGame `aw_01` 圆盘（132×132，蓝色环+红弧+银圈）缩放 1.4 倍，
  白色 `000` km/h 三位数（speed_num 条）、km/h 标签、LUCCI 黄字、黑窗里程
  `000000`（无 LUCCI 数据源，静态零值，待接数据）。
- 右上：LAPS/TIME/BEST 标签（bossGame aw_01 裁块）+ aw_02 橙黑数字条
  （`time_digits.png` 逐字形 offset）+ 冒号（`lap_digits.png`）。
- 底部：N₂O 槽四件套拉伸至 277×36 + 右端灰牌（CSS 灰底 + `n2o_label.png`
  白字 + marker 两小图标）；小地图自车箭头以 CSS filter 改黄（sepia+hue）。

### 12.2 与原图的已注明差异（复现件口径）

- 圆盘：参考为 0..300 蓝面+LUCCI 里程窗精确款，五版确无同款；现用
  bossGame 圆盘（approx），刻度/弧段不同，标注“同族原版分件复现”。
- 指针：五版无独立 needle 分件；用 CSS 红色细长条按 0..300 映射角度
  （-120°..+120°），随 `setSpeed` 旋转。这是唯一非位图的重绘件。
- LAPS/TIME/BEST：bossGame 原字为金属灰（参考为白），黑描边一致。
- km/h 单位：f1Game 原字为橙（参考为黄）。
- 里程窗数字用 aw_02 黄数字条（参考 #fbba03 同族），数值暂无来源。
- 头像帧构图随角色模型包围盒计算（面部高度/正面 -Z 朝向按 dao 实测校准），
  其他角色需逐个体验微调。
- 金色 3D 倒数、FINAL LAP、FINISH 已由艺术字分支并入（§十三）；NEW RECORD 仍缺参考的青色英文源。

### 12.3 cotton/bike 表分件结论（主 Agent 验收新证据）

- 参考两帧的表盘**不是** `gui_tachometer/cotton/cotton@zz.png` 或
  `bike/bike@zz.png` 这套：bike 更接近（面域色交集 0.398/0.401 vs cotton
  0.305/0.327），但两者刻度 0..350、绿/青单位与里程窗、绿/青 `N2O` 与参考
  （0..300、黄 km/h、黄 #fbba03 里程、红 N₂O 灰牌）不符，仅渐变填充同族。
- 其 LUCCI 字为白/银、里程为 7 段数码管，均不优于已选 bossGame LUCCI
  （黄字黑边，评分 0.706 最高）；因此维持 §五 选件，未复用 cotton/bike 分件。
- `@cn` 与 `@zz` 仅 LucciNum 读数区有差异（cotton 554 px、bike 687 px），
  其余逐字节相同；`@cn` 为“金币”含义读数，非金色表盘。
- 证据：`/tmp/hud-era/compare/cotton-bike/`（verdict.json、compare_sheet.png、
  parts/、extra_metrics.json）。

### 12.4 验证与遗留

- 验证：`npx tsc --noEmit` 通过；`npm run build` 通过；Playwright（Vite
  临时端口，不占 5173）在 960×720 / 1024×768 / 844×390 三分辨率截
  countdown/racing 两态，与参考两帧并排见
  `work/playtests/reference-early-hud/era-early-ref/compare-*.png`；
  `portrait=3d`、`era=early-ref` 三分辨率均成立；整组回退验证通过。
- 测试已在本分支更新（见 §十三）：`tests/hud-era.spec.ts` 改为
  `data-hud-era="early-ref"` + `hud-early/` 路径，并覆盖自然入口、回落、
  后期与横屏；需要 classic 布局的既有套件在入口中断一个 `hud-early` 资源，
  固定走回退路径。
- 待接：真实名次（影子组 `09a668e2`，接口兼容）、LUCCI/里程数值源、
  NEW RECORD 青色英文源、START 时长、实机截图仍按 §十 待补。

## 十三、艺术字合流与验收收口（2026-12-10）

集成分支 `integration/reference-early-hud-art` 从 `e42f2c7d` 起，合并
`origin/feat/gf3044-hud-era-art@60805f06`（合并提交 `1f66b7bd`），并 cherry-pick
旧 main 审计 `28363962`（已在审计文件头标注其基线只到 `0ebfe63c`）。未合
`main`，未占用 Windows 客户端或 5173。

### 13.1 共用 manifest 与预加载

- `public/assets/ui/gf3044/hud-early/manifest.json` 现同时记录早期拟物 HUD
  分件与早期倒数/callout：35 张 PNG + 2 张网格重建，共 37 个输出；单一
  `outputBase="../../"`，原 `countdown/`、`race/callouts/slices/` 路径不变。
  `python3 scripts/gf3044/export_ui.py --archives … --manifest
  public/assets/ui/gf3044/hud-early/manifest.json --public-root public/assets/ui
  --check --rerender` 输出 `Verified 37 UI images`。
- `HUD_EARLY_REF_ASSETS`（16 张）整组预加载；任一张失败 → 整组回退 classic
  early（无 `data-hud-era`）。`HUD_LATE_ASSETS` 扩为 27 张（20 张 HUD + 4 张
  late 倒数 + 3 张 late callout），任一失败 → classic + `data-texture-state="missing"`。
- 倒数与 callout 由 `Hud.hudEra` 选择 URL：`late` 用 `hud-late/…`，其余用原
  早期 URL。因此 `early-ref` 与 classic 回退共用原版早期倒数/callout，切换
  时代不会串用后期图。

### 13.2 原包艺术字逐项结论

| 项目 | 来源 | 输出/分类 |
| --- | --- | --- |
| 倒数 3/2/1 | `stage/speedIndiGame/s_03@cn.png` 帧 1–3 | 169×77，**exact**；CN/ZZ 同帧逐像素相同 |
| START | `s_03@zz.png` 帧 4；`action2d@cn.bml` `start@zz` | 原帧 260×77 裁去透明边距后输出 222×68，**exact**；金色英文 START，ARIA 仍中文「开始」 |
| FINAL LAP | `stage/common/action/finallap@zz.1s` + `3D_final lap.dds` | 1284×179 网格重建，**exact**；粉色/黑描边与参考同源 |
| FINISH | `stage/common/action/finish@zz.1s` + `3D_finish.dds` | 825×185，**approximate**；原纹理蓝青，参考白灰，五版无同款 |
| NEW RECORD | 仅 `2d_1S_통합@cn.png` 金色中文与金色 2D 英文图集 | 194×70，**missing**；参考帧 121.0 s 为青色英文，本地无源；现用有据可查的 CN 「新纪录」切片 |

`NEW RECORD` 的缺失不是“未找到条目”而是“无同款”：manifest 的
`classification:"missing"` 与 `difference` 字段保留该口径。金色中文切片不是
参考帧的青色英文，验收时不得按同款通过。正确参考帧为 121.0 s（此前
120.5 s 的取帧尚未出现叠字），归档于
`test-evidence/gf3044-hud-era-art/references/reference-new-record-121.0s-960x720.png`
（SHA-256 `8a3c9bbbd49ccb01613e29153dfe3ba3147817545038183080dce360792ae709`）。

### 13.3 表盘、时长与起跑状态

- 表盘仍是近似：五版没有参考帧 0..300 蓝面+LUCCI 里程窗的精确圆表；现用
  `stage/bossGame/aw_01@zz.png` 132×132 圆盘（approx），红色指针是唯一
  CSS 复现件（0..300 → -120°..+120°）。cotton/bike 表分件结论见 §12.3。
- FINAL LAP 时长按版本证据分开：早期 1000 ms（参考帧 66.75–67.75 s），
  后期 700 ms + 300 ms 退出（GF3229/P3415/P3563 `action2d` BML）。不再用
  国服 1100 ms 常数同时套两版。
- `showFinalLap()` 会清除同屏的「最佳单圈/第 N 圈」通知，避免 34% 位置的
  文本通知压住 30% 的 FINAL LAP 艺术字。
- 布局按玩家参考帧收敛，并在 960×720、1024×768、844×390 横屏实测：
  倒数层中心 50.50%；START 宽 56.50%、中心 50.70%，按参考 `542/78` 宽高比
  渲染（960×720 实测 542.39×78.05、y=326.01）。START 原帧的 alpha 内容
  bbox 仅 222×68（左右各 19px、上 4px、下 5px 透明），若直接铺满会把可见字
  缩到 463×69；现按 alpha bbox 裁为 222×68 后再铺满，可见字形占满
  542.39×78.05。FINAL LAP 宽 45.00%、
  中心 30.00%；FINISH 宽 39.60%、中心 30.90%。START 与圆表矩形零相交；
  844×390 短横屏将圆表下移到 449em，同时保持右下图锚点、不越界且不压触控
  踏板。早期
  FINISH 仍是蓝青原纹理，与参考白灰为近似关系，不按同款验收。
- 普通入口三档视口实测：倒数 2 时 `0/2`、`000`、N₂O `aria-valuenow=0`、
  无赛道卡；GO 后 `1/2`；沿真实路线跨线后 `2/2` 并显示 FINAL LAP；通知隐藏；
  可见时长 1000.8/1000.5/999.4 ms。
- 跨线方式是测试用 `__kartDebug` 把车辆沿真实路线注入到 0.48/0.96/0.02 位置，
  由生产 `Game` 循环判定过线；这不是完整跑完一圈，不能表述为“全程跑圈通过”。
- LAPS 标签 UV 修正为 `[160,176,233,194]`（73×18），原 `[168,…]` 会裁掉
  L 的左缘；`laps_label.png` SHA-256 `d82b29fc4a37db839c9d8db18c47a6ef9b2b2636ade40e7610e3678de82b74a8`。

### 13.4 验证与证据

- `npx tsc --noEmit` 通过。
- `export_ui.py --check --rerender`：37/37 通过。
- `export_ui.py --archives …/gf3229 --manifest public/assets/ui/gf3044/hud-late/manifest.json --check`：
  27/27 通过。
- `npx playwright test tests/hud-era.spec.ts`：14 passed（early-ref、回落、
  retro 隔离、START alpha bbox、960×720/1024×768/844×390 自然入口、后期、
  横屏 callout、时长断言）。
- `tests/race-hud.spec.ts`、`tests/practice-transitions.spec.ts`、
  `tests/race-feedback.spec.ts`、`tests/gf3044-ui-polish.spec.ts` 首次合跑
  15 passed / 1 failed：`race-feedback` 在测试内对已启动的隔离 Vite 又调用
  `listen()`；删除该重复调用后单跑 1 passed，合计 16/16。
- HUD 测试统一经 `tests/support/isolated-vite.ts` 启动真实非零端口，
  `strictPort`、独立 `cacheDir`，并保留 4178/5173/5188/60801 不占用。
- 桌面/横屏截图与 `metrics.json`：
  `work/playtests/reference-early-hud/integration-2026-12-10/`
  （`960x720-…`、`1024x768-…`、`844x390-…` 的
  `{countdown-2,countdown-start,go-racing,final-lap,finish}.png`）。计时记录：
  `calloutMs` 999.4 / 1000.1 / 999.5。START 容器实测
  542.39×78.05、476.86×68.63、578.55×83.25（960/844/1024），三档
  `overlapPx=0`；素材 alpha bbox 为 222×68，可见字与容器同宽高。
- 旧 main 审计保留：`docs/research/gf3044-hud-diff-audit.md` 与
  `gf3044-hud-diff-audit-evidence.jpg`，文件头已标注其基线不是当前分支。

### 13.5 未覆盖与待确认

- 影子排名 `09a668e2`：本分支的 `Hud.setStandings(position,total)` 与其签名
  一致，并额外写入 `--standings-position`/`--standings-total` 与
  `data-standing-position/total`；合流时保留该接口即可，不合并该分支。
- Xun 仪表按主 Agent 口径单列，不扩入本批。
- late 的 `START` 仍按 1.3 s 隐藏，与 BML `showLength 3900` 不一致；早期参照
  只能证明 GO 后 0.62 s 仍可见，没有消失帧，本批不凭国服常数改韩服时长。
- LUCCI/里程数值源、NEW RECORD 青色英文、实机 960×720/1602×927 截图仍待补；
  121.0 s 参考帧只修正取帧时间，不代表已找到该艺术字源。
