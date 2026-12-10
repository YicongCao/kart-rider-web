# GF3044 赛道表面到车轮接触模式

本分支把已证实的 `TexProperty.road@surface` 标签导出为面级 sidecar，并在每个 2 ms
子步用四个真实悬架探点选择 `0xA39040` 的 surface mode。默认 WASM 开关、默认物理、
碰撞几何和 186 条可比赛道分类均未改变。

## 1. 可比赛道交集

- 可比赛道目录：[`public/assets/tracks.json`](../public/assets/tracks.json)，共 186 条。
- 面级 sidecar：[`src/game/surface-mesh-ranges.json`](../src/game/surface-mesh-ranges.json)。
- 导出脚本：[`scripts/gf3044/surface_modes.py`](../scripts/gf3044/surface_modes.py)。

sidecar 中有 `surface=slip` 的赛道只有 3 条：

| 赛道 | `docs/track-export/manifest.json` 状态 | 186 可比赛 | 结论 |
|---|---|---:|---|
| `factory_R01` | `exported`, route `ok` | 是 | F5 验收赛道 |
| `factory_I07` | `exported`, route `ok` | 是 | 第二条真实 `slip` 对照 |
| `factory_I02` | `assets_only`, route `unsupported_course_gap` | 否 | 只做离线三角/接触夹具 |

因此 186 条可比赛 ID 与已证实 `surface` 属性的交集是
`{factory_I07, factory_R01}`。两条都可正常发车；F5 使用 `factory_R01`。

为避免只看 sidecar 采样偏差，另做了全量源扫描：186 条目录中有 180 条能找到
`track_<source>/track.1s`，逐条解析 `TexProperty.property/road`，只有
`factory_I07` 和 `factory_R01` 出现 `surface=slip`。缺失源的 6 条是
`village`、`forest`、`desert`、`ice`、`castle_R02`、`village_R14`；四条旧图没有面级
sidecar，继续 mode 0 回退，另外两条也没有本目录的 `slip` 证据。该求交由
`tests/test_gf3044_surface_modes.py::test_playable_catalog_surface_scan_finds_only_the_two_slip_tracks`
重跑。全量扫描同时发现 `beach_I03` 也有 `bcharge` 事件标签，但它仍无 mode 映射。

`factory_I02` 不能作为普通 F5 门槛：manifest 明确记录 ToRoad 记录 `41→2` 接缝
`81.5535 m`，`alignment=0.6701`、`forwardDot=-0.00392`，route 状态为
`unsupported_course_gap`。它的已知 `slip` 三角只用于验证导出三角与轮胎接触链路：

- 位置 `x=834.429423, y=56.4860916, z=-451.7044271`
- mesh `28`，`firstIndex=12`，三角 `[13,14,15]`，`faceKey=28:12`
- `surface=slip`，`surfaceMode=2`

## 2. 面级映射

脚本只把有原生证据的 `slip` 映射为 mode 2；`bcharge`/`bcharget` 是加速带事件
标签，不映射车辆模式。未按主题、文件名或贴图猜 mode。

| 赛道 | mesh | 三角范围 | surface | mode | 源 |
|---|---:|---|---|---:|---|
| `factory_I02` | 28 | 6+6, 12+63, 75+12 | `slip` | 2 | `road.surface=slip` |
| `factory_I02` | 91 | 0+12 | `slip` | 2 | `road.surface=slip` |
| `factory_I07` | 24 | 0+24, 24+6 | `slip` | 2 | `road.surface=slip` |
| `factory_R01` | 29 | 0+87 | `slip` | 2 | `road.surface=slip` |
| `beach_R03` | 131 | 0+18, 18+42, 60+36 | `bcharge` | 无 | 事件标签 |
| `beach_R03` | 132 | 0+12, 12+12, 24+12 | `bcharge` | 无 | 事件标签 |
| `beach_R03` | 144 | 6+18 | `bcharget` | 无 | 事件标签 |

`factory_R01` 的源记录在
[`docs/track-export/collision/factory_R01/collision.json`](track-export/collision/factory_R01/collision.json)：
mesh `29`、`firstIndex=0`、`indexCount=87`、节点 `RoadObj04@s1`、纹理
`fa_m_n_road`，`road.attributes` 为 `surface=slip`。

mode 1 在 GF3044 中没有同版实测记录，`Gf3044VehicleKernel.supportsSurface(1)` 仍返回
`false`，继续走 TS 回退；没有为 mode 1 编造任何行值。

## 3. 车轮接触选择

每个子步在 `vehicle.ts` 的同一组悬架探点采样，顺序固定为 `FR`、`FL`、`RR`、`RL`。
选面复用原有 `groundHeight` 的 cell 候选顺序、最近高度和 overlay 优先级；接触结果
携带：

- `mesh`、`firstIndex`、`triangleOrdinal`、`faceKey`
- `surface`、`surfaceMode`
- `cellOrder`、`considered`

取第一个带显式 `surfaceMode` 的车轮；没有车轮显式 mode 时再使用采样器显式值；两者
都没有则为 mode 0，来源记为 `default`。本次 `factory_R01` 命中时四轮均在
`faceKey=29:18`，选中轮为 `FR`（index 0），`cellOrder=2`、`considered=1`。

## 4. F5 与真实接触

正常入口：`?gf3044Wasm=1` 打开页面，菜单选择棉花糖 `cotton6` 和
`factory_R01`，真实按 `F5` 发车。起跑线先采到普通地面 `mode=0`、
`modeSource=default`。

为跳过 5.7 km 到面的驾驶，测试在 F5 之后把车辆定位到路点 `s=2933.559`
（`x=1141.4613, y=87.5072144, z=-378.0765`），再按 `ArrowUp`。这是测试定位，
不是自然整圈；模式选择仍由四轮真实接触产生。

首个命中：

- 时间约 `2.2 s`（本轮最终复跑 `2.232 s`，子步 `1116`）
- `faceKey=29:18`，`surface=slip`
- `mode=2`，`modeSource=wheel-contact`
- `selectedWheel=0`（FR），四轮同面
- `wasm.executed=true`
- 首个子步 `64.8000000 → 64.7802490 km/h`，`delta=-0.0197510 km/h`

该次采样统计：58 个显式 mode 2，全部来自车轮接触；1116 个无属性普通地面样本保持
mode 0 回退。更早一次同路径复跑采到 83 个显式样本；计数取决于 trace 起点与定位帧，
首个命中面、轮、模式和首子步速度差不变。

截图（本机证据，不入库）：

- `/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/gf3044-surface-runtime/factory_R01-f5-start-line.png`
- `/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/gf3044-surface-runtime/factory_R01-f5-slip-contact.png`

## 5. 1.4951 km/h 差距归因

分解实验使用同一合成采样输入，接触完全相同：

| 项 | 最大差 |
|---|---:|
| TS mode 0 vs WASM mode 0（算法/f32） | `1.7e-6 km/h` |
| 总差 | `1.4951099 km/h` |
| mode 2 中性行分支 | `1.6054430 km/h` |
| 行参数 | `0.1854640 km/h` |

`deltaTotal = deltaBranch + deltaParams` 逐步成立。差距主要是 mode 2 的 raw steer +
blend 分支，参数项较小且与分支符号相反；不是接触选面，也不是容差。没有通过放宽
容差收口。

数据：

- [`experiments/gf3044-ab/surface-decomposition-summary.json`](../experiments/gf3044-ab/surface-decomposition-summary.json)
- [`experiments/gf3044-ab/surface-decomposition.csv`](../experiments/gf3044-ab/surface-decomposition.csv)

## 6. 兼容与验证

- 没有 sidecar/extras 的旧导出：`surfaceMode` 为 `undefined`，行为仍是 mode 0。
- `groundHeight` 与新的 `groundContact` 在 `village` 1661、`factory_R01` 2287、
  `factory_I07` 1255 个路线点上选面高度完全相等。
- 默认 WASM 开关仍关闭；本分支只新增可选数据链。
- 没有改几何、碰撞三角形、路线或可比赛道分类。

复现：

```bash
python3 -B -m unittest tests.test_gf3044_surface_modes -v
npx playwright test tests/gf3044-surface-runtime.spec.ts \
  tests/gf3044-surface-decomposition.spec.ts --workers=1 --reporter=line
npx tsc --noEmit
npm run build
node scripts/audit-tracks.mjs
```

## 7. 未验证项

- 没有从起跑线自然驾驶到 slip 面并完成整圈；F5 后使用测试定位到已证面。
- mode 1 没有 GF3044 同版实测记录，未实现。
- 没有在 Windows 原机重新采 `factory_R01` 的逐帧 mode 2 trace；当前 mode 2 行值来自
  已记录的静态/ P3563 代理证据。
- `factory_I07` 只有接触面验证，没有 F5 驾驶验收。
