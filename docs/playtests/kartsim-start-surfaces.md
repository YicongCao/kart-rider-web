# KartSim 静态路面与起跑面取证

## 赛道来源与复现

2026-12-15 逐条读出 GF3044 `work/client/Data/track_<id>.rho` 中的 `track.1s`，与导出缓存逐字节相等。两张冰图在 `track_00001.rho5` 内的同名场景与发布网格的源文件有差异，以下索引以表中的 RHO 场景为准。

| 归档 | 归档字节 | 归档 SHA-256 | 条目字节 | track.1s SHA-256 |
| --- | ---: | --- | ---: | --- |
| `track_china_I04.rho` | 750080 | `c2634aeceba89de23a67c8a29eb1851089b35f5706adfc7c48a2e98b22316b9a` | 985432 | `4f073e15939dea0fce7bbe758b15c5e7eb389608a1bc5f470d3d1baa66fcfbaf` |
| `track_ice_I02.rho` | 800512 | `a60bae5169841dc05d1637d9419fbb6c176f0d3bf7d769aa38d31c1492079957` | 500461 | `04c904455959912bbdb9d969c9183ee7e5e0879ac82595b6f7e2494462da1466` |
| `track_ice_R02.rho` | 943360 | `1582f554e0275e1800e1db3112558deb7b33132393f884a3548932fe2c5ed583` | 1395190 | `b7abb41c3702446dc5885e77e7196521be1c4b96637232668ab2a4e71d71a1ec` |
| `track_moonhill_I01.rho` | 476672 | `9776932abaa2ae8f79c9f53ac85aa0df9aec2d0cf74fc8d0d80432b3cd09276d` | 999451 | `ef0f7514561fab1332d5ea1de3199593ea3a3d49e2d7d9b3e945bf88dae5c0ec` |
| `track_moonhill_R01.rho` | 914432 | `e69a5901c3c50d24a3feacf5dbd68714beda46fb05f63e2fce6886667b119842` | 1425810 | `7f144785eb20fe1a65c94f0c34cb616f18fbae7014da78afabb6da8ac3b691ea` |
| `track_northeu_I04.rho` | 653312 | `a496e74291c74b5aea24d2f00f2870696187ef6bfe69d80a8991f35c2ffaac35` | 644415 | `3a369932bc6fee30a0a2db3037811cc8b23367e57038f1eab89f96fc9952f612` |
| `track_world_I04.rho` | 1862912 | `638f74cdc45901ecbd6828988e17c66150baf9994e20154fafe3650cadf3633f` | 5265092 | `964c47f626a18fe88335196bb127c34ca322c8e61291450d478855ad4de0bddf` |

在装有 NumPy 和 Pillow 的 Python 环境中，从工作树根目录重建索引。生成器复用 `collision_evidence.py` 的完整场景解析和 glTF 材质、顶点、索引核验，按原节点筛选静态且无混合的 `road`。只收录法线 Y ≥ 0.65 的朝上三角形，剔除已有路面和碰撞表中的索引。MASK 仅接受下文记录的全透明代理纹理，`dust` 保留在原节点上。输出中的 `node` 对应原包对象 ID，`indexCount` 是整张网格的索引数，`ranges` 记录 primitive 0 的首索引与数量。

```sh
python3 -B scripts/gf3044/kartsim_roads.py ../../work/gf-tracks-cache/unpacked --output /tmp/kartsim-roads.json
cmp /tmp/kartsim-roads.json src/game/kartsim-road-ranges.json
npx playwright test tests/kartsim-track.spec.ts --workers=1
```

## 路段与整场驾驶

首轮仅补起跑面时，七图均在驶离起跑区后反复复位。根据原包节点扩展至 71 个节点、1,522 个三角形，包含下面的 46 个起跑面。按世界坐标检查全部面，未发现与既有碰撞、机关或其他补入面的重复三角形。全部面中心可查询到 OBB 接触与相应高度。额外用 2 厘米短射线扫中心时，6 个极小面的行列式低于上游平行阈值，另有一处先命中高约 1.6 毫米的叠层。

以下为 Web 驾驶记录。使用默认练习房、`cotton1`、`cn-s7` 和 `audit-course-finish.mjs --accelerated --attempts=2`，按 F5 发车，20 毫秒一帧。完整结果在外层 `work/playtests/physics-kartsim-20261215/` 的 `courses-7/`、`courses-ramps-check/`。两处断口另用键盘改变转向和油门，圈门、复位和完赛判定均由游戏处理。

| 赛道 | 节点 | 三角形 | 驾驶结果 |
| --- | ---: | ---: | --- |
| china_I04 | 8 | 176 | 三圈完赛，零复位 |
| ice_I02 | 3 | 101 | 三圈完赛，零复位 |
| ice_R02 | 28 | 341 | 两档巡航均在约 104–108 米处反复复位。改走右侧冰面后两圈 346.84 秒，零复位 |
| moonhill_I01 | 9 | 264 | 三圈完赛，零复位 |
| moonhill_R01 | 4 | 41 | 两档巡航均在约 1,940 米处反复复位。提前转向断桥北侧后两圈 260.32 秒，零复位 |
| northeu_I04 | 9 | 189 | 三圈完赛，零复位 |
| world_I04 | 10 | 410 | 两圈完赛，零复位 |

`moonhill_I01` 的节点 298 从原平路下方升至约 108.1 米。中心线原先已命中平路，仅查地面缺口会漏掉这段起跳坡。断口下方另有节点 579 的复位面。复位高度由当前位置上下各 4 米的射线和现有道路共同选择最近一层。车辆、相机和胎痕使用同一套赛道取高。换图时销毁旧的 KartSim 空间索引。

### 冰河破碎雪原的坡道

`ice_R02` 在约 3,754 米处也有叠层。节点 1978 在 (911, −614) 处的坡面高 52.24550 米，下层平面高 49.88 米。仅接下层时，车辆从平面驶出后落到下一块冰面下方。补入原坡道后，以同一版键盘驾驶脚本复跑，顺利越过断口并完成两圈。路段记录见 `steering-3/ice_R02.json`、`steering-ramps/ice_R02.json`，驾驶脚本见 `roads/steer-3.mjs`。断桥的另一次行车记录见 `steering-1/moonhill_R01.json`。

原包节点 1942、1947、1971、1978 的有效属性为 `<road/>`，分别取 mesh 30 的索引区间 [45, 6]、[63, 6]、[111, 6]、[147, 6]。节点 1956 取 mesh 29 的 [24, 6]，保留 `<road surface="점프"/>`。这五个节点均为静态不透明网格，每个只取两片朝上的坡面。以相同位置、朝向和油门输入跑 200 毫秒，带标签的 AL 车辆比去除标签的对照车更快。[坡面、断口与上游属性对照](../../tests/kartsim-track.spec.ts)

### 全图巡检

提交 `449ca252` 在补入上述五个节点前，用统一驾驶脚本按 44 m/s 巡航上限逐图各跑一次。186 场中 67 场完成规定圈数、显示成绩并回房，其中 63 场无复位或路线异常，3 场发生复位，`china_I05` 记录了 10 次路线与路面高度差告警。另有 105 场反复复位、11 场停滞、3 场超时。全表见 `courses-449ca252/summary.json`。上表的补充驾驶单独计数。

## 起跑区

2026-12-15 在 GF3044 的 `track.1s` 中按有效 `TexProperty.property` 确认 9 个静态节点。
`collision_evidence.py` 解析到 EOF，核对发布 glTF 的全部 POSITION 和索引。
下表列出首次起步验证使用的区间，单位为索引。46 个三角形沿用原绕序和世界矩阵，法线 Y 均大于 0.99。完整区间见[静态路面表](../../src/game/kartsim-road-ranges.json)。

| 赛道 | 原节点 ID / 名称 | 纹理对象 → 属性树 | mesh | 节点区间 | 起步验证区间 |
| --- | --- | --- | ---: | --- | --- |
| china_I04 | 1430 Plane07@s0 | 1431 → 706 | 33 | [0, 24] | [18, 6] |
| china_I04 | 1432 Plane07@s1 | 1433 → 709 | 34 | [0, 30] | [18, 6] |
| ice_I02 | 899 Object06@s0 | 901 → 304 | 22 | [159, 63] | [204, 6] |
| ice_R02 | 1863 Plane2229@s0 | 1865 → 10 | 3 | [1176, 219] | [1206, 18] |
| moonhill_I01 | 245 Box14@s3 | 246 → 95 | 18 | [0, 6] | [0, 6] |
| moonhill_R01 | 683 1@s0 | 684 → 260 | 38 | [0, 18] | [0, 18] |
| northeu_I04 | 880 Object04@s0 | 881 → 360 | 57 | [0, 18] | [0, 6] |
| world_I04 | 5378 Object274371500@s2 | 5379 → 1676 | 153 | [0, 36] | [0, 36] |
| world_I04 | 5380 Object274371500@s3 | 5381 → 1679 | 154 | [0, 36] | [0, 36] |

`moonhill_R01` 的属性是 `<road dust="citywaterspark"/>`，其余均为 `<road/>`。
两个冰图节点均为静态、无混合的路面代理，MASK 贴图 SHA-256 为
`33afa1a5493b3f326944a9dc3e44199449c91777ba06a684e9dc5e7c5b9c40c0`，全部像素 alpha 为 0。
起点下方另有 `리셋` 面，高度分别为 8.504 和 37.691。
`northeu_I04` 在路线点 1 有两层，按原查询的 4 米范围选取较近一层，分别为 334.692 和 331.029。

在装有 NumPy 的 Python 环境中，从工作树根目录复查任一图，替换 `id` 即可。输出的 `ranges` 含原节点 ID、字节偏移、长度、有效属性树及发布索引区间。

```sh
id=ice_R02
python3 -B scripts/gf3044/collision_evidence.py \
  "../../work/gf-tracks-cache/unpacked/track_$id/track.1s" \
  "public/assets/tracks/$id/track.gltf" "/tmp/$id-road.json"
```

逐图 SHA-256、选区顶点与索引见外层 `work/playtests/physics-kartsim-20261215/roads/selected.jsonl`。
`verified.jsonl` 记录 KartSim `6c631c8c` 的 AL 在 `cotton1`、`cn-s7` 下从发车、手动复位和自动选点复位各直行 1 秒的结果。原版客户端的逐帧行为待独立对照。
