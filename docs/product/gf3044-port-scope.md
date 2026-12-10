# GF3044 国服练习计时赛移植功能清单

## 一页总览

面向想在熟悉的国服界面练车、练弯和刷新个人纪录的玩家。目标是让首次进入的玩家自行走完「计时赛 → 练习房 → 选图与装备 → 发车 → 完赛 → 回原房重跑」。2026 年 12 月 9 日核对远端默认分支为 `main @38261bc77c473b1f26777d268a44d84eea56c782`。候选列标明各项证据对应的提交，完整流程待在指定的同一提交验收。

| 功能 | `main` 已有 | 可核实候选 | 当前缺口与验收点 |
| --- | --- | --- | --- |
| 原版 UI／菜单 | 中文计时赛入口、练习房、主题和搜索选图。 | `ff6ae3c5` 含 31 张国服房间原图及「我的物品」。练习入口和右上「练习目标」有原包证据。 | 1024×768 验按钮四态、面板布局、选图确认／取消和返回。目标随已确认赛道切换。 |
| 人物 | 赛中固定皮蛋 `dao`，0 位可选。 | `ff6ae3c5` 接入 395 位可选车手及真实挂载预览。 | 用皮蛋和凤炎验草案取消、双项确认、刷新、发车和重跑的姿态及遮挡。 |
| 赛道 | 184 个菜单入口含旧四图，另 37 张仅资产。 | 原生双表核出 183 条圈数。`c836dab1` 含 124 项来源审计、原包导出入口及首批碰撞调整。 | `mine_S03` 原生封锁且圈数未指定。新增图逐张验原机可选、路线、碰撞、圈数和冲线回房。 |
| 车辆 | 1,424 辆可选并可带入比赛。 | `ff6ae3c5` 有选装组合预览。`0124311d` 含 44 张原生仪表 PNG，`0334c897` 另有 8 款仪表、23 张 PNG。 | 核对候选格身份和实际挂载，再验棉花糖 SR 双槽／右下表、刀锋 V1 三槽／中央表。 |
| 计时赛 | F5、统一两圈、漂移集气与 N₂O、暂停及本地成绩。 | `757b11b7` 键盘实跑运河三圈并回房再起步。`0124311d` 含 M 三位置及按键隔离。 | 同一 SHA 联验发车、暂停重开、真实圈规、首局／刷新／未刷新纪录及回房可见的纪录车和统计。 |

**本轮范围**包括原版国服 UI、菜单、可选车手和车辆、可确认的赛道、练习房与「我的物品」的真车／车手挂载预览，以及标准速度个人计时赛的发车、驾驶、N₂O 和成绩回房闭环。原版练习房可选的道具类地图可作为计时赛几何。

**范围外**包括道具赛玩法、金币和其他货币、购买与交易、商城、独立 3D 车库、联网排名与匹配及练习奖励。原版可见的组队、无限、幻影、活动、宠物、强化、驾照、挑战、剧情与回放入口保留取证。

## 取证与版本

原作证据来自指定安装 `KartRider_GF_3044` 经典画面版。仓库外 `work/gf3044-ui/` 的 `original/` 为 1024×768 原机截帧，`archives/` 为归档，`controls/` 为 BML 解码 XML，`inventory/` 为归档索引。候选取证沿对应功能条目登记实际提交、复现方法和未覆盖状态。

以下详细表的 Web 对照基线固定为 `feat/l3-sr-race-experience @4f2379e77da56f8d2f2d5f942adef491a25d4069`。与上述 `main` 的提交差为 `0 / 14`，赛道、车辆目录和固定车手资产相同。**已含**表示该基线已有行为，**部分**表示已有入口、资源或部分状态，**待移植**表示该基线缺少完成操作的路径。菜单部分资产来自 P3563。保留该基线已验证的视觉、喷口和录像回归。[素材溯源](../asset-provenance.md)、[L3 回放实测](../playtests/l3-cotton-sr/implementation.md)

## 功能主清单

P0 先完成一条标准速度个人练习路径。玩家可以确认装备、驶过原版规则要求的终点，并从结算继续操作。P1 随实际数据扩充目录、补齐可见细节，并复验例外。样本验收通过后，功能仍按各自证据登记。

| 编号与优先级 | 原版操作与证据 | Web 对照基线（`4f2379e7`） | 剩余与可执行验收 |
| --- | --- | --- | --- |
| F01 · P0　找到练习 | 从计时赛模式页点「练习计时赛」，关闭房间回计时赛模式页。`original/07–09`、`stage/mainMenu/mq_window@cn` 的 `timeAttack_train` 和国服 `btn_timeAttack01_` 四态源图。 | **部分**。`Menu` 有大厅、个人竞速、练习和房间，房间关窗或 Esc 退到模式页。练习入口的国服按钮已按下节核实，待集成验收。[菜单入口](../../src/ui/menu.ts) | 首次玩家从可见「计时赛」进入练习。核对中文版按钮图、指向/按下状态及打开练习房的去向。房间右上关闭和键盘返回都能回到正确模式层，再进仍看到原选择。（后续变更：首屏直达练习房，移除计时赛模式页三选一。） |
| F02 · P0　确认房内状态 | 上部看车辆与车手、练习目标，下部看赛道、「目前记录」和设置。点「开始（F5）」「我的物品」「选择赛道」。`original/02、09、20、26、32`、`stage/timeAttackReady/mq_window@cn`。 | **部分**。有房间、地图卡、标准/韩服 L3、换车、F5 和本地记录摘要。原版三大动作中的物品页和组合预览缺失。[练习房](../../src/ui/menu.ts) | 房内一眼可见三项主动作。空纪录用原版的空行呈现。改图或改装备后，卡片与预览同时更新到已确认状态。标准速度与个人赛正确进入比较口径，韩服 L3 保留已有测试/比较入口及记录来源。 |
| F03 · P0　选图并回房 | 用主题、卡片与搜索入口选图，显示高亮和难度。「确认」回房换卡，「取消」返回。`original/03、18–20`、`dialog2/selectTrackEx/selectTrackEx@zz`。 | **部分**。已可按主题与名称/ID 筛选，有未命中、选中与确认/取消，搜索和当前主题在 Web 取交集。[选图代码](../../src/ui/menu.ts)、[可进图目录](../../public/assets/tracks.json) | 从已选高速公路打开选图，选「城镇 运河」后取消，高速公路保留。第二次确认后房间、过场与记录键均切到运河。空结果无法提交，退出后焦点回到入口。卡片保留来源可核的主题、名称、难度和路线图。 |
| F04 · P0　从「我的物品」选车 | 打开物品页，可切卡丁车/角色。星标为空时有提示。单击刀锋 V1 立即标「使用中」并更新左侧车上预览。`original/04–06、24、39–43`、`dialog/garageDialog/{myGarageDialog@cn,atSinglePlay@zz}`。 | **部分**。独立换车选择器可分类、搜索、确认，车辆带入 `Game`。当前是文字/色块，缺少原版物品层和挂载预览。候选卡与装备预览的来源见下节。[选车入口](../../src/ui/menu.ts)、[车辆运行时用例](../../tests/kart-runtime.spec.ts) | 先检索棉花糖 SR 和刀锋 V1，候选格显示各自真实车体。单击后左侧预览使用所选车和当前草案车手，换到「角色」时保持车的草案。缺模型的条目不能确认。 |
| F05 · P0　选车手、撤销及确认 | 单击「四方神－凤炎」立即换人并标「使用中」，取消回房恢复原车手。另一次先选刀锋 V1，再选凤炎，点「确定」后两项一同生效并经 F5 到赛中。`original/21–28`、`myGarageDialog@cn` 的 `charKartPreview`。 | **待移植**。对局固定加载 `dao.gltf`。赛车具备 `Relement` 等挂点及 `hideChar` 支持，已有遮挡和坐姿回归。两名样本车手的原生资源与候选卡证据见下节。[挂载逻辑](../../src/game/kart-view.ts)、[车手可见测试](../../tests/rider-occlusion.spec.ts) | 用凤炎、皮蛋执行下方草案用例，核对候选格的单人视图与左侧挂载预览。支持可见车手的车辆在物品页、房内、发车、驾驶和重跑均显示已选真实车手，特殊车辆的隐藏或专用挂载按源配置单验。 |
| F06 · P0　从房间到发车 | F5 后从房间切过场，先从高处看发车线，再见车手正面，右下出现速度、模式、赛道、难度与 BGM 信息卡。待发计时为零，高速公路显示 `1/2`，运河 `1/3`。运河录像在 0.90 秒仍在房，1.05 秒采到栅格，5.30/6.20/7.50 秒分别采到 3/2/1，8.30 秒采到「开始」，13 秒为赛中状态。`original/10–15、27–28`、`stage/speedIndiGame/action2d@cn`、`zeta_/cn/loading/loading_window1024`。 | **部分**。有加载、赛道卡进度、运镜、中文倒数和进入比赛。加载页、赛道信息卡与运镜还需国服对版，现行待发为 `0/2`。[发车循环](../../src/game/game.ts)、[HUD 回归](../../tests/race-hud.spec.ts) | 「开始」和 F5 各发车一次，过场卡取本次房间配置，待发读 `1/N` 且计时为零，从开始信号后才推进比赛。加载失败有提示可复试，失败持续时有回房去向并留住选择。 |
| F07 · P0　按车型读仪表 | 国服 GF3044 经典画面版、1024×768、标准速度个人练习为 1 人，`1st/1`。棉花糖 SR 左上双 Ctrl 槽、右下 BGP 三位数由 `000` 变化，漂移截帧读到 `147`。刀锋 V1 左上三槽，底中专用表由 `0` 变化，运行截帧读到 `176`，并实证三槽可同时有 N₂O。`original/01、16–17、27–31、47–48`、`stage/speedIndiGame/{screenui1024,tachometer1024,boostGauge1024}`、`gui/tachometer/`。 | **部分**。基线有圈时、地图和统计。车辆运行容量已读 `SpeedSlotCapacity`，HUD 仍是共用指针表且最多显示两槽。刀锋 V1 `shefferV1` 导出参数为 `SpeedSlotCapacity=3`、`TachometerType=V1GenTacho`、`TachometerName=v1_exceed`。[HUD](../../src/ui/hud.ts)、[车辆参数接入](../../src/game/kart-tuning.ts)、[刀锋 V1 参数](../../public/assets/karts/shefferV1/kart_meta.json) | 同安装、同车型、同模式核对布局和速度字形。换车后随所选车切换仪表、位置和槽数。刀锋 V1 存满三格、按 Ctrl 后显示剩余两格。其它车型仪表按原帧或控制资料核验。 |
| F07a · P0　集气并使用个人 N₂O | 个人练习有底部集气条和已储存道具槽。刀锋 V1 运河样本先显示残量，再显示槽内 N₂O。`original/29–31`、`stage/speedIndiGame/boostGauge1024`。 | **已含**。标准个人模式可驾驶、漂移、小喷、攒满并使用 N₂O。标准速度两圈采集和精确 SHA 的 HUD/反馈回归均有记录。车型表现见 F07。[反馈用例](../../tests/race-feedback.spec.ts)、[SR 实测](../playtests/l3-cotton-sr/implementation.md) | 正常漂移攒满一次 N₂O，槽位出卡并有提示。按 Ctrl 只消耗一格，喷口和速度反馈同步。暂停或运镜时无误触。 |
| F07b · P0　用 M 移动小地图 | 标准 S7 练习、棉花糖 SR、原机 1024×768 静止时，六次分开按放实证两轮循环。180×180 地图和撞击／加速计数一起移动，三处均可见。`original/47–49`、`stage/timeAttack/mq_window@cn` 的 `Minimap`。 | **部分**。基线含地图、计数和局部／全图切换。三位置与按键隔离的候选回归见下节。[HUD 与地图操作](../../src/ui/hud.ts)、[HUD 布局](../../src/ui/race-hud.css) | 在同一集成提交按下方位置表跑两轮。每次独立按放前进一格，长按只切一次，触屏按钮走同一循环。地图窗口、投影、朝向与计数相对位置一致，圈数和计时固定在右上。复验窄屏、暂停、倒数、回房与 Alt+M。 |
| F08 · P0　圈数、末圈和终点 | 赛道逻辑 ID 对应原生 `track@zz.bml` 的 `laps`。`original/12–17` 实机可见高速公路两圈。运河经正常输入跑完原版三圈，见 `original/20、27–33`。`stage/speedIndiGame/action2d@cn` 定义末圈、完成图字。 | **部分**。`Game` 当前统一两圈，按路线过门推进，第二圈前显示末圈提示，终点锁定成绩。[圈数/冲线逻辑](../../src/game/game.ts)、[过线回归](../../tests/race-feedback.spec.ts) | 房间、过场、HUD、结束条件和记录使用同一圈数。抽验 `factory_R01` 一圈、`village` 两圈、`village_I04` 三圈。多圈赛进入末圈只提示一次且能继续开车。一圈赛按原生待发与末圈提示实证核定，旧两圈记录仍归旧规则。 |
| F09 · P0　暂停、恢复、重开和回房 | Esc 打开居中「菜单」。红叉复赛，「重新开始」重开，「菜单」返回当前练习房。`original/01–03`、`stage/timeAttack/mq_window@cn` 的暂停控件。 | **部分**。已有 Esc、复赛、重开与回房，原版控件面貌和文案待对版。[HUD 暂停](../../src/ui/hud.ts)、[赛局重置](../../src/game/game.ts) | 计时停止且关闭后原地继续。未完赛重开时保留车、人、频道、赛道，将圈/时/氮气/计数归零。退出回房保持选择，完赛数据无新增。 |
| F10 · P0　冲线、反馈、成绩与去向 | 国服 `stage/timeAttack/mq_window@cn` 定义的成绩层沿用「最佳单圈」图字，该行实机显示同赛道、同赛制的历史最佳整场用时。首次和刷新纪录出现「新纪录」，较慢一局只显示时间和当局统计。两种情况均自动回练习房，房间展示最佳那一局的数据。`original/32–38` 及两份完赛短片。 | **部分**。`4f2379e7` 含锁时、滑行转镜、成绩、本地写入和结果页重跑/回房，精确 SHA 的独立截图确认结果页藏 HUD、重开恢复 HUD。国服的两行绑定、自动回房与记录字段按实现分支单独验收。[L3 实测](../playtests/l3-cotton-sr/implementation.md)、[完赛回归](../../tests/race-hud.spec.ts) | 按 F10 下方原机三局验收本次整场、历史最佳整场、纪录字和回房后的纪录车及计数。较慢一局保持旧最佳和对应统计。真实圈时与最快单圈可单独统计。每局只写一次纪录数据，自动回房后 F5 可从零重跑。 |
| F11 · P1　目录边界和筛选 | 原版有星标、主题、搜索和道具/竞速类别，卡片可出现 AI 标记。道具类「城镇 运河」实机可在练习房跑三圈。`original/03、18–20、27–28`、`trackLocale@cn.bml`、`dialog2/selectTrackEx/`。 | **部分**。现有 184 个入口和地图素材，原版筛选的状态链与可选性仍需逐项核对。[地图 manifest](../track-export/manifest.json) | 结合原生 `blocked`、`isOnlyItemTrack` 与房间实证回测待核项。筛选只改变地图列表。仅资产条目、原版封锁项及无合格可跑证据的地图无确认发车动作。适用条目才显示 AI、星标等状态。 |
| F12 · P1　扩充车型与车手、视觉例外 | 原车手物品 ID、角色模型、车辆图册、计时赛可选名单是不同层级。`character_00000.rho5`、`etc_00000.rho5`、`gui/tachometer/` 及 `original/05–06、21–28`。 | **部分**。有 1,424 条可选车目录及固定车手，一部分车辆有原座椅遮挡、变形和喷口回归。车手集成候选见 F05。[车辆来源与抽样](../kart-export/all-karts.md) | 扩展时逐项记录车型、车手目录、模型/贴图/动作/挂点和实机状态。至少有普通座椅、特殊隐藏车手及 SR 双喷态样本。用真实车辆与角色预览验证坐姿、遮挡、方向动画和实际发车，再增加可选目录。 |
| F13 · P1　原版界面状态与练习目标 | 右上「练习目标」按已选赛道显示三行，下部同一赛道框显示缩略图和「目前记录」。原包与返房实证见下节。 | **部分**。有键盘命令、触控、安全区、读屏提示和减弱动态回归。对照基线读取本地完赛次数。[HUD 多视口用例](../../tests/race-hud.spec.ts) | 1024×768 对照布局和按钮状态，窄屏复查焦点和避让。选图确认后换目标、取消后保留，按离线实机复核 PB 更新与目标首阶段显示。（后续变更：房间右上「练习目标」面板替换为「项目简介」，见 `fix/gf3044-start-audio-practice-entry`。） |
| F14 · P1　补齐有源未导赛道 | 国服四包含 345 个可定位的有名 ID，详见下方原生差集。已有原机选图证明 `village_I15` 等道具类地图可见于练习房选择器。 | **待移植**。有名差集 124 个，含圈赛候选和专用状态。现有 Web 导出与可玩清单各有验证门槛。[现有资产 manifest](../track-export/manifest.json) | 首批验证两张普通竞速候选和一张原机可见的道具类几何样本。逐张确认国服入口、可读模型、路面/路线、起终点、圈数、碰撞、小地图与完赛回房，再计入可玩。 |

### F01 练习入口原图与语言

`stage_00000.rho5/stage/mainMenu/mq_window@cn.bml` 中 `timeAttack_train` 的 `autoLoadImage` 为 `btn_timeAttack01_`。国服先查 `work/gf3044-ui/archives/zeta_cn_stage.rho` 的 `mainMenu/btn_timeAttack01_{1,2,3,4}.png`。四图均为 335×78，条目自身没有 `@cn` 后缀。普通态在 `original/07-room-close.png` 的 `(157,204)` 处与 16,594 个原图不透明像素逐点相同。

`stage/mainMenu/stage.bml` 的经典画面入口声明通用窗体 `mq_window@zz`，同分卷的 `@cn` 和 `@zz` 窗体都为练习引用同一前缀。其附加搜索路径含 `/zeta/kr/stage/mainMenu/`，但这套安装的 zeta 目录索引只见 CN。此次检查未找到单独的 `btn_timeAttack01_…@zz.png`，缺少国服资源时的实际回退图仍待证。`btn_timeAttackVS_` 在 CN 窗体隐藏，`btn_timeAttack02_` 对应排位。`work/client/Data` 镜像的同名按钮为 272×134，四态字节均与指定安装不同。

### F04–F05 装备草案与确认

| 操作 | 玩家看到的状态 | 应保存的状态 |
| --- | --- | --- |
| 打开「我的物品」 | 车与车手预览等于练习房当前配置。 | 以已确认的车、车手建立一份草案。 |
| 单击任一卡丁车或角色 | 对应卡高亮并显示「使用中」。共同预览立即跟着切换，另一个已选项继续保留。 | 只更新草案中的对应 ID。切换标签保留两个候选。 |
| 取消或关闭 | 回练习房，恢复打开时已确认的车与车手。 | 丢弃整份草案。取消按钮有原机证据，红叉与 Esc 同属取消是本轮交互约定。 |
| 确定 | 回房展示刚预览的完整组合，下次重开物品见同一选中状态。 | 验证并一次提交两个 ID。通过 F5/开始进入本局时，用这组 ID 加载真实模型。重跑与返回保留已确认组合。 |

可复验顺序为「初始组合 → 点凤炎 → 取消 → 初始组合 → 再打开 → 点刀锋 V1 → 切角色点凤炎 → 确定 → 回房两项同变 → F5/发车/驾驶 → 回房」。原机 21–26 确认到回房，27–28 确认同一组合进入运河且凤炎在真实车辆上。可选名单先用确有模型、依赖、挂载和发车证据的样本。

`feat/gf3044-practice-equipment-integration @ff6ae3c58eaad0afa14b7f26f98220c3488c1d15` 的 `Game.init` 向菜单注入车手目录，草案同时预览车与车手，确认后按选定模型发车。练习房 PNG 出自 `d32cc898`，可查该提交树中的 `public/assets/ui/gf3044/practice-room/manifest.json`。车手源分支 `286bdb6e21a3e36d64dce1aa4cbea98a4248ef9b` 含运行时 `1de9d946`，Chromium `GLTFLoader` 逐角色核验 395 个模型、1,975 个驾驶姿态、691 份贴图和 221 份动作包。姿态、遮挡、持久化及完整实跑随统一候选联验。

### F04–F05 候选卡的物品键与资源

物品以 `(itemCatId, itemId)` 标识，`3` 为车，`1` 为车手。取 `etc_00000.rho5/etc_/itemTable.kml` 的 `kart` 或 `character` 行，再按同类型、同数字 `id` 合入 `itemTable@cn.xml`。覆写后的 `name` 是要核验的替代资源目录（alt-folder），原物品键仍用于卡片、选择和存档。这两张表无独立 `altFolder` 字段。中文显示名按同物品键查 `zeta_00000.rho5/zeta_/cn/shop/data/item.kml` 的 `itemName`。四个样本都沿用基础目录。例如 `3/583` 的基础 `jetski1` 在 CN 覆写为 `aegis1`，并有 `t1ImageName=1_cn`，原包存在 `kart_/aegis1/1_cn.png` 材质。`1/56` 的 `contender` 在 CN 覆写为 `contender_cn`，原包有对应的 `model.1s`。

| 原物品键 | 原生包内路径 | 候选卡与装备预览的证据 |
| --- | --- | --- |
| `3/82` 棉花糖 SR `cotton6` | `kart_00000.rho5/kart_/cotton6/model.1s`，与镜像 `DataPack2_00007.rho5` 对应模型逐字节相同。 | 42 右侧棉花糖 SR 卡和悬浮图为绿色单车，左侧草案及 43 练习房是实际红白车＋凤炎。目录 `1.png` 是拆开的车身贴图，`stuff.rho/upgradeKit` 中的 `cotton6` 同名项是升级部件素材。 |
| `3/1512` 刀锋 V1 `shefferV1` | `kart_00000.rho5/kart_/shefferV1/model.1s`，与镜像 `DataPack2_00002.rho5` 对应模型逐字节相同。 | 05、24、40 的刀锋单车卡图区域 `(594,247)` 至 `(655,303)` 逐像素相同，三帧左侧分别为皮蛋＋SR、皮蛋＋刀锋和凤炎＋刀锋。目录 `1.png` 是车身贴图。 |
| `1/469` 四方神－凤炎 `bongyeom` | `character_00000.rho5/character/bongyeom/model.1s`，同目录有 `f00–f53` 范围内的动作资源。 | 21、22、25 同一张选中卡的角色姿态和高度变化。25 的卡片角色跳到上边缘，左侧同时显示凤炎坐在刀锋 V1。`f00.png` 是脸部贴图。 |
| `1/2` 皮蛋 `dao` | `character_00000.rho5/character/dao/model.1s`，`etc_/newRiderItem@cn.xml` 的角色默认 ID 为 `2`。 | 06、24 可见皮蛋坐在不同车辆上，本组未取得皮蛋独立候选格的匹配帧。`f00.png` 是脸部贴图，`item_00000.rho5` 的 `dao_*` 命中为道具效果。 |

同安装 `item_00000.rho5`、`stuff.rho`、`stuff2_00000.rho5`、`zeta_00000.rho5`、`etc_00000.rho5`、两包 `kart_*.rho5` 和 `character_00000.rho5` 的目录核对，未定位到四项可直接导出的成品候选卡图。`garageCard@cn.bml` 给候选图留 `shopItemContainer` 插槽。凤炎的同卡动作、单车图和国服模型证据支持按物品模型生成候选画面。车辆小图的绘制时机与缓存方式仍未实证。左侧 `myGarageDialog@cn.bml` 的 `GaragePreview` 有独立相机，展示草案里的实际车辆、车手和外观。39 重开装备窗已显示确认组合，44–45 切换选图，46 回房确认红白 SR＋凤炎继续保留。

原生车辆包和 `stuff` 从本机 `bin/国服GF3044_经典画面版/KartRider_GF_3044.zip.001/.002` 中按成员读取，例如 `KartRider_GF_3044/Data/kart_00000.rho5`。已交美工的少量选图、练习按钮四态及来源校验见 `work/gf3044-ui/web/product/item-card-evidence/sources.json`。原机参考为 07、22、24、25、42、43，`texture-checks/` 四图用于鉴别源贴图。Web 联验同时检查候选格身份、选中态、左侧挂载变化及取消后回房恢复。

### F07 车型仪表

`feat/gf3044-original-ui @0124311d334c05373c8256dca9a48a9453d7c718` 接入 `cd10d5ad` 取证的 44 张原生 PNG。该提交的 `docs/ui/gf3044-race-hud.md` 和 `public/assets/ui/gf3044/hud/manifest.json` 记录 SR／V1 画面比对及提取来源。`feat/gf3044-native-instruments @0334c897e8670b460f743f8a32fc0b3053e48202` 的 `public/assets/ui/gf3044/skins/manifest.json` 记录 `ht`、`bike`、`angel`、`pylon`、`cotton`、`nine`、`nine_lodi`、`dual`。专用仪表逐帧对照、`dual` 三维变形及 `xun` 系列仍需实证。

### F07b 小地图三个位置

原机从本次运行的内侧右开始，第一按到内侧左，第二按到外侧右中。`work/gf3044-ui/original/49-native-m-cycle.jpg` 从这两按之后开始编号，连续六次按放都遵循「外侧右中 → 内侧右 → 内侧左 → 外侧右中」。

| 位置 | 1024×768 地图窗口左上角 | 原机依据 |
| --- | --- | --- |
| 内侧右 | 约 `(592, 225)` | `47-sr-drift.png`，49 第 1、4 帧 |
| 内侧左 | 约 `(252, 225)` | `48-sr-map-toggle.png`，49 第 2、5 帧 |
| 外侧右中 | `(827, 294)` | 49 第 0、3、6 帧，`mq_window@cn` 的 `windowSize="180 180"`、`adjust="17 0"`、`align="right;vcenter"` |

验收时用棉花糖 SR 发车，在同一地点停车，连续六次单独按放 M。每帧核对位置、地图可见、撞击／加速计数同行，右侧圈数与计时区域固定。停车时可直接比较道路投影和车标朝向。Web 首版以取证运行中的内侧右为起始位置，原机跨局或重启时是否记住上次位置待另证。

`feat/gf3044-original-inrace-ui @8b31f961` 干净检出以 Chrome 从练习房正常进场。两轮六次按放、长按去重、点击或触控的同一循环均通过。1024×768 三处像素坐标实测为 `(592, 224)`、`(252, 224)`、`(827, 294)`，地图与计数同行，右上圈时固定。390×844 三态与触控避让通过。该版本可用 Esc 后按 M 复现旧静音快捷键冲突。

`feat/gf3044-original-ui @d3ec9743` 在独立干净检出的 1024×768 与 390×844 两项暂停／重开／回房 Playwright 用例中通过按键隔离。暂停、倒数和回房时单独按 M，地图与声音状态保持。比赛中 M 与点击／触控走同一地图操作，长按只触发一次，Alt+M 切换声音。后续 `757b11b7` 已纳入三位置 HUD。国服源图、实际仪表和三位置在同一提交复验位置、尺寸、计数同行、遮挡与按键隔离。

### F10 完赛和纪录三局对照

指定 GF3044 的同一练习房、标准速度个人赛、城镇运河三圈、刀锋 V1。取证见 `work/gf3044-ui/original/32–38`、`canal-new-record.mp4`、`canal-existing-record.mp4`，并排核验图见 `work/gf3044-ui/web/art/finish-native-compare.png`。

| 原机顺序 | 比赛时间 | 「最佳单圈」图字下的历史最佳整场 | 新纪录图字 | 自动回房后的记录 |
| --- | --- | --- | --- | --- |
| 首次完赛 | `07:59:13` | `07:59:13` | 有 | `07′59″13`，刀锋 V1，撞击 17 次，氮气使用 0 次 |
| 刷新纪录 | `01:46:41` | `01:46:41` | 有 | `01′46″41`，刀锋 V1，撞击 0 次，氮气使用 0 次 |
| 较慢一局 | `02:08:34` | `01:46:41` | 无 | 保留 `01′46″41`、刀锋 V1、撞击 0 次、氮气使用 0 次 |

成绩层第一行绑定本场总时间，第二行绑定同赛道与设定的历史最佳总时间，刷新后立即使用新纪录。撞击和加速统计在比赛结算时用当局计数，房内纪录车和统计来自历史最佳整场对应的那一局。内部圈时、当局最快单圈与历史最快单圈继续独立统计。快局与慢局均应在成绩短暂显示后自动回同一房。

早期 Web 定向回归从 `feat/gf3044-original-ui @2c6c318f` 的运行时工作快照进房、选运河和刀锋 V1、按 F5，向完赛入口送入上表三局及一局 `02:10:00`、撞击 4 次、加速 2 次的慢局。成绩层、纪录图字、自动回房、每局单次写入、历史最佳的车与统计、其他频道和圈数的旧纪录隔离均通过。

`feat/gf3044-original-ui @d3ec9743` 的定向过线用例在独立干净检出中通过，覆盖城镇运河三圈、城镇高速公路两圈及 `village_R03` 一圈，检查末圈、终点锁时、结算、成绩存档和自动回房。

测试部在 `feat/gf3044-original-ui @757b11b76d12e4fe2afe55634000400856ef13ba` 从房间 F5，用读取车态的键盘脚本驾驶刀锋 V1 完成运河三圈，成绩 `03:01:50`、0 撞击／0 氮气，自动回房后再次 F5 进入倒数。该版本的旧房卡仍显示「2 圈」且缺纪录车和撞击／加速行。`ff6ae3c5` 已有对应房卡字段，联验时核对可见房卡和完整键盘实跑同时成立。取证见 `work/gf3044-ui/web/qa-independent/runs/run-757b11b7-3/` 的 `finish.json`、`records-after.json` 及同名日志。

### F13 练习目标与返房

`stage_00000.rho5/stage/timeAttackReady/mq_window@cn.bml` 的 940×349 `contentPanel` 右侧是 `missionPanel`。标题「练习目标」取同目录 `timeAttack_main_normalTitle@cn.png`（346×32），`trainingMissionTemplate.bml` 定义阶段、当前值和目标值。下部 521×196 `trackCardPanel` 与 `thumbPanel` 叠放，左侧为缩略图，右侧标题「目前记录」取 `stage_stringBag.bml` 的 `myRecord`。

目标表为 `zeta_00000.rho5/zeta_/cn/content/timeAttack/timeAttackMission.xml`，原包条目与 `work/gf3044-ui/extracted/zeta_/cn/content/timeAttack/timeAttackMission.xml` 逐字节一致，SHA-256 为 `f236e7e43b0e72b499646ef31d93bc73cedc276c35dabff4a38a441ba69634f2`。按已确认赛道查 `trainingMissionListSet/trainingMissionList[@trackId]`，旧四图按 `legacy` 反查。从 291 个原生逻辑 ID 匹配到 184 个 Web 入口中的 170 个，缺定义的入口省略目标行。

| 首阶段可见行 | 城镇 高速公路 `village_R01`（Web `village`） | 城镇 运河 `village_I04` |
| --- | --- | --- |
| [练习] 完成赛道 | `0/1` | `0/1` |
| [飞驰] 使用加速器道具（完成时累积） | `0/5` | `0/5` |
| [安全] 撞击次数%s次以内 | 上限 50 次，`0/3` | 上限 40 次，`0/3` |

三组 `missionSet` 的 `type` 分别为缺省、`0`、`1`，阶段按 `mission` 子节点顺序。五段 `count` 分别为 `1/2/3/4/5`、`5/10/15/20/25`、`3/2/2/2/1`，安全组 `requirementValue` 在高速为 `50/45/40/35/30`，在运河为 `40/35/30/25/20`。标题前缀取 `stage_stringBag.bml` 的 `trainingTypeNone`、`trainingTypeBooster`、`trainingTypeCollision`。`type=2` 为 `isHidden=true` 的纪录目标。

标准速度个人赛的运河入房 `original/20-canal-room.png` 与返房 `32-canal-end-live.png`、`35-room-retry.png`、`36-clean-finished-room.png`、`38-retained-room.png`，三个目标的阶段和进度区域逐像素一致，均为 `1阶段`、`0/1`、`0/5`、`0/3`。32／35 的 PB 为 `07′59″13`、17 撞／0 氮，36／38 为 `01′46″41`、0 撞／0 氮。原表有后续阶段配置，现有原机证据只覆盖首阶段。目标定义仅按赛道，跨速度档是否共享、阶段晋升和原生进度落盘键待证。

Web 按离线实测显示首阶段与原表门槛，PB 独立更新。`ff6ae3c5:src/game/practice-records.ts` 的 `kart-rider-remake.records.v2` 在标准速度下用 `2/village` 与 `3/village_I04` 存成绩，`runs` 为本地完赛次数，`bestRun` 为最佳整场的车与统计。二者均与原版练习目标进度分开。验收切换高速与运河时上限从 50 变为 40，取消选图保留原样。三圈完赛返房后目标保持首阶段读数，PB 按 F10 更新或保留。

## 目录数量与地图来源

| 对象 | 原生资源证据 | Web 对照基线的目录和运行状态 |
| --- | --- | --- |
| 车手 | 指定安装 `etc_00000.rho5/etc_/itemTable.kml` 有 469 个 `<character>` 物品 ID、461 个基础 `name`。`itemTable@cn.xml` 含 14 个按 ID 的角色覆盖，静态覆盖后有 460 个规范名。`character_00000.rho5` 索引有 406 个含独立 `model.1s` 的目录。规范名中 **395 名有可选资源（370 名有官方中文名）**、64 名缺模型、1 名 `invisible`，另有 13 个辅助目录。原机 06 一个视窗有九张卡，21–28 实证凤炎换装与发车。 | `4f2379e7` 有 **1 个赛中模型（固定 `dao`），0 个可选车手**。`hideChar`、内置外形与大厅平面素材另计。运行时集成证据见 F05，原版账号的完整可选人数待核。 |
| 车辆 | 指定分卷的 `itemTable.kml` 有 1,513 个 `<kart>` 物品 ID、1,388 个基础 `name`。原机 05 可见车辆卡，24–28 证实刀锋 V1 换车与发车。Web 导出另有 DataPack2 模型和独立物品表来源，计数层级不同。 | [车辆目录](../../public/assets/karts/index.json)有 1,545 项，其中 **1,424 条 `exported` 且有 `modelUrl`，可由正常菜单选择**。另外 32 项 `assets_only`，89 项 `missing_model`。现有成品模型共 1,456 份。逐车上屏和原生变形对版为样本覆盖。[车辆 manifest](../kart-export/manifest.json) |
| 赛道 | 指定安装使用 `track_00000..00003.rho5`。从 `track_00000.rho5` 核出原版 `track/common` 的模式、圈数和中文名，详见下节。既有导出映射使用赛道配置、原始场景、`ToRoad` 和路面证据。 | 正常入口是 [tracks.json](../../public/assets/tracks.json) 的 **184 条**（旧四图 + 180 条已导出路线）。另 **37 张仅资产**，包括 18 张有独立终点、10 张接缝证据不足、5 张夺旗、3 张 Boss、1 张 course 无效。另 86 个未命名变体保留在导出审计的排除列表。素材数、Web 可进入数和 GF3044 原生实际可选数各自有口径。[导出说明](../asset-provenance.md)、[地图 manifest](../track-export/manifest.json) |

GF3044 的中文名称和模式以原生目录为权威，Web 已有地图几何与路线按导出链溯源。`village_R07` 为逻辑 ID 和成绩归属，`folder=village_A07` 指定几何来源。四个 Web 公共 ID 和已有资产映射保留。`.1s` 到 glTF、`course`/`ToRoad` 到路线、卡图/小地图和碰撞证据分别追溯。KAP 驾驶记录可佐证路线地标。路面/终点证据不足的图留在资产清单。[资源格式](../kartrider-gf3044-resource-format.md)

### 184 项原生双表核对

指定安装的四个赛道归档在 `work/gf3044-ui/archives/`，下表两个表均由 `track_00000.rho5` 取出，并同 `work/gf3044-ui/extracted/track/common/` 的文件逐字节比对。复核日志为 `work/gf3044-ui/inventory/native-track-index.log`。

| 来源 | 包内路径或比对路径 | SHA-256 |
| --- | --- | --- |
| 指定 GF3044 配置 | `track_00000.rho5 → track/common/track@zz.bml` | `d7e955bd2a2dcca2a97cfee3577bb5f4d5c4467c36bec99f70a230b994bd8616` |
| 指定 GF3044 国服目录 | `track_00000.rho5 → track/common/trackLocale@cn.bml` | `c2cedebe540f0c6b700d368958a5f284e9a5a42b425736826ff40297811a6a4c` |
| 既有镜像配置 | `work/gf-tracks-cache/unpacked/track_common/track@zz.bml`（来自 `work/client/Data/track_common.rho`） | `56e566ca219d65df3db08da644f17fb49b70b146555c7e56e50e0c738e2a8629` |
| 既有镜像国服目录 | `work/gf-tracks-cache/unpacked/track_common/trackLocale@cn.bml` | `001e904ade5305d8046933995015139fa04e3bb3e71ff0b35c6a093d43e12ac2` |

1. 用 [`sources.track_table(Path)`](../../scripts/gf3044/sources.py) 分别读两套配置和 CN 目录。它返回 `<track>` 的 `id → 属性` 字典。以 `public/assets/tracks.json` 中的 184 个 Web ID 为全集。
2. 将 `docs/track-export/manifest.json` 的 `legacy`（原版 → Web）反转。`village → village_R01`、`forest → forest_R02`、`desert → desert_R01`、`ice → ice_R01`，四张均为两圈。余项使用同名 ID。`village_R07` 用 R07 查 `laps=2`，`village_A07` 用于加载其原始场景。
3. 两套表原始字节不同，按当前 184 项逐 ID 对照 `laps` 的差异为 **0**。原生命中 **183** 项，为 **1 圈 2 张**（`factory_R01`、`village_R03`）、**2 圈 68 张**、**3 圈 113 张**。唯一缺项 `mine_S03` 在 `track_00001.rho5` 有模型、天空、卡图和地图。原生 CN 表有「矿山 宝石开采场」（`blocked=true`、`basicAi=false`），原生配置及本次核对的 `timeAttackFilter@zz`、`randomTrack@cn`、`challenge` 均无此 ID。GF 圈数记为未指定，GF 房的严格入口先排除，既有 Web 两圈仅属于兼容口径。
4. 两版选图字段存在差异。`beach_I02`、`nymph_I03`、`tomb_I05`、`village_R08`、`village_R09` 的原生 `blocked=false`，镜像为 `true`。`tomb_I02`、`village_I06` 的镜像 `choosable=false`，原生未写该字段。184 项中原生 `gameType` 为 70 项 `speed`、113 项 `item` 和 1 项缺失。按指定安装验证可进房名单，地图类型用于选图分类。原版个人练习可确认并进入 `gameType=item` 的「城镇 运河」`village_I04`，用三圈计时规则运行。

在待验提交 `d3ec9743` 上用原生 BML 运行 `export_practice_laps.py --check` 通过。运行时表与上述 2 张一圈、68 张两圈、113 张三圈及 1 张未指定一致。

<details>
<summary>184 项按原生圈数分组（Web ID）</summary>

一圈（2）

```text
factory_R01 village_R03
```

两圈（68）

```text
brodi_R01 castle_R01 china_C01 china_I05 china_I10 china_R01 china_R02 china_R03
china_R04 china_R08 china_R10 desert desert_R02 desert_R04 factory_I01 factory_I07
factory_R03 fairy_R02 fairy_R03 forest forest_I02 forest_R05 gold_R01 gold_R02
ice ice_I07 ice_R02 ice_R03 jurassic_R01 jurassic_R03 jurassic_R04 mechanic_R01
mine_R03 moonhill_R01 moonhill_R02 nemo_R03 northeu_R02 nymph_R01 pirate_R01
pirate_R02 pirate_R03 steam_R01 steam_R02 sword_R02 tomb_R02 tomb_R03 village
village_R02 village_R04 village_R05 village_R06 village_R07 village_R08 village_R09
village_R12 wkc_R01 wkc_R03 wkc_R04 wkc_R05 wkc_R06 wkc_R09 world_I01 world_I03
world_I04 world_I05 world_R03 world_R05 world_R10
```

三圈（113）

```text
beach_I01 beach_I02 beach_I03 beach_R03 brodi_I01 brodi_I02 brodi_R02 castle_I01
castle_I02 castle_I03 castle_I04 castle_I05 china_I01 china_I02 china_I03 china_I04
china_I06 china_I07 china_I08 desert_I01 desert_I03 desert_I04 desert_I05 desert_I06
desert_I07 desert_I08 desert_I09 factory_I03 factory_I04 factory_I05 factory_I06
factory_I08 factory_R02 fairy_I02 fairy_I03 fairy_I04 fairy_I05 forest_I01 forest_I03
forest_I04 forest_I05 forest_I06 forest_I07 gold_I01 gold_I02 gold_I03 gold_I04
gold_I05 gold_I06 ice_I02 ice_I03 ice_I04 ice_I05 ice_I06 jurassic_I01 jurassic_I02
mechanic_I01 mine_C04 mine_I01 mine_I02 mine_I03 mine_I04 mine_I05 mine_R02 mine_R04
moonhill_I01 moonhill_I02 moonhill_I03 moonhill_I04 moonhill_I05 nemo_I01 nemo_I02
nemo_I03 northeu_I02 northeu_I03 northeu_I04 northeu_I05 northeu_I06 northeu_I07
northeu_I08 northeu_I09 nymph_I01 nymph_I02 nymph_I03 nymph_R02 pirate_I01
pirate_I02 pirate_I03 pirate_I04 pirate_I05 steam_I01 sword_I01 tomb_I01 tomb_I02
tomb_I03 tomb_I04 tomb_I05 tomb_I06 tomb_R01 village_C01 village_I01 village_I02
village_I03 village_I04 village_I05 village_I06 village_I07 village_I08 village_I12
village_R10 wkc_R07 world_I02 world_R04
```

未指定（1）

```text
mine_S03
```

</details>

### 原生四包与 Web 目录差集

在 `work/gf3044-ui/inventory/track_00000.json` 至 `track_00003.json` 中按完整路径匹配 `track/<目录>/track.1s` 或 `track_/<目录>/track.1s`。每个条目保留包名及完整路径。用 `track@zz.bml` 的 `folder` 指向源目录，缺字段时沿用逻辑 `id`，再用 CN 表的同一逻辑 ID 取名。Web 四图先还原原版 ID，再与原生集合求交。`track_rvs`、资源重复目录和专用状态仍保留各自尺度。

| 集合 | 核对结果 |
| --- | --- |
| 原生归档目录 | 有 **434** 条主 `track.1s`（`track/` 301、`track_/` 133），去重为 **429** 个目录名。`factory_I04`、`fairy_I02`、`ice_I03`、`moonhill_I01`、`moonhill_R01` 各出现在两处，`moonhill_R01` 两份大小不同，导出时须记录实际选用条目。 |
| 原生逻辑目录 | `track@zz` 含 **354** 个 `<track id>`，其中 349 个能定位模型。CN 表有 **345** 个带名的 `<track id>`，全部能按目录或别名定位，对应 **344** 个物理目录。按 `gameType` 分为 143 `speed`、169 `item`、5 `death`、5 `flag`、3 `bossGame`、20 无配置。实际可在个人练习选用的数量仍待逐条验证。 |
| 现有 Web 资产 | **221** 个资产 ID 全部能在指定安装定位，含 **184** 条 Web 菜单记录（其中 **4** 个旧图别名）与 **37** 条仅资产记录。旧四图沿用已有 Web 文件来源和 ID，能在原生定位并不证明两版资源字节相同。 |
| 原生有名项目之外的目录 | 原生 **85** 个目录未映射到 CN 有名逻辑 ID，其中 6 个能映射到仅有配置的 ID，另 79 个在两张原生表中都没有对应逻辑映射。另有 5 条原生配置无模型。旧导出清单的 86 个未命名变体属于既有镜像审计口径。 |
| 原生有名项目减 Web 资产 | **124** 个逻辑 ID，含 52 个竞速候选、49 个道具类几何候选、5 个零圈死斗、18 个 `blocked=true` 且缺圈赛配置的场景。其中 **123** 个使用现有资产集合以外的原生目录，`desert_R05` 与现有仅资产 `desert_I02` 同用原生 `desert_I02`。`desert_R05` 有独立的五圈 `speed` 配置，原有路线问题仍须实测。 |

`timeAttackFilter@zz.bml` 含 242 个 `trackId` 的各速度档成绩阈值，其中 13 个落在有名未导差集。这张表可以给候选排序提供旁证。可选性以原机练习房确认及发车为准。`original/20、27–28` 已验证 `village_I04` 道具类几何进入个人三圈练习。`original/03、19` 还显示未导出的 `village_I15`（交通高峰）、`village_I13`（钟楼运河）、`village_I14`（风车村铁路）和 `village_I11`（自由练习场）的卡片，后续分别确认能否开赛和完赛。自由练习场先作为专用状态检查。死斗、夺旗、Boss、封锁活动场景保留来源，个人练习入口以圈赛证据为准。

<details>
<summary>差集 ID 明细</summary>

已导出仅资产（37 个，按 Web manifest 的路线状态）

| 原因 | 逻辑 ID |
| --- | --- |
| 独立终点（18） | `beach_R04 china_R05 fairy_I01 fairy_R01 forest_R04 forest_R06 mine_R01 mine_S02 nemo_C02 nemo_R02 northeu_R01 sword_I02 sword_R01 wkc_R02 world_C02 world_R01 world_R02 world_R06` |
| 路面接缝待证（10） | `beach_R01 beach_R02 china_R07 factory_I02 ice_I01 moonhill_R04 nemo_R01 northeu_I01 park_R01 pirate_R04` |
| 无效 course（1） | `desert_I02` |
| Boss（3） | `mechanic_K01 mechanic_K02 mechanic_K03` |
| 夺旗（5） | `forest_F01 ice_F01 sword_F01 tomb_F01 village_F01` |

有 CN 名和模型、尚无 Web 资产条目的竞速候选（52 个）

```text
abyss_R01 abyss_R02 abyss_R03 abyss_R04 abyss_R05 camelot_R01 camelot_R02
camelot_R03 castle_R02 china_R06 china_R09 china_R11 china_R12 desert_R03
desert_R05 desert_R06 forest_R03 forest_R07 god_R01 god_R02 god_R03 gold_R03
ice_R04 ice_R05 korea_R01 korea_R02 korea_R03 korea_R04 mabi_R01 mabi_R02
maple_R01 maple_R02 maple_R03 mine_R05 moonhill_R05 northeu_R03 olympos_R01
olympos_R02 park_R02 pirate_R05 pirate_R06_kd sword_R03 tomb_R04 transFormer_R01
transFormer_R02 village_R11 village_R13 village_R14 wkc_R11 wkc_R12 xyy_R01 xyy_R02
```

有 CN 名和模型、尚无 Web 资产条目的道具类几何候选（49 个）

```text
abyss_I01 abyss_I02 abyss_I03 camelot_I01 camelot_I02 camelot_I03 castle_I06
china_I09 china_I11 china_I12 desert_I10 desert_I11 fairy_I06 forest_I08 forest_I09
forest_I10 god_I01 god_I02 god_I03 ice_I08 korea_I01 korea_I02 korea_I03 korea_I04
korea_I05 mabi_I01 mabi_I02 maple_I01 maple_I02 maple_I03 mechanic_I02 mine_I06
moonhill_I06 northeu_I10_kd nymph_I04 nymph_I05 olympos_I01 olympos_I02 olympos_I03
park_I01 tomb_I07 transFormer_I01 village_I11 village_I13 village_I14 village_I15
wkc_I01 wkc_I02 xyy_I01
```

有 CN 名和模型，属于专用状态或封锁场景（23 个）

| 原生状态 | 逻辑 ID |
| --- | --- |
| 死斗，`laps=0`（5） | `factory_D01 god_D01 ice_D01 northeu_D01 wkc_D01` |
| `blocked=true`，缺赛道配置（18） | `camelot_S01 camelot_S02 camelot_S03 camelot_S04 camelot_S05 camelot_S06 camelot_S07 korea_S01 korea_S02 mabi_S01 mabi_S02 maple_S01 maple_S02 maple_S03 olympos_S01 olympos_S02 olympos_S03 olympos_S04` |

其它原生配置与目录

- 配置有 ID、找不到主模型（5） `desert_F01 fairy_B01 forest_B02 tomb_B01 village_I10`
- 配置有 ID、主模型可定位、缺 CN 名（6） `forest_B01 ice_B01 village_B01 village_B02 village_B03 village_B04`
- 目录在配置和 CN 有名集合中均无对应映射（79）

```text
abyss_S01 beach_R05 beach_S01 castle_S01 castle_S02 china_D01 china_I04_sn10
china_I05_sn12 china_R01_sn09 china_R01_sn10 china_R02_sn11 china_S01 desert_I02_sn06
desert_R01_sn17 desert_R02_sn15 desert_S01 factory_C03 forest_S01 forest_S02 forest_S03
gold_I04_sn01 gold_I04_sn02 gold_I04_sn03 gold_S01 gold_S02 gold_S03 ice_C001 ice_P01
ice_S01 jurassic_R02 jurassic_S01 mabi_P01 maple_P01 mine_S01 moonhill_I01_sn08
moonhill_I03_sn07 moonhill_P01 moonhill_R01_sn16 moonhill_R06 nemo_S02 nemo_S03
nymph_I01_sn13 nymph_I02_sn14 pirate_C001 pirate_I04_sn04 pirate_P01 pirate_R02_sn05
pirate_S01 steam_S01 tomb_S01 tomb_S03 transformer_I01 transformer_R01 transformer_R02
village_C005 village_C106 village_C107 village_C108 village_C110 village_C114
village_C115 village_C115_jp village_C116 village_L01_02 village_L01_04
village_L02_01 village_L02_03 village_L02_09 village_L03_01 village_L03_02
village_L03_03 village_L03_03_short village_L03_04 village_L03_05 village_L04_01
village_L04_02 village_L04_03 village_L04_05 village_S01
```

</details>

### 首批补图阶段

| 阶段 | 先验对象 | 进入下一步的条件 |
| --- | --- | --- |
| P1 首批 · 普通两圈 | `village_R14`「城镇 高架」与 `castle_R02`「大城堡 悠闲的下午」。`track_00002.rho5` 内各有同 ID 的主模型、天空、卡图、缩略图和小地图，原生 `speed` 两圈，CN 随机竞速表有记录。`forest_R07`「森林 瀑布险境」同条件，可作备选。 | 先走原机练习房的确认与发车，检查道路、两圈过门、地图投影及冲线。Web 在隔离输出用现有解析与导出器试样。闭环、碰撞和进房均有证据后登记为可玩。 |
| P1 首批 · 道具类几何 | `village_I15`「城镇 交通高峰」，原版练习选图 `03` 可见，同归档五项资源齐备，原生 `item` 三圈。 | 实机进入同一房验证赛制。Web 使用个人计时赛的操控与 N₂O，验出三圈与回房，再开放该图。 |
| 后续 · 复杂赛道及扩包 | 原机列表可见、成绩阈值表有 S7 项的 `village_R11`「城镇 村落九份」为一圈。再处理新主题、独立终点、断接和 `desert_R05` 的别名/五圈。 | 先查真实终点与朝向，分开验证单圈闭环和独立终点。对缺图件、基础主题映射或接缝的问题逐图留证，按结果登记可玩或仅资产。 |

对照基线的批量入口经 `sources.py` 读取独立 `track_*.rho`。赛道分支 `feat/gf3044-native-time-trial-tracks @c836dab1a5fb5df22ba5c1a89421988209f02e91` 已有 `cdbd99a8` 的 RHO5 入口 `scripts/gf3044/export_native_tracks.py` 及首批路面、碰撞调整。该提交的菜单仍为 184 项，逐图确认后再扩可玩目录。共享解析、路线与审计入口继续复用。[场景导出](../../scripts/gf3044/scene.py)、[路段与终点](../../scripts/gf3044/route.py)、[地图审计](../../scripts/audit-tracks.mjs)

赛道执行分支 `c45b3eac` 的来源审计对 124 个候选严格解析主场景与天空，并核对赛道配置和图件。52 个 `speed`、49 个 `item` 中，80 个通过该轮源检查，21 个有源数据问题。另有 5 个零圈死斗、18 个原生封锁且缺少圈赛配置的 ID。首批 `village_R14`、`castle_R02`、`village_I15` 已核出两、两、三圈，仍需各自的闭环、碰撞、入口及计圈验收。

## 韩服 L3 策划验收

取证在 `work/playtests/BV1aXfJBREz6/execution/`。结论对应已推的 `feat/l3-sr-race-experience @4f2379e7`，各段采集版本见各项证据。

- **原片核对通过。** 本地成片 SHA-256 尾段 `2b45442bca49f` 和 `source.json` 一致。韩服 L3 城镇高速、棉花糖 SR 两圈，首圈 `0:53.76`、总计 `1:44.64`，由总时推得第二圈 `0:50.88`。`product/ref-frames/ref_67.0s.png`、`ref_120.6s.png`。
- **Web 两圈运行有证。** 标准速度 `dafd8fd2` 从练习房按键满跑 `4:19.272`，两圈 `2:08.278 / 2:10.994`，6 小喷、1 次实攒实用 N₂O，零碰撞、救援或页面错误。韩服频道 `7852fb75` 的两圈日志为 `4:14.672`，同样零碰撞、救援和页面错误。两份均以完赛与可读反馈为验证目标。`two-laps-final/{race.json,result.png}`、`two-laps-kr/race.json`。
- **末圈与冲线节奏通过已测状态。** 原片约 67.0 秒进 `2/2` 并出 `FINAL LAP`，117.57 秒出 `FINISH`，约 121.0 秒出纪录和两行时间。Web 有一次末圈和一次完赛音、冲线锁时和持续滑行，约 2 秒退完成字、3 秒亮成绩、6 秒可操作。`two-laps-final/race.json` 记录演出，`independent/4f2379e/result-hud-check.json` 确认结果页 HUD 已退、重开恢复。
- **追尾取样通过原方案画幅容差。** 960×720、200/240 km/h 两点的 Web 后轮外缘宽为 154/108 px，原片约 160/114 px，均差画面宽 0.625 个百分点。原片人工取边约 ±3 px，240 点 Web 用预置氮气，正常集气另有两圈运行证据。`p1-visuals/comparison.json`。
- **SR 真实喷口区分通过。** 原片首弯小喷收拢两口，个人 N₂O 展开中央三口、外侧两口。Web 小喷 `f00` 两个普通挂点，N₂O `f01→f02` 由 GF3044 短焰/光晕资源驱动五个挂点，约 633–666 ms 点火，随后回收。原片 19.0 秒、21.17 秒和 `p1-visuals` 采样见证。[喷口证据](../playtests/l3-cotton-sr/implementation.md)
- **漂移同输入未通过，手感仍待验证。** `gf-client/`、`gf-linked/` 是 GF3044 标准速度首右弯样本，按截图采集窗中点，早/晚起漂最大偏差分别为 −5.48、+11.05 km/h，均超 ±5 km/h。韩服原版同输入、世界轨迹、出弯一车宽与回正 0.10 秒容差未验证。`paired-drift-speed.png`。

## 整体验收与交接

1. **首次完整路径**。使用干净存档进「计时赛 → 练习计时赛」。从「我的物品」确认刀锋 V1＋凤炎或同等有源的真实组合。取消一次选图后确认运河，按 F5 看发车过场，按键实跑三圈。末圈提示时继续开车，冲线锁时，短时显示本次和最佳，自动返回原房。核对赛道、装备、成绩、纪录车、撞击和加速次数，直接按 F5 再起一局。原版运河首纪录回房已实证。另用两圈城镇高速验收正常集气、消费 N₂O 和经典 HUD。
2. **中断和再次进入**。先测试物品草案整组取消，再在第一圈暂停、续跑和重开各一次。中断未完赛时原房保留选择，旧纪录与完赛次数无新增。按 F10 三局顺序验收。附加回归可让慢局的撞击/加速计数与纪录局不同，确认房内仍保留纪录局的车与统计，当局统计可在结算读到。发生加载错误时测试重试和回房。
3. **部门验收输入**。美工用指定 CN 原帧/BML 对齐可见布局、状态和反馈。开发把选车选人、圈数、成绩键和异常恢复接通。测试用相同资源、真实入口和精确 SHA 复现上述路径，并分别核对规定圈数、原生可选性、播放阶段和可加载目录。既有 `4f2379e7` 干净检出记录有 Playwright 165 项、GF3044 Python 51 项、构建及地图/车辆审计通过。记录目录为 `execution/independent/4f2379e/`，适用对象是 L3 基线。
4. **HUD 切位**。按 F07 与 F07b 在同一集成提交上核对车型仪表和国服源图。1024×768 完成六次独立按放，另以窄屏复核地图、计数和触控避让，并重验 `d3ec9743` 的按键隔离。
5. **仍待补证**。原机 M 位置跨局记忆、其它车型仪表及练习目标的阶段晋升。真人试玩时观察新手能否独立换装、完成一局并重跑，分清小喷和 N₂O，以及能否指出下一局想调整的入弯或放氮时机。
