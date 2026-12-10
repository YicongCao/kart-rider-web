# Asset Provenance

The browser build uses assets converted from a local KartRider 1.0 installation for a non-commercial technical prototype.

## Converted Game Assets

| Web path | Original source | Conversion |
| --- | --- | --- |
| `public/assets/tracks/village/` | `track_village_R01` | Track and skydome meshes to glTF; card, thumbnail, and minimap to PNG; BGM to Ogg Vorbis |
| `public/assets/tracks/forest/` | `track_forest_R02` | Track and skydome meshes to glTF; card, thumbnail, and minimap to PNG; BGM to Ogg Vorbis |
| `public/assets/tracks/desert/` | `track_desert_R01` | Track and skydome meshes to glTF; card, thumbnail, and minimap to PNG; BGM to Ogg Vorbis |
| `public/assets/tracks/ice/` | `track_ice_R01` | Track and skydome meshes to glTF; card, thumbnail, and minimap to PNG; BGM to Ogg Vorbis |
| `public/assets/characters/dao/dao.gltf` | `character_dao/model.1s` | Original single-rider Web asset |
| `public/assets/characters/index.json` and `<id>/character.gltf` | GF3044 `character_00000.rho5` models, skins and five driving clips, `etc_00000.rho5` catalogs, `zeta_00000.rho5` CN names | 395 selectable riders from 460 source entries, with shared content-addressed PNGs and animation bundles. [Rider format and rebuild](character-export/runtime.md) |
| `public/assets/characters/inventory/` | GF3044 `character_00000.rho5` standing `f00.1s` and 凤炎 `f02.1s` | 395 riders, 228 shared GLBs. Inventory renders these poses against the published skinned models. [Card evidence and rebuild](ui/gf3044-inventory-portraits.md) |
| `public/assets/karts/` | GF3044 `DataPack2_*.rho5` kart models, parameters, textures and sequences, `etc_/itemTable.kml` catalog and CN overrides | Per-kart source, model inheritance, exceptions and measurements in `docs/kart-export/manifest.json` and `docs/kart-export/all-karts.md` |
| `public/assets/karts/cotton1/` | `DataPack2_00007/kart_/cotton1/model.1s` | Kart mesh and textures to glTF |
| `public/assets/ui/` | KartRider 1.0 UI archive | PNG images |
| `public/assets/ui/countdown/` | GF3044 `stage_00000.rho5/stage/speedIndiGame/s_03@cn.png` frames 1–3 and `s_03@zz.png` frame 4 | Early `3/2/1` are 169×77 CN frames; `START` is the 260×77 English frame trimmed to its 222×68 alpha bbox so the visible glyph fills the reference layout. The `action2d@cn.bml` `start@zz` control specifies the 169×77 cell and vertical scroll. Source and output hashes in the [early HUD manifest](../public/assets/ui/gf3044/hud-early/manifest.json) |
| `public/assets/ui/race/callouts/slices/` | GF3044 `stage/common/action/finallap@zz.1s` + `3D_final lap.dds`, `finish@zz.1s` + `3D_finish.dds`, and `stage/speedIndiGame/2d_1S_통합@cn.png` | Early FINAL LAP and FINISH are transparent mesh/texture reconstructions from the common action package; NEW RECORD remains the sourced 194×70 Chinese slice. FINISH texture differs from the brighter reference video, so it is approximate. [Source, UV and hashes](../public/assets/ui/gf3044/hud-early/manifest.json) |
| `public/assets/ui/gf3044/hud-early/manifest.json` | GF3044 `stage_00000.rho5` | Reproducible early countdown/callout manifest with BML controls, archive/entry/output byte counts, dimensions, SHA-256, mesh UV bounds and exact/approximate/missing classification |
| `public/assets/ui/gf3044/hud-late/countdown/` | GF3229/P3415/P3563 `stage/speedIndiGame/s_03@cn.png` | Four 250×98 RGBA frames from the late CN start-signal atlas, split at the 250×98 `start@zz` window. Source and output hashes in the [late HUD manifest](../public/assets/ui/gf3044/hud-late/manifest.json) |
| `public/assets/ui/gf3044/hud-late/callouts/` | GF3229/P3415/P3563 `stage/speedIndiGame/2d_1S_통합2@cn.png` and `2d_1S_통합@cn.png` | Late last-lap 363×95, finish 210×110 and new-record 297×109 slices at the `action2d@cn.bml` UV rectangles. `2d_1S_통합@cn.png` differs in bytes in P3563, but the finish crop matches GF3229/P3415 pixel-for-pixel |
| `public/assets/ui/race/` | `gui_tachometer/v1_exceed/` | Original speedometer plates, digits and indicators |
| `public/assets/ui/gf3044/fonts/` | GF3044 `gui_00000.rho5/gui/font/nsimsun_9.bmh` + `.bmx` | 12 px CN bitmap subset rebuilt as regular and bold WOFF2; source and output hashes in the [font manifest](../public/assets/ui/gf3044/fonts/manifest.json) |
| `public/assets/ui/gf3044/menu/` | GF3044 `gui_00000.rho5`, `stage_00000.rho5`, `zeta_cn_stage.rho` | 62 PNG controls and cards, including practice entry four-state, window frames, theme icons, difficulty lamps and track-picker panels. [Source hashes and rectangles](../public/assets/ui/gf3044/menu/manifest.json) |
| `public/assets/ui/race/n2o_solo*.png` | P3563 `stage_speedIndiGame.rho/boostGauge.bml` | Original 198×26 solo nitro bar, 146×12 fill, 8×22 marker and full-bar highlight |
| `public/assets/ui/race/item6.png`, `slot.png` | P3563 `item.rho/slot/` | Original N₂O item card and the 72×72 / 92×92 Ctrl slot frames from `slot_template.bml` |
| `public/assets/ui/race/laptime_*.png`, `time_num.png` | P3563 `stage_speedIndiGame.rho` | Chinese race-time, best-lap and best-of-session labels plus the 198×22 numeric atlas used by the race clocks |
| `public/assets/ui/lobby/` | P3563 `myRoom.rho/2026_Face-lift_main` tomb courtyard and local field captures of the lobby, time-trial menus and practice room | Projected courtyard scenery, rider, kart and menu illustrations exported to WebP |
| `public/assets/effects/default-booster.glb` | P3563 `effect.rho/booster/default/booster.1s` and its atlases | Six animated meshes for the orange Cotton C1 exhaust jet, attached to its original left-hand port |
| `public/assets/effects/default-wave.glb` | P3563 `effect.rho/boosterWave/effect.1s` and its textures | Original chassis-level air trails visible on either side of the kart during a boost |
| `public/assets/effects/sr/sr-cotton6-{booster,flare}.glb` | GF3044 `effect.rho/booster/cotton6/` and `boosterFlare/cotton6/` | Personal short jet and camera-facing glow, sampled on the kart's visible transform ports. [Model, texture and source hashes](../public/assets/effects/sr/manifest.json) |
| `public/assets/effects/exhaust.png`, `boost-blur-mask.png` | P3563 `effect.rho/exhaust/exhaust.png`, `boosterBlur/blurMask.png` | Original exhaust puff sprite and screen-space radial blur mask |
| `public/assets/effects/skidmark-tire.png` | GF3044 `theme_00000.rho5` entry `theme/common/texture/tire.dds` (payload SHA-256 `aacd5368893f2a04048cf1b17805dafce1ddfca6a59c96abdfc539604140fafe`) | 256×64 DXT1 decoded to RGBA PNG; rendered by `src/game/skid-marks.ts` as persistent drift skid marks, tinted white in the shader |
| `public/assets/audio/booster.ogg`, `boosterDrift.ogg` | P3563 `sound_fx_kart.rho/engine_common/` | Cotton C1 uses the common bank for boost sounds. The archive supplies identical audio for `boosterStart.ogg` and `booster.ogg`, and a separate cue for drift boosts |
| `public/assets/audio/cotton6/{motor,booster}.ogg` | GF3044 `sound_00000.rho5/sound/fx/kart/engine_cotton6/` | 原始 Ogg 字节。按车辆 `EngineSound` 选用引擎循环和个人氮气声，小喷与起步仍取通用声库。 |
| `public/assets/audio/{final-lap,race-finish}.flac` | GF3044 `sound_00000.rho5/sound/fx/etc/{final_lab,race_over}.flac` | 原始 FLAC 字节，分别在进入最后一圈和冲线时各触发一次。`final_lab` 为包内拼写。 |
| `public/assets/audio/countdown.flac` | GF3044 `sound_fx_etc.rho`（GF3044 CN 客户端 Data，归档 SHA-256 `ff6a3275f516a6967ec0acfc8463b88befbb8b5405dd692691af213b4df34c61`）条目 `count_n.flac` | 3/2/1 倒计时原版 FLAC 字节（SHA-256 `b8c3c470687c6b857fd1499ff910a9ad4447e17d5e1bee148d956721c830b6dc`），每个数秒节拍播放一次。 |
| `public/assets/audio/count-go.flac` | GF3044 `sound_fx_etc.rho` 条目 `count_go.flac` | GO/起步瞬间原版 FLAC 字节（SHA-256 `572d2dc8e2f0f44417837dc90c50e75f2b54b2dd2bb32e4f605c8639eece6dc8`），在最后一个数秒节拍之后播放一次。 |
| `public/assets/audio/click.ogg` | GF3044 `sound_fx_interface.rho` 条目 `click.flac`（SHA-256 `9a0f0e260a992db96c65f598d6d666d8191488b249c54b66426c5dbc7122a9a1`）的 Ogg 转码 | 菜单点击音（含按下开始比赛时的菜单反馈音）。旧 `start.ogg`（`startButton.flac` 转码）与 `countdown.ogg`（`waitingroom_countdown.ogg` 转码）已移除。 |
| `public/assets/audio/` | KartRider 1.0 sound archive | Ogg Vorbis |

## GF3044 赛道

GF3044 的 307 个赛道包中，221 个能在 `track_common.rho/trackLocale@cn.bml` 匹配到中文名称。原四图沿用既有资产和公共 ID；其余 217 图使用客户端 ID。`track@zz.bml` 指定 `village_R07` 实际读取 `track_village_A07.rho` 的场景，标题、卡图和成绩 ID 仍为 R07。另 86 个无名变体只列在 [manifest.json](track-export/manifest.json) 的 `excludedUnnamed`，不另设入口。

| Web 文件 | 原始数据及处理 |
| --- | --- |
| `tracks/<id>/{track,sky}.{gltf,bin}` | 对象图 `track.1s`、`skydome.1s` 严格解析至文件末尾，按源材质合批。活动景物保留内嵌子树并烘焙静态姿态，不模拟事件动画。不可渲染的非有限顶点或变换按网格名记录；退化法线变换使用伪逆。 |
| `tracks/textures/<SHA256>.png` | 优先本图、`texTheme`、本主题与公共纹理；共用的外部图像按内容寻址。无对应文件的广告及其他原材质名记录在清单 `render.*.missingTextures`，不生成无效 URI。 |
| `mesh.extras.roadRanges` | 原场景 `Road*` 节点的三角形索引区间。`castle_I01`、`nemo_I01`、`wkc_R05` 将路面和护栏拆在匿名 Object/Plane/Box 节点，按三张图各自的原材质匹配，由 `scene.py` 给出规则；不更改旧四图碰撞表。 |
| `card.png`、`thumb.png`、`minimap.png` | 赛道包的 `xt_trackCard.png`、`xt_trackThumb.png`、`xt_minimap.png`；有 `single/xt_minimap.png` 时使用单人版本。车标采用每图 `ToMinimap` 投影。 |
| `music.ogg` | 原 `sound_bgm_<theme>.rho` 中的主题音轨，实际文件名列在 `musicSource`，不声称每张图都有独立曲目。 |
| `meta.json`、`route.json` | 中文名取自 GF3044 本地化表。圈赛优先按 `track.course` 的路段、分支和方向连接 `ToRoad` 帧，变换至 `(x,z,-y)` 世界坐标，并将起跑位投影到主路。冻结索引只放行已验证的 ToRoad 闭环及有静态路面佐证的弯接。`ai_path.py` 可独立解码 KAP 驾驶实录供复核，不把多圈实录或旁侧车道自动接回主线；逐图保留 `route` 判定记录。赛道外观优先复用原四主题预设，其他主题使用原图雾色（缺失时用蓝灰色）；半宽取检查门横向半宽的中位数并限制在 9–28，缺少有效帧时用 16。这是 Web 驾驶宽度估计，不是逐米测绘的护栏距离。 |

清单刻意区分 `assets: exported` 与可进入计时赛的 `status: exported`。仅资产地图不造闭环，`meta.json` 不声明不存在的路线。`separate_finish` 表示原配置有独立终点（也可能仅最后一圈使用）；`unsupported_course_gap` 表示有指定路段，但无法验证所有接缝；`invalid_course` 记录缺少的路段或重名检查门。竞技场和 Boss 不按圈赛处理。

`src/game/collision-mesh-ranges.json` 大小为 **160,300 B**，SHA-256 为 `e21215bb8815ea386c60dc255e3fc883dbaf10e464584a9b3d6114f991bab773`。180 张比赛地图中，16 张有补充地面或墙，126 张仅排除复位面，38 张无补充索引。运河使用既有网格的 32 个桥面三角形，企鹅岛使用两处可见冰壁的 6 个侧面。月光之城 #656 和 WKC #1850 分别保留 744 和 124 个按 alpha 裁剪的多边形。原版树体代理形状、其他主题的障碍行为和 14 个待确认候选仍待验证。[逐点坐标与生成规则](track-export/collision-format.md)

棉花糖 SR 的个人氮气从车模的五个变形挂点采样光焰；小喷沿用两个普通排气口。早期末圈与完赛使用 GF3044 同动作目录的 3D 网格和纹理，破纪录仍使用有来源的中文图集；后期使用后期图集。读屏提示随比赛事件更新，新增的英文美术字不改变中文 ARIA。

### 本地重建

使用已获授权的本地 GF3044 `Data`，Python 3.10+、NumPy、Pillow。外部缓存目录需要足够空间，不能是客户端目录或仓库的 `public/`。不需要改变当前工作目录来查找贴图。

```sh
python3 -m venv /tmp/gf3044-venv
/tmp/gf3044-venv/bin/pip install numpy pillow
/tmp/gf3044-venv/bin/python -I scripts/gf3044/export_tracks.py --data /path/to/Data --cache /path/to/export-cache
node scripts/audit-tracks.mjs
```

可用 `--ids factory_R01 jurassic_R01` 增量处理单图，`--prepare-only` 只解包，`--scenes-only` 只准备场景缓存。源码、主题贴图库或解析规则变化时重新验证缓存。已变更的源包需使用新的缓存目录。原四图不重导。

### 本地 RHO5 输入

使用包含 NumPy 和 Pillow 的 Python 3.10+ 解释器运行 `export_native_tracks.py`。
`--archives` 指向四个编号赛道包所在目录。贴图按场景目录、配置指定主题、
逻辑 ID 主题和公共主题查找，并在有 `theme_00000.rho5` 时按需缓存其中引用的
图件。`--sound-data` 可指向单独提供 `sound_bgm_*.rho` 的目录，默认使用归档目录。

```sh
python3 -B scripts/gf3044/export_native_tracks.py \
  --archives /path/to/local-rho5 \
  --sound-data /path/to/local-sound \
  --cache /path/to/isolated-cache \
  --assets /path/to/stage/public/assets \
  --ids example_R01
node scripts/audit-tracks.mjs /path/to/stage/public/assets
```

`--ids` 接收逻辑 ID。`track@zz.bml` 的 `folder` 决定场景目录并写为 `sourceId`，
原生 `laps` 随赛道元数据保留。目录为 `public/assets` 时沿用同项目的
`docs/track-export/manifest.json`。独立资产目录使用目录内的 `manifest.json`。

省略 `--ids` 时处理所有可写入的有名条目。新入口保护既有目录、旧四图别名和
既有清单行。成功的 RHO5 条目可重复发布。转换失败会返回非零状态。已成功的条目
会保留上次产物，并记录 `lastFailure`。独立终点等未建立闭环或列入
`scripts/gf3044/native-assets-only.json` 的未收口条目按 `assets_only`
记录，不进入计时赛菜单也不生成 `route.json`。旧 RHO 输入继续使用 `export_tracks.py --data`。

首批原生 RHO5 三图交付状态：`castle_R02`（大城堡 悠闲的下午，2 圈，含 `#894`/`#901` 透明地面代理）与 `village_R14`（城镇 高架，2 圈，全段沿原生 `<road/>` 铺装路面完赛）已发布为可竞速计时赛赛道并在各自 `track.gltf` 根 `extras.gf3044Collision` 嵌入补充碰撞；`village_I15`（城镇 交通高峰）因 `s≈1152` 处 `#301` 单面透明竖面横贯 `RoadObj002_rail` 高速轨/`BS2.0` 出口且尚缺原版机制依据，按 `assets_only` 交付视觉与音频资产。

## 比赛画面素材审查

GF3044 国服实机帧、车参、HUD 资源条目与 Web 接入范围见[国服计时赛 HUD](ui/gf3044-race-hud.md)。

| 画面元素 | 当前来源 |
| --- | --- |
| 氮气槽与集气条 | 从国服 RHO5 提取个人槽框、氮气图标、连续集气底板、填充和闪光。槽数及进度取车辆实值。 |
| 码表、圈数、计时及名次 | 国服位图按 BML 的字序、字距和小图矩形显示。经典 SR 与 V1 使用各自的数字表。44 张 HUD 位图可按归档清单复核。[HUD 位图归档清单](../public/assets/ui/gf3044/hud/manifest.json) |
| 后期扁平 HUD（可选） | GF3229 / P3415 / P3563 `stage_speedIndiGame` 的 20 张原图与 7 份控制 BML。练习房「HUD 风格」切到后期时整组加载，任一缺失整组回退早期。[后期 HUD 归档清单](../public/assets/ui/gf3044/hud-late/manifest.json) |
| 早期拟物 HUD（参考图口径，可选） | 用户参考帧的早期外观复现件：名次序号行、橙黑/黄数字条来自 `stage/common/aw_02@zz.png`；圆盘、LUCCI、LAPS/TIME/BEST 标签来自 `stage/bossGame/aw_01@zz.png`；km/h 单位来自 `stage/f1Game/aw_01@zz.png`；N₂O 槽与数字条来自 `stage/speedIndiGame/`；头像为原版车手模型正面实时渲染（f40/f41/f42 驾姿 clip），2D 后备为 `stage/gameFinalIndi/<id>2@zz.png`。练习房「早期」整组加载 `hud-early/`，任一缺失整组回退 GF3044 classic。精确款 0..300 圆表在五个已装版本中无同款，指针为 CSS 复现件；差异见[参考图早期 HUD 调查](research/gf3044-reference-early-race-hud.md)。[早期 HUD 归档清单](../public/assets/ui/gf3044/hud-early/manifest.json) |
| 随车仪表 | 国服 `gui_00000.rho5/gui/tachometer/` 的 27 张原始 PNG 用于八种命名仪表，含 `dual` 的四张底盘图。字格、排版和针轴来自 BML，`dual` 开合取自对应的 `.1s` 场景。[仪表归档清单](../public/assets/ui/gf3044/skins/manifest.json) |
| 小地图 | 从赛道 PNG 和 `ToMinimap` 数据绘制路线与国服车标。计数板随三个位置一起移动。可提供本地授权箭头图。 |
| 广告牌与缺失材质 | 保留 glTF 自带贴图。缺贴图的 `ad_*` 从本地授权素材目录加载。缺失的广告面和导出器生成的灰色占位面不绘制。 |
| 赛道粒子、车底阴影和轮胎拖痕 | 优先加载本地授权贴图，缺省由 Web 运行时生成。喷气、加速气浪、尾气贴图与加速模糊遮罩的来源见上表。 |
| 撞击与完赛反馈 | V1 码表切换撞击底图，复古 L3 短时高亮表盘。正向碰撞速度达到 10 m/s 时播放 `crash.ogg`，其余碰撞播放 `collide.ogg`。本地 `finish.ogg` 可覆盖随包的完赛音效。 |
| 暂停、声音、全屏和地图切换 | HUD 入口使用 SVG 图标。赛中计时用位图，DOM 提供可访问文本。练习赛暂停窗口、倒数和完赛计时沿用 GF3044 资源。[画面衔接与原生切片](ui/gf3044-race-transitions.md) |

### 本地素材入口

将有权使用的文件放入 `public/local-assets/`，在同目录的 `race-assets.json` 中列出已提供的相对路径。例如：

```json
["item-slot.png", "minimap-arrow.png", "kart-shadow.png", "skidmark.png", "finish.ogg", "tracks/village/ads/ad_start.png", "tracks/village/particle.png"]
```

箭头 PNG 以朝上为初始方向。阴影、拖痕和粒子 PNG 使用透明背景。广告文件名对应 glTF 材质名。未列出的广告面保持透明。其他未列出的文件使用随包素材。

## Font

`public/assets/fonts/SourceHanSansCN-Bold.otf` is Source Han Sans CN Bold, distributed by Adobe under the SIL Open Font License 1.1.

HUD 名称、地图计数和房卡纪录默认加载从原包重建的 12 px 位图字体，也可通过本地资产清单覆盖。原包条目、输出哈希和原机参考位置见 [12 px 小字发布契约](ui/gf3044-small-ui-font.md)。

## Rights

KartRider, its characters, karts, tracks, music, artwork, logos, and related marks remain the property of Nexon and their respective rights holders, including Tiancity in relevant markets. This project is unofficial and is not affiliated with or endorsed by either company.

No license is granted here to redistribute the converted game assets. Use them only with assets you are entitled to use and in compliance with the terms that apply to your copy of the game.

## GF3044 练习计时赛菜单

计时赛入口、房间、选图、库存和装备界面用可访问的 HTML 控件与响应式样式。窗框、计时图标、按钮四态、主题图标、难度灯和卡框从 GF3044 原包导出为 62 张 PNG；练习房操作按钮四态、预览背景、任务板、纪录和设置底板沿用 `stage_00000.rho5/stage/timeAttackReady` 的 31 张原图。赛道卡图、缩略图由赛道目录提供；物品候选用国服模型和动作绘制卡片，装备组合用同一套车辆与车手模型采样中性驾驶姿势。原包条目与逐图 SHA-256 见[菜单来源清单](../public/assets/ui/gf3044/menu/manifest.json)与[练习房资源清单](../public/assets/ui/gf3044/practice-room/manifest.json)，实机证据与交互路径见[菜单流程](ui/gf3044-room-flow.md)。
