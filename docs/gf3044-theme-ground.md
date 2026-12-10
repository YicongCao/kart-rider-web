# GF3044 主题首批路面覆盖修复

## 范围与基线

本分支处理 65b6ee51 正常 F5 键盘自动驾驶中反复失地复位的路面缺口。
工作树基于 `origin/main@0ebfe63c`，不是 `39d73350` 的后代；65b6ee51 也不是
当前 main 的祖先，但其 `track-collision.ts`、`scene.py` 和路线数据与本分支
基线一致，因此本批只改发布的 glTF 路面上限数据，独立于该提交的车辆改动。

本批只改 `public/assets/tracks/<id>/track.gltf` 的
`mesh.extras.roadRanges`。没有改几何、`track.bin`、`route.json`、导出器、
运行时碰撞、悬挂、车辆或 HUD，也没有操作 Windows 上的客户端。

## 通用规则

输入是 GF3044 解包目录中的 `track_<id>/track.1s`、发布 glTF、同目录
`route.json` 和 `src/game/collision-mesh-ranges.json`。源纹理属性树中的
`<road/>` 是作者声明的路面，`surface="리셋"` 仍是复位面，不因本规则转为地面。

脚本 `scripts/gf3044/patch_ground_ranges.py` 只做两件事，并迭代到不动点：

1. **补面**：路线采样点没有 1 m 内地面时，若某个源 `<road/>` 三角面包含该
   采样点，且面高与路线高差不超过 1 m，则把该三角面的首索引加入
   `roadRanges`。不按节点名、材质名或主题整图补面。
2. **去假地面**：已发布的水面三角面若没有源 `<road/>`、位于路线下方，
   且路线从未在附近经过它的高度，则从 `roadRanges` 移除。

运行时不读取 `.1s`，只读取 glTF 的 `roadRanges`。当前四图不在
`src/game/road-mesh-ranges.json` 的旧表内，因此这些范围会直接生效。
`--check` 在已修资产上必须输出 `0 need changes`；基线重放结果与当前四个
`track.gltf` 逐字节一致。

## 四图结果

来源提交：静态场景生成于 `412b29d4`。规则统计与全部增删三角面证据在
`experiments/gf3044-theme-ground/patch-report.json`。

| 地图 | 路线采样 | 剩余无候选缺口 | 新增三角 | 移除三角 | 收敛 |
|---|---:|---:|---:|---:|---:|
| beach_I01 | 6,425 | 0 | 48（mesh 64/65/72/75/100/156） | 0 | 2 遍 |
| castle_I01 | 3,526 | 113 | 85（mesh 9/12/33/83/90/91/102） | 0 | 2 遍 |
| fairy_I02 | 4,558 | 249 | 6（mesh 0/49/50） | 513 水面（mesh 31/35） | 2 遍 |
| nemo_I01 | 4,995 | 856 | 11（mesh 57/89/155/160） | 0 | 2 遍 |

“剩余无候选缺口”是路线采样点在源数据里没有同高度作者路面可补的数量，
不是本批新增的缺口。

### 独立正常入口对照

QA 归档 `kart-qa-ground-four-frozen-01` 使用同一基线 65b6ee51、同一司机和
同一 WASM/相机查询，只替换四个 glTF；`comparison.json` 记录：

| 地图 | 修复前 | 修复后 | 结论 |
|---|---|---|---|
| beach_I01 | 32.512 s，0/4 圈，4 复位，首复位 s631.685 | 311.170 s，三圈，0 撞 0 复位，成绩显示并回房 | 已修 |
| castle_I01 | 15.314 s，0/3 圈，4 复位，首复位 s219.455 | 174.292 s，三圈，0 撞 0 复位，成绩显示并回房 | 已修 |
| fairy_I02 | 36.294 s，4 复位，首复位 s711.207 | 46.660 s，4 复位，首复位 s876.276 | 首因后移，未修完 |
| nemo_I01 | 3.330 s，4 复位，首复位 s4.112 | 63.492 s，2 撞 4 复位，首复位 s1200.851 | 首因后移，未修完 |

本工作树另跑正常菜单 F5：beach 308.004 s、castle 172.958 s 均三圈
0 撞 0 复位并回房；fairy 和 nemo 仍是 timeout/needs-review。两套证据
都说明只有前两图完成闭环，不能把四图写成全过。

## 后两图的新首因

`experiments/gf3044-theme-ground/residual-diagnosis.json` 由
`scripts/gf3044/diagnose_theme_ground_residual.py` 从原包和路线重算。

### fairy_I02：55.6° 作者坡面被 0.65 法线阈值排除

路线在 s849.87（y123.120）到 s876.28（y102.058）沿下降坡前进。源
`Object49@s0`（mesh 29，首索引 267/273，纹理
`fai_road_j_땅속001`，空 `<road/>`）的两个三角面构成该坡：

```text
(890.402, 122.486, -956.689)
(890.405, 122.486, -943.222)
(903.883, 102.767, -944.255)
(903.881, 102.765, -955.696)
```

法线 y 分量为 `0.564284/0.564271`，坡角 `55.647°`。运行时
`FLOOR_NORMAL_Y=0.65`（上限约 `49.458°`），`addFace` 会把这两个作者路面
当作墙，`groundHeight` 只剩坡顶（首索引 171/177，y124.464）和坡底
（首索引 363，y102.767）。自跑轨迹在 s852.52 离地，随后在 s879.34 复位；
QA 的首复位点 s876.276 正是坡底路线采样。这不是漏导出的路面，也不是路线
跟踪错误，而是**运行时坡度选层**。本分支没有改
`src/game/track-collision.ts`，该文件当前由 70ccca1d 占用；任何放宽阈值的
方案必须由该处统一处理，并回归 factory 等“road 标记但陡面”的样本。

### nemo_I01：DJ 跳跃触发面，没有静态坡道

路线在 s1191.024（y40.000）到 s1200.630（y46.185）以约 `42.605°` 上升。
源 `jump_001@s0`（mesh 60，首索引 90）的 `<road/>` 带着
`surface="DJ0/80/82"`，是一个方向跳跃触发面；其四边形在
x255..295、z-550..-530、y40.010。探针盒内最高静态地面为 y40.010，
没有任何源 `<road/>` 地面高于 y40.5。`M_booster_jump01` 的网格只有
竖直侧面和 y40 附近的平板，不是可行驶坡面。

QA 在 s1200.851 首次复位（车仍贴 y40，路线已到 y46），与跳跃弧终点
s1200.630 对齐。Web 运行时没有跳台触发实现，文档
`docs/gf3044-wasm-expansion-candidates.md` 的“弹射跳板”条目也记录了该缺口。
因此这不是 `roadRanges` 可补的数据缺口；用水平地板或假坡“修”会改变原版
跳跃行为，本批不采用。

## 协作契约

- 分支/工作树：`fix/gf3044-theme-ground-coverage`，
  `gf3044-theme-ground-coverage`（私有 tmp 工作树）；基线
  `origin/main@0ebfe63c`，源场景提交 `412b29d4`。精确提交见交付回执。
- 脚本：`scripts/gf3044/patch_ground_ranges.py`。输入 `--data` 解包根、
  `--assets`（默认 `public/assets`）、`--ids`；输出只写各
  `track.gltf` 的 `mesh.extras.roadRanges`，`--check` 幂等，`--report`
  写证据 JSON。
- 规则改动需在本分支确认；其他批次可在同一源生成提交之上追加资产，
  不要另起重烘覆盖 `track.gltf` 的其他字段。
- 本批占用并修改：beach_I01、castle_I01、fairy_I02、nemo_I01。
  pirate_R01 只做过 dry-run（1 个缺口、3 个候选三角），没有写入资产，
  保留为外部盲测样本。china_C01 横偏约 −34.7 m，不属于本组。

## 未验证项

- 只复测了四张地图，其余地图未做正常 F5 整圈回归。
- 证据来自合成路线自动驾驶和同一司机键盘输入，不是玩家实机长测；未在
  Windows 客户端或 5173/4178/5188/54382 端口上验证。
- fairy 的坡度选层修复和 nemo 的跳跃触发实现未包含在本分支；它们分别
  依赖 `track-collision.ts` 和跳跃子系统。
- 未验证四个 glTF 在其它车辆、其它帧率、回放或网络同步路径下的行为。

## 复现

```sh
GF3044_UNPACKED=<unpacked-data> python3 -m unittest tests/test_gf3044_ground_ranges.py -v
node scripts/audit-tracks.mjs public/assets
npx tsc --noEmit
npm run build
git diff --check
```

资产 SHA-256：

```text
beach_I01  e521d1f82d750db96b18e4cad620add92ed363afd7766d283f7e2615b459dfb8
castle_I01 31324c7711bb965b5d547e75d611480223f23a5604d29d4825f1df9f7aef5d55
fairy_I02  5717f85ccd2b9bc8a108d68fd8204763e05259526a0425ea3ffbfb05d13a2119
nemo_I01   7cef468f6e15800d118d57cdc7687d7207771b4ce984302508c5a2d9977dba29
```
