# GF3044 玩家轨道路线数据

从 `c981f1af34694d2dff5c224972441ef955200535` 独立延伸。导出器按
`TrackObject("track").course` 连接原包 `ToRoad`，保留源对象 ID、原记录索引、
方向、`surface`、原门三角形及原始位置、前向和上向。数据是原生 Z 向上坐标。
赛道接线和运行写回仍待验证，本次在离线目录生成数据。

## 导出契约

`export_route.py` 从解包原件读取 `track.1s`、`track_common/rail.bml` 和
`aiPath/*.kap`。静态材质复用 `collision_evidence.export`，核对场景索引逐段
对应的源顶点及有效 `TexProperty.property`。输出保留源和发布 glTF/bin
摘要、`rail.bml` 参数表和每条 KAP 摘要。四图以同一套规则导出。

- `records` 与 `links` 保存所选课程顺序、每条原记录的局部弧长和相邻记录状态。
  仅沿明确的 cyclic 源记录环、连续命名段或共同端点走游标。缺失循环终点报错。
  非循环缺终点记 `implicit-section-end`，禁止跨过该边界采样。接缝间隙、
  `warpnext`、无循环声明的完赛边界均单列。独立车道或原生动态分支须另取游标。
- `events` 把原作者相邻记录的 `surface` 进出 `rail` 标作
  `in:next`/`out:next` 的候选顺序。`gateRecord` 指向后继记录的原门。
  `basis=authored-surface-transition` 保留事件证据口径。逆向采样反转记录和
  前向，保留原门顶点和绕序，逆向事件门标为 `reverse-unverified`。
- `sourceRailParts` 与 `materialMatches` 保存独立材质 ID 候选。每个作者帧沿
  自身上向的双向 2 米直线与源材质三角形相交，保留每个 ID 最近命中的三角面
  和带符号距离。这个范围用于离线关联；原生场景查找另有运行时起点和向下查询。
  缺命中保留空候选，多个 ID 同时保留。
- `probes` 对每个 rail 记录的起点、末端前 0.5 米及末端采 offset 0/1 米。
  游标从显式记录索引和局部距离开始，沿三维作者帧段累加，按 `0x958B20`
  可见的 f32 次序差值、平方求长、插值和跨段余量移交。等于终点仍在当前记录，
  严格越界才尝试后继。不能连续跨越时返回记录、边界原因和后继索引。
  运行时如何从车辆定位到这对索引与距离仍待 P3-A 逐步核对。
- `kap` 用原始采样段扫过有限原门三角形，按采样索引排序并保留扫过距离。
  对照点是作者门和记录起点 offset 0/1 样本。KAP 文件只提供轨迹位置。

## 已复核的四图

| 图 | 课程记录 / rail | 原作者门与材质 | 轨迹旁证和保留边界 |
|---|---:|---|---|
| `jurassic_R03` | 54 / 6 | `RoadObj02` #7478 的 record 0 `st02` 进、record 6 出。157 帧中 154 帧的轴线命中，候选只有 `highSpeed`。 | 8 条 KAP 各两次按 `进→出` 穿有限门，共 16 对，实际相邻原始采样段最长 9.77 m。进前 `en01` 及后续 `en02` 缺同名记录，跨段游标保留隐式端点阻断。 |
| `nemo_I03` | 27 / 1 | `RoadObj01` #2448 的 record 0 `liftup` 进、record 1 出，2/2 作者帧均命中 `highSpeed`。 | 进入来自 `lifein/warpnext`，源记录 26→0 的循环连接在同一点也禁止游标直跨。7 条 KAP 合计只见 1 次有限进门和 18 次有限出门，记录单个交点，配对仍待原生。 |
| `village_I15` | 23 / 3 | `RoadObj002_rail` #1176 的 `brst01` 进、`RoadObj001/st02` 出，29/29 帧有标注材质交点，`highSpeed` 与 `kazamaspeed01` 均出现。 | 进、出链接分别相差 99.613 m 和 1.368 m。退出边缘的两个 1 m 采样明确返回 `unverified-gap`。当前资产目录无可复用的 KAP。 |
| `beach_I01` | 36 / 0 | 零 rail 门候选、零轨道材质。 | 普通 course 可按原 cyclic 记录顺序前进。 |

30 组双偏移探针中 offset 0 全部可采，offset 1 成功 28 组并保留上述两组接缝阻断。
测试还覆盖轨下及逆向穿过无限延长面时无有限门命中、缺帧/门/表面、材料缺失和歧义、
合法循环、无凭据的完赛闭合、循环转移限制。原生条件、事件发出顺序和比赛自然进入
仍须同版 trace 对照。P3-A 已收到 [玩家代码断点与字段](gf3044-player-rail.md#普通房入口阻断)。

## 复跑

```sh
python3 experiments/gf3044-player-rail/export_route.py --data <GF3044-unpacked-Data> --out /tmp/source-route.json
GF3044_UNPACKED=<GF3044-unpacked-Data> python3 -m unittest discover -s experiments/gf3044-player-rail -p test_route_cursor.py
python3 -m unittest discover -s tests -p test_gf3044_route.py
python3 -m unittest discover -s tests -p test_gf3044_ai_path.py
```

原始导出结果和独立重建位于
`/Volumes/SNDK/private-tmp/gf3044-player-rail-route-evidence`。
两次均得到 SHA-256 `65ee1a5b3f0133e008bbebb52fa17745c4c28fcc61a326d55fcbaf18a0bd6f59`。
