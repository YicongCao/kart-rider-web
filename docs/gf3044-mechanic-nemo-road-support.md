# GF3044 mechanic_R01 / nemo_I02 源路面支持

## 范围与基线

本批只处理两张已由同司机 F5 复现的支撑缺口，沿用 7601e164 的通用规则：
只补原场景 `TexProperty` 上已有 `<road/>`、且与 route 采样同高（≤1 m）的
作者三角。没有按材质名、视觉网格或路线高度臆造地面。

- 试玩基线：`10963ec4a2b9b077c21e2dad5e76d40e20841c1b`。
- 分支：`fix/gf3044-mechanic-nemo-support`。
- 工作树：`/Volumes/SNDK/private-tmp/gf3044-road-support-mechanic-nemo`。
- 源场景：`/Volumes/INTEL/Projects/kart-rider-remake/work/gf-tracks-cache/unpacked`。

只改两张 `track.gltf` 的 `mesh.extras.roadRanges`。几何、`track.bin`、
`route.json`、碰撞运行时、车辆、相机、HUD 和 Windows 客户端均未改动。

## 两图增量

| 地图 | mesh | 源节点/属性 | 改动 | 依据 |
|---|---:|---|---|---|
| `mechanic_R01` | 128 | `E04@s3` / node 3372 / property 1575 / `war_cement_23_3` | 新增 `[[0,6]]` | 源 `<road/>`；原 query 无地面 |
| `nemo_I02` | 76 | `cr_road@s1` / node 1641 / property 783 / `transparency` | 新增 `[[1218,3]]`，保留 `[[1479,6]]` | 源 `<road/>`；原 query 无地面；`[[1479,6]]` 是现有 reset 覆盖范围 |

`nemo_I02` 的 `[[1479,6]]` 不是本批新增；它对应 sidecar 中
`RoadObj113300336@s0` 的 reset 面。保留它是为了不改变既有复位语义。

源文件与产物 SHA-256：

| 文件 | SHA-256 |
|---|---|
| `track_mechanic_R01/track.1s` | `7e850af66df99dbe6121bb46587bf136a2f2650595c9af2361e5bd5a23a5bcb0` |
| `track_nemo_I02/track.1s` | `dee0315a20dab9a16285827ed20bbecece8e1120ac14dbdeee4156c84ac62f24` |
| `mechanic_R01/track.gltf`（baseline） | `61201e71eb7b62ba17a12b70a05f9533cede25d9fd9b2d678023ffeb01236ca7` |
| `mechanic_R01/track.gltf`（candidate） | `760c4ab6bee0f65e8d417c4f0e0c97262b01be75a44b098dc7a2312f854e1e70` |
| `nemo_I02/track.gltf`（baseline） | `2d0e05b73d00f8bf8992879257731c71a3fdcf19f8e0570efaa0e9c0d105c63f` |
| `nemo_I02/track.gltf`（candidate） | `315ea5b60e6087b56713fe27d6f6c25e1d62117ee8534f293faadf51712156a6` |
| `mechanic_R01/track.bin` | `18c289b49dde2d5712e4ae1de6cdfc6b334aa6102ed660864dde1758ab8d252c` |
| `nemo_I02/track.bin` | `0a8ee7b3a83f3b2e41ad7b53a6fce971f9a54cc7efd6811641e90bb101e29ebd` |

完整逐索引绑定、query 结果和源三角证据见
`experiments/gf3044-mechanic-nemo-support/provenance.json`。

## 定点查询

`mechanic_R01` 的 `mesh128` 两个三角覆盖 s≈1147 的桥面。四个原先
`groundHeight`/`sweepGround` 都为 `null` 的轨迹点，补后分别得到：

| x | y | z | 原地面 | 补后 |
|---|---:|---:|---|---:|
| 284.43 | 96.371 | -814.36 | null | 96.384857 |
| 284.53 | 94.947 | -820.17 | null | 96.388370 |
| 284.80 | 95.657 | -817.21 | null | 96.386581 |
| 281.04 | 96.105 | -815.84 | null | 96.385750 |

`nemo_I02` 的 `mesh76` 单三角覆盖 s≈822 的原首次失地点。补后
`x=736.61/736.67/736.85` 三点的地面与 sweep 均为 `69.56482`；
`x=736.73,y=62.724` 的点只由 sweep 命中 `69.56481`，不改变
`groundHeight` 对更低高度查询的边界。

## 真实 F5 对照

司机为与 65b6ee51 台账相同的 `f3126f58…`（同车 `cotton1`、`cn-s7`）。
入口为普通菜单 → 选图 → F5，URL 为
`http://127.0.0.1:58473/?gf3044Wasm=1&gf3044WasmCamera=1`，未使用
debug setter 或直接 install。原始记录与哈希见同目录 `f5-comparison.json`
和 `/Volumes/SNDK/private-tmp/gf3044-road-followup-20261211/`。

| 地图 | 基线 10963ec4 | 候选 | 结论 |
|---|---|---|---|
| `mechanic_R01` | 0/2 圈，4 复位，首复位 s527.49 | 0/2 圈，4 复位，首复位 s527.55 | 未到 mesh128 区域；不能宣称整图修复 |
| `nemo_I02` | 0/3 圈，4 复位，首复位 s826.20，furthest 1050.27 | 0/3 圈，4 复位，首复位 s1245.52，furthest 1464.64 | 首缺口后移，但仍未完赛 |

`nemo_I02` 的首次失地点从 s822.06 后移到 s1235.20（复位记录 s1245.52），
说明 `mesh76` 修复实际生效；但之后在 s≈1235 的可见桥面边缘再次失地。
`mechanic_R01` 两版都在 s527 级别先复位，离 `mesh128` 的 s≈1147 还有约
620 m，因此本批的 `mechanic_R01` 只能算定点源面修复，不能算整图通过。

另用速度司机 3.5.0 `c37d1abb…` 在候选上跑 `mechanic_R01`：`reset-loop`，
0/2 圈，5 次复位，s527.78–528.41。该结果与基线同区，不构成回归。

## 首缺项一：mechanic_R01 s527 叠层选择

这不是缺面。候选已在 s527 区域同时存在两层作者路面：

- 下层 `mesh99`（`RoadObjD@s1`，node 3251，property 1474，`war_road_wall01_1`）
  的平面高度为 `92.4509`，其 `roadRanges` 为 `[[0,114]]`。
- 上层 `mesh111`（`Box01@s0`，node 3294，property 1507，`war_road_ob`）
  的一个三角从 y≈92 升到 97.3，候选 query 在
  `x=196.48,z=-553.33,y=96` 时返回 `97.30727`，说明运行时已经通过
  material-name `extraGround` 收录了它。

车辆在 s460–s518 一直贴下层 `92.451`，即使上层从 92.47 开始抬升也不切换；
到 x≈192 下层结束后直接下落，而 route 已在 97.3。`groundHeight` 的
nearest-height 选择始终偏向 0 距离的下层。`mesh111` 已存在，补
`roadRanges` 不会改变选择；要修复需要给该上层加显式 overlay/step-up
语义，或审查下层 `RoadObjD` 是否应作为整段地面。两者都超出本批“只补
作者缺面”的规则，且会改动公共碰撞语义，因此保留原路径并记录。

需要的同版实机证据：GF3044 在 s515–s530 的逐帧车辆 y、route y、当前
支撑面高度/法线，以及原版在桥面入口首次切换到 97.3 的那一帧。

## 首缺项二：nemo_I02 s1235 可见桥面缺作者路面标记

候选首次失地在 `x=449.27,y=66.15,z=-849.53`（routeY=70）。该点下方
并非完全无面：

- `mesh0`（`bk_witch_ss`）的源 range `first=0,count=528`
  （path `ox1734/ox1734_Geom`）包含三角 `first=38/39`，覆盖
  `x=435.15–449.44,z=-850,y≈69.57`，正好托住失地点的可见桥面；但该
  texture property 的 `propertyId=null`、`road=[]`，没有作者 `<road/>`。
  视觉网格存在不等于碰撞存在，不能按 `bk_witch_ss` 名称补地。
- 共享规则在 `x=440.1/447.8,z=-850` 命中的 `mesh55` 三角
  `first=60/63` 属于 `Plane2238047@s0`（property 501），源 `road`
  带 `movable=true,surface=BS3.0`，是跳跃/加速触发板而不是普通静态路面；
  纹理 `33afa1a5…png` 全图 1024 个像素 alpha 都是 0，且最右 x 只到
  448.04，覆盖不到 `x=449.27`。按 `movable`/透明保守跳过规则不能整片
  当静态地面。
- `mesh41`（`bk_road_block_soil01`）在 z=-850 附近的三角位于
  `x≈578–722`，也不覆盖该点；其所有源 range 都没有 `<road/>`。

因此该点缺的是“可见桥面是否有原版碰撞”的证据，而不是可用作者路面
三角；本批不补无依据的“隐形桥”或按视觉网格补地。

需要的同版实机证据：GF3044 在 s1230–1250 的逐帧车辆 y、支撑面高度/法线
及原版是否允许车辆从 x=448.04 跨到 x=463.9；若原版用不可见碰撞面，需要
该面的对象/属性来源，而不是用全透明贴图推断。

## 共享规则 dry-run 的未采纳项

在候选上运行 `scripts/gf3044/patch_ground_ranges.py --check` 的结果是：
`mechanic_R01` add=2（`mesh159`，`war_belt00`/`Object54@s2`），
`nemo_I02` add=3（`mesh55` 两个全透明三角、`mesh76` 的 `cr_road@s0`
sample `x=117.9,z=-688`）。这些三角不在本次两处首缺点的实际车道上，
或属于全透明 MASK；按“只处理已复现缺口、透明保守跳过”没有写入。

这也暴露出共享脚本对 MASK 的候选过滤不足：`mesh55` 整张纹理 alpha=0，
脚本仍会把它列为可补三角。已把该反例记录给规则维护者，未在本分支改脚本。

## China_I05 六片隔离 A/B

本轮测试同时保留 `Object24` 六片的隔离 A/B，不改产品 glTF/碰撞 JSON：

- baseline supplement 只有 `101` reset；
- candidate supplement 增加 `59: [{first:2316,count:18,kind:"wall",node:1854,source:"property:1042"}]`；
- 固定姿态 `queryWall(1029,43.673,-1156.6,Math.PI/2,0.80756,0.85441)`：
  baseline `null`，candidate `normalX≈-1,normalZ≈0.000277,depth≈0.092408`；
- 上层 `63.903984`、下层 `43.672516` 两版相同，`mesh31/101` 与
  `mesh39` 的 `extraGround` 语义保持不变。

这只能证明六片近竖面有墙查询差异，不能据此放行整图。

## 验证

```sh
npx tsc --noEmit
npm run build
git diff --check
npx playwright test tests/gf3044-road-support-followup.spec.ts --workers=1 --reporter=line
npx playwright test tests/gf3044-collision.spec.ts --workers=1 --reporter=line
```

本分支结果：`tsc` 通过；`build` 通过；`git diff --check` 通过；
follow-up 3/3 通过；collision 36/36 通过。F5 原始记录、截图和 SHA 在
`/Volumes/SNDK/private-tmp/gf3044-road-followup-20261211/`。

## 未验证项

- 两张图都未完成整圈/整场，也未显示成绩回房；`mechanic_R01` 仍被 s527
  叠层选择挡住，`nemo_I02` 仍被 s1235 无源跨度挡住。
- 只验证 `cotton1`、固定 2 ms 子步和自动键盘司机；未验证其他车型、帧率、
  回放、网络同步或真实玩家长测。
- 未合并 main，未跑全量 Playwright、186 图矩阵或 Windows 实机。
- 未改共享 `patch_ground_ranges.py`、`track-collision.ts` 或任何公共 ABI。
