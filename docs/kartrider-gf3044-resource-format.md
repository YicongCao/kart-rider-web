# GF3044 资源包与二进制架构调研

本文整理跑跑卡丁车 GF3044 单机版客户端中与 Web 移植相关的资源容器、场景图、
赛道玩法数据和碰撞语义。内容来自本仓库已有的导出器、解析器、路线审计和浏览器
实测，不声称覆盖客户端全部模块。

| 项目 | 值 |
| --- | --- |
| 客户端 | `KartRider_GF_3044` 经典画面版 |
| 本地数据镜像 | `work/client/Data` |
| 解包缓存 | `work/gf-tracks-cache` |
| 主要证据版本 | `5dd0847b7ee9ff9ba2ec41687db9cca0bb212c31` |
| 碰撞调研分支 | `feat/gf3044-collision-export`，提交 `87f4a55f91a85e6f365e9a1845e83e10449028b8` |
| 碰撞审计分支 | `test/gf3044-collision-audit`，提交 `492ef171e6ab7530eea390559b089014a7337900` |

## 结论摘要

GF3044 的资源可以概括为四层：

1. **RHO 归档层**：带目录树、分块压缩/加密/校验的资源包。
2. **BML 元数据层**：二进制 XML，保存赛道目录、名称、模式、圈数、主题和别名。
3. **`.1s` 场景图层**：带 class stamp 的对象图，保存场景、网格、材质、控制器和
   赛道玩法对象。
4. **运行时数据层**：贴图、音乐、卡图、小地图、缩略图和 `aiPath/*.kap` 驾驶轨迹。

最重要的架构判断是：**原版没有一个独立的、统一的碰撞资源包或 `ToCollision`
类**。路面/障碍语义部分藏在渲染纹理属性的 `<road/>`/`surface` 树上，部分藏在
活动物体的 `object type="obstacle"`/`event` 等声明里，剩余普通装饰物没有显式
通行性标记。因此视觉资源可以较稳定地自动转换，碰撞必须采用“作者标记导出 +
实测确认的少量例外”，不能按节点名或包围盒一刀切。

## 1. 安装目录与包命名

本地 `Data` 目录中与赛道有关的包大致分为：

| 包模式 | 作用 |
| --- | --- |
| `track_<id>.rho` | 单张赛道的 `track.1s`、`skydome.1s`、卡图、缩略图、小地图 |
| `track_common.rho` | 赛道目录、中文名、模式、过滤、挑战、护栏等公共配置 |
| `theme_<theme>.rho` | 主题共享纹理 |
| `sound_bgm_<theme>.rho` | 主题背景音乐 |
| `character_*.rho` / `kart_*.rho` | 车手、赛车及其纹理、动画数据 |
| `DataPack*_*.rho` | 客户端其他角色、赛车、道具和 UI 资源 |

实测统计：

- 309 个赛道相关 RHO；
- 307 个赛道包，306 个含主 `track.1s`；
- 306 个 `skydome.1s`，106 个地区/反向/活动变体；
- 4,734 个归档条目，其中 719 个 `.1s`、2,219 个 `.kap`、1,537 个 `.png`、
  218 个 `.dds`、39 个 `.bml`、2 个 `.tga`；
- `track_common.rho` 约 29,326,336 字节；
- `aiPath/*.kap` 共 2,219 个，约 28,656,242 字节。

`village_R07` 是一个重要例外：逻辑 ID 是 R07，但 `track@zz.bml` 的 `folder`
字段指定读取 `track_village_A07.rho`。因此“赛道 ID”“目录名”“成绩 ID”和
“场景源包”不能假定永远相同。完整统计和逐图状态见
[`docs/track-export/manifest.json`](track-export/manifest.json)。

## 2. RHO 容器

实现位于 [`scripts/gf3044/rho_extract.py`](../scripts/gf3044/rho_extract.py)。

### 2.1 文件头与 archive info

- `0x00` 起是 UTF-16 的 `Rh layer spec 1.1`；目标客户端未使用 1.0，见
  [`rho_extract.py:105`](../scripts/gf3044/rho_extract.py#L105)。
- 包密钥由包名（不含扩展名）计算：
  `adler32(utf16(stem)) - 0xA6EE7565`。
- `0x80..0x100` 是加密的 archive info。解密后包含：
  - `[4:0x80]` 的 Adler32 校验；
  - 块数；
  - 白化密钥（与包密钥异或）；
  - 结束魔数 `0xFC1F9778`。

见 [`rho_extract.py:120`](../scripts/gf3044/rho_extract.py#L120)。

### 2.2 块表

archive info 之后是 `0x20` 字节一块的块表，每块用 `(whitening + i)` 解密。
字段顺序为：

```text
u32 index
u32 offset_pages
i32 stored_size
i32 logical_size
u32 property
u32 checksum
```

实际偏移是 `offset_pages << 8`，即按 256 字节页对齐。`property` 是位标志：

- `1`：校验 Adler32；
- `2`：zlib 解压；
- `4`：流式异或解密；
- `8`：目标客户端未支持的特殊块。

见 [`rho_extract.py:133`](../scripts/gf3044/rho_extract.py#L133) 和
[`rho_extract.py:145`](../scripts/gf3044/rho_extract.py#L145)。部分包会用连续
原始块拼成一个逻辑文件，因此读取器需要按 `logical_size` 继续串接。

### 2.3 目录树

目录不是扁平表，而是从根块 `0xFFFFFFFF` 开始的递归文件夹块：

```text
i32 subfolder_count
  UTF-16 C-string name
  u32 child_block_index
i32 file_count
  UTF-16 C-string name
  u32 extension_as_fourcc
  i32 property
  u32 data_block_index
  i32 size
```

文件密钥为：

```text
adler32(utf16(name)) + extension_number + archive_key - 0x756DE654
```

见 [`rho_extract.py:179`](../scripts/gf3044/rho_extract.py#L179) 和
[`rho_extract.py:182`](../scripts/gf3044/rho_extract.py#L182)。这也是为什么
同一文件在不同 RHO 中的密钥不同，不能把 RHO 当普通 zip 直接按偏移读取。

## 3. BML 元数据

BML 是二进制 XML。解析器见
[`scripts/gf3044/sources.py:45`](../scripts/gf3044/sources.py#L45)。

```text
string  = u32 character_count + UTF-16LE bytes
node    = tag:string
          text:string
          u32 attribute_count
          { name:string, value:string } * attribute_count
          u32 child_count
          node * child_count
```

`track_common.rho` 中最关键的三个表：

- `trackLocale@cn.bml`：逻辑 ID → 中文名；
- `track@zz.bml`：逻辑 ID → `folder`、`gameType`、`laps`、难度、`texTheme`、
  `blocked` 等；
- 各赛道内的 `track.bml`：天气、奖励、挑战等局部配置。

此外还有 `challenge.bml`、`randomTrack@*.bml`、`timeAttackFilter@zz.bml`、
`rail.bml` 等。它们只提供配置，不含几何。

目录构建在 [`sources.py:81`](../scripts/gf3044/sources.py#L81)：
先解包 `track_common`，读取中文名和 `track@zz`，再扫描 `track_*.rho` 文件名。
307 个赛道包中 221 个有中文名，86 个无名变体只记录为
`excludedUnnamed`；排除原四图后，217 张有中文名的地图被导出。

## 4. `.1s` 场景图

解析器位于 [`scripts/gf3044/kt_s1_parse.py`](../scripts/gf3044/kt_s1_parse.py)。
`.1s` 是**对象图序列化**，不是单一 mesh 格式。

### 4.1 Object47 与 Typed27

- `Object47`：
  - `0x47AA`：新对象，后接 `u32 class_stamp + u16 object_id`；
  - `0x47BB`：引用，后接 `u16 object_id`。
- `Typed27`：
  - `0x27AA`：新类型对象，后接 `u16 type_id + 数据`；
  - `0x27BB`：引用，后接 `u16 type_id`。

见 [`kt_s1_parse.py:11`](../scripts/gf3044/kt_s1_parse.py#L11) 和
[`kt_s1_parse.py:226`](../scripts/gf3044/kt_s1_parse.py#L226)。类名不存 ASCII，
而是由 class stamp 查表；未知 stamp 直接报错，避免静默误读。

### 4.2 TrackContainer

赛道文件根对象是 `TrackContainer`：

```text
name:string
scene:Object47
u32 trackObject_count
trackObject:Object47 * count
```

见 [`kt_s1_parse.py:437`](../scripts/gf3044/kt_s1_parse.py#L437)。主场景和玩法对象
是两个入口：场景负责视觉，`trackObjects` 负责赛道逻辑。

### 4.3 节点通用字段

Relement、TriList、TriStrip 等节点共享：

```text
name
children[]
transform: 3x3 basis + vec3 position + vec3 scale
bounds0
u8 serializedBoundsOverride
u32 cullingTraversalMode
bounds1
float32 rawScalar
u8 nodeEnabled
11 optional slots
optional additionalProperty (Typed27 BML tree)
```

见 [`kt_s1_parse.py:130`](../scripts/gf3044/kt_s1_parse.py#L130) 和赛道版
[`kt_s1_parse.py:419`](../scripts/gf3044/kt_s1_parse.py#L419)。11 个 slot 是渲染
状态管线，承载纹理、背面剔除、Alpha、ZBuf、材质、Toon、Wire、Fog 和控制器。

### 4.4 几何

- `ReTriList` / `ReTriStrip`：`u16` 顶点数，可选 positions/normals/colors，
  UV 集，可选属性对象，`u16` 索引。TriStrip 在导出时按奇偶三角形翻转绕序并
  剔除退化三角形，见 [`kt_s1_parse.py:165`](../scripts/gf3044/kt_s1_parse.py#L165)。
- `ReToonRigid`：positions/normals/texcoords/faces，faces 带 position/texcoord
  索引、winding 和邻接信息，见
  [`kt_s1_parse.py:153`](../scripts/gf3044/kt_s1_parse.py#L153)。
- `ReToonSkinned`：顶点带 bone0/bone1/权重，另有 wedge、triangle 和 bind
  矩阵，见 [`kt_s1_parse.py:180`](../scripts/gf3044/kt_s1_parse.py#L180)。

导出器在 [`scripts/gf3044/scene.py:84`](../scripts/gf3044/scene.py#L84) 中按
材质状态合批，处理负行列式变换的绕序，并把 `Road*` 三角形区间写入
`mesh.extras.roadRanges`，见 [`scene.py:151`](../scripts/gf3044/scene.py#L151)
和 [`scene.py:167`](../scripts/gf3044/scene.py#L167)。

### 4.5 纹理与属性树

`TexProperty` 保存纹理名、地址模式、过滤、UV 控制器、Alpha 控制器和
`property` 属性树，见
[`kt_s1_parse.py:469`](../scripts/gf3044/kt_s1_parse.py#L469)。`property` 是
二进制 XML，因此可以出现：

```xml
<road surface="DF0.3"/>
<road surface="리셋"/>
<road/>
```

这正是碰撞/路面语义的主要来源。

### 4.6 控制器

解析器识别 Float、PRS、Vis、Path、Int、Color、Morph 等控制器。它们都带一个
`Tontroller` 基头（周期、频率、phase、start/stop 等），关键帧按类别使用固定
或复合布局。`MorphController` 的目标由 positions、通道标记和 float 关键帧组成。

Web 版目前只烘焙静态姿态，不模拟原版动画/事件时序；这也是活动障碍碰撞需要
单独核对的原因。

### 4.7 trackObjects

`TRACK_STAMPS` 和 `TRACK_PARSERS` 见
[`kt_s1_parse.py:393`](../scripts/gf3044/kt_s1_parse.py#L393) 和
[`kt_s1_parse.py:600`](../scripts/gf3044/kt_s1_parse.py#L600)。重要的是：

| 对象 | 作用 |
| --- | --- |
| `TrackObject("track")` | 属性树中的 `course`、`fog`、分支和备选路段 |
| `ToRoad` | 作者声明的路段、检查门、surface、位置/前向/上向帧 |
| `ToDummy("start")` | 起跑/出生点 |
| `ToMinimap` | 小地图投影 |
| `ToBlackPlane` | 四顶点+法线+边标记的独立四边形 |
| `ToItemCube` / `ToLucci` | 道具箱/金币实例 |
| `ToMovableObject` | 活动物体实例，含 transform、child 子树、ordinal |

`ToRoad` 的字段顺序见
[`kt_s1_parse.py:451`](../scripts/gf3044/kt_s1_parse.py#L451)：

```text
name
optional property
u8 cyclic
records:
  name
  positions[]
  gate triangles[]
  surface string
  surface index triangles[]
  frames { position, forward, up }[]
```

它是路线数据，不是渲染网格；Web 的 `route.json` 由此生成。

### 4.8 坐标

源场景是 Z-up。导出和路线统一转换为 Web 的：

```text
(x, y, z) -> (x, z, -y)
```

见 [`scripts/gf3044/track_data.py:2`](../scripts/gf3044/track_data.py#L2)。
glTF 根节点再应用 `-90° X` 旋转，保持 Three.js 的 Y-up 视图。

## 5. 赛道数据流

### 5.1 track.1s 与 skydome.1s

每张赛道通常有两个 `.1s`：

- `track.1s`：赛道、道具、活动物体、路线对象；
- `skydome.1s`：天空穹顶和背景。

导出器分别转换，分别生成 `track.gltf/bin` 和 `sky.gltf/bin`。共享纹理按内容
SHA-256 放到 `public/assets/tracks/textures/`，避免重复文件。

### 5.2 路线

`track_data.metadata()` 提取 `ToRoad`、`start`、`minimap`、`course` 和 `fog`，
见 [`track_data.py:6`](../scripts/gf3044/track_data.py#L6)。

`route.py` 再从 `course.road` 读取作者声明的路段顺序：

- 支持 `reverse`；
- 处理重复 start/end gate；
- 2 m 内接缝直接拼接；
- 较大断口只有在静态路面或 KAP 轨迹支持时才接受；
- 独立终点、夺旗、Boss 模式不强行闭环。

核心逻辑见 [`route.py:299`](../scripts/gf3044/route.py#L299)。目前 180 张有
可验证闭环，37 张仅交付资产；不生成虚假 `route.json`。

### 5.3 KAP 驾驶轨迹

`aiPath/*.kap` 是 KRData 封装：

```text
size u32
magic 0x53
mode 3
checksum u32
key u32
raw_size u32
XOR mask
zlib body
```

解压后是：

```text
AiPathHeader
map stamp
laps
AiPath stamp
point count
float32 points
marker count
uint16 marker indices
```

见 [`scripts/gf3044/ai_path.py:25`](../scripts/gf3044/ai_path.py#L25)。KAP 是
录像，不是闭环中心线；可能包含多圈、站立样本、备选线路和终点后的出口，因此
只作为“过门/接缝”的独立证据，不自动替代作者路线。

### 5.4 导出链

```text
Data/*.rho
  -> RHO 解包 + 稳定缓存
  -> BML 目录/中文名/track@zz
  -> track.1s / skydome.1s 严格 EOF 解析
  -> 场景合批为 glTF/bin + 共享纹理
  -> track_meta.json（ToRoad/start/minimap/course/fog）
  -> route.json（仅经过闭环/接缝检查的图）
  -> tracks.json + manifest.json
```

已有导出入口：

```sh
python3 -I scripts/gf3044/export_tracks.py \
  --data /path/to/Data \
  --cache /path/to/export-cache
node scripts/audit-tracks.mjs
```

## 6. 碰撞语义

碰撞调研分支的完整字节证据见
`feat/gf3044-collision-export:docs/track-export/collision-format.md`。结论摘要：

- 没有 `.col`、`.kcl`、`collision*.1s` 包；
- 主 `.1s` 没有 `ToCollision`、`ToWall`、`ToBlock` 等类；
- 唯一独立障碍资产是 `track_china_R02_sn11.rho/장애물.1s`（1,751 B，根为
  `Relement`，含 7 个 Relement 和 1 个 ReTriList），主 `track.1s` 没有引用
  它的文件名；不能据此假定每张图另有一套碰撞包；
- 碰撞候选主要来自 `TexProperty.property` 的 `<road/>` 和 `surface`；
- 活动障碍来自 `ToMovableObject` 的 `object type`；
- 1,607 个 movable 中读出 1,521 个类型声明：`obstacle` 1,091、`ltejump` 237、
  `event` 99、`itemCube` 31、`dummy` 29、`waterMine` 14、`mine` 12、
  `banana` 8；
- `<road/>` 可以出现在普通 Box/Plane、透明边界、地毯、集装箱等非 `Road*`
  节点上，不能只按节点名判断；
- `surface="리셋"` 表示复位面，不能当普通地面；
- 树、木箱、积木、桥塔等普通装饰可能完全无标记，需要实测确认或手动例外。

因此 Web 端不能把“所有视觉网格”或“所有 AABB”自动当实体；推荐做法是：

1. 导出有作者标记的候选面，按法线分 ground/wall；
2. 排除复位面、道具/广告/水面等已知特例；
3. 把测试确认的无标记物体作为来源可追溯的例外；
4. 保留 fail-fast，缺碰撞范围时明确报错，不静默生成假碰撞。

## 7. 当前覆盖与限制

已完成：

- 217 张有中文名的 GF3044 地图资产导出；
- 180 张可进入计时赛的闭环；
- 37 张仅资产，逐图原因在 `manifest.json`；
- 原四图 ID、资产和碰撞表保持不变；
- 184 张菜单圈赛、24 个竞速主题（另有游乐场仅资产主题）；
- 路线、场景、贴图、音轨、小地图、卡图和缩略图的静态审计。

仍需注意：

- 部分 `.1s` 类/属性树尚未逐项解释，例如 `ToBlackPlane` 的客户端语义；
- 活动物体的父子变换可能重复保存位置，静态烘焙不能简单乘两层矩阵；
- Morph/PRS/Vis 动画没有在 Web 运行时完整重放；
- KAP 只能证明轨迹和过门，不证明所有接缝/护栏；
- 普通装饰的通行性没有统一字段，必须依赖实测或明确例外；
- 全量 184 张逐图浏览器回执尚未全部取得，静态审计与抽样/边界图验收已完成。

## 8. 相关文件

| 文件 | 用途 |
| --- | --- |
| [`scripts/gf3044/rho_extract.py`](../scripts/gf3044/rho_extract.py) | RHO 解包 |
| [`scripts/gf3044/sources.py`](../scripts/gf3044/sources.py) | BML/目录/缓存 |
| [`scripts/gf3044/kt_s1_parse.py`](../scripts/gf3044/kt_s1_parse.py) | `.1s` 对象图 |
| [`scripts/gf3044/scene.py`](../scripts/gf3044/scene.py) | glTF 场景转换 |
| [`scripts/gf3044/track_data.py`](../scripts/gf3044/track_data.py) | `track_meta.json` |
| [`scripts/gf3044/route.py`](../scripts/gf3044/route.py) | 闭环路线 |
| [`scripts/gf3044/ai_path.py`](../scripts/gf3044/ai_path.py) | KAP 轨迹 |
| [`scripts/gf3044/export_tracks.py`](../scripts/gf3044/export_tracks.py) | 批量导出 |
| [`docs/asset-provenance.md`](asset-provenance.md) | 资产来源与导出边界 |
| [`docs/handling.md`](handling.md) | 漂移/物理证据边界 |
| [`docs/track-export/manifest.json`](track-export/manifest.json) | 217 图逐项状态 |

## 9. 原生 RHO5 赛道来源审计

[`audit_native_tracks.py`](../scripts/gf3044/audit_native_tracks.py) 以只读方式打开
指定 GF3044 的 `track_00000.rho5` 至 `track_00003.rho5`。它读取两张原生 BML
表和 `track/`、`track_/` 的归档目录，可与产品组已有的四份目录 JSON 核对。
默认审计原生有名 ID 与现有资产清单的差集。`--ids` 可以复核指定原生 ID。

```sh
python3 -BI scripts/gf3044/audit_native_tracks.py \
  --archives /path/to/gf3044-ui/archives \
  --inventory /path/to/gf3044-ui/inventory \
  --ids village_R14 castle_R02 village_I15
```

[来源审计报告](track-export/native-source-audit.json) 的 `tracks` 键是逻辑 ID。
`sourceId` 取自 `track@zz.bml` 的 `folder`，缺省为逻辑 ID。`gameType` 和
`laps` 取自同一张表，`null` 表示字段缺失。归档和配置表有 SHA-256。图件条目
记录包内路径、原始长度和目录表给出的 MD5。

`scene_checked` 表示主场景和天空通过负载校验与严格 EOF，且审计未发现所查的
源文件或配置缺项。`source_issue` 的 `reasons` 记录具体问题，例如未知 class
stamp、缺少 `ToRoad` 或原 `course` 声明独立终点。`blocked` 和
`unsupported_mode` 记录原生封锁和非圈赛模式。`startDummies` 是原始对象名，
用于定位证据。闭环连续性、碰撞、菜单发车和计圈仍需单独验证。

首批 `village_R14`、`castle_R02` 和 `village_I15` 的 `sourceId` 均与逻辑 ID
相同，原生圈数依次为 2、2、3。产品组 `original/03` 和 `original/19` 记录了
`village_I15` 在原机练习选图列表可见。

去掉 `--ids` 可复核 124 项差集。四包索引与产品组的 7,168 条目录记录一致，
124 份主场景和 124 份天空均通过严格 EOF。52 个 `speed` 和 49 个 `item` 中，
80 个为 `scene_checked`，21 个有源数据问题。报告另列了 5 个零圈 `death`
和 18 个原生封锁且缺少圈赛配置的 ID。

21 个问题条目中，12 个声明独立终点，11 个在主场景同目录下缺标准缩略图，
部分条目同时命中这两项。`desert_R05` 保留 `sourceId=desert_I02` 和五圈配置，
其 `track.1s` 的 `course` 引用了缺失的 `RoadObj04`、`RoadObj08` 和 `RoadObj09`。
`mine_I06` 的卡图以包内实际拼写 `xt_trackCard.PNG` 记录。
