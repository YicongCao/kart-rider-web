# KartSim 起跑面取证

2026-12-15 在 GF3044 的 `track.1s` 中按有效 `TexProperty.property` 确认 9 个静态节点。
`collision_evidence.py` 解析到 EOF，核对发布 glTF 的全部 POSITION 和索引。
下表按 primitive 0 的索引计数，区间均为 `[首索引, 数量]`。46 个入选三角形沿用原绕序和世界矩阵，法线 Y 均大于 0.99。

| 赛道 | 原节点 ID / 名称 | 纹理对象 → 属性树 | mesh | 节点区间 | 采用区间 |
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
