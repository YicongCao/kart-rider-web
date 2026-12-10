# GF3044 作者陡坡接地

`fairy_I02` 的原包 `Object49@s0`（mesh 29，首索引 267、273）覆盖 s850–875
的下行主路。两个三角面均继承空 `<road/>`，`|normal.y|` 为
`0.564284`、`0.564271`，对应 55.647°、55.648°。源节点、顶点与坡前坡后采样
见 `experiments/gf3044-theme-ground/residual-diagnosis.json`。可用
`scripts/gf3044/diagnose_theme_ground_residual.py --data <解包目录>` 重算。

原包 `track.1s` SHA-256 为 `05aabb233801ef134bf7389f61d725f37f64911132d9addb67a172121b1fd455`。
对应发布的 `track.bin` SHA-256 为 `f3e7ff7afdd9f9c951358e6dab78ef7dc2b51a7ee440789840490941f9620e8f`。
运行时从 `src/game/gf3044-steep-road-faces.json` 读取这些已核实的索引，
让这些三角形参加现有地面查询和顶面扫掠。显式碰撞补充条目的优先级更高。
普通面的 `FLOOR_NORMAL_Y=0.65` 和选层规则继续沿用。

## 正常练习房

同 `test/course-autopilot-efficiency@812bf88f`、同棉花糖 C1 / `cn-s7`，
普通菜单选 `fairy_I02` 按 F5。两次均关闭 DJ。

| 对照 | 首次复位 | 原坡经过 | 结果 |
|---|---|---|---|
| `234b2eec` 地面分类 | s881.30，y87.272 | 坠过陡坡 | 45.328 s，0/3 圈，4 复位 |
| 两面启用 | s1742.83，y95.816 | s855.80 至 878.19 均接地、0 碰撞 | 78.042 s，0/3 圈，4 复位 |

候选车辆沿作者面降到 s874.72 / y103.009，s878.19 回到全接触，之后驾过原卡点。
新首复位在 `(690.02,95.816,-542.86)`，邻近 `Plane3768@s0`（mesh 0，
first 0/count 24）的 `DJ0/-50/43`。该源面在 y112.445–114.348，这次车在
DJ 面前已低于其高度。飞抵装置的上游轨迹和全圈仍需单独验证。
原始归档位于 `/Volumes/SNDK/private-tmp/gf3044-authored-steep-road-fairy`
及同名 `-control` 目录。

41 项 Playwright 验证包含两个作者坡面的接地/顶面扫掠、从坡下向上扫掠的反例、
nemo x515 真墙、x523 上下层、旧桥下净空、原包护栏和 forest/ice 的上坡落地。
另跑 `npx tsc --noEmit`、`npm run build` 和 `git diff --check`。

## 作者坡面与 DJ 组合

组合产品树为 `33ce2ed1028471284bda5002825ea9a2a3c9403c`。以冻结 DJ
`17e7bc5cf445488db89378db999a2a2734f4cf51` 为基线，叠加 `d08cffb5`
作者坡实现和 `3ae2bbe2` 证据。`track.gltf`、`track.bin`、`route.json`、
DJ 数据和写回逻辑沿用冻结版本。

独立服务 `127.0.0.1:55375` 普通练习房选图后 F5。棉花糖 C1、`cn-s7`，
用冻结 DJ 验收所用 `34ed5b54` 键盘司机，巡航目标 44 m/s。A/B 各局都由
这一司机真实发送键盘事件，独立场次的具体帧时会随轨迹变化。

| 局 | 圈门和结局 | 复位 / 执行 |
|---|---|---|
| Fairy 四参数 | 75.512 / 150.574 / 225.636 s，9 撞，成绩后回房 | 3 次板前复位，3 次 WASM 赋值、450 次冷却 |
| Fairy 四参数，四轮观测 | 75.862 / 150.990 / 225.688 s，8 撞，成绩后回房 | 3 次板前复位，3 次 WASM 赋值、450 次冷却，TS 计数均为 0 |
| Fairy 保留驾驶和相机，关闭 DJ | 77.488 s，0/3，3 撞 | 1 次板前离线复位，之后 s1802 附近 4 次复位，四类执行计数为 0 |
| Beach 四参数 | 309.586 s，3/3，0 撞 0 复位，成绩后回房 | 四类执行计数为 0 |

四轮观测记录 `computeSupport` 实际传入的轮位、探测参考高度和上限，以及查询
返回的地面。脚本另读同 XZ 的作者 DJ 覆盖，按原包顶点匹配支撑高度。独立场次
第一次跨 s853–894 时腾空，通过后继续到板前；旧版 3.1 驾驶记录的贴坡下行和
定向坡面扫掠测试是实际接地的证据。新版较快的轨迹不能单独用来证明每圈轮胎
压在 55.65° 的两块三角面上。

三次压板均由 0 号轮首先触发。源 `Plane3768@s0`（mesh 0 / first 6）带
`road.surface=DJ0/-50/43`，四轮都活动且与同一三角面同高。

| 圈 | 压板时刻及 s | 四轮支撑 y，按探测顺序 | 赋值前速度 m/s | 落地 |
|---|---|---|---|---|
| 1 | 63.398 s / 1761.35 | 112.984 / 112.994 / 112.945 / 112.956 | `(-0.067,1.670,41.622)` | 64.494 s，s1828.33，y124.916 |
| 2 | 138.634 s / 1758.79 | 112.917 / 112.927 / 112.878 / 112.888 | `(-0.061,1.560,37.830)` | 139.724 s，s1825.96，y125.035 |
| 3 | 213.296 s / 1758.35 | 112.898 / 112.909 / 112.860 / 112.870 | `(-0.060,1.532,36.865)` | 214.388 s，s1825.52，y125.035 |

每次原始写回为 `(0,43,50)` m/s，当前 2 ms 子步末为 `(0,42.8824,50)` m/s，
赋值冷却 `0.30000001192092896` 秒。关闭 DJ 的同司机样本也落到板所在高度并
以普通地面驶过一段，随后跌到对岸上层之下。例如 65.194 s 复位前，四轮支撑
均空，探测上限为 y97.935–99.422，后两轮在路线层旁的已发布地面为
y108.751 和 y108.768。原包约 y101.218 的 `Object37@s0` 带 `리셋`，保留复位语义。

| 四参数复位时刻 | 复位姿态 x/y/z m | 复位前四轮 | 复位后首个四轮支撑 |
|---|---|---|---|
| 59.096 s | `(718.786,111.148,-564.230)` | 四轮空 | `Object07@s0`，各 y122.413 |
| 134.392 s | `(716.108,111.935,-573.233)` | 四轮空 | `Object07@s0`，各 y122.413 |
| 209.222 s | `(722.901,117.345,-577.050)` | 四轮空 | `Object07@s0`，各 y122.413 |

复位姿态取 `resetPose` 调用边界，前次四轮样本最多相隔 40 ms 左右。三次都发生
在板前，路线中心约 x690.33。对照首跑的第三圈，s1586.89 起右偏从 12.25 m
增至 s1668.74 的 25.06 m，支撑接触降为零。原包车轮投影在复位点没有
y122 的原路面，部分轮下只有较低的 `Sphere42@s0` 或 `리셋` 候选。
回到中心后每圈都自然压中 DJ 并过圈门。已将板前键控偏离交司机复核，当前
组合保留原包悬崖、墙和选层。独立的 `a364ac4a` 司机样本在 s1285.61
接地、一次撞击后停滞，未抵达板前，单列为司机差异。

### 复跑和归档

在隔离端口启动 Vite，导出两个已推送的原观测脚本：

```sh
npx vite --host 127.0.0.1 --port 55375 --strictPort
```

```sh
git show 484f6f1b:experiments/gf3044-direction-jump/observe-race.mjs > /tmp/gf3044-dj-observer.mjs
git show 34ed5b5495eeb9bd1aabf45703bd327471396af9:scripts/audit-course-finish.mjs > /tmp/gf3044-course-driver.mjs
GF3044_WHEEL_SPANS='[[830,896],[1690,1855]]' node experiments/gf3044-track-mechanics/observe-wheel-path.mjs \
  /tmp/gf3044-dj-observer.mjs /tmp/gf3044-course-driver.mjs 44 \
  --url='http://127.0.0.1:55375/?gf3044Wasm=1&gf3044WasmCamera=1&gf3044DirectionJump=1&gf3044WasmTrackMechanics=1' \
  --ids=fairy_I02 --jobs=1 --attempts=1 --seconds=450 --reset-loop=4 --out=<empty-output-dir>
python3 experiments/gf3044-track-mechanics/match-wheel-surfaces.py \
  <GF3044-unpacked-Data>/track_fairy_I02/track.1s <empty-output-dir>/fairy_I02.json <empty-output-dir>/source-layers.json
```

普通赛程、四轮观测、原包逐轮匹配和截图归档在
`/Volumes/SNDK/private-tmp/gf3044-fairy-dj-races`。碰撞、作者坡、Nemo 真墙、
桥下选层和上坡落地共 42 项定向测试通过，`npm run build` 与 diff 检查通过。
