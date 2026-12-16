# GF3044 国服计时赛 HUD

对照版本为国服 GF3044 经典画面版，实机画面为 1024×768。Web 工作基线为 `4f2379e77da56f8d2f2d5f942adef491a25d4069`。归档、条目字节数、SHA-256 与图集裁片记录在[来源清单](gf3044-race-hud-sources.json)。

## 后期 HUD 实机对照

| 部位 | 已观察或核对的来源 | Web 行为 |
| --- | --- | --- |
| 棉花糖 SR 码表 | `16-live-racing.png` 显示右下 `000`，`native-counter.png` 显示 `149`。`stage/speedIndiGame/tachometer.bml` 的三位数字使用 `속도_num.png`，每字 38×44，字距 −4 px。标准窗口的数字起点为 `(854,680)`，步进 34 px，`tacho.png` 底盘起点为 `(842,713)`。`tacho_light.png` 给出灭、暖黄亮、红亮三格，`bgp_01/02.png` 给出两态标识。 | `cotton6` 使用右下三位读数。码表按原图集绘制三个数字、底盘、KM/H、BGP 标和 19 个灯位。原录屏中 149 km/h 点亮八格。 |
| 刀锋 V1 仪表 | `27`–`30` 的中央仪表显示 `0` 或行驶速度，左上有三个槽。`shefferV1` 车参声明 `V1GenTacho`、`v1_exceed` 与 `SpeedSlotCapacity=3`。`v1_exceed/tacho.bml` 的速度字序为 `1234567890`，字格 34×42，步进 32 px。 | `shefferV1` 使用居中、无前导零的数字仪表。三个槽由现有车辆氮气容量驱动。`TachometerName` 为 `v1_exceed` 的车辆共享 V1 底盘、光晕与数字图集。 |
| 氮气 | `boostGauge.bml`、`n2o_solo*` 及 `slot_frameResource.bml` 给出个人竞速集气表和槽框。`30-canal-corner.png` 显示刀锋 V1 的一枚已存 N₂O 和变动中的集气条。 | 国服个人比赛使用原集气空槽、填充、领氮闪光、槽框和氮气图标，进度和槽容量取自当前车辆与比赛状态。`Ctrl`、空格及触控按键继续走驾驶输入。 |
| 圈数、时钟、名次 | `timeInfo.bml` 给出计时栏和中文字贴图。`rankBoard.bml`、`ranklist_mySpot.bml` 给出单车名次。`16` 显示 `1/2`，`28` 显示 `1/3`。 | 赛中圈数、时间与名次由各自的原版数字和标签图集绘制，DOM 另保留读屏用的当前值。起步显示第一圈，分母取比赛传入的目标圈数。 |
| 迷你导航 | `stage/timeAttack/mq_window@cn.bml` 定义 180×180 导航、外侧右方的对齐和下方统计条。`47`、`48` 与 `49-native-m-cycle.jpg` 核实了 `M` 的三个位置。 | 开赛后，`M` 或移动小地图按钮让导航与计数栏一起循环移位。道路投影与右上角的圈数和计时位置保持固定。暂停和倒数时按 `M` 保持地图与声音状态。`Alt+M` 或声音按钮切换静音。 |
| F5 起跑与末圈 | `12`–`15`、`27` 显示右下赛道卡，刀锋 V1 仪表仍在中央。已有起跑、末圈、冲线切片的来源是 `s_03@cn.png` 与 `2d_1S_통합@cn.png`。 | 起跑预览用现有赛道卡图和难度数据，倒数及开始提示走原有事件链。末圈与冲线继续走现有比赛提示接口。 |
| 逆行与复位 | `stage/speedIndiGame/action.bml` 把 `wrongway` 列为 layer 2；`stage/common/action/wrongway.1s` 引用 128×128 `restricted area` 纹理，透明度在 0–433 ms 全亮、1000 ms 归零并循环。`sound_fx_etc.rho` 提供 `wrongway.flac` 与 `reset.flac`。 | 持续逆行 1 秒后显示禁止通行标志并播放一次提示音，标志按原 1 秒曲线脉冲。回正持续 300 ms 后隐藏。手动 `R` 与自动复位播放 `reset.flac`，并触发不超过 0.46 秒的冷白闪屏和一次轻微 HUD 闪烁；减少动态效果时只保留声音。 |

随包的 45 张 PNG 取自 GF3044 国服的 stage、gui、item 三个 RHO5 包。发布清单记录原条目、SHA-256 和裁剪矩形。图集用 CSS 背景定位逐字排版，触屏单独给驾驶按键预留空间。玩家名和小地图计数仍用文字显示。[发布清单](../../public/assets/ui/gf3044/hud/manifest.json)

在 1024×768 Chromium 截图中，棉花糖 SR 三位数字的原图实心区域平均 RGB 绝对差低于 0.1/255，覆盖原机停车的 000 和行驶中的 149。刀锋 V1 停车的 0 位于 (494,680)，实心区域逐像素一致。原机录屏给出了 0 至 196 km/h 间的灯数样本，其中 147–165 km/h 观测为八格。Web 按 350 km/h 对应 19 格换算；更高车速的原机换段点仍待实测。

实机用标准 S7 练习、棉花糖 SR 静止在同一地点，六次按下并松开 `M` 跑完两轮。`49-native-m-cycle.jpg` 从已经切到外侧右中的画面开始。Web 从内侧右 `(592,224)` 开始，依次移到内侧左 `(252,224)`、外侧右中 `(827,294)`，再回到内侧右。坐标为 1024×768 下地图窗口左上角，三个位置共用 180×180。其他窗口按比例移动，并给触屏与下方仪表留出空间。窄屏竖版的排名栏位于地图区域上方。

## 与场景和练习房的接口

逆行声画采用本项目的提示策略，阈值参考 KartSim `6c631c8c` 的 `client/src/ui/wrong-way-warning.ts` 和同名测试，GF3044 原生触发条件仍待取证。旧判定只看单帧车头方向和车身纵向速度绝对值，横滑和倒车时容易误报。现在要求车头与赛道正向夹角至少 120°，且世界速度在赛道反向的分量至少 20 km/h，两项连续满足 1 秒才提示。任一条件连续失效 300 ms 后解除。

单人三种内核使用比赛时钟和当前路线方向，联机本车按确认帧同步图标与声音，观战只显示所跟车辆的图标。暂停、复位、传送、重开、换车观战和比赛结束清除提示及计时。联机碰撞保护仍由服务端的逆行状态决定。[告警实现](../../src/ui/wrong-way-warning.ts) · [判定测试](../../tests/wrong-way-warning.spec.ts) · [比赛入口回归](../../tests/gf3044-hud-wrongway-reset.spec.ts)

正常发车和重开共用 `Hud.show(track, session)`。比赛初始化传入 HUD 风格、`kartId`、`nitroCapacity`、`targetLaps`、车辆的 `TachometerName` 和所选速档。早期统一使用银色指针表。后期保留复古韩服 L3（`kr-retro-l3`）的韩服指针盘，国服按车辆元数据选择专用仪表、V1 或经典位图。`InputController` 派发 `M`，`Game` 在比赛进行且页面可见时调用 `Hud.toggleMap()`，地图按钮共用同一移动逻辑。发车倒数期间地图按钮禁用。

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

2026-12-16 起，单人计时赛和多人竞速默认使用后期 HUD。练习房用 `kart-rider-remake.menu-hud-era.v1` 保存本站选择，已有的早期和后期偏好都保留。首次进入、保存值无效或浏览器禁用存储时使用 `late`。多人比赛读取本机偏好，观赛换车时沿用同一风格。切换风格不改速度频道、车辆数据、圈数规则或纪录键。

| 部位 | 早期 `early` | 后期 `late` |
|---|---|---|
| 参考 | BV1aXfJBREz6 裁去黑边的 960×720 画面，11.5 s、67.0 s、117.57 s 和 118.0 s | `0dc7e105` 上原「早期」的 GF3044 经典 HUD |
| 左上 | 白边道具栏、金色 1st、当前装备车手头像 | GF3044 名次与车手条、车型槽位、操作提示 |
| 右上 | `LAPS`、`TIME`、`BEST`，起步前 0 圈，发车后 1 圈，分钟不补前导零 | 中文标签、经典数字，起步前 1 圈，两位分钟 |
| 过线 | 金色 `LAP 2` 或粉色 `FINAL LAP` 下方显示 `BEST` 或 `LAPS`、刚完成的圈号和圈时 | 中文「第二圈」或「最后一圈」下方用原有「最佳单圈」标签或普通圈号配合 GF3044 数字图集 |
| 速度和集气 | 半透明盘面、银边分层蓝红弧、立体红针、分段三位速度、白边橙红气槽、灰色道具牌 | 保留车型或频道原来的表盘和气槽 |
| 发车和完赛 | 金色倒数、白色 `START`、蓝色 `FINISH` | 保留原赛道卡、中文开始、完成与结算 |

`Hud.prepareEra` 发车前检查在用的早期 PNG、灰态道具原图和三张 SVG 的解码。失败时本场使用完整后期布局，标记 `data-texture-state="missing"`，不覆盖偏好。旧 `hud-late/` 扁平族不再参与显示。两种风格共用暂停、逆行、复位、完赛成绩和纪录逻辑。

### 换圈时序

`6aff9751` 的城镇运河实跑中，首圈 50.63 秒和次圈 49.86 秒均刷新最佳单圈。早期 `noticeLap` 遇到最佳圈会清空内容，普通圈时的独立定时器又比末圈横幅多留了 1.1 秒。基线逐帧记录见外层 `work/playtests/hud-parity-20261214/qa-baseline/run/`。

`Hud.noticeLap` 接收已完成圈数。三圈赛进入第二圈时提示第二圈，进入第三圈时提示最后一圈。两圈赛直接提示最后一圈。单圈赛直接结算。计时赛的两条计圈路径和双人赛的已确认快照都调用这个入口。横幅和本次圈时在同一个容器中入场 100 ms、保持 700 ms、退场 300 ms，时长取自 `stage/speedIndiGame/action2d@cn.bml` 的 `2lap@zz` 与 `finallap@zz`。减少动态效果时静态展示同样时长。结算、回房或新提示到来时取消旧动画与定时器。右上角最佳圈独立常驻。

`ec9cd16e` 的运河实跑在进入末圈时测得两帧圈时已可见但横幅尚未就绪。原先每次过线都新建图片，预加载时解码的元素已被丢弃。两套风格现在都在发车前解码本套的换圈和完赛图，并保留同一个图片元素供过线时挂载。`hud-era.spec.ts` 在调用 `noticeLap` 的同一任务中检查 `complete` 和 `naturalWidth`，避免轮询掩盖首帧空缺。

临时圈时与横幅并排在同一时间段显示是 Web 反馈设计。67 秒参考帧只确认了末圈横幅和右上角 BEST，未证明原生有相同的第二行或缓动。后期中文两张横幅的 alpha 在显示时加倍以改善亮色路面上的可读性，控制文件未证明原版采取同样处理。

### 视觉对照和复核

银色表盘、分段数字、速度单位、气槽字标与道具框按参考帧重建。指针由实际车速驱动，使用现有角度映射。气槽的 0–100% 只占灰色道具牌左侧的可见轨道。头像只在车辆首次渲染后借用同一个渲染器绘制一次，重开复用。无车手模型时隐藏。头像随动作变化的时序和原生指针映射仍待取证。未接入 LUCCI 余额，未填入录像里的固定数值。两套仍共用中文结算与新纪录图。

外层 `work/playtests/hud-parity-20261214/` 下，`compare-grid.png` 与 `compare-reference.png` 使用 960×720 屏幕坐标。`frames.mjs` 通过 F5 取倒数画面，驾驶后冻结渲染并设定 HUD 的速度、计时和气槽，便于与固定参考读数对照。`compare.mjs` 在相同坐标读取 RGB 三通道绝对差均值，范围 0–255。11.5 秒与 67 秒两帧的表圈取圆心 (779,607)、半径 [62,93) 的左侧及上侧并集，共 11,344 像素。差值分别从 72.52、73.08 降到 26.52、27.39。背景、压缩与透明叠色都会影响数值。该指标只反映局部视觉差异，完整驾驶使用另一组独立验收记录。

[早期素材清单](../../public/assets/ui/gf3044/hud-early/manifest.json)含八个裁片和七份网格投影记录。当前 `export_ui.py` 核对裁片。网格复核可在独立的临时目录取项目历史导出器，使用当前解析器和本机已归档的安装包。需要 Python、Pillow 和 NumPy。

```sh
tools=$(mktemp -d)
git archive e53799be1ee727de0c563c217abdbf48d7c99ba0 \
  scripts/gf3044/export_ui.py scripts/gf3044/export_action_art.py | tar -x -C "$tools"
for family in hud-early hud; do
  PYTHONPATH="$PWD/scripts/gf3044" python3 -B "$tools/scripts/gf3044/export_ui.py" \
    --archives "$GF3044_ARCHIVES" --public-root public \
    --manifest "public/assets/ui/gf3044/$family/manifest.json" --check --rerender
done
npx playwright test tests/hud-era.spec.ts tests/race-feedback.spec.ts tests/race-hud.spec.ts --workers=1
npm run build:online && npm run test:online -- --full --touch
```

[历史调查](../research/gf3044-hud-era-survey.md)保留了五个客户端的查找过程。当前菜单映射以本节为准。

## 核验范围

- 用仓库的 `rho5_unpack.read_table` 和 `extract_payload` 在内存核对来源条目。经典速度数字、底盘、灯列和两态字标与上一阶段缓存逐字节相同。`속도_num.png` 为 14,180 B，SHA-256 为 `55fab9f34720b973f924064eaa5a112f313e7fa48d8eb64a5ae30747ccf0ac6a`。
- 浏览器从练习房选车、选图并按 F5 进入。验收覆盖 1024×768、1270×720 和 390×844，检查经典 `000`、`149` 的原字图、19 灯位、V1 无前导零与三槽、键盘与触摸加速、地图、暂停及静音。三态地图在每种窗口连按六次，并检查长按、触摸按钮和右上计时的位置。城镇运河的三圈分母从发车起显示，复古 L3 的方向键加速、指针、结算及再次 F5 有独立场景覆盖。
- 专用仪表用例在同页从房间以 `cotton15` 和 `proto9` 先后 F5，核对响应的七张原图、实际加速读数及返房时的仪表释放。
- 高车速的原生灯数阈值、排名头像选择规则和专用仪表的实机逐帧对照仍待补证。刀锋 V1 的 Exceed 充能、`Space/X` 提示和撞击状态纹理有原生证据，当前 Web 比赛状态仅提供普通氮气和碰撞反馈。
