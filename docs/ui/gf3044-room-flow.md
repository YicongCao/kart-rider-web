# GF3044 国服练习计时赛菜单

合体分支接入 `f70a99a5` 的面板布局和物品分页，沿用 `d32cc898` 的 31 张练习房源图、`1de9d946` 的车手运行时和 `286bdb6e` 的国服车手资产。正常入口由 `src/main.ts` 展示模式选择。点单人计时赛后创建 `Game`。`Game.init` 加载赛道目录、1,424 辆可选赛车和国服车手目录，再挂载 `Menu`。国服目录共有 460 项，其中 395 人可选、64 项缺模型、1 项为隐身占位。默认使用皮蛋。[菜单资产来源](../../public/assets/ui/gf3044/menu/manifest.json)

## 局外路径

| 路径 | 实机证据 | Web 房间行为 |
| --- | --- | --- |
| 进入练习计时赛 | `09`。原机从计时赛入口打开练习房。 | 单人计时赛进入练习房，选图选车后 F5 发车。练习房左上角返回入口。 |
| 选择赛道 | `03`、`18`–`20`，`selectTrackEx@zz.bml` 的主题、赛道列表和确认/取消。 | 打开当前赛道所在的主题和页面。桌面视口显示五列两行，滚动和分页浏览同一结果集。搜索可跨主题按名称和 ID 查询。星标本地保存。选择后确认，Esc 或取消回到打开按钮。 |
| 我的物品 → 卡丁车／角色 | `04`–`06`、`21`–`26`。`myGarageDialog@cn.bml` 声明左侧整车预览、右侧三列三行和确定/取消。`selectItemEx@zz.bml` 描述另一处带显式上一页、下一页按钮的物品选择器。 | 桌面左侧显示整车预览，右侧每页三列三行。同一个选装草案跨分类保留。物品单击或键盘激活更新预览。一次「确定」写入两个 ID，并通知运行时。关闭、取消、Esc 丢弃草案。 |
| 设置 → 开始 | `02`、`09`、`26`–`28`，`mq_window@cn.bml` 的 `S7`、`S4`、`indiBoosterBtn`。 | 标准速度使用 `cn-s7`，无限使用 `cn-s4`，加速模式为个人赛。旧 `kr-retro-l3` 在「复古设置」中继续读写自身成绩和设置。房间可点开始或按 F5。 |
| 返回房间／重开 | `27`–`28`、`32`–`38`。同一房间可再次 F5。 | 过场通过 `Menu.hide()`／`Menu.show(trackId)` 保留房间状态。菜单关闭、`inert` 或 `aria-busy` 时放弃热键处理。Esc 在选择对话框内仅取消当前草案。发生加载错误时，重试使用发车时的赛道、车辆、车手和速度。 |

根页按多人竞速赛、单人计时赛、多人道具赛排序。单人使用 `?trial=1`，普通首页与单人仅访问本地资源。在线 `?duel` 和房号邀请进入账号验证。静态页带邀请仍先显示三项，点多人竞速赛后才前往香港站。多人道具赛暂未开放。

两端使用 [车辆分类](../../src/ui/kart-labels.ts)。[车辆目录](../../public/assets/karts/index.json) 的 `grade` 1–13 对应 C1、E2、G3、R4、PRO、SR、Z7、HT、HT+、9代、X、V1、迅，`kartType` 1、2 对应道具车、竞速车。导出清单按 ID 交叉核名，概念车 V1-L 的分级为 HT+。本地引擎搜索使用「引擎数字」。

浏览器基线实测 1280×800 下单机选图固定上偏移 51 px，在线原生模态框自动居中但 96dvh 仅留 16 px。两端改用可见视口扣安全区、自动外边距和限高，列表内部滚动。外层证据见 `work/playtests/experience-wave-20261215/developer-ui/`。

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

## 版式与资源定位

1024×768 下，练习房以 970 像素窗框和 349 像素预览区为布局基准。上部左侧为整车预览，右侧显示当前赛道、难度和距离，下部并列纪录、频道及三个房间操作。房间使用原图按钮、预览背景和面板图层，正文沿用 Source Han Sans CN 字体，成绩数字使用系统等宽字。

390×844 下，房间操作排在预览下方。库存预览和结果上下排布，选图改为两列可滚动。对话框的取消、确认和分页位于固定在对话框底部的操作栏。

房间右上为「项目简介」面板：标题沿用原版面板的渐变标题条，正文使用 GF3044 位图字体栈（缺字回退 KartRiderUI），说明项目目标与技术路线。

| 面板 | 路径和使用位置 | 差异或待核实 |
| --- | --- | --- |
| 练习房 | `stage_00000.rho5/stage/timeAttackReady/mq_window@cn.bml` 的标题、房间操作、速度频道和加速设置。 | 右侧面板展示「项目简介」，说明项目目标与技术。开始、物品、选图使用原图四态，并保留可访问名称与独立键盘焦点。 |
| 计时赛入口 | `stage_00000.rho5/stage/mainMenu/mq_window@cn.bml` 的 `timeAttack_train` 指向 `btn_timeAttack01_`，四态位于 `zeta_cn_stage.rho/mainMenu/btn_timeAttack01_{1..4}.png`，每张 335×78。 | 复核四图 SHA-256。普通态在 `07` 的 `(157, 204)` 处有 16,594 个不透明像素逐一匹配。Web 首屏使用三项模式选择。资产清单保留入口四图来源记录。 |
| 选择赛道 | `dialog2_00000.rho5/dialog2/selectTrackEx/` 的 `selectTrackEx@zz.bml`、`themeTemplate.bml`、`trackThumbCard@zz.bml` 和 `trackSelect_img_mainBG.png`。已有 Web 卡图和缩略图来自赛道目录。 | 主题图集与 `themeSelect_btn_slot_*` 已定位，Web 筛选行使用文字。Web 提供星标、主题与搜索，原机道具筛选、随机及 AI 标记仅有控件证据。 |
| 我的物品 | `dialog_00000.rho5` 的 `dialog/garageDialog/myGarageDialog@cn.bml`，配合 `gui_00000.rho5` 的 `gui/windowTemplate/garageCard@cn.bml`。 | 棉花糖 SR、刀锋 V1、凤炎、皮蛋的卡片用对应国服模型、贴图和动作绘制。点击区域保留名称与 ID。[候选卡证据与动作来源](gf3044-inventory-portraits.md) |
| 装备组合 | `kart_00000.rho5/kart_/cotton6/model.1s`、`kart_00000.rho5/kart_/shefferV1/model.1s` 与 `DataPack2_00007.rho5`、`DataPack2_00002.rho5` 同目录车模逐字节一致。两车手来自 `character_00000.rho5/character/{bongyeom,dao}/model.1s`。 | 整车沿用已有 glTF 与中性驾姿。实机 `21`、`22`、`25` 可见凤炎卡片的站姿和起跳。`05`、`24`、`40` 中刀锋 V1 的卡片图区域相同，左侧组合随选装变化。 |
| 大厅场景 | `myRoom_00000.rho5` 的国服 `myRoom/*_main_cn/` 多个候选。 | 本轮未确认当前节庆实际世界资源绑定。房间和选装在各自的局部预览绘制，用户资料和原机截图不作为背景。 |

实时预览根据车模 `rig.riderMount`（旧车缺该字段时用 `Relement`）挂接整副车手场景、蒙皮和骨架，采样 `f40` 首帧。明确隐藏车手时只展示车。缺挂点、无 `f40` 或资源失败时显示车和局部预览状态。新草案接管预览，过期加载释放资源。`Game.init` 用 `setCharacters(entries)` 注入目录，用 `setSelectedCharacter(id, { persist: false })` 同步存档或目录默认项。玩家确认时，`Menu` 写入两项装备并调用类型化 `onSelectCharacter`。预览经 `loadCharacterPreview(id)` 复用比赛的 `loadCharacterModel(entry)`，分别持有各自的模型实例。

产品部以物品类别和 ID 核对 `etc_/itemTable@cn.xml` 的覆盖，用有效的 `name` 定位资源目录，并在 `zeta_/cn/shop/data/item.kml` 用同一键查国服名称。`3/82 cotton6`、`3/1512 shefferV1`、`1/469 bongyeom`、`1/2 dao` 均沿用基础目录。地区覆盖的对照样本有 `3/583` 的 `jetski1` → `aegis1` 与 `1/56` 的 `contender` → `contender_cn`。四件的材质样本及入口四图哈希见[菜单清单](../../public/assets/ui/gf3044/menu/manifest.json)。

`InventoryPortraits` 在候选按钮的直接子节点 `.inventory-card-portrait[aria-hidden="true"]` 内绘制画布。透明图片区位于名称栏下方，保持 136∶100 比例并随卡宽缩放，鼠标、键盘和触控由按钮处理。搜索、分页和分类切换会释放旧页模型并只请求新页所需资源。关闭后释放卡片的离屏渲染上下文，菜单恢复房间预览和打开按钮的焦点。

## 原图来源交接

当前 Web 房间和弹窗在 [`src/ui/menu.ts`](../../src/ui/menu.ts)，样式在 [`src/ui/menu.css`](../../src/ui/menu.css)。首屏直接渲染练习房，房间的三个操作分别为 `start`、`karts`、`tracks`。选图由 `openTrackPicker` 和 `trackOption` 生成，库存由 `openEquipment` 生成，二者使用 `createDialog`。整车预览的画布与模型生命周期位于 [`src/ui/equipment-preview.ts`](../../src/ui/equipment-preview.ts)。

| 区域 | 归档内原始条目与核验 |
| --- | --- |
| 练习入口 | `zeta_cn_stage.rho` 的 `mainMenu/btn_timeAttack01_{1..4}.png`。编号 1–4 依次为普通、悬停、按下、禁用。直接读取原包复核四图尺寸和 SHA-256，均为 335×78。普通态在实机 `07` 的 `(157, 204)` 处全部 16,594 个不透明像素与原包逐一匹配。完整哈希见[菜单清单](../../public/assets/ui/gf3044/menu/manifest.json)。 |
| 练习房 | `stage_00000.rho5` 的 `stage/timeAttackReady/`。`d32cc8984fb59ebac57d6419b9c90fe3be6554ca` 中的 `public/assets/ui/gf3044/practice-room/manifest.json` 给出 31 张 PNG 和 4 个 BML 的源条目及 SHA-256。全部直接从原包复核，31 张 PNG 与该提交中的文件逐字节一致。同提交的 `docs/ui/gf3044-practice-room-assets.md` 给出 1024×768 实机定位。 |
| 选图窗 | `dialog2_00000.rho5` 的 `dialog2/selectTrackEx/`。`selectTrackEx@zz.bml` 的 `ImageBoard` 指向 `trackSelect_img_mainBG.png`（842×463）。`trackThumbCard@zz.bml` 关联 `trackthumbcard{1..4}@zz.png`（普通态 160×130）、`trackSelect_img_levelBG.png`（134×16）及 `trackSelect_btn_thumbcardFavorite_{1..4}.png`。主题槽位与收藏页签分别来自 `themeSelect_btn_slot_{1..4}.png` 和 `favTrSelect_btn_slot_{1..4}.png`。 |
| 国服库存窗 | `dialog_00000.rho5` 的 `dialog/garageDialog/myGarageDialog@cn.bml`。792×595 的逻辑窗口引用 `CaptionDialog`，左右区分别使用 `GrayPanel`，标题区的分类槽使用 `TabBoxBlack`。这三个定义在 `gui_00000.rho5` 的 `gui/monocoque/frame.bml`，前两个用 `frame01.png`，分类槽用 `frame06_3.png`。整车底板是 `dialog/garageDialog/img_playerBG2.png`（228×243），其上是 228×248 的 `GaragePreview`。 |
| 国服库存卡 | `gui_00000.rho5` 的 `gui/windowTemplate/garageCard@cn.bml`。`GarageCard` 逻辑尺寸 152×130，引用 `카트슬롯_기본.png`、`카트슬롯_선택2.png`（均为 304×130）和可选的 `itemSlot_select.png`（154×132）。同目录有 `favoriteItem_{1..4}.png`、`itemRoom_img_lock{1..4}.png`、`지우기{1..4}.png`。这些是卡框与状态图标。底图不同区域的运行时选择规则仍待核对。 |
| 独立物品选择器 | `dialog2_00000.rho5` 的 `dialog2/selectItemEx/selectItemEx@zz.bml` 声明三列两行，并使用 `BulletLeftButton`、`BulletRightButton`。两枚翻页控件的四态来自 `gui/monocoque/frame01.png`。`dialog2/selectItemEx/` 下的 `kart_{1..4}.png`、`character_{1..4}.png` 是分类图元候选。实机 `04`–`06` 的分类栏走 `myGarageDialog@cn.bml`，这组候选图的实机绑定仍待核验。 |

`d32cc898` 的三个主操作使用 `btn_gameStart_{1..4}@cn.png`、`btn_myItem_{1..4}@cn.png`、`btn_myItem_trackSelect_{1..4}@cn.png`。房间底图、角标、纪录和设置分别是 `timeAttack_main_bg.png`、`timeAttack_main_bgText.png`、`timeAttack_main_trackInfoCover1.png`、`timeAttack_main_setupBG1.png`。标准速度和个人赛图标分别使用 `timeAttack_main_iconMode0.png`、`timeAttack_main_iconBooster0.png`。两侧设置按钮的四态、幻影图标和四张练习目标图在同一清单中。幻影、练习目标及奖励仍依赖上游数据。

`GaragePreview` 是整车预览节点。右侧 `GarageCard` 的 `shopItemContainer` 矩形为 `(8,24)–(144,124)`，BML 未给它声明静态纹理或渲染器。实机 `22` 到 `25`，凤炎在同一卡内从站姿变为上跳。实机 `05` 到 `24`，刀锋 V1 卡内 `(586,250)–(663,305)` 的 4,235 个像素完全一致，同时左侧整车改变。现有证据分别确认了可动的车手卡和独立于整车预览的车图。车手卡的动画是实时 3D、预渲染帧或其他实现，以及车辆图的来源，仍需要客户端运行时证据。

## 定向复验

```sh
npm run build
npx playwright test tests/menu-flow.spec.ts --workers=1 --reporter=line
npx playwright test tests/character-runtime.spec.ts tests/practice-transitions.spec.ts \
  tests/race-feedback.spec.ts tests/kart-runtime.spec.ts --workers=1 --reporter=line
npx playwright test tests/kart-tuning.spec.ts tests/rider-occlusion.spec.ts \
  --workers=1 --reporter=line --grep 'normal menu loads|grid keeps'
node scripts/gf3044/audit-characters.mjs
git diff --check
```

浏览器专项用正常入口验证桌面物品 3×3、选图 5×2、滚动与分页同步、跨主题搜索、空结果、选装回滚与同次确定、刷新后的选装、键盘与窄屏触控、S4 发车、实际城镇运河驾驶、暂停重开和返回。`tests/inventory-portraits.spec.ts` 检查单车画布、车手姿势、当页资源请求、过期请求丢弃及关闭后的上下文释放。资源失败回归覆盖肖像加载失败时的选择与取消，以及车手发车失败时保留房卡并重试。

浏览器专项另含 S4 城镇运河房间的 F5 整车与车手模型加载：刀锋 V1 与凤炎通过 F5 发车，暂停重开沿用该组合和三圈目标；回房改用棉花糖 SR 后再次 F5，检查新整车请求、凤炎挂载和经典仪表。房间纪录使用三局赛果验证。静态车重试不请求动画附属文件。

本地对照与操作脚本在 `work/gf3044-ui/web/menu/`。`capture-menu.mjs` 用正式目录核查 395 个车手和三个主按钮的四态，保存 1024×768 和 390×844 的页面。`verify-three-finishes.mjs` 从正常菜单确认刀锋 V1、凤炎和城镇运河，刷新后检查两项装备和 3D 预览，再按 F5 发车。为复现原机时间，脚本借助调试接口定位实际车辆至圈门，并设定圈末时钟与碰撞、氮气计数，由生产比赛循环完成结算、写盘和自动回房。第三局的 4 撞和 2 氮用于区分本场和历史最佳。脚本还验证第四次 F5 回到同一赛道和装备。Web 三局截图启用浏览器的减弱动效设置。原机录像提供完整实驾证据，合体对照图位于 `work/gf3044-ui/web/menu/integration/`。
