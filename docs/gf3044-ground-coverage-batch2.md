# GF3044 跨主题路面覆盖第二批

## 范围与基线

本批把 7601e164 已提交的通用源路面规则扩展到 4 张不同主题的失败图：
`jurassic_I01`（侏罗纪）、`forest_I07`（森林）、`fairy_I04`（童话）、
`village_I06`（城镇）。目标不是按图名补地面，而是只补原场景
`<road/>` 已声明、且与 route 采样同高（≤1 m）的作者路面三角。

- 试玩基线：`65b6ee51711b84d87e65e72a444d62f6becc7f69`。
- 分支：`feat/gf3044-ground-coverage-batch2`。
- 工作树：`/Volumes/SNDK/private-tmp/gf3044-ground-batch-worktree`。
- 规则源提交：`234b2eecf7e39340c6ee840b625b8d4cb2a7b315`（7601e164）。
- 导入脚本 blob：`scripts/gf3044/patch_ground_ranges.py`，
  SHA-256 `9f1b5c630725a8a3909e6e4c6529378aa781d0c14cab476a7b73d3591d2c3e15`，
  与 `234b2eec` 中的文件逐字节相同。

只改 `public/assets/tracks/<id>/track.gltf` 的 `mesh.extras.roadRanges`。
没有改几何、`track.bin`、`route.json`、碰撞运行时、车辆、相机、HUD 或
Windows 客户端。

## 选图方法

1. 从 `kart-course-autopilot-runs/65b6ee51-20261210/ledger.json` 取失败图的
   首个 reset `s`；从 `route_ground_audit.json` 的 `missing_examples` 中取
   带源 `<road/>` 的缺失路面例子，按 route 点与例子的 XZ/Y 距离排序。
2. 24 图首跑基线先筛出 `jurassic_I01`；其余候选的首复位点不是平面缺口
   （桥下低层、落差点、跳跃、已覆盖地面或没有源 `<road/>`），因此扩展到
   同一 148 图台账的其他失败图，但仍只使用现有审计和同一规则，不做全库重烘。
3. 对候选在内存中先跑规则：首复位 route 点必须从“1 m 内无地面”变成
   “1 m 内有地面”，且残差缺口尽量小；只有这样的图才进入真实 F5。

排除范围：7601e164 的 `beach_I01`、`castle_I01`、`fairy_I02`、`nemo_I01`、
`pirate_R01`（其中前四图已写入其分支），以及 `village_I01`（钟楼）和
`china_C01`（司机组）。本批不修改上述图。

## 四图增量

来源报告：`experiments/gf3044-ground-batch/final-baseline-report.json`。
报告由 `234b2eec` 脚本在 `65b6ee51` 的基线 glTF 上重放生成；重放后的四个
`track.gltf` 与分支内文件逐字节相同。

| 地图 | 路线采样 | 补后残差缺口 | 新增三角 | 移除三角 | 源节点/纹理 |
|---|---:|---:|---:|---:|---|
| `jurassic_I01` | 5,024 | 26 | 17（mesh 72/74/77） | 0 | `Object274364502@s0` / `ds_br_00`；`Object274364504@s0` / `ds_v_bott_00`；`Object274366551@s0` / `ds_side` |
| `forest_I07` | 4,085 | 0 | 8（mesh 39） | 0 | `Box43@s0` / `f_overpass01` |
| `fairy_I04` | 4,080 | 0 | 5（mesh 43/85） | 0 | `Plane4206@s0` / `fai_fence_j_다리`；`Object274356936@s0` / `fai_ob_4차원_다리기둥` |
| `village_I06` | 4,337 | 0 | 10（mesh 85） | 0 | `Box01@s2` / `cement_19` |

“残差缺口”是路线采样点在源数据中没有同高作者路面可补的数量，不是本批新增的
缺口。四图均无移除；`jurassic_I01` 的 26 个残差不在本次三圈实际行驶的复位
路径上，真实 F5 已通过。

## 真实 F5 对照

司机使用与 65b6ee51 台账相同的 `f3126f58…`（同车 `cotton1`、`cn-s7`）。
真实入口为普通菜单 → 选择赛道 → F5，不使用 debug setter 或直接 install。
测试服务为隔离静态预览 `127.0.0.1:58321`，`serve-fixed.mjs` 在启动时断言
实际监听地址；2 个 worker，未占用 5173/4178/5188/54382。

负对照为 65b6ee51 台账中同司机、同车的原始 F5 记录；下表“基线”列来自
`ledger.json` 及其引用的 result JSON。

| 地图 | 基线 | 本批 F5 | 结论 |
|---|---|---|---|
| `jurassic_I01` | 0/3 圈，23.976 s，4 复位，首复位 s466.06 | 3/3 圈，235.740 s，0 撞 0 复位，成绩显示并回房 | PASS |
| `forest_I07` | 0/3 圈，15.680 s，4 复位，首复位 s234.68 | 3/3 圈，189.274 s，0 撞 0 复位，成绩显示并回房 | PASS |
| `fairy_I04` | 0/3 圈，19.212 s，4 复位，首复位 s281.13 | 3/3 圈，201.642 s，0 撞 0 复位，成绩显示并回房 | PASS |
| `village_I06` | 0/3 圈，299.872 s timeout，86 复位，首复位 s492.71 | 3/3 圈，251.956 s，3 撞 0 复位，成绩显示并回房 | PASS |

四份结果均为 `errors: []`，`finishDisplayed: true`，`returnedToRoom: true`。
`village_I06` 的 3 次碰撞不影响“0 复位、完整三圈、成绩回房”的本批验收口径，
但不应被表述为无碰撞。

本次另在 `127.0.0.1:58322` 用基线 65b6ee51 的发布 dist 跑 `jurassic_I01`
负例：同司机 1 worker，结果 `repeated-respawn`、0/3 圈、4 复位、首复位
s467.11，与台账一致。负例原始结果和哈希同样在 `provenance.json`。

原始结果与哈希见
`experiments/gf3044-ground-batch/provenance.json`；前后对照见
`experiments/gf3044-ground-batch/f5-comparison.json`。

## 未进入候选的失败边界

- `nymph_I01`、`steam_I01`、`world_I01`：首缺口补上后，在更后段落入低于
  route 的桥/坡面；源数据只有更低层路面或没有候选，不属于“同高平面缺口”。
- `pirate_I01`：首缺口补上后出现 273 m/s 峰值、23 次碰撞和 no-progress；
  不是路面覆盖能解释的轨迹问题。
- `mechanic_I01`、`mine_C04`、`gold_I05`、`gold_I06`、`ice_I06`、
  `village_I12`、`village_R04`、`sword_R02`：复位点已有 1 m 内地面或仍为
  非地面原因（碰撞/复位逻辑/层选），补面不能可靠消除复位。
- `fairy_R02`：复位点 4 m 内无地面，唯一源候选比 route 低 1.38 m，超过
  规则的 1 m 同高容差；没有擅自放宽阈值。
- `factory_I01`、`sword_I01` 等：首复位附近没有源 `<road/>` 候选。
- `desert`、`ice` 旧四图：解包目录没有 `track_<id>/track.1s` 源场景。

## 复现与验证

```sh
python3 -m unittest tests/test_gf3044_ground_ranges_batch2.py -v
GF3044_UNPACKED=/Volumes/SNDK/private-tmp/gf3044-unpacked-merged-1796806905 \
  python3 -m unittest tests/test_gf3044_ground_ranges_batch2.py -v
npx tsc --noEmit
npm run build
git diff --check
```

在已修的四图上运行共享脚本的 `--check` 应输出 `0 need changes`。基线重放
命令：

```sh
python3 scripts/gf3044/patch_ground_ranges.py \
  --data /Volumes/SNDK/private-tmp/gf3044-unpacked-merged-1796806905 \
  --assets /Volumes/SNDK/private-tmp/gf3044-ground-batch/baseline-assets \
  --ids jurassic_I01 forest_I07 fairy_I04 village_I06 \
  --write --report experiments/gf3044-ground-batch/final-baseline-report.json
```

## 未验证项

- 未合并 main，未做全量 Playwright 或 186 图矩阵；只验证了这 4 图。
- 只验证 `cotton1`、固定 2 ms 子步和自动键盘司机；未验证其他车型、帧率、
  回放、网络同步或真实玩家长测。
- 未在 Windows、5173/4178/5188/54382 或线上发布环境验证。
- `jurassic_I01` 仍有 26 个未补的路线采样缺口；本次三圈未触发，但不能据此
  宣称该图所有路线都无缺口。
