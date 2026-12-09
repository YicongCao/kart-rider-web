# 棉花糖 SR 对齐实测

复验车辆为 `cotton6`，赛道为城镇高速公路 `village`，个人竞速两圈。画面构图和比赛节奏参照韩服 L3 录像。车辆资源、中文提示和音色从国服 GF3044 安装核对。视频的有效游戏区域是 960×720。[逐帧对照与原方案](README.md)

## 中文艺术字

指定 GF3044 客户端的 `stage_00000.rho5` 包含一张 512×512 中文赛车图集 `stage/speedIndiGame/2d_1S_통합@cn.png`。其 SHA-256 为 `ae0835df87c7ce51cd9ff74198e3034277a3d48bfcbb07e976f8e5a9a1bad48d`。这份图集的「最后一圈」「完成」「新纪录」均为金色字形。此前调研分支记录的三张图集来自另一套客户端资料。

| 提示 | 原资源与事件 | 像素范围，右下为开区间 | 原版显示尺寸 |
| --- | --- | --- | --- |
| 最后一圈 | `stage/speedIndiGame/action2d@cn.bml` 的 `finallap@zz` | (192,205)–(440,272) | 248×67 |
| 完成 | 同一 BML 的 `finish@zz` | (193,135)–(336,205) | 143×67，源切片 143×70 |
| 新纪录 | `stage/timeAttack/mq_window@cn.bml` 的 `newRecord` | (0,204)–(194,274) | 192×70，源切片 194×70 |
| 发车 | `stage/speedIndiGame/s_03@cn.png` | 169×308 纵排，依次为 3、2、1、开始 | 每帧 169×77 |

两份 BML 的 SHA-256 分别为 `8b02827f587020cae2b7e6e13b686fe4a35d02b61766fcc3a231feeb24c36423` 和 `82dba9db806792e0bc19c069e0f9fae8bc94f18225a5d7c8cbd4c24aeaa042f1`。倒数图集为 `1a5c69fff7676a30f60adef7caf4b55f6d3270f04f30b179b4ae782a426fbe0e`。末圈在中心上方 230 个布局单位，完成字在上方 80 个单位，原包的弹出缩放用 100 ms。[HUD 实现](../../../src/ui/hud.ts)

## 冲线与声音

穿过终点门的同一帧锁总成绩和圈时，更新该赛道的最佳纪录及完赛次数。之后车辆在现有路面上松油滑行，镜头从侧后方绕到车头。演出独立计时，在约 2 秒收起「完成」，3 秒揭晓成绩，6 秒开放重跑和返回。最后三秒是 Web 的阅读时间。键盘或触摸可提前进入相同成绩页。减弱动态模式保留静态取景和成绩揭晓。[完赛逻辑](../../../src/game/game.ts)

以下四段声音均从 Windows 原安装 `sound_00000.rho5` 解包核验，原始条目和 Web 文件的 SHA-256 逐一相同。小喷仍使用通用的漂移短声。引擎声库随车型的 `EngineSound` 切换。[音频实现](../../../src/game/audio.ts)

| GF3044 包中路径 | Web 触发 | 时长 | SHA-256 |
| --- | --- | ---: | --- |
| `sound/fx/kart/engine_cotton6/motor.ogg` | SR 引擎循环 | 0.189 s | `71e236fd9ea9532b026495c12ecf7e9c013a728e7ce55a2dfba0556401df8643` |
| `sound/fx/kart/engine_cotton6/booster.ogg` | SR 个人氮气 | 3.604 s | `548d6707287964697a785f2ed638421a6ad62527fb44320b3a3113619495dfce` |
| `sound/fx/etc/final_lab.flac` | 进入最后一圈 | 2.081 s | `e152bc73a8ca07edb4335b8c34865dc954864bee8f4b3234451017491f2ff3d8` |
| `sound/fx/etc/race_over.flac` | 冲过终点 | 0.484 s | `78f56190c387001432bb7136b8dfbc82093b655e983e2ab172b3301dd734bae2` |
