# 国服 GF3044 练习计时赛的比赛衔接

## 房间到发车

`work/gf3044-ui/original/10–15` 及 `27-combined-f5-contact.jpg` 记录了标准速度个人练习的启动。按 F5 后，0.90 秒的采样仍是房间，1.05 秒的采样已进入发车镜头和右下赛道资料卡。Web 的 F5 和开始按钮共用房间入口。赛道与车辆准备好后先画好发车镜头，再切走房间。缓存命中可直接切换。等待期间保留房间画面，加载进度有可读状态，慢请求显示进度和取消操作。Esc 可取消，失败显示错误和重试，房间重新可操作。

赛道加载器向同一场景写入模型、路线和天气。按次序完成场景写入，切换房间或取消后会使旧请求的进度、错误和赛局启动失效。重试读取当次的赛道、车和速度设置。返回房间后，键盘焦点回到开始按钮。

## 暂停菜单

国服经典画面版在比赛中按 Esc 会暗化赛道并显示“菜单”。窗口里有“重新开始”、返回当前练习房的“菜单”，以及右上角恢复比赛的关闭键。实机点“菜单”后直接回到当前练习房，仍选着原来的赛道和车辆。在房间点击“选择赛道”后，先高亮候选，再用“确认”选用或用“取消”返回。

`stage/timeAttack/stage.bml` 给出比赛资源搜索目录，`stage/timeAttack/mq_window@cn.bml` 中的 `메뉴` 面板以 `100/255` 黑色覆盖画面。居中的 `CaptionDialog` 为 230×160，窗框按 `gui/monocoque/frame.bml` 的上 41、左右 18、下 13 像素做九宫格。按钮使用正常、指向、按下和禁用四种源图。Web 使用模态对话框约束键盘焦点。Esc 和关闭键恢复驾驶，重新开始沿用当前赛道、已加载车手和车辆及本场速度频道。

比赛进行中可用 M 操作小地图，每次按放触发一次。Alt+M 和声音按钮切换静音。暂停、发车倒数、完赛和回房期间，裸 M 保持地图与声音状态。`InputController` 统一派发键盘动作，`Game` 按比赛状态调用 `Hud.toggleMap()`，与地图按钮共用操作。

| 暂停窗口元素 | 1024×768 实机位置（左、上） | 资源与实机核验 |
| --- | --- | --- |
| 窗框 | 397, 304 | `frame01.png` 的 37×55 切片拉伸到 230×160，窗框边缘不透明样本平均每通道偏差 1.15/255 |
| 重新开始 | 437, 357 | 实机取帧处于指向态，`btn_singleAgain_2` 不透明像素平均偏差 0.01/255 |
| 菜单 | 523, 357 | `btn_menu_1` 不透明像素平均偏差 0.006/255 |
| 关闭 | 589, 320 | `close_1` 不透明像素逐像素相同 |

## 完赛统计

`mq_window@cn.bml` 的 `trainingResultPanel` 在宽银幕画面中央上下排列两组 218×43 面板，1024×768 下左上角为 (403, 362) 和 (403, 406)。两位分钟、秒和百分秒使用 `time_num.png` 的 15×17 字格。第一行显示本次整场用时。第二行保留“最佳单圈”中文图签，数值按实机取同赛道、同设定的历史整场 PB。HUD 的最快圈与存档的 `bestLap` 继续使用实际圈时。第二块显示本次碰撞和实际消耗 N₂O 的次数，集气、起步喷和小喷各有自己的计数口径。

标准速度 `village_I04`（城镇 运河），刀锋 V1，三圈连续验证。第三局的整场 PB 图签仍是“最佳单圈”，数值与返房记录相同。源文件位于 `work/gf3044-ui/original/`。

| 截图或录制 | 本次用时 | 结算第二行与回房 PB | 本次撞击及 N₂O |
| --- | --- | --- | --- |
| `34-record-canal.png`，`canal-new-record.mp4` | 07:59:13 | 07:59:13，新纪录 | 17、0 |
| `36-clean-finished-room.png` | 01:46:41 | 01:46:41，PB 更新为刀锋 V1、0 撞击、0 N₂O | 0、0 |
| `37-retained-record.png`，`38-retained-room.png`，`canal-existing-record.mp4` | 02:08:34 | 01:46:41，显示既有车型和统计 | 0、0 |

15 fps 的两段录像中，完赛宽银幕分别出现在片中 3.00、3.13 秒，回房出现在 11.13、11.33 秒。Web 以冲线为零点，约 1.2 秒收起“完成”，约 2.8 秒显示统计，8.15 秒自动回同房。新 PB 才显示“新纪录”。Web 当场封存时间和次数，完赛镜头围绕冲线位置，按可见帧时间推进。房间用 F5 或开始按钮再次出发。结算中只移植计时和驾驶统计。

## 国服圈数与房间记录

圈数来源为 `track_00000.rho5/track/common/track@zz.bml` 的逻辑 ID 与 `laps`，条目 SHA-256 为 `d7e955bd2a2dcca2a97cfee3577bb5f4d5c4467c36bec99f70a230b994bd8616`。用已验证的赛道路由清单核对 `folder` 与路由状态。`track.1s` 的 `track.course`、`ToRoad` 给出路线和过门次序，抽查下表原包对象图并严格解析到 EOF。它们提供闭环证据，实际轮数取 `track@zz.bml`。早期韩服 L3 回放应用于驾驶和表现对照。

| Web ID | 国服逻辑 ID／场景目录 | 圈数 | 原 `track.course` 路段 |
| --- | --- | --- | --- |
| `village_R03` | `village_R03` | 1 | `RoadObj01`，`start` 到 `end` |
| `factory_R01` | `factory_R01` | 1 | `RoadObj01` 起，经 11 个主路段，末段 `start01` 到 `end` |
| `village` | `village_R01` | 2 | 5 段，起于 `RoadObj01` 的 `start`，同对象 `highout` 到 `end` 收尾 |
| `village_R07` | `village_R07`／`village_A07` | 2 | `RoadObj01`，`start` 到 `end` |
| `village_I04` | `village_I04` | 3 | `RoadObj01`，`start` 到 `end` |
| `mine_S03` | `mine_S03` | Web 兼容规则为 2 | 8 段，末段 `RoadObj01` 的 `path01start` 到 `end` |

184 张可开赛图中，原表匹配 183 张，单圈 2 张、两圈 68 张、三圈 113 张。`mine_S03` 在国服中文表标记 `blocked=true`，圈数表没有它的条目，独立映射保留 `null`。四张既有公共 ID `village`、`forest`、`desert`、`ice` 对应国服 `village_R01`、`forest_R02`、`desert_R01`、`ice_R01`，均为两圈。产品独立交叉表位于 `536c416f:docs/product/gf3044-port-scope.md` 的「184 项原生双表核对」。

倒数、开跑、末圈、完赛和重开共用活动比赛的总圈数。待发 HUD 按实机显示 `1/N`，计时和已完成圈数均为零。过线前需在本圈向前经过赛道中部，逆向越线会取消本次过门资格。末圈提示在多圈比赛驶入最后一圈时触发。

`records.v2` 的保存键是 `圈数/raceRecordKey(赛道, 速度频道)`，首次读取把 `records.v1` 投影到两圈作用域，并保留原存档。`TrackRecord.bestRun` 仅随整场 PB 更新，记录 `laps`、`kartId`、`collisionCount` 和 `nitroCount`，历史数据可省略该字段。未刷新整场 PB 的一局仍可刷新同作用域的 `bestLap`。Game 返房前调用 `menu.refreshRecords(records)`，以既有房间键传入当前圈规投影，再调用 `menu.show(trackId)`。`practiceLapRule(trackId)` 提供实际圈数 `laps` 和源圈数 `native`，房间与 HUD 可使用同一规则。

```sh
python3 -B scripts/gf3044/export_practice_laps.py \
  --table "$GF3044_TRACK_TABLE" --check
npx playwright test tests/practice-transitions.spec.ts tests/race-feedback.spec.ts \
  tests/race-hud.spec.ts --workers=1
```

## 复验素材

清单固定了原始条目的 SHA-256、输出名以及切片的左上和右下坐标。使用含有国服原包的本地目录运行下列命令。整张 PNG 按源字节核验，图集切片按解码后每个 RGBA 像素核验。所有比赛数值与按键状态由运行时提供。[导出清单](../../public/assets/ui/gf3044/race-dialogs/manifest.json)

```sh
python3 scripts/gf3044/export_ui.py --archives "$GF3044_DATAPACK" \
  --manifest public/assets/ui/gf3044/race-dialogs/manifest.json --check
```
