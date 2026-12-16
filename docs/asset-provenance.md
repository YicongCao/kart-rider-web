# Asset Provenance

The browser build uses assets converted from a local KartRider 1.0 installation for a non-commercial technical prototype.

## 横屏触控按键

计时赛和双人邀请赛共用 [HUD](../src/ui/hud.ts) 中的内联 SVG 和[触控样式](../src/ui/race-hud.css)。左右扇形键、圆形漂移键和复位键的位置参考用户提供的横屏示意图。箭头、滑移车辆和按键轮廓均为 Web 端自绘，未从截图或客户端提取贴图。版本 `v0.1.0` 的截图仍记录当时的方形按键。

## 多人 V2 选图与选车

`scripts/multiplayer-pack.ts` 使用已有 `public/assets/tracks.json`、各图路线和碰撞导出、GF3044 机关范围、`practiceLapRule` 与 `getSelectableKarts`。联机构建输出 `online-catalog.json`、按 SHA-256 命名的 TRK2 场景和 `mp-v2/karts.bin`。每图摘要和试车记录见 [场景校验表](../scripts/multiplayer-verified.json)，构建清单 `duel.json` 记录目录、配置和内核摘要。

2026-12-16 的 20 张联机场景共 4,229,040 B。KartSim 从 TRK2 的 64 B 记录读取顶点、原始法线、碰撞类别和机关参数，使用计时赛的 `createKartSimSurface` 建立路面。七张含 [附加道路](../src/game/kartsim-road-ranges.json) 的图均在放行目录外。仅有附加道路时，打包器在复位表后追加 `KSR1` 和 UTF-8 JSON，保存顶点、法线与原始属性。整图摘要包含该段，仍须通过场景校验表。

`mp-v2/karts.bin` 按放行顺序先写入 1,424 条 112 B 记录，共 159,488 B，单车摘要覆盖该车记录。随后写入 65,958 B 的 gzip JSON，逐车保存 `public/assets/karts/index.json` 的 `id`、`engineGrade` 和对应 `kart_meta.json` 的 `parameters`。Node 26.13.1 构建的整表共 225,446 B，SHA-256 为 `60edbee2b8da20ce3902b85afa1de556478c2f2f47f96ff6793c748e434f38d8`。目录的 `karts` 保存整表摘要并参与 `buildId` 计算。对照用例见 [mp-kartsim-pack.spec.ts](../tests/mp-kartsim-pack.spec.ts)。

以下两辆缺少 KartSpec 参数的可选车在 KartSim 中沿用计时赛的空 `parameters` 对象。旧内核的 112 B 记录依据 [handling.md](handling.md) 使用 `resolveKartTuning("cn-s7", id, meta)` 返回的 `fallback-default-tuning`。旧内核动力采用 P3563 S7 基线 `DEFAULT_TUNING`，车车碰撞半宽及半长采用 [GF3044 原模型支撑范围](../src/game/gf3044-support-geometry.ts) 中各自 ID 的数据。模型沿用本车 `kart_meta.json` 标记的原导出，构建经 `build-time-trial.mjs --online` 打包。

| ID | 原包及目录 | 半宽 / 半长 (m) | kart.glb.gz 字节 | 压缩模型 SHA-256 |
| --- | --- | --- | ---: | --- |
| rudolf8 | DataPack2_00014.rho5 · kart_/rudolf8 | 0.595140 / 1.109023 | 47,237 | `4ade297954b2f7e66dee857fb95f1bb95ba7176727b19ac50d827a1a55819110` |
| wolverine | DataPack2_00017.rho5 · kart_/wolverine | 0.980000 / 0.564000 | 1,707 | `c6062f1d3b60a5f924342fca20b5901b46b38f175d4d765f845d473b3af74348` |

Chromium 159 经 `loadModel` 实测两辆分别有 7 个网格、3,795 个顶点和 6 个网格、21 个顶点。后者源文件 `kart.bin` 仅 756 B，外观完整性仍需对原客户端检查。全目录模型解码结果、配置来源与逐图发车记录见外层 `work/playtests/multiplayer-v2-20261215/catalog-expansion/vehicles.tsv`。

## 多人房间聊天

[聊天按钮](../src/online/chat-ui.ts) 使用本项目美工自绘的气泡、闪电和发送图标。三枚内联 SVG 取自外层 `work/playtests/experience-wave-20261215/design/icons.svg` 的 `chat`、`quick` 和 `send`，统一使用 24×24 视框和 19×19 CSS 像素。交接文件 4,134 B，SHA-256 为 `24b2c205801401cd644f63261482718aa28724ee261181639b92167f43c48fc3`。

## 双人邀请赛

`online` 构建复用 v0.1.0 的美术、音频、赛道和车辆导出物。未重新提取客户端原包。房间及结算布局为本项目新增。以下文件只用于联机构建，由 [build-online.mjs](../scripts/build-online.mjs) 写入 `dist-online/site/`，客户端和服务端分别对照 `duel.json` 校验。

| 文件 | 来源 | SHA-256 |
| --- | --- | --- |
| `duel.wasm` | `experiments/gf3044-race-core/gf3044-race-core.wasm` 原样复制，含本圈起始步号 | `0c27fb75411a6512bf6b59d2468caf4ffcf58bd6c2a88be19119c91515e8d77e` |
| `duel.wasm`（历史版本 `6aff9751`） | 首次双人邀请赛构建，恢复数据版本 1 | `d6c89e231e785795d15171ce9256e11213c32181c252f0628dacdc31610359c9` |
| `duel.bin` | [场景构建器](../scripts/duel-scene.ts)生成的 111,876 字节数据 | `59e4a284d2dde6d0ec7c222a3a47a748c0ac58a61da028d819744c8b2e41cf98` |

场景输入为 `public/assets/tracks/village_I04/` 的 `route.json`、`track.gltf`、`track.bin` 和 `public/assets/karts/cotton6/kart_meta.json`。通过共用碰撞解析、`resolveKartTuning` 和 RaceCore ABI 导出 1,225 个面、694 个路点、`cn-s7` 车参和三圈配置。两处并排发车点和逐路点复位姿态为联机规则派生，构建时检验地面支撑与墙体间隔。

## v0.1.0 静态计时赛

输入为 `cd0dc73ba6176acba4d13d546ebc6ec8f7aa213f` 已入库的 `public/assets/` 与 `public/icon.svg`。本版沿用下方的原包和导出记录。未重新提取客户端资源，未携带本地覆盖文件。`npm run build:time-trial` 仅打包可比赛的 186 张图，按 SHA-256 合并字节相同的背景音乐，保留 28 份。2,222 个单缓冲 glTF 和对应 BIN 无损装入 gzip 压缩的 GLB，纹理仍由外部文件提供。`cotton1` 和 `dao` 的旧回退模型沿用原路径。

`node scripts/verify-time-trial.mjs` 解压各个模型，比对源 JSON（移除已经内嵌的缓冲区 URI）与原始二进制，核对纹理、路线、音乐及车辆与车手目录。传入 `https://yicongcao.github.io/kart/` 可另验线上入口。

部署提交为 [`YicongCao/kart@f384d651`](https://github.com/YicongCao/kart/commit/f384d651b656371ef1f5463650d8e5c0542b5507)。在部署仓库中执行以下命令可导出含 `.nojekyll` 的站点。`git archive` 为 7 个含韩文的文件名写入 UTF-8 标记，避免部分解压工具误读仪表和沙漠贴图的名称。

```bash
git archive --format=zip -6 --output=kart-rider-web-v0.1.0-time-trial.zip f384d651b656371ef1f5463650d8e5c0542b5507
```

[发布 ZIP](https://github.com/YicongCao/kart-rider-web/releases/tag/v0.1.0) 为 544,696,410 字节，SHA-256 为 `7516e7c26b19f31f0f38bb6e61bafd853171ddbf705345ad9643952e9ed76740`。解压后共 14,490 个文件，601,115,280 字节。浏览器按需下载。

README 的 [8 张截图](screenshots/v0.1.0/) 来自本版静态站点的浏览器画面。桌面为 1440×900，手机为 667×375 触控视口、DPR 2。原始场景记录位于外层 `work/playtests/release-v0.1.0/`。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `highway.jpg` | 341857 | `0e5801951f2a0047a558560fc25c71c68bbddff9ccec772807d414ae84964b4a` |
| `room.jpg` | 280472 | `ea183e48d42d60f008e94ffa9905bef765de5a12a49962b75bc19e3865bcb32e` |
| `tracks.jpg` | 339615 | `47a0695be044098e9914f811fed63529113c2dec5b1e7750245268cc0aa239cb` |
| `inventory.jpg` | 245196 | `5bc240bfffddc7a540db1ee34a4ef9586ce121440714afffbce004f8f0487cca` |
| `shanghai.jpg` | 258364 | `e4ad07abc5c58b2c5fc365af36113d5dcaec6c7dd508aa0526f8ca697eb04086` |
| `final-lap.jpg` | 336298 | `9705194036bfe1a684f59b8c300171f1446f040e38c2fea354a098465d1fb362` |
| `result.jpg` | 226722 | `c89390edc963512f2df5f457f8819282f4c9b3acd88bd61a0b7483c4f192b926` |
| `touch.jpg` | 267145 | `6b211d77d213ce3f23c0a2eabac55fa6ccf5edd32302f3b24dae09305462b61e` |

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
| `public/assets/ui/countdown/` | GF3044 `stage_00000.rho5/stage/speedIndiGame/s_03@cn.png` | Four 169×77 RGBA frames from the Chinese start-signal atlas |
| `public/assets/ui/race/callouts/slices/` | GF3044 `stage/speedIndiGame/2d_1S_통합@cn.png` | Last lap, finish and new record, cut at the UV rectangles in the race and time-trial BMLs. [Source hashes and rectangles](playtests/l3-cotton-sr/implementation.md) |
| `public/assets/ui/race/` | `gui_tachometer/v1_exceed/` | Original speedometer plates, digits and indicators |
| `public/assets/ui/gf3044/hud/wrongway.png` | GF3044 `stage_00000.rho5`（归档 359,244,800 B，SHA-256 `ab7b2e3a709fc0cc3d35d6c8ff21d0fa44a58be5ef27bdf77ce97644b3da6b14`）条目 `stage/common/action/restricted area.png`（4,512 B，SHA-256 `115e81ea9e085f9dfcd5bbb9e641a711959dd4d1099a85c92ceff1da766c00eb`） | 原始 128×128 RGBA PNG。同包 `stage/common/action/wrongway.1s`（1,525 B，SHA-256 `8b748f09ff4158e3299cb9e09f6823d9e94d421f95d04003207d8c2f053e0c34`）给出 1 秒透明脉冲，`stage/speedIndiGame/action.bml` 将 `wrongway` 列为 layer 2。 |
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
| `public/assets/effects/skidmark-tireline.png` | GF3044 `theme_00000.rho5` entry `theme/korea/texture/kor_tireline.png` (payload SHA-256 `fa5043253f34eb5d7322ae2a5d2fb00c586363984bb595384eb9770327cce1cc`) | 256×64 RGBA tread decal with black RGB and a tread mask in alpha. U follows travel, and V spans tread width. The shader alpha-blends the decal with the underlying road. The previous `skidmark-tire.png` is the opaque `theme/common/texture/tire.dds` atlas. |
| `public/assets/audio/booster.ogg`, `boosterDrift.ogg` | P3563 `sound_fx_kart.rho/engine_common/` | Cotton C1 uses the common bank for boost sounds. The archive supplies identical audio for `boosterStart.ogg` and `booster.ogg`, and a separate cue for drift boosts |
| `public/assets/audio/cotton6/{motor,booster}.ogg` | GF3044 `sound_00000.rho5/sound/fx/kart/engine_cotton6/` | 原始 Ogg 字节。按车辆 `EngineSound` 选用引擎循环和个人氮气声，小喷与起步仍取通用声库。 |
| `public/assets/audio/{final-lap,race-finish}.flac` | GF3044 `sound_00000.rho5/sound/fx/etc/{final_lab,race_over}.flac` | 原始 FLAC 字节，分别在进入最后一圈和冲线时各触发一次。`final_lab` 为包内拼写。 |
| `public/assets/audio/countdown.flac` | GF3044 `sound_fx_etc.rho`（GF3044 CN 客户端 Data，归档 SHA-256 `ff6a3275f516a6967ec0acfc8463b88befbb8b5405dd692691af213b4df34c61`）条目 `count_n.flac` | 3/2/1 倒计时原版 FLAC 字节（SHA-256 `b8c3c470687c6b857fd1499ff910a9ad4447e17d5e1bee148d956721c830b6dc`），每个数秒节拍播放一次。 |
| `public/assets/audio/count-go.flac` | GF3044 `sound_fx_etc.rho` 条目 `count_go.flac` | GO/起步瞬间原版 FLAC 字节（SHA-256 `572d2dc8e2f0f44417837dc90c50e75f2b54b2dd2bb32e4f605c8639eece6dc8`），在最后一个数秒节拍之后播放一次。 |
| `public/assets/audio/wrongway.flac` | GF3044 `sound_fx_etc.rho`（归档 7,023,872 B，SHA-256 `ff6a3275f516a6967ec0acfc8463b88befbb8b5405dd692691af213b4df34c61`）条目 `wrongway.flac` | 原始 FLAC 字节，22.05 kHz mono，0.97 s，22,620 B，SHA-256 `e39e63944e0519ff61753f7b5a854fa078a93080fe6fa3cc8b193016a8b213d8`；进入逆行时播放一次。 |
| `public/assets/audio/reset.flac` | GF3044 `sound_fx_etc.rho`（7,023,872 B）条目 `reset.flac` | 原始 FLAC 字节，22.05 kHz mono，2.0 s，56,513 B，SHA-256 `33aa19281735a4ca300074640f98d86bfef4b3cd271a64d7bfacb81e42306127`；手动重置和自动复位各播放一次。 |
| `public/assets/audio/click.ogg` | GF3044 `sound_fx_interface.rho` 条目 `click.flac`（SHA-256 `9a0f0e260a992db96c65f598d6d666d8191488b249c54b66426c5dbc7122a9a1`）的 Ogg 转码 | 菜单点击音（含按下开始比赛时的菜单反馈音）。旧 `start.ogg`（`startButton.flac` 转码）与 `countdown.ogg`（`waitingroom_countdown.ogg` 转码）已移除。 |
| `public/assets/audio/` | KartRider 1.0 sound archive | Ogg Vorbis |

## GF3044 赛道

2026-12-15 通行性复查。19 张赛道由 `scripts/gf3044/reviewed_road_sections.py` 固定 GF3044 `track_<id>/track.1s` 的 SHA-256、原始节点、纹理、有效 `<road/>` 属性和节点内三角序号。导出器核对静态路径、非移动对象、实色材质和朝上法向，再按发布网格索引合并 542 个三角面到 `roadRanges`。每图源字节数、导出字节数、摘要和面数见 [manifest](track-export/manifest.json) 的 `reviewedRoads`。原有 `rail=highSpeed`、脚下声音和扬尘属性用于核验出处，机关效果仍待独立取证。整场结果见[巡检记录](playtests/course-finish-audit.md)。

GF3044 的 307 个赛道包中，221 个能在 `track_common.rho/trackLocale@cn.bml` 匹配到中文名称。原四图沿用既有资产和公共 ID；其余 217 图使用客户端 ID。`track@zz.bml` 指定 `village_R07` 实际读取 `track_village_A07.rho` 的场景，标题、卡图和成绩 ID 仍为 R07。另 86 个无名变体只列在 [manifest.json](track-export/manifest.json) 的 `excludedUnnamed`，不另设入口。

| Web 文件 | 原始数据及处理 |
| --- | --- |
| `tracks/<id>/{track,sky}.{gltf,bin}` | 对象图 `track.1s`、`skydome.1s` 严格解析至文件末尾，按源材质合批。活动景物保留内嵌子树并烘焙静态姿态，不模拟事件动画。不可渲染的非有限顶点或变换按网格名记录；退化法线变换使用伪逆。 |
| `tracks/textures/<SHA256>.png` | 优先本图、`texTheme`、本主题与公共纹理；共用的外部图像按内容寻址。无对应文件的广告及其他原材质名记录在清单 `render.*.missingTextures`，不生成无效 URI。 |
| `mesh.extras.roadRanges` | 原场景 `Road*` 节点的三角形索引区间。`castle_I01`、`nemo_I01`、`wkc_R05` 将路面和护栏拆在匿名 Object/Plane/Box 节点，按三张图各自的原材质匹配，由 `scene.py` 给出规则；不更改旧四图碰撞表。 |
| `card.png`、`thumb.png`、`minimap.png` | 赛道包的 `xt_trackCard.png`、`xt_trackThumb.png`、`xt_minimap.png`；有 `single/xt_minimap.png` 时使用单人版本。车标采用每图 `ToMinimap` 投影。 |
| `music.ogg` | 原 `sound_bgm_<theme>.rho` 中的主题音轨，实际文件名列在 `musicSource`，不声称每张图都有独立曲目。 |
| `meta.json`、`route.json` | 中文名取自 GF3044 本地化表。圈赛优先按 `track.course` 的路段、分支和方向连接 `ToRoad` 帧，变换至 `(x,z,-y)` 世界坐标，并将起跑位投影到主路。冻结索引只放行已验证的 ToRoad 闭环及有静态路面佐证的弯接。`ai_path.py` 可独立解码 KAP 驾驶实录供复核，不把多圈实录或旁侧车道自动接回主线；逐图保留 `route` 判定记录。赛道外观优先复用原四主题预设，其他主题使用原图雾色（缺失时用蓝灰色）；半宽取检查门横向半宽的中位数并限制在 9–28，缺少有效帧时用 16。这是 Web 驾驶宽度估计，不是逐米测绘的护栏距离。 |

KartSim 单人赛道使用 [kartsim-road-ranges.json](../src/game/kartsim-road-ranges.json) 读取七图的 71 个静态道路节点，引用已发布的 1,522 个三角形。索引表 8,315 字节，SHA-256 为 `8c89d27e40a3ce285e4ae4829db921c7b220ebb4b003fa4968cb5faa087f5f29`。[GF3044 RHO 归档、条目哈希与重建步骤](playtests/kartsim-start-surfaces.md)

第二批跨主题路面修复（`jurassic_I01`、`forest_I07`、`fairy_I04`、`village_I06`）只在 `track.gltf` 的 `mesh.extras.roadRanges` 追加原场景 `<road/>` 同高三角面，未改几何、`track.bin` 或 `route.json`。规则、增量和真实 F5 对照见 [gf3044-ground-coverage-batch2.md](gf3044-ground-coverage-batch2.md) 与 `experiments/gf3044-ground-batch/`。

龙之遗迹（`china_C01`）从 GF3044 原场景的 12 个水泥路面节点恢复了 54 个三角的拾取范围，覆盖弯道、坡脚和高架进出口。[源条目、上下层坐标与重建步骤](gf3044-china-c01-road.md)
`nemo_I03` 和 `moonhill_I02` 的起跑带从 GF3044 `track_00001.rho5` 的原场景空 `<road/>` 声明恢复。两图各追加六个同高上表面，索引范围登记在清单的 `startRoad`。原包条目、网格映射、支撑探针和实驾边界见 [起跑带证据](gf3044-start-surfaces.md)。
Batch05 从 GF3044 `track_00001.rho5` 的两份 `track.1s` 恢复了 `china_C01` 的水泥弯道和高架，以及 `beach_I03` 的木桥、坡道接缝和落地区。节点、上下层、原包哈希与重建步骤见 [Batch05 源道路](gf3044-batch05-source-roads.md)。

清单刻意区分 `assets: exported` 与可进入计时赛的 `status: exported`。仅资产地图不造闭环，`meta.json` 不声明不存在的路线。`separate_finish` 表示原配置有独立终点（也可能仅最后一圈使用）；`unsupported_course_gap` 表示有指定路段，但无法验证所有接缝；`invalid_course` 记录缺少的路段或重名检查门。竞技场和 Boss 不按圈赛处理。

`src/game/collision-mesh-ranges.json` 大小为 **169,491 B**，SHA-256 为 `0292844cdd0fd6c43c64bca1ecc671d8339e92be99514f17d3056a5b912fdbf7`。180 张比赛地图中，18 张有补充地面或墙，125 张仅排除复位面，37 张无补充索引。侏罗纪决斗场使用 8 个带 `<road/>` 的原桥坡三角面和 26 个上层连接片三角面。坡面的重复纹理按原 alpha 裁剪，保留 94 个多边形。运河使用既有网格的 32 个桥面三角形，企鹅岛使用两处可见冰壁的 6 个侧面。月光之城 #656 和 WKC #1850 分别保留 744 和 124 个按 alpha 裁剪的多边形。原版树体代理形状、其他主题的障碍行为和 14 个待确认候选仍待验证。[逐点坐标与生成规则](track-export/collision-format.md)

棉花糖 SR 的个人氮气从车模的五个变形挂点采样光焰；小喷沿用两个普通排气口。末圈、完赛和破纪录提示使用 GF3044 中文图集，读屏提示随比赛事件更新。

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
| 码表、圈数、计时及名次 | 国服位图按 BML 的字序、字距和小图矩形显示。经典 SR 与 V1 使用各自的数字表。[46 张 HUD 位图的归档清单](../public/assets/ui/gf3044/hud/manifest.json)含 `stage/speedIndiGame/action2d@cn.bml` 中 `2lap@zz` 对应的中文第二圈。`2d_1S_통합@cn.png` 取 `[143,273,338,341)`，输出 195×68。两张换圈图原像素 alpha 最大值为 128，页面将其放大两倍，归档裁片保留原值。 |
| 早期 HUD | [15 张图及输出 SHA-256](../public/assets/ui/gf3044/hud-early/manifest.json)包括项目历史 `e53799be` 的八个裁片、`finallap@zz` 和 `finish@zz` 投影。新增 GF3044 `stage_00000.rho5` 内 `stage/common/action/start@zz.1s` 的四个网格与 `3D_start123.dds`、`2lap@zz.1s` 的首个网格与 `3D_lap.dds`，按 `meshExports` 投影。`start.png`、`kmh_label.png`、`n2o_label.png` 留档供对照。运行时使用 `grid/start.png` 及重建字标。 |
| 早期指针表和车手 | 根据项目提供的 BV1aXfJBREz6 参考帧制作 `src/ui/early-speedometer.ts`、`early-speed.svg`、`early-kmh.svg`、`early-nitro.svg`、小地图三角、气槽与框线，均为 Web 重建。五版调查未找到相同的分层指针表。气槽的道具牌复用 `hud/item6.png` 并做灰度处理。头像在发车前由已加载车手模型正面绘制，未另行添加肖像。 |
| 后期 HUD | 使用原「早期」选项的 GF3044 经典资源、车型仪表及中文比赛切片。原 GF3229 / P3415 / P3563 扁平族的 [20 张图及 7 份 BML](../public/assets/ui/gf3044/hud-late/manifest.json)保留作研究资料，比赛不再加载。 |
| 随车仪表 | 国服 `gui_00000.rho5/gui/tachometer/` 的 27 张原始 PNG 用于八种命名仪表，含 `dual` 的四张底盘图。字格、排版和针轴来自 BML，`dual` 开合取自对应的 `.1s` 场景。[仪表归档清单](../public/assets/ui/gf3044/skins/manifest.json) |
| 小地图 | 从赛道 PNG 和 `ToMinimap` 数据绘制路线与国服车标。计数板随三个位置一起移动。可提供本地授权箭头图。 |
| 广告牌与缺失材质 | 保留 glTF 自带贴图。缺贴图的 `ad_*` 从本地授权素材目录加载。缺失的广告面和导出器生成的灰色占位面不绘制。 |
| 赛道透明面 | 城镇高速公路 mesh 52 使用 32×32 的 `transparency` 贴图，像素为 RGBA `(239, 162, 16, 0)`。glTF 省略了透明模式。比赛渲染器对这类材质按贴图 alpha 裁剪，全透明像素跳过颜色和深度写入。碰撞仍读取原场景索引。[城镇高速贴图](../public/assets/tracks/village/track_textures/transparency.png) |
| 赛道粒子、车底阴影和轮胎拖痕 | 赛道粒子和车底阴影接受本地授权贴图。正常比赛的轮胎拖痕由 `SkidMarks` 读取上表的遮罩。喷气、加速气浪、尾气贴图与加速模糊遮罩的来源见上表。 |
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

HUD 名称、地图计数、房卡纪录和练习房设置默认加载从原包重建的 12 px 位图字体，也可通过本地资产清单覆盖。物理内核选择器和返回入口按钮使用同一份 `nsimsun_9` 点阵，常规和粗体子集均已补齐「核」「入」「口」。原包条目、输出哈希和原机参考位置见 [12 px 小字发布契约](ui/gf3044-small-ui-font.md)。

## Rights

KartRider, its characters, karts, tracks, music, artwork, logos, and related marks remain the property of Nexon and their respective rights holders, including Tiancity in relevant markets. This project is unofficial and is not affiliated with or endorsed by either company.

No license is granted here to redistribute the converted game assets. Use them only with assets you are entitled to use and in compliance with the terms that apply to your copy of the game.

## GF3044 练习计时赛菜单

计时赛入口、房间、选图、库存和装备界面用可访问的 HTML 控件与响应式样式。窗框、计时图标、按钮四态、主题图标、难度灯和卡框从 GF3044 原包导出为 62 张 PNG；练习房预览背景、任务板、纪录和设置底板沿用 `stage_00000.rho5/stage/timeAttackReady` 的 31 张原图。赛道卡图、缩略图由赛道目录提供；物品候选用国服模型和动作绘制卡片，装备组合用同一套车辆与车手模型采样中性驾驶姿势。原包条目与逐图 SHA-256 见[菜单来源清单](../public/assets/ui/gf3044/menu/manifest.json)与[练习房资源清单](../public/assets/ui/gf3044/practice-room/manifest.json)，实机证据与交互路径见[菜单流程](ui/gf3044-room-flow.md)。

2026-12-15 选模式和房间操作沿用庭院背景、国服窗框与库存卡片。入口、旗格按钮和操作图标是 Web 自绘。美工交接文件为外层 `work/playtests/experience-wave-20261215/design/{HANDOFF.md,icons.svg,design.css}`。项目内 [mode-icons.svg](../src/ui/mode-icons.svg) 收录本次使用的符号，按 24×24 操作图标和独立视图框入口图形渲染，已加命名空间并扩展双旗视图框。文件 3900 字节，SHA-256 为 `c59e4d0eb6d7c0732ee587697b33643d460121da00ae39205aca42786d8a6b09`。
