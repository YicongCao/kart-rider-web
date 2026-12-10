# GF3044 早期/后期 HUD 时代调查与赛前切换规格（只读调查）

- 日期：2026-12-10
- 分支：`docs/gf3044-hud-era-survey`（worktree，基线 main `944c96ec507f1c176f3ebdfe0514d25a641da873`）
- 范围：只读盘点五个已安装单机版的 GUI/stage 档案与视频帧比对。未修改 `src/`、`public/assets/`、`scripts/` 或任何产品文件，未提交原版二进制；本文件是唯一交付物。
- 决策输入：用户已拍板 **HUD = TS + 原版资源，不重绘**；本文件收敛为可直接开工的实现规格（盘点 → 导出计划 → 赛前切换设计 → 动态头像 → 风险与缺失）。
- 证据（scratch，未提交）：`work/hud-era-survey/{inventory,extracted,png,video,web}/`、`work/playtests/BV1aXfJBREz6/`、`/tmp/hud-era/dims.json`。

## 0. 更正记录（2026-12-10，v2）

本文件的 v1 曾以错误的区域分析得出“视频左上不存在头像、GF3044 classic 即早期 HUD”的结论。经主 Agent 复核并逐字节比对确认，用户提供的两帧参考图就是同一视频的裁帧，v1 结论作废，更正如下：

- 两帧参考图与 `work/playtests/BV1aXfJBREz6/execution/product/ref-frames/ref_11.5s.png`（SHA-256 `b60a8f2d8c6cec46a627688cfefa1806a4f09c4e4e638ae243d5fe054449817a`，金色 2 起步帧）与 `ref_67.0s.png`（SHA-256 `78bae4d5d10078e51bb95eb58cf559fe35620ba8212d3eb3c985840a05a8979f`，粉色 FINAL LAP 帧）逐字节相同，是同一份资料，不是另一视频。
- 该视频是 1280×720 信箱式 4:3：游戏画面在 x=160..1119 的 960×720 视口（QA `runtime.json` 的 `frameCrop{x:160,y:0,width:960,height:720}` 已核实）。v1 的像素差分在 x0..160 黑边与“圆∩边框”上计算 3600 帧，区域错误，因此“无头像、无动画”的结论无效。
- 正确区域内，左上确有“名次 + 车手半身像”（约视口内左上，视频坐标需加 +160 偏移）；头像是否随转向切换不能从两帧定论，需按正确区域做多帧/全帧率重测（第 7、13 节）。
- 早期 HUD 目标外观（金色 1st/2nd、名次下方的车手半身像、白字黑边 LAPS/TIME/BEST 配黄数字、右下银蓝红机械指针表 + 三位数 + LUCCI 区、底部 N₂O 槽、粉色 FINAL LAP、透明黑底小地图黄指针）**不是 GF3044 classic**；GF3044 仅结构邻近。`gui_tachometer/default/tachometer.png`（239×198，五版同 SHA `88b052218a0950df…`）已核对为黑青底 + BGP 字标 + 电子数字排，与参考图银蓝红表盘不同款，记录为反例。
- 主线 `6d63d6b5` 已实现 era 切换（练习房“早期/后期”，early=GF3044 classic、late=GF3229 扁平），与“early 应显示参考图早期拟物外观”的新目标不同；后续在 `feat/reference-early-race-hud` 修正。参考截图：`work/playtests/reference-early-hud/6d63d6b5-fpdxSw/{race,final-lap-visual,countdown-2}.png`。
- 裁片复核（`work/playtests/reference-early-hud/6d63d6b5-fpdxSw/reference-rank-gauge.png`）：气槽右端灰牌写 **N₂O**，下方有两个小图标。头像左侧另有灰色图标。两帧车手墨镜/头盔/身体姿态明显不同，何种输入驱动（换装/转向/时间）仍待核对。
- 口径：本文“在已枚举的 stage/gui 条目与 rank BML 中未定位到”≠“五个版本全包肯定无”。头像等早期 KR 专属条目仍未排除存在于未穷举的包内，定位工作继续。
- 普通早期待发态也必须显示 **000 指针盘与 0/2**，避免贴图做对却在起跑前被赛道缩略图遮挡。

## 1. 结论摘要

| 问题 | 结论 |
| --- | --- |
| 哪一版含“早期拟物 HUD” | 目标外观以 ref_11.5s / ref_67.0s（= 用户两帧，960×720 视口裁片）为准：金色 1st/2nd、名次下方的车手半身像、白字黑边 LAPS/TIME/BEST 配黄数字、右下银蓝红机械指针表 + 三位数 + LUCCI、底部 N₂O 槽、粉色 FINAL LAP、透明小地图黄指针。**五个 CN 版本中尚未定位到全套同款**；GF3044 classic（Web 现用“早期”）仅结构邻近，不是同款；资产定位与本报告更正同步进行（见第 0、7、11 节）。 |
| 后期扁平 HUD | **GF3229 / P3415 / P3563** 三个版本的 `stage_speedIndiGame` 关键条目互相逐字节相同（空心描边大数字、30×30 名次槽、`내순위표시_1/2` 细条底、V1 仪表），构成“后期扁平”族。深海之城(2020)是混合版（一半条目与 GF3044 逐字节相同，rank/tacho BML 另有版本），不建议作为任一时代的代表。 |
| 左上动态主角头像 | **视频左上确有车手半身像（名次下方）**；v1“无头像”结论系在黑边区域分析所致，已作废。五个 CN 版本的 `rankBoard`/`ranklist_mySpot` BML 仍未找到 2D 头像条目（名次槽只有 18×18 / 30×30 方块），头像素材可能来自早期 KR 客户端的专用 2D 图集或 3D 车手渲染，待定位，见第 7 节。 |
| 转向切换 | 头像存在，但“是否随转向切换”不能从两帧定论：需在正确区域（视口内，视频坐标 +160）做多帧/全帧率差分重测。Web 端转向驱动能力完备（`InputController.snapshot().steer`、`KartView.visualSteer`、`VehicleState.roll/yawRate/lateralSpeed`），映射方案见第 8 节。 |
| 唯一违反“不重绘”的现状 | 现网 `kr-retro-l3` 复古指针盘是手写 SVG（`src/ui/retro-speedometer.ts:33` `RETRO_DIAL`）。原版替换候选 `gui_tachometer/default/tachometer.png`（239×198）已核对为黑青底 + BGP 字标 + 电子数字排，**与参考图银蓝红表盘不同款，记录为反例**，不能用作替换件；参考图表盘的原版分件仍在定位。 |

## 2. 方法与验证口径

- 档案定位沿用 `scripts/gf3044/sources.py` 与 `docs/ui/gf3044-race-hud.md` 的既有方法；只读取数与哈希使用仓库 `scripts/gf3044/rho_extract.py`、`rho5_unpack.py`（`.rho` 用 `RhoArchive`，`.rho5` 用 `read_table` + `extract_payload`），未重写解析器。
- 每行 SHA-256 是对归档内解压后条目字节的哈希；尺寸是 PNG IHDR；BML 行尺寸为 “—”。P3415/P3563/GF3229/深海之城档案经 Windows 侧 `Get-FileHash` 与本地 `shasum -a 256` 双侧一致（传输记录见 scratch）。
- 视频：`BV1aXfJBREz6.mp4`（1280×720、30 fps、131.3 s，`work/playtests/BV1aXfJBREz6/source.json` sha256 `63b76323a8…`）。抽帧 0.5 s 均匀 263 帧 + 26 张指定时刻精帧 + 左上区 3600 张全帧率裁片，程序化像素差分。`work/hud-era-survey/video/report.md` 中“左上无头像”的差分区域取在 x0..160 黑边。请使用第 0 节的游戏区坐标及原片时间点重新取样。
- 完整逐条目清单（含全部非 HUD 条目）在 `work/hud-era-survey/inventory/*.json`（stage：gf3044 113 / gf3229 128 / p3415 128 / p3563 129 / deepsea 107；gui：p3415 348 / p3563 348 / deepsea 157）。

## 3. 版本矩阵

| 版本 | GUI/stage 档案 | 档案 SHA-256 | HUD 族 | 用途建议 |
| --- | --- | --- | --- | --- |
| GF3044 经典画面版 | `stage_00000.rho5`（`stage/speedIndiGame/*`）；`gui_00000.rho5`（`gui/tachometer/*`） | stage `ab7b2e3a709fc0cc3d35d6c8ff21d0fa44a58be5ef27bdf77ce97644b3da6b14`；gui `e1bd8eaa8efc96420bfa284f90b465c7b16c03f845a4d6f2b0eb51e8696f0500` | 国服 GF3044 classic，Web 已导出 | 当前「早期」入口所用的国服资产样本；目标画面见第 0 节 |
| GF3229 宽屏版 | `stage_00000.rho5`；`gui_00000.rho5` | stage `c5c1f46626572114132bb48604a9793fe7bfd06cd507d9c843e262cba5a0a62b`；gui `a9eaca151d5a5b274074db03cf144309f5b6404c59cd5197dddf1389aa0199b3` | 后期扁平 | **后期 HUD 基准**（与 P3415/P3563 逐字节同源） |
| P3415 Launcher V2 | `stage_speedIndiGame.rho`；`gui_tachometer.rho` | stage `ea277c5a06c7750b75e6150c38fd517cf49781237ed9f40265e7067d1af87a98`；gui `af932e36dbb531d47a5805bae9f13fabdad2ed4eab00eb084dc46e318a8661fd` | 后期扁平 | 后期候选（stage 与 GF3229 同源条目一致，gui 与 P3563 完全一致） |
| P3563 专版启动器 | `stage_speedIndiGame.rho`；`gui_tachometer.rho` | stage `b51d872dbc85cd287ecc0a2d48eddec5c88546aec064c8fd2ed150d61c067074`；gui `af932e36dbb531d47a5805bae9f13fabdad2ed4eab00eb084dc46e318a8661fd` | 后期扁平 | 后期候选；`gui_tachometer.rho` 与 P3415 完全一致 |
| 深海之城 2020 | `stage_speedIndiGame.rho`；`gui_tachometer.rho` | stage `b180b156ac1e9d575983b1a180268615da9f720ea01d1819f590b2ea768a30e1`；gui `4e7fe907581c542c584824bd02f214ed962343f52f5d9b5c78e891874996034e` | 混合（GF3044 同源条目 + 新 rank/tacho BML） | 仅作交叉参照，不作为时代基准 |

## 4. 逐版 HUD 条目盘点（五要素）

entry 为归档内完整路径（GF3044/GF3229 为 `stage/speedIndiGame/…`；P3415/P3563/深海之城为包根路径；圆表盘两行来自对应 gui 档案）。SHA-256 为解压字节哈希。

### 4.1 GF3044（现有国服 classic 导出资产）

| 元素 · archive:entry | 尺寸(px) | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| 名次 · stage/speedIndiGame/rankBoard.bml | — | 1528 | `a2ecef7f6bb76c494005d55d02baf210b11d43af8f69c1ae3f321065ad14fc99` |
| 名次 · stage/speedIndiGame/rankBoard1024.bml | — | 1472 | `8b504072dc40dbe7812350b680e8450c111bec4d6b5a679b0eae24d3757e314b` |
| 名次 · stage/speedIndiGame/ranklist_mySpot.bml | — | 3150 | `f5ec7c0b740c41bc8ea9cc2972e5977e5e3a966a6fa1374ef6f1ea9c3edca847` |
| 名次 · stage/speedIndiGame/ranklist_spot.bml | — | 3050 | `f0ae66d0c4ed3f9c5baf8674f2cc47e3a2baef52fa2adf70c0ae8a00d1f51566` |
| 名次 · stage/speedIndiGame/ranklist_spot_observer.bml | — | 3384 | `0a9ef1855b5081fda8570f6fae47d1519e28500d2a502f85cbd03de23b137aec` |
| 名次 · stage/speedIndiGame/rank_observer_box.png | 229×255 | 12208 | `65f7aef423bf48ce2c9b6984bfe044e5bb2d06d6987b7a7f3fc131c77be2b6bb` |
| 名次 · stage/speedIndiGame/rank_slot_observer.png | 18×18 | 177 | `da05915e4763a74d7f6eefaae17ec0b63951aca4c9cb41e73db720e66819e031` |
| 名次 · stage/speedIndiGame/rank_slot_observer2.png | 18×18 | 128 | `63972cb39ecbbedaf6c5ac5e9f081c29a5dbea9d79e810baccc5ca7b4d9ffc61` |
| 名次 · stage/speedIndiGame/big_num.png | 430×52 | 16282 | `3de4eda4eac5d1838b2185959ae7b722716b3c52eaeff386eaa24c481d4f2633` |
| 名次 · stage/speedIndiGame/digit_rank_basic.png | 143×17 | 5300 | `2be81ac1410446550ed69a7a05e2862ca4649736bac219beff2414fcc3a2dbd6` |
| 名次 · stage/speedIndiGame/digit_rank_basicb.png | 220×130 | 34848 | `e5beaa5b2f8c9a826b46d4f41f8900f3b85b8a355711c6d9e91102788280828b` |
| 名次 · stage/speedIndiGame/내순위표시.png | 220×34 | 7065 | `f8619a6c6ee168dbc20f7a7f6697042a2a3b933970ec4d04864ebfabca2ba314` |
| 名次 · stage/speedIndiGame/playerSymbol1.png | 18×18 | 1611 | `b6951612e5d5241980f8bb1b80c922d126e708eff80841faf310e6898426a7da` |
| 名次 · stage/speedIndiGame/playerSymbol2.png | 18×18 | 994 | `dbb3fc2eac93426bc641eea3c33467d4a5d0554376d79c5199f6e0a5479b2a6b` |
| 圈数/计时 · stage/speedIndiGame/timeInfo.bml | — | 6258 | `c15ac35c157d6e560aa51c63e03adc3e91346201a3b5f4d5e2c5b42f20ca5048` |
| 圈数/计时 · stage/speedIndiGame/time_num.png | 165×17 | 4893 | `09737a3bfb2bdbac5d8cc42c2e02fff96822497db50d2b09d61c46e95310d94b` |
| 圈数/计时 · stage/speedIndiGame/small_num.png | 200×25 | 5439 | `1fa9641bf21508e53fdaca1037360cbeb1958f9ae220415c5383e5af67966799` |
| 圈数/计时 · stage/speedIndiGame/laptime_box.png | 218×138 | 6064 | `3fad44051bd6ea30a1eeff97e19d074d82e5e0fd3a7894cd110f55640487fdd6` |
| 圈数/计时 · stage/speedIndiGame/laptime_line.png | 174×5 | 1258 | `974c4e59133b308de0d1140ec77df76a0bde5ff72fc0141ebba327de8c8571df` |
| 圈数/计时 · stage/speedIndiGame/laptime_observer_box.png | 218×93 | 6960 | `570f280117bb0185c3e808fbe352dd8f4b37c326e995034f4fbb2b24c16c8762` |
| 圈数/计时 · stage/speedIndiGame/laptime_lap@cn.png | 80×22 | 3454 | `fcd4549c017cf8085c73d7e38863f3503fa28172f9d3b4ed35f0a043b8ef4451` |
| 圈数/计时 · stage/speedIndiGame/laptime_time@cn.png | 80×22 | 3366 | `abdc5326d41fff1550ceea18df2b06b3b4340b10c5e0e5cdc7467221440a6efb` |
| 圈数/计时 · stage/speedIndiGame/laptime_best@cn.png | 80×22 | 3301 | `3afed3e8dd7b0cf712775b1026251845304177c724d23a0f878b1a6d590c88e0` |
| 仪表盘 · stage/speedIndiGame/tachometer.bml | — | 1566 | `4897b62d695c13c745f59dc096b761631688699e379ccbb8f44dac659d9778d3` |
| 仪表盘 · stage/speedIndiGame/tachometer1024.bml | — | 1674 | `31574de52ee4aee97b39d35574d3d930dd21e5b5456e4dfdabf0ef947c08a8a8` |
| 仪表盘 · stage/speedIndiGame/tacho.png | 146×32 | 4067 | `0abd8caa356b4ce4e78d2a2bf965aa45b3ad74931682b806415316c5613516fb` |
| 仪表盘 · stage/speedIndiGame/tacho_TF1.png | 146×32 | 4685 | `e3ce935f32891327a7b2a910a897d4dae3f3af1b4b9fcac96cc6d7cf16403b8e` |
| 仪表盘 · stage/speedIndiGame/tacho_TF2.png | 146×32 | 4725 | `2b9496c2797469229fcbb3820726e67fe7921d9ada95ddbc5426a7485b666665` |
| 仪表盘 · stage/speedIndiGame/tacho_light.png | 33×14 | 3410 | `efbc9d4ba6e59325dabd86f14004ec3c4bf40d962038f5c63f092445b16f78d1` |
| 仪表盘 · stage/speedIndiGame/tacho_light_TF1.png | 33×14 | 3234 | `589742666ab99a294b95e12d72e5df50e8727ef779db84731d41614863fe0af4` |
| 仪表盘 · stage/speedIndiGame/tacho_light_TF2.png | 33×14 | 3227 | `1f30787cff2ed4816ac5ea06a960cc9c9a2ee8c2cedaae88bf0cf74919357a9f` |
| 仪表盘 · stage/speedIndiGame/bgp_01.png | 99×16 | 3370 | `f0da2797516b166a3bb13bfd5051dc1dfb63bd123f4b196f4f84a675da4d29c5` |
| 仪表盘 · stage/speedIndiGame/bgp_02.png | 99×16 | 3977 | `869c243cf28cfa50c5d80d46bdd8006e98d89e7ba2806eb4ef3e2f0b3ac73efa` |
| 仪表盘 · stage/speedIndiGame/속도_num.png | 380×44 | 14180 | `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a` |
| 仪表盘 · stage/speedIndiGame/transformerSpeedNum.png | 410×50 | 34563 | `a36c0a3111574cfd81cbe0d9a1dd561427702c93a24b32ef3c068722c145c4c4` |
| 气槽 · stage/speedIndiGame/boostGauge.bml | — | 950 | `d4d88812d4be54a7c02f9f29c6b0f6e1c8116a427a788b54807dc90c8d7be819` |
| 气槽 · stage/speedIndiGame/boostGauge1024.bml | — | 1166 | `62e9b0284cccd853a3d9a6ff2bb9f29c2007a56dacb89b0d31cf4e616868c81c` |
| 气槽 · stage/speedIndiGame/boostGaugeNine.bml | — | 994 | `002c196479f50bef3c6c0047558ae4cc88938ceaa149fbab28cd16eafd4d7af5` |
| 气槽 · stage/speedIndiGame/boostGaugeTransformer.bml | — | 962 | `7950f7cf0ec915d9ada02e9693482e4a432052aeeecdf558499664e07e19ff52` |
| 气槽 · stage/speedIndiGame/boostGaugeTransformer1024.bml | — | 1140 | `273d4a832f993c20f947bbd303d5ea9fdc831f1fd9ef18f37884c7933d28fc34` |
| 气槽 · stage/speedIndiGame/n2o_solo.png | 198×26 | 4580 | `d8929d9855ab9990bb253e5c59ea6059a77d2236e2fe74bab13d173614dc7b96` |
| 气槽 · stage/speedIndiGame/n2o_solo_bar.png | 198×26 | 3031 | `4017136a9fe6cf20d9127959f9f6f1251cd87d4bb826c193ab319ffc8392b42c` |
| 气槽 · stage/speedIndiGame/n2o_solo_full.png | 198×26 | 4792 | `3931895852a30a333c00cf6c609fa3dcb0247cf6228035292832aa70632c4e12` |
| 气槽 · stage/speedIndiGame/n2o_solo_marker.png | 8×22 | 1220 | `bad781cda1329c3ed0dd06d043d08b50a54ff50c678a4df72f66a9307c8e3d0d` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo.png | 215×26 | 4001 | `55feba6bdd4c32b549877c3777ed6f3d1ab53523f0149e81cc62fa5ec69292db` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo_bar.png | 215×26 | 3602 | `7c79e8e8f609360390c33442629c1481a09399ce0f00ea73a441c5e95b9156ba` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo_full.png | 215×26 | 4476 | `76cf8745ce95eb276dd6a42701e01b222c701d42c59f089d03c675f2bfb3681b` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo_marker.png | 8×22 | 455 | `fd74affa63924526f01a91252d75310a51f0581ecbeae2a19d3e1f875ac4b946` |
| 气槽 · stage/speedIndiGame/ingame_observer_gauge_bg.png | 120×10 | 980 | `d2e4406cdb1b62cc05de1ca6337b57f0caec1acd7eba3f37fd048e82c10f4382` |
| 气槽 · stage/speedIndiGame/ingame_observer_gauge_bar_1.png | 120×10 | 974 | `856e2c46cecd31dcafeb593da7fee5429ef2b5a84f865345d4c8881f3af76a3a` |
| 气槽 · stage/speedIndiGame/ingame_observer_gauge_bar_2.png | 120×10 | 1065 | `271dbcf214583e5aef1d268c8ce295334e2c32b8a0d3791488203a70b11938b1` |
| 仪表盘(圆表盘通用) | gui/tachometer/default/tachometer.png | 239×198 | 192295 | `88b052218a0950df875c44702a969c1e4532aebfbf17fbe7fb5d17eeabe487db` |
| 仪表盘(圆表盘通用) | gui/tachometer/default/tacho.bml | — | 1792 | `4c2646f238295ae4a2afa8c047ff2471937a90eb8962d0866b56feeadb897f4c` |
| 头像 | — | — | — | 本包无 HUD 头像条目（名次槽仅 18×18 方块标记，详见头像专项） |

### 4.2 GF3229（后期扁平）

| 元素 · archive:entry | 尺寸(px) | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| 名次 · stage/speedIndiGame/rankBoard.bml | — | 1510 | `a32fa60232cce929347c5709f73e719f4f6082ce5a99d2814a814568396bc74a` |
| 名次 · stage/speedIndiGame/rankBoard1024.bml | — | 1472 | `8b504072dc40dbe7812350b680e8450c111bec4d6b5a679b0eae24d3757e314b` |
| 名次 · stage/speedIndiGame/ranklist_mySpot.bml | — | 3702 | `a49fc3a97c65393fe90619cadf149249cbdc80c0c79194c5120f7c106466d192` |
| 名次 · stage/speedIndiGame/ranklist_spot.bml | — | 2982 | `407fcae0bbb60a1d787d58b194b5b45963c9bb33bd4f85153f706a5ba4daa9b2` |
| 名次 · stage/speedIndiGame/ranklist_spot_observer.bml | — | 3610 | `45801490d015604b9234b70f5cc9fe8a56d47a9f26f7db8ecd1c434bcc84eeea` |
| 名次 · stage/speedIndiGame/rank_observer_box.png | 229×255 | 12208 | `65f7aef423bf48ce2c9b6984bfe044e5bb2d06d6987b7a7f3fc131c77be2b6bb` |
| 名次 · stage/speedIndiGame/rank_slot_observer.png | 30×30 | 971 | `7fd4ba193771d1e4ba5b1480de13bb96c9d6c36082bbb93d3063c2ab5722bb1d` |
| 名次 · stage/speedIndiGame/rank_slot_observer2.png | 30×30 | 952 | `a96897e5c520ec1d1fdb4288222ad07af8e45f891664d22d9216007561d08aab` |
| 名次 · stage/speedIndiGame/big_num.png | 512×160 | 17953 | `35f8537d541301397fa91400db2f9c539c287751d8edc2deb397451548d6f9cf` |
| 名次 · stage/speedIndiGame/digit_rank_basic.png | 242×22 | 4864 | `936d61af7b829c8a1f66ce68df0ff478c334318749f277d9b3cc030842615bb5` |
| 名次 · stage/speedIndiGame/digit_rank_basicb.png | 220×130 | 34848 | `e5beaa5b2f8c9a826b46d4f41f8900f3b85b8a355711c6d9e91102788280828b` |
| 名次 · stage/speedIndiGame/내순위표시.png | 220×34 | 7065 | `f8619a6c6ee168dbc20f7a7f6697042a2a3b933970ec4d04864ebfabca2ba314` |
| 名次 · stage/speedIndiGame/내순위표시_1.png | 220×30 | 1020 | `de9c53a1430ee3fc74c4edd8f6a26ef0b3a3b8da237f06e31a9c1f43e90db411` |
| 名次 · stage/speedIndiGame/내순위표시_2.png | 220×30 | 1004 | `44a117c97e7e86e057dc5d2ab3573321d8683fa4e96a0fa5e0ff551d852833c2` |
| 名次 · stage/speedIndiGame/내순위표시_간소화_1.png | 81×30 | 997 | `9882b5605df5842b1c3dc788d0bb5ccb87b7803ece119b5675d564f46fb38b8a` |
| 名次 · stage/speedIndiGame/내순위표시_간소화_2.png | 81×30 | 979 | `41ec5be70db4432ea7d35ee7316dcbd4234e3ba16e091ab40e6bdc831905c02a` |
| 名次 · stage/speedIndiGame/playerSymbol1.png | 18×18 | 1611 | `b6951612e5d5241980f8bb1b80c922d126e708eff80841faf310e6898426a7da` |
| 名次 · stage/speedIndiGame/playerSymbol2.png | 18×18 | 994 | `dbb3fc2eac93426bc641eea3c33467d4a5d0554376d79c5199f6e0a5479b2a6b` |
| 圈数/计时 · stage/speedIndiGame/timeInfo@cn.bml | — | 6332 | `6e139cf56d2d92b35960c4cca03d1f8b81f208274169c768d09f5074225c3a38` |
| 圈数/计时 · stage/speedIndiGame/timeInfo@zz.bml | — | 6324 | `644014640ce8677d78ecaa0111975696e481cfc52864691c9a0c9c5e153c8bdb` |
| 圈数/计时 · stage/speedIndiGame/time_num.png | 198×22 | 4722 | `0df0870447017386e106150dc549f694549343034b789201fa654c74e9d2b3be` |
| 圈数/计时 · stage/speedIndiGame/small_num.png | 260×34 | 7348 | `193b52f083b235aecbeaa31636631d3503e4b0482f781c5c07100f05ab7b21d5` |
| 圈数/计时 · stage/speedIndiGame/laptime_box.png | 218×138 | 6064 | `3fad44051bd6ea30a1eeff97e19d074d82e5e0fd3a7894cd110f55640487fdd6` |
| 圈数/计时 · stage/speedIndiGame/laptime_line.png | 174×5 | 1258 | `974c4e59133b308de0d1140ec77df76a0bde5ff72fc0141ebba327de8c8571df` |
| 圈数/计时 · stage/speedIndiGame/laptime_observer_box.png | 218×93 | 6960 | `570f280117bb0185c3e808fbe352dd8f4b37c326e995034f4fbb2b24c16c8762` |
| 圈数/计时 · stage/speedIndiGame/laptime_lap@cn.png | 80×22 | 3454 | `fcd4549c017cf8085c73d7e38863f3503fa28172f9d3b4ed35f0a043b8ef4451` |
| 圈数/计时 · stage/speedIndiGame/laptime_time@cn.png | 84×22 | 2797 | `1243e40a6455054c82dee537f9525d65bc0ac20a72dbbe858c9e34e5b9822818` |
| 圈数/计时 · stage/speedIndiGame/laptime_best@cn.png | 84×22 | 2734 | `2edb7fd4276603ac6e078556c4376c2b1a3fb4e8afac4e235650c55c588522b3` |
| 仪表盘 · stage/speedIndiGame/tachometer.bml | — | 1566 | `4897b62d695c13c745f59dc096b761631688699e379ccbb8f44dac659d9778d3` |
| 仪表盘 · stage/speedIndiGame/tachometer1024.bml | — | 1674 | `31574de52ee4aee97b39d35574d3d930dd21e5b5456e4dfdabf0ef947c08a8a8` |
| 仪表盘 · stage/speedIndiGame/tacho.png | 146×32 | 4067 | `0abd8caa356b4ce4e78d2a2bf965aa45b3ad74931682b806415316c5613516fb` |
| 仪表盘 · stage/speedIndiGame/tacho_TF1.png | 146×32 | 4685 | `e3ce935f32891327a7b2a910a897d4dae3f3af1b4b9fcac96cc6d7cf16403b8e` |
| 仪表盘 · stage/speedIndiGame/tacho_TF2.png | 146×32 | 4725 | `2b9496c2797469229fcbb3820726e67fe7921d9ada95ddbc5426a7485b666665` |
| 仪表盘 · stage/speedIndiGame/tacho_light.png | 33×14 | 3410 | `efbc9d4ba6e59325dabd86f14004ec3c4bf40d962038f5c63f092445b16f78d1` |
| 仪表盘 · stage/speedIndiGame/tacho_light_TF1.png | 33×14 | 3234 | `589742666ab99a294b95e12d72e5df50e8727ef779db84731d41614863fe0af4` |
| 仪表盘 · stage/speedIndiGame/tacho_light_TF2.png | 33×14 | 3227 | `1f30787cff2ed4816ac5ea06a960cc9c9a2ee8c2cedaae88bf0cf74919357a9f` |
| 仪表盘 · stage/speedIndiGame/bgp_01.png | 99×16 | 3370 | `f0da2797516b166a3bb13bfd5051dc1dfb63bd123f4b196f4f84a675da4d29c5` |
| 仪表盘 · stage/speedIndiGame/bgp_02.png | 99×16 | 3977 | `869c243cf28cfa50c5d80d46bdd8006e98d89e7ba2806eb4ef3e2f0b3ac73efa` |
| 仪表盘 · stage/speedIndiGame/속도_num.png | 380×44 | 14180 | `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a` |
| 仪表盘 · stage/speedIndiGame/transformerSpeedNum.png | 410×50 | 34563 | `a36c0a3111574cfd81cbe0d9a1dd561427702c93a24b32ef3c068722c145c4c4` |
| 气槽 · stage/speedIndiGame/boostGauge.bml | — | 950 | `d4d88812d4be54a7c02f9f29c6b0f6e1c8116a427a788b54807dc90c8d7be819` |
| 气槽 · stage/speedIndiGame/boostGauge1024.bml | — | 1166 | `62e9b0284cccd853a3d9a6ff2bb9f29c2007a56dacb89b0d31cf4e616868c81c` |
| 气槽 · stage/speedIndiGame/boostGaugeNine.bml | — | 996 | `88466234fa58e4710fdd0635f13ba28071744c3c9c9f85fde4f3e1e5102ee915` |
| 气槽 · stage/speedIndiGame/boostGaugeTransformer.bml | — | 962 | `7950f7cf0ec915d9ada02e9693482e4a432052aeeecdf558499664e07e19ff52` |
| 气槽 · stage/speedIndiGame/boostGaugeTransformer1024.bml | — | 1140 | `273d4a832f993c20f947bbd303d5ea9fdc831f1fd9ef18f37884c7933d28fc34` |
| 气槽 · stage/speedIndiGame/n2o_solo.png | 198×26 | 4580 | `d8929d9855ab9990bb253e5c59ea6059a77d2236e2fe74bab13d173614dc7b96` |
| 气槽 · stage/speedIndiGame/n2o_solo_bar.png | 198×26 | 3031 | `4017136a9fe6cf20d9127959f9f6f1251cd87d4bb826c193ab319ffc8392b42c` |
| 气槽 · stage/speedIndiGame/n2o_solo_full.png | 198×26 | 4792 | `3931895852a30a333c00cf6c609fa3dcb0247cf6228035292832aa70632c4e12` |
| 气槽 · stage/speedIndiGame/n2o_solo_marker.png | 8×22 | 1220 | `bad781cda1329c3ed0dd06d043d08b50a54ff50c678a4df72f66a9307c8e3d0d` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo.png | 360×36 | 4007 | `b89d53e806c4a7c8eadb69fb2d8713db7fea8ffe6d1acd0913db1a2683810a2a` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo_bar.png | 360×36 | 3411 | `b9da807e081125a573cd891bd49a79bb5fa4ff77fabacfbc3273211b298ced90` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo_full.png | 360×36 | 3796 | `5dfdb5e840f89d9ea4e8de14a52fb9449d9a3f6729b06a4c7af47cd39838c623` |
| 气槽 · stage/speedIndiGame/nine_n2o_solo_marker.png | 13×29 | 2374 | `eaa1e2ae121a60673db6a076bc37bd90107d1bb905256a8ec5805ea655478d09` |
| 气槽 · stage/speedIndiGame/ingame_observer_gauge_bg.png | 186×9 | 980 | `6dc227dcaf7b1d4e3438a2dc9a15c5739d42fb5a6251f6b6b910d30bc9e1894f` |
| 气槽 · stage/speedIndiGame/ingame_observer_gauge_bar_1.png | 186×9 | 975 | `ff7ec44bda62f7970b4c61a5a9c96f2cf046e732a65dd8ae0c94d34ef18f7a33` |
| 气槽 · stage/speedIndiGame/ingame_observer_gauge_bar_2.png | 186×9 | 1129 | `d4bef8ccce12339005bd1c13cab38e99cf7e5316633ef5fedb1da7a0d3370ad6` |
| 仪表盘(圆表盘通用) | gui/tachometer/default/tachometer.png | 239×198 | 192295 | `88b052218a0950df875c44702a969c1e4532aebfbf17fbe7fb5d17eeabe487db` |
| 仪表盘(圆表盘通用) | gui/tachometer/default/tacho.bml | — | 1792 | `4c2646f238295ae4a2afa8c047ff2471937a90eb8962d0866b56feeadb897f4c` |
| 头像 | — | — | — | 本包无 HUD 头像条目（名次槽仅 30×30 方块标记，详见头像专项） |

### 4.3 P3415

| 元素 · archive:entry | 尺寸(px) | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| 名次 · rankBoard.bml | — | 1510 | `a32fa60232cce929347c5709f73e719f4f6082ce5a99d2814a814568396bc74a` |
| 名次 · rankBoard1024.bml | — | 1472 | `8b504072dc40dbe7812350b680e8450c111bec4d6b5a679b0eae24d3757e314b` |
| 名次 · ranklist_mySpot.bml | — | 3702 | `a49fc3a97c65393fe90619cadf149249cbdc80c0c79194c5120f7c106466d192` |
| 名次 · ranklist_spot.bml | — | 2982 | `407fcae0bbb60a1d787d58b194b5b45963c9bb33bd4f85153f706a5ba4daa9b2` |
| 名次 · ranklist_spot_observer.bml | — | 3610 | `45801490d015604b9234b70f5cc9fe8a56d47a9f26f7db8ecd1c434bcc84eeea` |
| 名次 · rank_observer_box.png | 229×255 | 12208 | `65f7aef423bf48ce2c9b6984bfe044e5bb2d06d6987b7a7f3fc131c77be2b6bb` |
| 名次 · rank_slot_observer.png | 30×30 | 971 | `7fd4ba193771d1e4ba5b1480de13bb96c9d6c36082bbb93d3063c2ab5722bb1d` |
| 名次 · rank_slot_observer2.png | 30×30 | 952 | `a96897e5c520ec1d1fdb4288222ad07af8e45f891664d22d9216007561d08aab` |
| 名次 · big_num.png | 512×160 | 17953 | `35f8537d541301397fa91400db2f9c539c287751d8edc2deb397451548d6f9cf` |
| 名次 · digit_rank_basic.png | 242×22 | 4864 | `936d61af7b829c8a1f66ce68df0ff478c334318749f277d9b3cc030842615bb5` |
| 名次 · digit_rank_basicb.png | 220×130 | 34848 | `e5beaa5b2f8c9a826b46d4f41f8900f3b85b8a355711c6d9e91102788280828b` |
| 名次 · 내순위표시.png | 220×34 | 7065 | `f8619a6c6ee168dbc20f7a7f6697042a2a3b933970ec4d04864ebfabca2ba314` |
| 名次 · 내순위표시_1.png | 220×30 | 1020 | `de9c53a1430ee3fc74c4edd8f6a26ef0b3a3b8da237f06e31a9c1f43e90db411` |
| 名次 · 내순위표시_2.png | 220×30 | 1004 | `44a117c97e7e86e057dc5d2ab3573321d8683fa4e96a0fa5e0ff551d852833c2` |
| 名次 · 내순위표시_간소화_1.png | 81×30 | 997 | `9882b5605df5842b1c3dc788d0bb5ccb87b7803ece119b5675d564f46fb38b8a` |
| 名次 · 내순위표시_간소화_2.png | 81×30 | 979 | `41ec5be70db4432ea7d35ee7316dcbd4234e3ba16e091ab40e6bdc831905c02a` |
| 名次 · playerSymbol1.png | 18×18 | 1611 | `b6951612e5d5241980f8bb1b80c922d126e708eff80841faf310e6898426a7da` |
| 名次 · playerSymbol2.png | 18×18 | 994 | `dbb3fc2eac93426bc641eea3c33467d4a5d0554376d79c5199f6e0a5479b2a6b` |
| 圈数/计时 · timeInfo@cn.bml | — | 6332 | `6e139cf56d2d92b35960c4cca03d1f8b81f208274169c768d09f5074225c3a38` |
| 圈数/计时 · timeInfo@zz.bml | — | 6324 | `644014640ce8677d78ecaa0111975696e481cfc52864691c9a0c9c5e153c8bdb` |
| 圈数/计时 · time_num.png | 198×22 | 4722 | `0df0870447017386e106150dc549f694549343034b789201fa654c74e9d2b3be` |
| 圈数/计时 · small_num.png | 260×34 | 7348 | `193b52f083b235aecbeaa31636631d3503e4b0482f781c5c07100f05ab7b21d5` |
| 圈数/计时 · laptime_box.png | 218×138 | 6064 | `3fad44051bd6ea30a1eeff97e19d074d82e5e0fd3a7894cd110f55640487fdd6` |
| 圈数/计时 · laptime_line.png | 174×5 | 1258 | `974c4e59133b308de0d1140ec77df76a0bde5ff72fc0141ebba327de8c8571df` |
| 圈数/计时 · laptime_observer_box.png | 218×93 | 6960 | `570f280117bb0185c3e808fbe352dd8f4b37c326e995034f4fbb2b24c16c8762` |
| 圈数/计时 · laptime_lap@cn.png | 80×22 | 3454 | `fcd4549c017cf8085c73d7e38863f3503fa28172f9d3b4ed35f0a043b8ef4451` |
| 圈数/计时 · laptime_time@cn.png | 84×22 | 2797 | `1243e40a6455054c82dee537f9525d65bc0ac20a72dbbe858c9e34e5b9822818` |
| 圈数/计时 · laptime_best@cn.png | 84×22 | 2734 | `2edb7fd4276603ac6e078556c4376c2b1a3fb4e8afac4e235650c55c588522b3` |
| 仪表盘 · tachometer.bml | — | 1566 | `4897b62d695c13c745f59dc096b761631688699e379ccbb8f44dac659d9778d3` |
| 仪表盘 · tachometer1024.bml | — | 1674 | `31574de52ee4aee97b39d35574d3d930dd21e5b5456e4dfdabf0ef947c08a8a8` |
| 仪表盘 · tacho.png | 146×32 | 4067 | `0abd8caa356b4ce4e78d2a2bf965aa45b3ad74931682b806415316c5613516fb` |
| 仪表盘 · tacho_TF1.png | 146×32 | 4685 | `e3ce935f32891327a7b2a910a897d4dae3f3af1b4b9fcac96cc6d7cf16403b8e` |
| 仪表盘 · tacho_TF2.png | 146×32 | 4725 | `2b9496c2797469229fcbb3820726e67fe7921d9ada95ddbc5426a7485b666665` |
| 仪表盘 · tacho_light.png | 33×14 | 3410 | `efbc9d4ba6e59325dabd86f14004ec3c4bf40d962038f5c63f092445b16f78d1` |
| 仪表盘 · tacho_light_TF1.png | 33×14 | 3234 | `589742666ab99a294b95e12d72e5df50e8727ef779db84731d41614863fe0af4` |
| 仪表盘 · tacho_light_TF2.png | 33×14 | 3227 | `1f30787cff2ed4816ac5ea06a960cc9c9a2ee8c2cedaae88bf0cf74919357a9f` |
| 仪表盘 · bgp_01.png | 99×16 | 3370 | `f0da2797516b166a3bb13bfd5051dc1dfb63bd123f4b196f4f84a675da4d29c5` |
| 仪表盘 · bgp_02.png | 99×16 | 3977 | `869c243cf28cfa50c5d80d46bdd8006e98d89e7ba2806eb4ef3e2f0b3ac73efa` |
| 仪表盘 · 속도_num.png | 380×44 | 14180 | `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a` |
| 仪表盘 · transformerSpeedNum.png | 410×50 | 34563 | `a36c0a3111574cfd81cbe0d9a1dd561427702c93a24b32ef3c068722c145c4c4` |
| 气槽 · boostGauge.bml | — | 950 | `d4d88812d4be54a7c02f9f29c6b0f6e1c8116a427a788b54807dc90c8d7be819` |
| 气槽 · boostGauge1024.bml | — | 1166 | `62e9b0284cccd853a3d9a6ff2bb9f29c2007a56dacb89b0d31cf4e616868c81c` |
| 气槽 · boostGaugeNine.bml | — | 996 | `88466234fa58e4710fdd0635f13ba28071744c3c9c9f85fde4f3e1e5102ee915` |
| 气槽 · boostGaugeTransformer.bml | — | 962 | `7950f7cf0ec915d9ada02e9693482e4a432052aeeecdf558499664e07e19ff52` |
| 气槽 · boostGaugeTransformer1024.bml | — | 1140 | `273d4a832f993c20f947bbd303d5ea9fdc831f1fd9ef18f37884c7933d28fc34` |
| 气槽 · n2o_solo.png | 198×26 | 4580 | `d8929d9855ab9990bb253e5c59ea6059a77d2236e2fe74bab13d173614dc7b96` |
| 气槽 · n2o_solo_bar.png | 198×26 | 3031 | `4017136a9fe6cf20d9127959f9f6f1251cd87d4bb826c193ab319ffc8392b42c` |
| 气槽 · n2o_solo_full.png | 198×26 | 4792 | `3931895852a30a333c00cf6c609fa3dcb0247cf6228035292832aa70632c4e12` |
| 气槽 · n2o_solo_marker.png | 8×22 | 1220 | `bad781cda1329c3ed0dd06d043d08b50a54ff50c678a4df72f66a9307c8e3d0d` |
| 气槽 · nine_n2o_solo.png | 360×36 | 4007 | `b89d53e806c4a7c8eadb69fb2d8713db7fea8ffe6d1acd0913db1a2683810a2a` |
| 气槽 · nine_n2o_solo_bar.png | 360×36 | 3411 | `b9da807e081125a573cd891bd49a79bb5fa4ff77fabacfbc3273211b298ced90` |
| 气槽 · nine_n2o_solo_full.png | 360×36 | 3796 | `5dfdb5e840f89d9ea4e8de14a52fb9449d9a3f6729b06a4c7af47cd39838c623` |
| 气槽 · nine_n2o_solo_marker.png | 13×29 | 2374 | `eaa1e2ae121a60673db6a076bc37bd90107d1bb905256a8ec5805ea655478d09` |
| 气槽 · ingame_observer_gauge_bg.png | 186×9 | 980 | `6dc227dcaf7b1d4e3438a2dc9a15c5739d42fb5a6251f6b6b910d30bc9e1894f` |
| 气槽 · ingame_observer_gauge_bar_1.png | 186×9 | 975 | `ff7ec44bda62f7970b4c61a5a9c96f2cf046e732a65dd8ae0c94d34ef18f7a33` |
| 气槽 · ingame_observer_gauge_bar_2.png | 186×9 | 1129 | `d4bef8ccce12339005bd1c13cab38e99cf7e5316633ef5fedb1da7a0d3370ad6` |
| 仪表盘(圆表盘通用) | default/tachometer.png | 239×198 | 192295 | `88b052218a0950df875c44702a969c1e4532aebfbf17fbe7fb5d17eeabe487db` |
| 仪表盘(圆表盘通用) | default/tacho.bml | — | 1792 | `4c2646f238295ae4a2afa8c047ff2471937a90eb8962d0866b56feeadb897f4c` |
| 头像 | — | — | — | 本包无 HUD 头像条目（名次槽仅 30×30 方块标记，详见头像专项） |

### 4.4 P3563

| 元素 · archive:entry | 尺寸(px) | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| 名次 · rankBoard.bml | — | 1510 | `a32fa60232cce929347c5709f73e719f4f6082ce5a99d2814a814568396bc74a` |
| 名次 · rankBoard1024.bml | — | 1472 | `8b504072dc40dbe7812350b680e8450c111bec4d6b5a679b0eae24d3757e314b` |
| 名次 · ranklist_mySpot.bml | — | 3702 | `a49fc3a97c65393fe90619cadf149249cbdc80c0c79194c5120f7c106466d192` |
| 名次 · ranklist_spot.bml | — | 2982 | `407fcae0bbb60a1d787d58b194b5b45963c9bb33bd4f85153f706a5ba4daa9b2` |
| 名次 · ranklist_spot_observer.bml | — | 3610 | `45801490d015604b9234b70f5cc9fe8a56d47a9f26f7db8ecd1c434bcc84eeea` |
| 名次 · rank_observer_box.png | 229×255 | 12208 | `65f7aef423bf48ce2c9b6984bfe044e5bb2d06d6987b7a7f3fc131c77be2b6bb` |
| 名次 · rank_slot_observer.png | 30×30 | 971 | `7fd4ba193771d1e4ba5b1480de13bb96c9d6c36082bbb93d3063c2ab5722bb1d` |
| 名次 · rank_slot_observer2.png | 30×30 | 952 | `a96897e5c520ec1d1fdb4288222ad07af8e45f891664d22d9216007561d08aab` |
| 名次 · big_num.png | 512×160 | 17953 | `35f8537d541301397fa91400db2f9c539c287751d8edc2deb397451548d6f9cf` |
| 名次 · digit_rank_basic.png | 242×22 | 4864 | `936d61af7b829c8a1f66ce68df0ff478c334318749f277d9b3cc030842615bb5` |
| 名次 · digit_rank_basicb.png | 220×130 | 34848 | `e5beaa5b2f8c9a826b46d4f41f8900f3b85b8a355711c6d9e91102788280828b` |
| 名次 · 내순위표시.png | 220×34 | 7065 | `f8619a6c6ee168dbc20f7a7f6697042a2a3b933970ec4d04864ebfabca2ba314` |
| 名次 · 내순위표시_1.png | 220×30 | 1020 | `de9c53a1430ee3fc74c4edd8f6a26ef0b3a3b8da237f06e31a9c1f43e90db411` |
| 名次 · 내순위표시_2.png | 220×30 | 1004 | `44a117c97e7e86e057dc5d2ab3573321d8683fa4e96a0fa5e0ff551d852833c2` |
| 名次 · 내순위표시_간소화_1.png | 81×30 | 997 | `9882b5605df5842b1c3dc788d0bb5ccb87b7803ece119b5675d564f46fb38b8a` |
| 名次 · 내순위표시_간소화_2.png | 81×30 | 979 | `41ec5be70db4432ea7d35ee7316dcbd4234e3ba16e091ab40e6bdc831905c02a` |
| 名次 · playerSymbol1.png | 18×18 | 1611 | `b6951612e5d5241980f8bb1b80c922d126e708eff80841faf310e6898426a7da` |
| 名次 · playerSymbol2.png | 18×18 | 994 | `dbb3fc2eac93426bc641eea3c33467d4a5d0554376d79c5199f6e0a5479b2a6b` |
| 圈数/计时 · timeInfo@cn.bml | — | 6332 | `6e139cf56d2d92b35960c4cca03d1f8b81f208274169c768d09f5074225c3a38` |
| 圈数/计时 · timeInfo@zz.bml | — | 6324 | `644014640ce8677d78ecaa0111975696e481cfc52864691c9a0c9c5e153c8bdb` |
| 圈数/计时 · time_num.png | 198×22 | 4722 | `0df0870447017386e106150dc549f694549343034b789201fa654c74e9d2b3be` |
| 圈数/计时 · small_num.png | 260×34 | 7348 | `193b52f083b235aecbeaa31636631d3503e4b0482f781c5c07100f05ab7b21d5` |
| 圈数/计时 · laptime_box.png | 218×138 | 6064 | `3fad44051bd6ea30a1eeff97e19d074d82e5e0fd3a7894cd110f55640487fdd6` |
| 圈数/计时 · laptime_line.png | 174×5 | 1258 | `974c4e59133b308de0d1140ec77df76a0bde5ff72fc0141ebba327de8c8571df` |
| 圈数/计时 · laptime_observer_box.png | 218×93 | 6960 | `570f280117bb0185c3e808fbe352dd8f4b37c326e995034f4fbb2b24c16c8762` |
| 圈数/计时 · laptime_lap@cn.png | 80×22 | 3454 | `fcd4549c017cf8085c73d7e38863f3503fa28172f9d3b4ed35f0a043b8ef4451` |
| 圈数/计时 · laptime_time@cn.png | 84×22 | 2797 | `1243e40a6455054c82dee537f9525d65bc0ac20a72dbbe858c9e34e5b9822818` |
| 圈数/计时 · laptime_best@cn.png | 84×22 | 2734 | `2edb7fd4276603ac6e078556c4376c2b1a3fb4e8afac4e235650c55c588522b3` |
| 仪表盘 · tachometer.bml | — | 1566 | `4897b62d695c13c745f59dc096b761631688699e379ccbb8f44dac659d9778d3` |
| 仪表盘 · tachometer1024.bml | — | 1674 | `31574de52ee4aee97b39d35574d3d930dd21e5b5456e4dfdabf0ef947c08a8a8` |
| 仪表盘 · tacho.png | 146×32 | 4067 | `0abd8caa356b4ce4e78d2a2bf965aa45b3ad74931682b806415316c5613516fb` |
| 仪表盘 · tacho_TF1.png | 146×32 | 4685 | `e3ce935f32891327a7b2a910a897d4dae3f3af1b4b9fcac96cc6d7cf16403b8e` |
| 仪表盘 · tacho_TF2.png | 146×32 | 4725 | `2b9496c2797469229fcbb3820726e67fe7921d9ada95ddbc5426a7485b666665` |
| 仪表盘 · tacho_light.png | 33×14 | 3410 | `efbc9d4ba6e59325dabd86f14004ec3c4bf40d962038f5c63f092445b16f78d1` |
| 仪表盘 · tacho_light_TF1.png | 33×14 | 3234 | `589742666ab99a294b95e12d72e5df50e8727ef779db84731d41614863fe0af4` |
| 仪表盘 · tacho_light_TF2.png | 33×14 | 3227 | `1f30787cff2ed4816ac5ea06a960cc9c9a2ee8c2cedaae88bf0cf74919357a9f` |
| 仪表盘 · bgp_01.png | 99×16 | 3370 | `f0da2797516b166a3bb13bfd5051dc1dfb63bd123f4b196f4f84a675da4d29c5` |
| 仪表盘 · bgp_02.png | 99×16 | 3977 | `869c243cf28cfa50c5d80d46bdd8006e98d89e7ba2806eb4ef3e2f0b3ac73efa` |
| 仪表盘 · 속도_num.png | 380×44 | 14180 | `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a` |
| 仪表盘 · transformerSpeedNum.png | 410×50 | 34563 | `a36c0a3111574cfd81cbe0d9a1dd561427702c93a24b32ef3c068722c145c4c4` |
| 气槽 · boostGauge.bml | — | 950 | `d4d88812d4be54a7c02f9f29c6b0f6e1c8116a427a788b54807dc90c8d7be819` |
| 气槽 · boostGauge1024.bml | — | 1166 | `62e9b0284cccd853a3d9a6ff2bb9f29c2007a56dacb89b0d31cf4e616868c81c` |
| 气槽 · boostGaugeNine.bml | — | 996 | `88466234fa58e4710fdd0635f13ba28071744c3c9c9f85fde4f3e1e5102ee915` |
| 气槽 · boostGaugeTransformer.bml | — | 962 | `7950f7cf0ec915d9ada02e9693482e4a432052aeeecdf558499664e07e19ff52` |
| 气槽 · boostGaugeTransformer1024.bml | — | 1140 | `273d4a832f993c20f947bbd303d5ea9fdc831f1fd9ef18f37884c7933d28fc34` |
| 气槽 · n2o_solo.png | 198×26 | 4580 | `d8929d9855ab9990bb253e5c59ea6059a77d2236e2fe74bab13d173614dc7b96` |
| 气槽 · n2o_solo_bar.png | 198×26 | 3031 | `4017136a9fe6cf20d9127959f9f6f1251cd87d4bb826c193ab319ffc8392b42c` |
| 气槽 · n2o_solo_full.png | 198×26 | 4792 | `3931895852a30a333c00cf6c609fa3dcb0247cf6228035292832aa70632c4e12` |
| 气槽 · n2o_solo_marker.png | 8×22 | 1220 | `bad781cda1329c3ed0dd06d043d08b50a54ff50c678a4df72f66a9307c8e3d0d` |
| 气槽 · nine_n2o_solo.png | 360×36 | 4007 | `b89d53e806c4a7c8eadb69fb2d8713db7fea8ffe6d1acd0913db1a2683810a2a` |
| 气槽 · nine_n2o_solo_bar.png | 360×36 | 3411 | `b9da807e081125a573cd891bd49a79bb5fa4ff77fabacfbc3273211b298ced90` |
| 气槽 · nine_n2o_solo_full.png | 360×36 | 3796 | `5dfdb5e840f89d9ea4e8de14a52fb9449d9a3f6729b06a4c7af47cd39838c623` |
| 气槽 · nine_n2o_solo_marker.png | 13×29 | 2374 | `eaa1e2ae121a60673db6a076bc37bd90107d1bb905256a8ec5805ea655478d09` |
| 气槽 · ingame_observer_gauge_bg.png | 186×9 | 980 | `6dc227dcaf7b1d4e3438a2dc9a15c5739d42fb5a6251f6b6b910d30bc9e1894f` |
| 气槽 · ingame_observer_gauge_bar_1.png | 186×9 | 975 | `ff7ec44bda62f7970b4c61a5a9c96f2cf046e732a65dd8ae0c94d34ef18f7a33` |
| 气槽 · ingame_observer_gauge_bar_2.png | 186×9 | 1129 | `d4bef8ccce12339005bd1c13cab38e99cf7e5316633ef5fedb1da7a0d3370ad6` |
| 仪表盘(圆表盘通用) | default/tachometer.png | 239×198 | 192295 | `88b052218a0950df875c44702a969c1e4532aebfbf17fbe7fb5d17eeabe487db` |
| 仪表盘(圆表盘通用) | default/tacho.bml | — | 1792 | `4c2646f238295ae4a2afa8c047ff2471937a90eb8962d0866b56feeadb897f4c` |
| 头像 | — | — | — | 本包无 HUD 头像条目（名次槽仅 30×30 方块标记，详见头像专项） |

### 4.5 深海之城（混合，仅交叉参照）

| 元素 · archive:entry | 尺寸(px) | 字节 | SHA-256 |
| --- | --- | ---: | --- |
| 名次 · rankBoard.bml | — | 1528 | `a2ecef7f6bb76c494005d55d02baf210b11d43af8f69c1ae3f321065ad14fc99` |
| 名次 · rankBoard1024.bml | — | 1472 | `8b504072dc40dbe7812350b680e8450c111bec4d6b5a679b0eae24d3757e314b` |
| 名次 · ranklist_mySpot.bml | — | 1872 | `4c4d55addb6a055c7ccbf00eb85880326d1a65585df6fdf0fc99ebc6d23988ca` |
| 名次 · ranklist_spot.bml | — | 1856 | `22cf3bc50f4b20ec885e5c57ee0fe3fd05e2bb5a54cc1fa293c5013ae59a5812` |
| 名次 · ranklist_spot_observer.bml | — | 2202 | `f787857a514d3aab76c47e7d9b3902f24d0ce3e02dddcf856b7e5706a7076a96` |
| 名次 · rank_observer_box.png | 229×255 | 12208 | `65f7aef423bf48ce2c9b6984bfe044e5bb2d06d6987b7a7f3fc131c77be2b6bb` |
| 名次 · rank_slot_observer.png | 18×18 | 177 | `da05915e4763a74d7f6eefaae17ec0b63951aca4c9cb41e73db720e66819e031` |
| 名次 · rank_slot_observer2.png | 18×18 | 128 | `63972cb39ecbbedaf6c5ac5e9f081c29a5dbea9d79e810baccc5ca7b4d9ffc61` |
| 名次 · big_num.png | 430×52 | 16282 | `3de4eda4eac5d1838b2185959ae7b722716b3c52eaeff386eaa24c481d4f2633` |
| 名次 · digit_rank_basic.png | 143×17 | 5300 | `2be81ac1410446550ed69a7a05e2862ca4649736bac219beff2414fcc3a2dbd6` |
| 名次 · digit_rank_basicb.png | 220×78 | 19927 | `707d74503fbd84324578a2fde6f3191156e9aa40119348425ef11f8380784a03` |
| 名次 · 내순위표시.png | 220×34 | 7065 | `f8619a6c6ee168dbc20f7a7f6697042a2a3b933970ec4d04864ebfabca2ba314` |
| 名次 · playerSymbol1.png | 18×18 | 1611 | `b6951612e5d5241980f8bb1b80c922d126e708eff80841faf310e6898426a7da` |
| 名次 · playerSymbol2.png | 18×18 | 994 | `dbb3fc2eac93426bc641eea3c33467d4a5d0554376d79c5199f6e0a5479b2a6b` |
| 圈数/计时 · timeInfo.bml | — | 6226 | `d2a3d67f0edb3910c1cfc8a406c629382e50f9c7cf6752b50336fbf665dff002` |
| 圈数/计时 · time_num.png | 165×17 | 4893 | `09737a3bfb2bdbac5d8cc42c2e02fff96822497db50d2b09d61c46e95310d94b` |
| 圈数/计时 · small_num.png | 200×25 | 5439 | `1fa9641bf21508e53fdaca1037360cbeb1958f9ae220415c5383e5af67966799` |
| 圈数/计时 · laptime_box.png | 218×138 | 6064 | `3fad44051bd6ea30a1eeff97e19d074d82e5e0fd3a7894cd110f55640487fdd6` |
| 圈数/计时 · laptime_line.png | 174×5 | 1258 | `974c4e59133b308de0d1140ec77df76a0bde5ff72fc0141ebba327de8c8571df` |
| 圈数/计时 · laptime_observer_box.png | 218×93 | 6960 | `570f280117bb0185c3e808fbe352dd8f4b37c326e995034f4fbb2b24c16c8762` |
| 圈数/计时 · laptime_lap@cn.png | 80×22 | 3454 | `fcd4549c017cf8085c73d7e38863f3503fa28172f9d3b4ed35f0a043b8ef4451` |
| 圈数/计时 · laptime_time@cn.png | 80×22 | 3366 | `abdc5326d41fff1550ceea18df2b06b3b4340b10c5e0e5cdc7467221440a6efb` |
| 圈数/计时 · laptime_best@cn.png | 80×22 | 3301 | `3afed3e8dd7b0cf712775b1026251845304177c724d23a0f878b1a6d590c88e0` |
| 仪表盘 · tachometer.bml | — | 1540 | `9a83b91c4ed3d2a602a208ad8e521c02a256678d817946473ff965673a2e8b4a` |
| 仪表盘 · tachometer1024.bml | — | 1674 | `31574de52ee4aee97b39d35574d3d930dd21e5b5456e4dfdabf0ef947c08a8a8` |
| 仪表盘 · tacho.png | 146×32 | 4067 | `0abd8caa356b4ce4e78d2a2bf965aa45b3ad74931682b806415316c5613516fb` |
| 仪表盘 · tacho_TF1.png | 146×32 | 4685 | `e3ce935f32891327a7b2a910a897d4dae3f3af1b4b9fcac96cc6d7cf16403b8e` |
| 仪表盘 · tacho_TF2.png | 146×32 | 4725 | `2b9496c2797469229fcbb3820726e67fe7921d9ada95ddbc5426a7485b666665` |
| 仪表盘 · tacho_light.png | 33×14 | 3410 | `efbc9d4ba6e59325dabd86f14004ec3c4bf40d962038f5c63f092445b16f78d1` |
| 仪表盘 · tacho_light_TF1.png | 33×14 | 3234 | `589742666ab99a294b95e12d72e5df50e8727ef779db84731d41614863fe0af4` |
| 仪表盘 · tacho_light_TF2.png | 33×14 | 3227 | `1f30787cff2ed4816ac5ea06a960cc9c9a2ee8c2cedaae88bf0cf74919357a9f` |
| 仪表盘 · bgp_01.png | 99×16 | 3370 | `f0da2797516b166a3bb13bfd5051dc1dfb63bd123f4b196f4f84a675da4d29c5` |
| 仪表盘 · bgp_02.png | 99×16 | 3977 | `869c243cf28cfa50c5d80d46bdd8006e98d89e7ba2806eb4ef3e2f0b3ac73efa` |
| 仪表盘 · 속도_num.png | 380×44 | 14180 | `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a` |
| 仪表盘 · transformerSpeedNum.png | 410×50 | 34563 | `a36c0a3111574cfd81cbe0d9a1dd561427702c93a24b32ef3c068722c145c4c4` |
| 气槽 · boostGauge.bml | — | 950 | `d4d88812d4be54a7c02f9f29c6b0f6e1c8116a427a788b54807dc90c8d7be819` |
| 气槽 · boostGauge1024.bml | — | 1166 | `62e9b0284cccd853a3d9a6ff2bb9f29c2007a56dacb89b0d31cf4e616868c81c` |
| 气槽 · boostGaugeNine.bml | — | 994 | `002c196479f50bef3c6c0047558ae4cc88938ceaa149fbab28cd16eafd4d7af5` |
| 气槽 · boostGaugeTransformer.bml | — | 962 | `7950f7cf0ec915d9ada02e9693482e4a432052aeeecdf558499664e07e19ff52` |
| 气槽 · boostGaugeTransformer1024.bml | — | 1140 | `273d4a832f993c20f947bbd303d5ea9fdc831f1fd9ef18f37884c7933d28fc34` |
| 气槽 · n2o_solo.png | 198×26 | 4580 | `d8929d9855ab9990bb253e5c59ea6059a77d2236e2fe74bab13d173614dc7b96` |
| 气槽 · n2o_solo_bar.png | 198×26 | 3031 | `4017136a9fe6cf20d9127959f9f6f1251cd87d4bb826c193ab319ffc8392b42c` |
| 气槽 · n2o_solo_full.png | 198×26 | 4792 | `3931895852a30a333c00cf6c609fa3dcb0247cf6228035292832aa70632c4e12` |
| 气槽 · n2o_solo_marker.png | 8×22 | 1220 | `bad781cda1329c3ed0dd06d043d08b50a54ff50c678a4df72f66a9307c8e3d0d` |
| 气槽 · nine_n2o_solo.png | 215×26 | 4001 | `55feba6bdd4c32b549877c3777ed6f3d1ab53523f0149e81cc62fa5ec69292db` |
| 气槽 · nine_n2o_solo_bar.png | 215×26 | 3602 | `7c79e8e8f609360390c33442629c1481a09399ce0f00ea73a441c5e95b9156ba` |
| 气槽 · nine_n2o_solo_full.png | 215×26 | 4476 | `76cf8745ce95eb276dd6a42701e01b222c701d42c59f089d03c675f2bfb3681b` |
| 气槽 · nine_n2o_solo_marker.png | 8×22 | 455 | `fd74affa63924526f01a91252d75310a51f0581ecbeae2a19d3e1f875ac4b946` |
| 仪表盘(圆表盘通用) | default/tachometer.png | 239×198 | 192295 | `88b052218a0950df875c44702a969c1e4532aebfbf17fbe7fb5d17eeabe487db` |
| 仪表盘(圆表盘通用) | default/tacho.bml | — | 1792 | `4c2646f238295ae4a2afa8c047ff2471937a90eb8962d0866b56feeadb897f4c` |
| 头像 | — | — | — | 本包无 HUD 头像条目（名次槽仅 18×18 方块标记，详见头像专项） |

### 4.6 跨版本同一性（关键差异，用于切换实现）

- 名次：GF3044 `big_num.png` 430×52 实心数字（43×52/字）；GF3229/P3415/P3563 `big_num.png` 512×160 空心描边（17953 B，三版同一 SHA `35f8537d…`）。`digit_rank_basicb`：GF3044 与后期族同为 34848 B/220×130 `e5beaa5b…`；深海之城回用更老的 19927 B/220×78 `707d7450…`。`digit_rank_basic`：GF3044 143×17，后期族 242×22。
- 名次槽：GF3044 `rank_slot_observer*.png` 18×18；GF3229/P3415/P3563 30×30（`7fd4ba19…`）。条底 GF3044 只有 `내순위표시.png` 220×34；后期族增加 `_1/_2`（220×30）与 `간소화_1/2`（81×30）四种。
- 圈数/计时：GF3044 `time_num.png` 165×17、`small_num.png` 200×25、`timeInfo.bml` 6258 B；后期族 `time_num.png` 198×22、`small_num.png` 260×34、`timeInfo@cn.bml` 6332 B。`laptime_*` 标签：`laptime_lap@cn` 五版同为 80×22；`laptime_time/best@cn` GF3044 80×22、后期族 84×22。
- 仪表：`속도_num.png`（380×44，38×44/字）与 `tacho*.png`、`tacho_light*.png`、`transformerSpeedNum.png` 五版完全相同；`tachometer.bml` GF3044=GF3229=P3415=P3563 `4897b62d…`（1566 B），深海之城为 `9a83b91c…`（1540 B）。圆表盘 `gui_tachometer/default/tachometer.png` 239×198 五版逐字节相同（`88b052218a0950df…`）。
- 气槽：`n2o_solo*`（198×26/8×22）与 `boostGauge*.bml` 五版同源；`nine_n2o_solo*` GF3044 215×26，后期族 360×36；深海之城回用 GF3044 尺寸。观战 `ingame_observer_gauge_*`：GF3044 为 120×10（`856e2c46…` 等），后期族（GF3229/P3415/P3563 同源）为 186×9；深海之城无此组。P3563 stage 比 P3415 多一条与 HUD 无关的 `retryPopup_fail.bml`。
- 结论：**早期=GF3044 条目集（现状已在库），后期=GF3229/P3415/P3563 条目集（三版 stage 等价，任取其一导出）**。

## 5. 视频帧对照（早期 HUD 五要素 ↔ GF3044 条目）

视频为 16:9 信箱式 4:3（游戏视口 x=160..1119，即 960×720），HUD 出现在 6.3–125.0 s，125.5 s 起切换结算画面。下表包围盒为 1280×720 视频坐标；QA 已按 `frameCrop{x:160,y:0,width:960,height:720}` 裁出 960×720 参考图（ref_11.5s、ref_67.0s，与用户两帧逐字节相同）。v1 的错误包围盒与“圆∩边框”差分已作废，此处只保留经两帧核实的结论：

| 视频元素（1280×720 包围盒） | 对应 GF3044 条目 | 对照结论 |
| --- | --- | --- |
| 左上“金色名次 + 车手半身像”（960×720 游戏区内，头像约在 x=40–120、y=155–245；换算到原视频时 x 加 160） | 名次数字近 GF3044 `big_num`/后期 `st.png` 风格但为金色，已查图集中未定位到对应金色字形；头像在五个 CN 版本 rank BML 中无对应 2D 条目 | 名次/头像均需另找早期 KR 资源；金色“1st”须随真实名次显示（影子车组 4e54fc76 送当前名次与参赛车数，勿硬编码 1） |
| 左上“主角正面动态头像” | — | **视频确有**（两帧均见名次下方的车手半身像）；v1 在黑边区域分析得出的“无头像”结论无效，见第 0、7 节 |
| 右上 LAPS/TIME/BEST 三行（白字黑边标签 + 黄数字；旧包围盒 (840,24,276,100) 为 v1 近似值，待按正确区域重测） | `timeInfo.bml`、`laptime_lap/time/best@cn.png`（80×22 标签）、`time_num.png`（165×17 数字）、`small_num.png` | 结构一致；参考图数字为黄色，CN 包 @cn 标签与白数字需按参考图替换/调色，原版黄色数字图集待定位 |
| 右下仪表（银蓝红机械指针表，刻度 0/80/120/180/240/300，红指针，下方三位数字 273 + km/h，再下 LUCCI 998950） | GF3044 classic `tachometer.bml` + `속도_num.png` + `tacho_light.png` 是白字三位读数 + 灯列，无指针盘与 LUCCI；`gui_tachometer/default/tachometer.png`（239×198）为黑青底 BGP 字标反例 | **与 GF3044 classic 不同款**；指针盘/数字/LUCCI 原版分件待定位（早期 KR 资源），见第 7、11 节 |
| 底部中央 N₂O 槽（橙色渐变横条 + 左下红字黑边 N₂O 字标 + 右端灰牌写 N₂O、下有两个小图标） | `boostGauge.bml` + `n2o_solo.png / n2o_solo_bar.png / n2o_solo_full.png / n2o_solo_marker.png`（198×26 / 8×22） | 结构近似；参考图右端灰牌与红字黑边 N₂O 字标、双小图标装饰在已查条目中未找到同款，待定位/补齐 |
| 右侧小地图（半透明深色底、黄色自车指针） | GF3044 `미니맵빨강자신.png` 为红色；Web 现有 `minimap_arrow_self.png` 待逐像素核对颜色 | 黄色指针原版待定位；见第 7 节 |
| 粉色 FINAL LAP 艺术字 | 艺术字组（5a5dad6b）负责，本组不实现；找到可用原版艺术字资产时移交路径 | CN 包 `2d_1S_통합@cn.png` 最后一圈切片为金色中文，非粉色 FINAL LAP |

## 6. 五个客户端已枚举的 HUD 资源与参考帧

各列记录第 4 节所列档案、贴图和 BML 的检索结果。

| 要素 | GF3044 | GF3229 | P3415 | P3563 | 深海之城 | 视频 |
| --- | --- | --- | --- | --- | --- | --- |
| 左上名次 | 有（实心大数字族，白/黑） | 有（空心描边族） | 同 GF3229 | 同 GF3229 | 有（GF3044 同源） | 两帧均显示金色 1st，同款字形待定位。比赛中的名次取实时排名。 |
| 左上动态头像 | 无 2D 头像条目 | 无 | 无 | 无 | 无 | **有**（名次下方的车手半身像，素材来源待定位） |
| 右上圈数/计时 | 有 | 有 | 有 | 有 | 有 | 有（白字黑边标签 + 黄数字，CN 包为白字 @cn 标签） |
| 右下仪表盘 | 有（classic 三位读数，白字灯列） | 有（同源+各车专用/V1） | 同 | 同 | 同 | 有（银蓝红指针表 + 数字 + LUCCI，五版已查条目中未找到同款） |
| 底部气槽 | 有（198×26） | 有（nine 变体 360×36） | 同 | 同 | 有（GF3044 同源） | 有（右端灰牌 N₂O + 双图标、红字黑边 N₂O 字标，已查条目中未找到同款装饰） |

## 7. 头像专项：证据链与结论

1. 视频证据（更正后）：两帧参考图（ref_11.5s、ref_67.0s）左上名次下方**确有车手半身像**（头盔+墨镜车手造型，旁侧灰色小图标，内容不可辨，不能读作 ×2）；v1 在黑边区域（x0..160）与错误“圆∩边框”上的差分结论作废。两帧车手的墨镜/头盔/身体姿态明显不同，何种输入驱动（换装/转向/时间）仍待核对。头像在 960×720 视口内的精确包围盒与帧序列，需在正确区域做多帧/全帧率重测（第 13 节待补项）。
2. 档案证据：五个 CN 版本 `rankBoard*.bml` 的 `CharPanel` 仅引用 `big_num`、`small_num`、`digit_rank_*` 数字图集，`ranklist_mySpot.bml` 的 `RankSlot` 只含 `rank_slot_observer[2]`（18×18 / 30×30 方块）与名字 `Label`。**口径**：这只能说明“在已枚举的 stage/gui 条目与 rank BML 中未定位到 2D 头像”，不等于“五个版本全包肯定无”；参考图头像来自更早的（KR）客户端样式，本地五版定位继续。
3. 候选素材：`character_*.rho` 的 `character/bazzi/costume/face/bazzi_org/f0x_{0,1}.png`（64×32、20 帧，3D 车手脸部表情/眨眼贴图）与 `gui_tachometer/{nine,nine_lodi}/autobotFace_*.png`（36–46 px 仪表盘装饰）都不是 HUD 头像，只作“脸”类目录线索；头像也可能是比赛内实时渲染的 3D 车手正面（与车手模型联动）。需要区分：名次标记（金色 1st/2nd）、2D 头像图、实际选装车手动态正面三件事，不能混为一谈。
4. 结论：参考图头像为早期 KR 样式，**在已装五版的已枚举条目中未定位到同款 2D 图**；下一步 a) 在正确视频区域做多帧重测确定头像时序（是否随转向/换装/时间变化）；b) 继续在本地解包缓存（`work/unpacked/`）、旧分支与 Windows 已安装档案与主线截图 `work/playtests/reference-early-hud/6d63d6b5-fpdxSw/` 中定位同款；c) 若未找到原版头像图集，使用已装备车手的原模型作正面渲染，记录实现来源并对照参考帧。

## 8. 动态头像的实现规格（素材定位中；映射方案先冻结，供定位后直接接入）

- 驱动源（Web 端现状，全部 file:line 引用见 `work/hud-era-survey/web/report.md`）：
  - 离散转向：`InputController.snapshot().steer`，`-1|0|1`（`src/game/input.ts:111`）；键盘/触摸共用 `SteeringOwnership` 仲裁（`src/game/input.ts:9-46`）。
  - 平滑转向：`KartView.visualSteer`（私有，衰减率 20/s，`src/game/kart-view.ts:744-745`）——建议提升为 getter 供 HUD 用。
  - 物理连续量：`VehicleState.roll / lateralSpeed / yawRate`（`src/game/vehicle.ts:108-126,734-736`）。
- 前提核查：头像是否随转向切换**未定论**——先在正确视频区域（视口内，+160 偏移）做多帧/全帧率差分，确认头像的时序（转向联动 / 眨眼 / 静态）后再决定用以下哪种映射；不能从两张静图定转向联动方式。
- 两帧头像差异已确认：墨镜/头盔/身体姿态明显不同。11.5 秒可见正脸和墨镜，16.4 秒、17.73 秒上身侧倾，19 秒和 67 秒仰头。十帧局部与对应赛道全景在 `work/playtests/reference-early-hud/6d63d6b5-fpdxSw/reference-rider-poses.png`。要判定转向、漂移或加速各驱动什么动作，还需与同帧输入或动作状态对照。
- 映射方案：以 `visualSteer`（或 `snapshot().steer`）为输入，阈值映射到帧索引：`<-0.15 → 左帧`、`>+0.15 → 右帧`、否则 `正前帧`；若素材为 N 帧连续序列，用 `round((steer+1)/2*(N-1))`。帧率跟随 `requestAnimationFrame`，无新序列则保持当前帧（不做插值回放）。
- 若素材实为眨眼/表情序列（如 64×32 face 双帧）：改由定时器触发（如每 3–5 s 播一次双帧），与转向解耦。
- 渲染插入点：`Hud` 在 `mount()` 已有 `data-tacho`/`data-skin-host` 的注入模式（`src/ui/hud.ts:246-262`），头像可挂到名次区容器，帧切换复用 `setGlyphRun` 式的最小 DOM 更新（`src/ui/hud.ts:104-116`）。
- 名次共享接口：影子车组（4e54fc76）将当前名次与参赛车数送 HUD，草稿接口 `Hud.setStandings(position, total)`（`.worktrees/time-trial-ghost/src/ui/hud.ts:440,477`）。早期金色 `1st/2nd` 必须读同一真实名次状态渲染，**不得把参考帧的“1”硬编码**；接入时与影子分支对齐该接口，避免双写。
- 测试：仿 `tests/input-steering.spec.ts`（离散三态采样）与 `tests/race-hud.spec.ts:505`（皮肤选择/释放）各加一条：转向阈值切帧 + 返房释放。

## 9. 赛前切换方案（实现规格；主线 6d63d6b5 已落地开关，本任务在其上修 early 外观）

主线已实现：`src/ui/hud-era.ts`（`HUD_ERA_STORAGE_KEY = "kart-rider-remake.menu-hud-era.v1"`、`isHudEra`、`HUD_LATE_ASSETS` 整组加载）、练习房“早期/后期”开关（`src/ui/menu.ts:446-450`，点击处理 791-796）、`Hud.prepareEra` 整组加载失败回退 early（`src/ui/hud.ts:179-197`）、late 条目集已按 GF3229 导出（`public/assets/ui/gf3044/hud-late/manifest.json`）。本任务只需：early 外观从 GF3044 classic 换成参考图早期拟物样式（金色名次 + 头像 + 黄字圈时 + 银蓝红表盘/LUCCI + N₂O 装饰 + 黄指针小地图），late 保留现状。

新增约束（主 Agent）：普通早期待发态必须显示 **000 指针盘与 0/2**（参考帧 ref_11.5s 即待发 0/2、表盘 000），避免早期贴图在起跑前被赛道缩略图/加载态遮挡；early 渲染不依赖速度频道或车型，正常菜单选“早期”即可生效。

### 9.1 设置入口（练习房，不新增首屏）

- 在 `Menu.renderRoom` 的设置面板（`src/ui/menu.ts:433-444`）新增一个与“速度”开关同级的按钮组，沿用 `data-room-speed` 的开关写法（`aria-pressed` + 点击处理 `saveSetting` + `this.render()`，参考 `src/ui/menu.ts:435-441,772-778`）。
- 文案：`早期 HUD` / `后期 HUD`（无口号、无说明副文本，符合 AGENTS.md UI 文案约定）。
- 状态：`Menu.hudEra: "early" | "late"`，默认 `"early"`；读取时白名单校验（仿 `isRoomChannel`，`src/ui/menu.ts:89-91`），非法值落回 `"early"`。

### 9.2 持久化

- key：`kart-rider-remake.menu-hud-era.v1`（遵循 `kart-rider-remake.<域>.<用途>.v1` 惯例，`src/ui/menu.ts:44-47`）。
- 用 `readSetting/saveSetting`（`src/ui/menu.ts:74-89`）：读失败返回 null→默认值；写失败静默降级为会话内存。全库无 IndexedDB，继续只用 localStorage。

### 9.3 运行时换肤与优先级

- 下发链路：`MenuActions.onStart` → `Game.startFromRoom(trackId, channel, hudEra)`（`src/game/game.ts:1162-1166`）→ `raceSelection` → `resetRaceState` 填充 `RaceHudSession.hudEra`（`src/game/game.ts:598-603`，类型 `src/ui/hud.ts:49-56`）→ `Hud.show`（`src/ui/hud.ts:349-366`）。`failedStart` 重试时保留同一 era。
- 渲染分支：`Hud.show` 现有优先级 `retro → skin → v1 → classic`（`src/ui/hud.ts:358-360`）。提议：era 只切换“通用 HUD 部件”（名次条/数字、圈数计时、气槽、classic 仪表），不动按车仪表：
  - `era=early`：现状零改动（classic 家族，即本报告 GF3044 条目集）。
  - `era=late`：根节点加 `data-hud-era="late"`，CSS `[data-hud-era="late"]` 作用域换用 `public/assets/ui/gf3044/hud-late/` 条目集；`V1/skin` 按车仪表维持 `TachometerName` 驱动不变。
- 复古指针盘整改（配合“不重绘”）：`kr-retro-l3` 现用 `RETRO_DIAL` SVG（`src/ui/retro-speedometer.ts:33`）属重绘；五版共同的 `gui_tachometer/default/tachometer.png`（239×198，SHA `88b052218a0950df…`，含指针盘 + BGP 灯 + 数字带）可作原版表盘替换，指针角度换算复用 `speedometerAngle`（-180° + 270°·v/360，`src/ui/retro-speedometer.ts:4-7`）驱动 `default/tacho.bml` 的针轴。此改动与 era 开关解耦，可作为后续独立任务。

### 9.4 资源加载与缺省回退

- 加载：`hud-late` 目录自带 `manifest.json`（沿用 `public/assets/ui/gf3044/hud/manifest.json` 的 `packages[].{entry,sha256,output[,crop]}` 结构）；发布时用 `export_ui.py --check` 核对源哈希。
- 回退：era 值非法 → `early`；`hud-late` 任一纹理加载失败 → 整组回退 `early`（根节点移除 `data-hud-era="late"` 并标记 `data-texture-state="missing"`），不沿用 skin 的“失败不重试、不回退”行为——era 是可选外观，必须有保守缺省；数字文本兜底保留 aria/文本值。
- 隔离：`hud-late` 独立目录 + `[data-hud-era="late"]` 作用域 CSS，不改动现有 `hud/`、`race/` 资产与路径；`localRaceAsset` 白名单不涉及。

## 10. 导出计划（下一阶段可开工）

1. 复用：`scripts/gf3044/export_ui.py` 已支持 manifest 驱动 `.rho/.rho5` 读取、逐条目 SHA 校验、原图直出/裁片输出与 `--check` 复核（`archive_reader` 同时处理两种格式）。**不需要重写解析器**，只需新增一份后期 HUD manifest 并准备归档目录。
2. 新建 `public/assets/ui/gf3044/hud-late/manifest.json`：
   - `source: "GF3229 CN Wide / P3415 / P3563 stage_speedIndiGame"`；
   - `packages`: `stage_speedIndiGame.rho`（或 GF3229 `stage_00000.rho5`，二选一，条目与哈希等价）→ 条目集：`big_num.png`、`digit_rank_basic*.png`、`rank_slot_observer*.png`、`내순위표시*.png`、`small_num.png`、`time_num.png`、`timeInfo@cn.bml`、`laptime_*@cn.png`、`rankBoard.bml`、`ranklist_mySpot.bml`、`n2o_solo*.png`、`nine_n2o_solo*.png`、`boostGauge*.bml`、`tachometer.bml`、`tacho*.png`、`속도_num.png`（逐条 `sha256` 取第 4 节表格）；
   - 原图直出的填 `output`；需要裁片的（如 `big_num` 每字格）填 `crop` 矩形，写法同现有 hud/skins manifest。
3. 目标路径：
   - 后期扁平：`public/assets/ui/gf3044/hud-late/`（含 `manifest.json`）。
   - 圆表盘替换件：`public/assets/ui/gf3044/hud-late/dial/{tachometer.png,tacho.bml}`（源自 `gui_tachometer/default/`，五版同字节）。
   - 早期拟物：不动现有 `public/assets/ui/gf3044/hud/` 与 `public/assets/ui/race/`。
4. provenance：同步追加 `docs/asset-provenance.md` 两行（`public/assets/ui/gf3044/hud-late/` ← GF3229/P3415/P3563 `stage_speedIndiGame`；`hud-late/dial/` ← 五版共同 `gui_tachometer/default/`），并保留 manifest 内源条目 SHA（与既有 hud/fonts/skins 惯例一致）。
5. 验证：`python3 -I scripts/gf3044/export_ui.py --archives <归档目录> --manifest public/assets/ui/gf3044/hud-late/manifest.json --check` 全绿；浏览器回放断言见第 9 节测试项。

## 11. 风险与缺失资源

- 头像 2D 原图未定位（最高优先级）：参考图确有头像，但已装五版的已枚举条目中没有同款；`work/unpacked/` 等解包缓存还在排查。若未找到 2D 图集，采用第 7 节的原模型正面渲染方案。
- 参考图表盘（银蓝红指针 + 数字 + LUCCI）原版分件未定位：GF3044 classic 为白字三位读数 + 灯列；`gui_tachometer/default/tachometer.png`（239×198）已核实为黑青底 BGP 字标反例；SVG `RETRO_DIAL` 仍是重绘，替换件待定位（不可用 239×198）。
- 视频是韩服（L3/英文标签）且 16:9 信箱；本任务以 960×720 裁帧（ref_11.5s/ref_67.0s）为像素基准，CN 包只作部件候选来源；标签语言差异（LAPS/TIME/BEST 英文 vs @cn 中文）按参考图为准。
- 深海之城为混合版本，不得用作任何一方的代表样本；P3415/P3563 stage 与 GF3229 同源但各自 `gui_tachometer.rho` 全等，导出源三选一即可（推荐 GF3229 `stage_00000.rho5`，与现有 `rho5_unpack` 工具链一致）。
- 授权边界：只提交清单/文档，不提交原版二进制；实机未启动任何客户端（P3-A 占用 nvidia-yes）。

## 12. 选型与待核实项

1. 时代语义：`early` 改为“参考图早期拟物样式”（金色名次 + 头像 + 黄字圈时 + 银蓝红表盘/LUCCI + N₂O 装饰 + 黄指针小地图），`late` 保持 GF3229 扁平；默认 `early`。early 不依赖速度频道/车型，正常菜单即生效。
2. 头像优先使用原版 2D 图集。当前备选做法是渲染玩家已装备的原版车手模型，具体动作须与参考帧对照。
3. 表盘：银蓝红指针表原版分件未定位，`default/tachometer.png` 为反例；`RETRO_DIAL` SVG 是否顺带替换、替换件用哪个，待定位结果。
4. 后期导出源：已按 GF3229 `stage_00000.rho5` 落地于主线 `public/assets/ui/gf3044/hud-late/`（本项已解决）。

## 13. 待补实机截图（等主 Agent 协调 P3-A 空档，本任务不启动客户端）

- 正确区域（视口内，+160）头像/名次区多帧与全帧率差分：确定头像包围盒、是否随转向/换装/时间变化（两帧已见墨镜/头盔/姿态差异）。
- 普通早期待发态截图：确认 000 指针盘与 0/2 显示、不被赛道缩略图遮挡。
- 五版本各一张比赛 HUD 实机截图（同一赛道/车辆），用于核对第 4 节条目映射（“无头像”结论已作废，不再沿用）。
- 若寻得早期韩服客户端：定位头像/名次/指针盘/黄指针条目并录转向样例。

## 14. 验证记录（本任务实际执行）

- v2/v3 更正（2026-12-10）：用户两帧与 ref_11.5s/ref_67.0s 逐字节同一（SHA 已列第 0 节）；v1 的黑边区域差分作废；`reference-rank-gauge.png` 放大图核实 N₂O 灰牌与头像旁小图标；主线 `6d63d6b5` era 实现与 `hud-late` 清单、`Hud.setStandings` 草稿（`.worktrees/time-trial-ghost/src/ui/hud.ts:440,477`）均已现场核对。
- 只读取数：`/tmp/hud-era/inventory.py list|extract`（封装 `rho_extract.RhoArchive` / `rho5_unpack`）对五版本 8 个 stage/gui 档案生成 `work/hud-era-survey/inventory/*.json`；`/tmp/hud-era/dims.py` 输出本报告第 4 节全部哈希与 IHDR 尺寸（`/tmp/hud-era/dims.json`）。
- 双侧哈希：P3415/P3563/GF3229/深海之城由 Windows（nvidia-yes）`Get-FileHash` 回传与本地 `shasum -a 256` 一致；GF3044 用仓库本地档案。
- 视频：`ffmpeg` 抽帧 + PIL/numpy 程序化差分（0.5 s 抽样 + 30 fps 全帧率 + 转向时点对比），结论见 `work/hud-era-survey/video/report.md`。
- Web 现状：子 Agent `web_code_survey` 出具 `work/hud-era-survey/web/report.md`（steering / 练习房设置 / 持久化 / 换肤 / 回退 / 测试，全 file:line）。
- 只读约束：未修改、移动、删除 Windows 游戏目录任何文件；未启动游戏客户端；worktree 内仅新增本文件。
