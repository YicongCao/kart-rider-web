# GF3044 国服练习计时赛菜单

独立菜单以 `4f2379e77da56f8d2f2d5f942adef491a25d4069` 为基线。正常入口从 `src/main.ts` 创建 `Game`，由 `Game.init` 挂载 `Menu`。目录沿用 `/assets/tracks.json` 的 184 张可跑赛道和赛车目录中的 1,424 辆可选车。车手接收运行时传入的目录，独立基线可预览已有的皮蛋。[菜单资产来源](../../public/assets/ui/gf3044/menu/manifest.json)

## 局外路径

| 路径 | 实机证据 | Web 房间行为 |
| --- | --- | --- |
| 计时赛 → 练习计时赛 | `07`、`08`、`09`。房间关闭回到计时赛入口。 | 打开练习房。房间返回按钮或 Esc 回到入口，并把焦点放回练习按钮。 |
| 选择赛道 | `03`、`18`–`20`，`selectTrackEx@zz.bml` 的主题、赛道列表和确认/取消。 | 打开当前赛道的主题页。搜索可跨主题按名称和 ID 查询。星标本地保存。一次渲染 12 张，选择后确认，Esc 或取消回到打开按钮。 |
| 我的物品 → 卡丁车／角色 | `04`–`06`、`21`–`26`，`selectItemEx@zz.bml` 的分类、分页和确定/取消。 | 同一个选装草案跨两个分类保留，列表一次渲染 18 项。车辆单击或键盘激活更新预览。一次「确定」写入两个 ID，并通知运行时。关闭、取消、Esc 丢弃草案。 |
| 设置 → 开始 | `02`、`09`、`26`–`28`，`mq_window@cn.bml` 的 `S7`、`S4`、`indiBoosterBtn`。 | 标准速度使用 `cn-s7`，无限使用 `cn-s4`，加速模式为个人赛。旧 `kr-retro-l3` 在「复古设置」中继续读写自身成绩和设置。房间可点开始或按 F5。 |
| 返回房间／重开 | `27`–`28`、`32`–`38`。同一房间可再次 F5。 | 过场通过 `Menu.hide()`／`Menu.show(trackId)` 保留房间状态。菜单关闭、`inert` 或 `aria-busy` 时放弃热键处理。Esc 在选择对话框内仅取消当前草案。 |

赛道确认只应用当前结果集合中的选择。没有匹配结果时，确认不可用。装备草案在跨页、跨分类和过滤后继续保留在预览里，底部操作可用键盘到达。搜索框的 Enter 或 ↓ 把焦点移到结果，结果按钮用 Enter 或空格选择。浏览器拒绝写入时，合法选择仍保存在当前会话。

排位计时赛依赖排行服务，竞争排位赛在原机入口显示暂未开放。组队加速、幻影回放、练习目标及奖励需要独立运行时证据与数据。目前房间运行单人计时赛。道具赛、商城、货币和独立车库在本次范围外。

## 最佳整场纪录

`Menu.refreshRecords` 接收由场间运行时投影的房间成绩字典，使用 `raceRecordKey(track.id, channel)` 查找对应纪录。`bestTime` 是历史最佳整场，`bestRun` 保存产生该成绩的圈数、`kartId`、`collisionCount` 和 `nitroCount`。旧存档中的可选字段缺省显示为横线，合法的零计数照常显示。房卡按百分秒显示整场成绩，真实圈时仍供运行时内部使用。

| 场次 | 本场整场 | 返回原房后历史最佳 | 原机证据 |
| --- | --- | --- | --- |
| 城镇运河，刀锋 V1，第一局 | `07′59″13`，17 撞／0 氮 | `07′59″13`，刀锋 V1，17／0 | `32`–`33` |
| 相同设定，第二局 | `01′46″41`，0／0 | `01′46″41`，刀锋 V1，0／0 | `canal-new-record.mp4` |
| 相同设定，第三局 | `02′08″34` | `01′46″41`，刀锋 V1，0／0 | `37-retained-record.png`、`38-retained-room.png`、`canal-existing-record.mp4` |

原机 `37` 将 `02:08:34` 放在「比赛时间」，将该设定的历史最佳整场 `01:46:41` 放在「最佳单圈」。第三局没有「新纪录」。过场负责上述计时层、纪录写入、按实测圈数结束和自动回房，菜单只展示最终房间纪录。完整合体复验应在同一房间通过 F5 三次起跑，验证第三局结算和再次回房仍采用第二局的最佳整场与车辆、撞击、加速计数。

## 资源定位与预览

| 面板 | 路径和使用位置 | 差异或待核实 |
| --- | --- | --- |
| 练习房 | `stage_00000.rho5/stage/timeAttackReady/mq_window@cn.bml`。使用资源分支的 `room-bg.png`、`record-panel.png`、`options-panel.png`、速度和加速图标，以及开始、物品、选图各四态。速度和加速图标取原机实际生效的 `iconMode0` 和 `iconBooster0`。 | Web 使用独立响应式布局。源客户端 `970×606` 窗口及 `940×349` 背景作为对照基准。背景、面板、图标和按钮的精确归档条目及 Web 使用位置见菜单 manifest。 |
| 计时赛入口 | `stage_00000.rho5/stage/mainMenu/mq_window@cn.bml` 的 `timeAttack_train`、`timeAttack_ranking` 和 `timeAttack_competitive`。 | BML 指向 `btn_timeAttack01_`、`btn_timeAttack02_` 和 `btn_timeAttackCompetitive_`。当前已查的 RHO5 清单未匹配这些前缀的地区图，实际地区包仍待确认。 |
| 选择赛道 | `dialog2_00000.rho5/dialog2/selectTrackEx/` 的 `selectTrackEx@zz.bml`、`themeTemplate.bml`、`trackThumbCard@zz.bml` 和 `trackSelect_img_mainBG.png`。已有 Web 卡图和缩略图来自赛道目录。 | 主题图集与 `themeSelect_btn_slot_*` 已定位，Web 筛选行使用文字。Web 提供星标、主题与搜索，原机道具筛选、随机及 AI 标记仅有控件证据。 |
| 我的物品 | `dialog2_00000.rho5/dialog2/selectItemEx/selectItemEx@zz.bml` 的 `itemCatTab`、`itemList`、`prevPage`、`nextPage`、`OK`、`Cancel`。`gui_00000.rho5/gui/monocoque/frame.bml` 的 `CaptionDialog` 指向同目录 `frame01.png`。 | 窗口框和分页图已定位为参考。车与车手候选保留名称查询，现有目录缺少经核验的独立货品图及玩家染色参数。 |
| 装备组合 | `DataPack2_00007.rho5/kart_/cotton6`、`DataPack2_00002.rho5/kart_/shefferV1`、`character_00000.rho5/character/bongyeom/{model,f40}.1s`，沿用已导出 glTF 与中性驾姿。 | `39`、`42`–`46` 显示棉花糖 SR 的绿色货品图和玩家红色车身是两份数据。当前预览用模型材质，候选列表用目录名称，车手脸部 UV 留给模型材质。 |
| 大厅场景 | `myRoom_00000.rho5` 的国服 `myRoom/*_main_cn/` 多个候选。 | 本轮未确认当前节庆实际世界资源绑定。房间和选装在各自的局部预览绘制，用户资料和原机截图不作为背景。 |

实时预览根据车模 `rig.riderMount`（旧车缺该字段时用 `Relement`）挂接整副车手场景、蒙皮和骨架，采样 `f40` 首帧。明确隐藏车手时只展示车。缺挂点、无 `f40` 或资源失败时显示车和局部预览状态。新草案接管预览，过期加载释放资源。车手交付分支 `feat/gf3044-native-rider-assets` 的 `286bdb6e21a3e36d64dce1aa4cbea98a4248ef9b` 包含目录和 `loadCharacterModel(entry)`，460 条记录中 395 条可选。合体时可向 `new Menu` 的 `actions.loadCharacterPreview` 提供按 ID 调用该加载器的闭包，复用运行时的整树姿态校验。`setCharacters(entries)` 注入目录，`setSelectedCharacter(id)` 同步当前项，`getSelectedCharacterId()` 读回。确定时优先调用类型化 `onSelectCharacter`，过渡版本使用冒泡事件 `kart-rider:character-select`，`detail` 为 `{ characterId }`。

## 定向复验

```sh
npm run build
npx playwright test tests/menu-flow.spec.ts --workers=1 --reporter=line
git diff --check
```

浏览器专项用正常入口验证分页范围、跨主题搜索、空结果、选装回滚与同次确定、刷新后的选装、键盘/窄屏触控、S4 发车、实际城镇运河驾驶、暂停重开和返回。房间纪录用带三局统计的存档夹具验证，自动完赛和实际三圈由过场集成复验。

本地对照与操作脚本在 `work/gf3044-ui/web/menu/`。`capture-menu.mjs` 可通过两个相邻资产工作树核查按钮四态和 395 个可选车手，并保存 1024×768 和 390×844 的页面。装备姿态对照使用实际刀锋 V1 与凤炎，房卡对照载入 `01′46″41`／0／0 的纪录夹具。
