# GF3044 国服计时赛 HUD

对照版本为国服 GF3044 经典画面版，实机画面为 1024×768。Web 工作基线为 `4f2379e77da56f8d2f2d5f942adef491a25d4069`。归档、条目字节数、SHA-256 与图集裁片记录在[来源清单](gf3044-race-hud-sources.json)。

## 实机对照

| 部位 | 已观察或核对的来源 | Web 行为 |
| --- | --- | --- |
| 棉花糖 SR 码表 | `16-live-racing.png` 显示右下 `000`，`native-counter.png` 显示 `149`。`stage/speedIndiGame/tachometer.bml` 的三位数字使用 `속도_num.png`，每字 38×44，字距 −4 px。标准窗口的数字起点为 `(854,680)`，步进 34 px，`tacho.png` 底盘起点为 `(842,713)`。`tacho_light.png` 给出灭、暖黄亮、红亮三格，`bgp_01/02.png` 给出两态标识。 | `cotton6` 使用右下三位读数。码表按原图集绘制三个数字、底盘、KM/H、BGP 标和 19 个灯位。原录屏中 149 km/h 点亮八格。 |
| 刀锋 V1 仪表 | `27`–`30` 的中央仪表显示 `0` 或行驶速度，左上有三个槽。`shefferV1` 车参声明 `V1GenTacho`、`v1_exceed` 与 `SpeedSlotCapacity=3`。`v1_exceed/tacho.bml` 的速度字序为 `1234567890`，字格 34×42，步进 32 px。 | `shefferV1` 使用居中、无前导零的数字仪表。三个槽由现有车辆氮气容量驱动。`TachometerName` 为 `v1_exceed` 的车辆共享 V1 底盘、光晕与数字图集。 |
| 氮气 | `boostGauge.bml`、`n2o_solo*` 及 `slot_frameResource.bml` 给出个人竞速集气表和槽框。`30-canal-corner.png` 显示刀锋 V1 的一枚已存 N₂O 和变动中的集气条。 | 国服个人比赛使用原集气空槽、填充、领氮闪光、槽框和氮气图标，进度和槽容量取自当前车辆与比赛状态。`Ctrl`、空格及触控按键继续走驾驶输入。 |
| 圈数、时钟、名次 | `timeInfo.bml` 给出计时栏和中文字贴图。`rankBoard.bml`、`ranklist_mySpot.bml` 给出单车名次。`16` 显示 `1/2`，`28` 显示 `1/3`。 | 赛中圈数、时间与名次由各自的原版数字和标签图集绘制，DOM 另保留读屏用的当前值。起步显示第一圈，分母取比赛传入的目标圈数。 |
| 迷你导航 | `stage/timeAttack/mq_window@cn.bml` 定义 180×180 导航、外侧右方的对齐和下方统计条。`47`、`48` 与 `49-native-m-cycle.jpg` 核实了 `M` 的三个位置。 | 开赛后，`M` 或移动小地图按钮让导航与计数栏一起循环移位。道路投影与右上角的圈数和计时位置保持固定。暂停和倒数时按 `M` 保持地图与声音状态。`Alt+M` 或声音按钮切换静音。 |
| F5 起跑与末圈 | `12`–`15`、`27` 显示右下赛道卡，刀锋 V1 仪表仍在中央。已有起跑、末圈、冲线切片的来源是 `s_03@cn.png` 与 `2d_1S_통합@cn.png`。 | 起跑预览用现有赛道卡图和难度数据，倒数及开始提示走原有事件链。末圈与冲线继续走现有比赛提示接口。 |

随包的 44 张 PNG 取自 GF3044 国服的 stage、gui、item 三个 RHO5 包。发布清单记录原条目、SHA-256 和裁剪矩形。图集用 CSS 背景定位逐字排版，触屏单独给驾驶按键预留空间。玩家名和小地图计数仍用文字显示。[发布清单](../../public/assets/ui/gf3044/hud/manifest.json)

在 1024×768 Chromium 截图中，棉花糖 SR 三位数字的原图实心区域平均 RGB 绝对差低于 0.1/255，覆盖原机停车的 000 和行驶中的 149。刀锋 V1 停车的 0 位于 (494,680)，实心区域逐像素一致。原机录屏给出了 0 至 196 km/h 间的灯数样本，其中 147–165 km/h 观测为八格。Web 按 350 km/h 对应 19 格换算；更高车速的原机换段点仍待实测。

实机用标准 S7 练习、棉花糖 SR 静止在同一地点，六次按下并松开 `M` 跑完两轮。`49-native-m-cycle.jpg` 从已经切到外侧右中的画面开始。Web 从内侧右 `(592,224)` 开始，依次移到内侧左 `(252,224)`、外侧右中 `(827,294)`，再回到内侧右。坐标为 1024×768 下地图窗口左上角，三个位置共用 180×180。其他窗口按比例移动，并给触屏与下方仪表留出空间。窄屏竖版的排名栏位于地图区域上方。

## 与场景和练习房的接口

正常发车和重开共用 `Hud.show(track, session)`。比赛初始化传入 `kartId`、`nitroCapacity`、`targetLaps`、车辆的 `TachometerName` 和所选速档。复古韩服 L3（`kr-retro-l3`）使用韩服指针盘。国服速档按车辆元数据选择专用仪表、V1 或经典位图。`InputController` 派发 `M`，`Game` 在比赛进行且页面可见时调用 `Hud.toggleMap()`，地图按钮共用同一移动逻辑。发车倒数期间地图按钮禁用。

国服城镇运河实机跑完三圈，刀锋 V1 首条纪录为 `07′59″13`，撞击 17 次，使用氮气 0 次。`33-native-finish-sequence.jpg` 记录了冲线后在车旁短时出现的新纪录和计时，以及随后自动回练习房的顺序。`32-canal-end-live.png` 能读到房间更新后的赛道纪录、车辆和统计，F5 可以继续开赛。进房与装备过程见 `20`–`28`。[练习赛结算和纪录作用域](gf3044-race-transitions.md)

补拍的普通完赛 `37-retained-record.png` 显示本次 `02:08:34` 与保留纪录 `01:46:41`，撞击和用氮均为 0。此前的房间纪录可在 `36-clean-finished-room.png` 核对。

## 按车加载的仪表

国服练习赛从车辆元数据读取 `parameters.TachometerName`。具有 `ht`、`bike`、`angel`、`pylon`、`cotton`、`nine`、`nine_lodi` 或 `dual` 的 578 辆可选车按名称加载对应面板。前五种使用 BML 提供的针轴、速度刻度和图集字距。两种 nine 仪表共用排版逻辑，各自读取原包底盘和数字。专用仪表在氮气生效时切换对应图层，起跑加速仍触发现有 HUD 喷光。结算时隐藏仪表，回房或更换车辆时释放画布和贴图监听。

专用仪表共有 27 张原始 PNG，其中四张用于 `dual` 底盘。可用以下命令对照安装包的 BML 和每个 PNG 的 SHA-256 复查。[车型清单与原包条目](../../public/assets/ui/gf3044/skins/manifest.json)

```sh
python3 -I scripts/gf3044/export_ui.py --archives "$GF3044_ARCHIVES" \
  --manifest public/assets/ui/gf3044/skins/manifest.json --check
```

`dual` 在二维数字下绘制国服 Play1SPanel 底盘。实际氮气开始和结束时分别播放 433 ms 的开合曲线。XUN 在已核对的 GF3044 包表中无对应车型和仪表，Web 继续使用经典读数。韩服复古 L3 继续使用参考录像的指针布局。[底盘与 XUN 来源核对](gf3044-dual-instrument.md)

## HUD 时代切换（早期/后期）

练习房设置面板提供「HUD 风格」早期/后期二选一。`early` 为 GF3044 经典拟物画面（现状，默认，资产路径不变）；`late` 为 GF3229 / P3415 / P3563 后期扁平族，导出源取 GF3229 `stage_00000.rho5`。选择持久化在 `kart-rider-remake.menu-hud-era.v1`，非法值回退 `early`；切换只对下一场比赛生效，比赛中不闪变。

后期资源全部放在独立目录 `public/assets/ui/gf3044/hud-late/`，HUD 根节点输出 `data-hud-era="late"`，CSS 按该作用域换用后期图集：左上名次（空心大数字、30×30 名次槽、220×30 条底）、右上圈数/计时（64×80 圈数、18×22 计时、84×22 标签）、右下经典仪表与底部气槽（两时代字节相同的条目同样从 `hud-late` 目录加载）。倒数和比赛艺术字在 `countdown/`、`callouts/` 子目录，按 `Hud.hudEra` 选择 URL；倒数时序、callout 触发时机、时长与 DOM 语义不变。发车前整组预加载 27 张 PNG，任何一张缺失或加载失败时整组回退早期并标记 `data-texture-state="missing"`，不允许半套混用。暂停、加载、结算、小地图与槽图标不属 §4 后期表，保持现状。

后期倒数与艺术字来源（逐条 UV、尺寸和输出哈希见[清单](../../public/assets/ui/gf3044/hud-late/manifest.json)）：

| 输出 | 原包条目 | BML 定义 | UV / 尺寸 |
| --- | --- | --- | --- |
| `countdown/{3,2,1,start}.png` | `stage/speedIndiGame/s_03@cn.png` | `action2d@cn.bml` `start@zz`：`windowSize=250 98`，`fontStr=3210`，纵向 `autoScroll` | 250×392 纵排，四帧 250×98，y=0/98/196/294 |
| `callouts/finallap.png` | `stage/speedIndiGame/2d_1S_통합2@cn.png` | `action2d@cn.bml` `finallap@zz` 的首个 `TonPanel` | (0,109)–(363,204)，363×95 |
| `callouts/finish.png` | `stage/speedIndiGame/2d_1S_통합@cn.png` | `action2d@cn.bml` `finish@zz` 的 `TonPanel` | (0,322)–(210,432)，210×110 |
| `callouts/newrecord.png` | `stage/speedIndiGame/2d_1S_통합2@cn.png` | `action2d@cn.bml` `newRecord@zz` 的 `TonPanel` | (0,0)–(297,109)，297×109 |

`s_03@cn.png`、`2d_1S_통합2@cn.png`、`2d_1S_통합3@cn.png` 在 GF3229/P3415/P3563 三版逐字节相同。`2d_1S_통합@cn.png` 在 GF3229/P3415 为 145,157 B（SHA-256 `830cc058…`），P3563 为 121,455 B（`2abf09c5…`）；`finish` 的 (0,322)–(210,432) 切图经三版逐像素比对，输出 PNG 同为 22,891 B / SHA-256 `a2fe084a…`，因此不把主图集的字节差异误写成切图差异。`action2d@cn.bml` 的 `start@zz` 仍写 `s_03@zz`，但 CN 包的本地化 `s_03@cn.png` 恰为 250×392 = 4×250×98 并与 `windowSize` 一致，Web 取 CN 条目；通用 `s_03@zz.png` 为 260×308，不用于 CN 倒数。

CSS 只为后期倒数层使用 250/98 纵横比，并把后期完成字按 210×110、新纪录按 297×109 居中显示；390×844 下新纪录宽度限制在视口内。早期倒数仍为 169×77，末圈 248×67、完成 143×67、新纪录 192×70，路径与行为保持不变。

复古韩服 L3 的 SVG 指针盘替换为原版 `gui_tachometer/default/tachometer.png` 需重构仪表适配器的针轴分层（PNG 内嵌表盘与指针，不能按现有 `[data-tacho-needle]` 旋转变换直接复用），与时代开关解耦，留待独立任务。

```sh
python3 scripts/gf3044/export_ui.py --archives "$GF3229_ARCHIVES" \
  --manifest public/assets/ui/gf3044/hud-late/manifest.json --check
```

`--check` 核对源条目字节数与尺寸、裁切 UV、输出 PNG 的字节数/尺寸/SHA-256 以及裁切后的 RGBA 像素。

[后期 HUD 归档清单](../../public/assets/ui/gf3044/hud-late/manifest.json) 与[时代调查](../research/gf3044-hud-era-survey.md)另有逐条目 SHA-256 与尺寸。

## 核验范围

- 用仓库的 `rho5_unpack.read_table` 和 `extract_payload` 在内存核对来源条目。经典速度数字、底盘、灯列和两态字标与上一阶段缓存逐字节相同。`속도_num.png` 为 14,180 B，SHA-256 为 `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a`。
- 浏览器从练习房选车、选图并按 F5 进入。验收覆盖 1024×768、1270×720 和 390×844，检查经典 `000`、`149` 的原字图、19 灯位、V1 无前导零与三槽、键盘与触摸加速、地图、暂停及静音。三态地图在每种窗口连按六次，并检查长按、触摸按钮和右上计时的位置。城镇运河的三圈分母从发车起显示，复古 L3 的方向键加速、指针、结算及再次 F5 有独立场景覆盖。
- 专用仪表用例在同页从房间以 `cotton15` 和 `proto9` 先后 F5，核对响应的七张原图、实际加速读数及返房时的仪表释放。
- 高车速的原生灯数阈值、排名头像选择规则和专用仪表的实机逐帧对照仍待补证。刀锋 V1 的 Exceed 充能、`Space/X` 提示和撞击状态纹理有原生证据，当前 Web 比赛状态仅提供普通氮气和碰撞反馈。
