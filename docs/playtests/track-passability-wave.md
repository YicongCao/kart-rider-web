# 2026-12-15 计时赛通行性复查

本轮用同一版司机重测两个产品版本。按比赛目录去重，两轮各 186 图，另有 38 图仅资产。加速模式下能出成绩并回房的地图从 43 增至 58。逐图分级改善 15、持平 171、退化 0，原 34 张 A 和 9 张 B 均保留原级。仍有 128 张 C。

| 产品与模式 | 图 / 尝试 | A | B 首试异常 | B 重试完赛 | C 复位循环 | C 停滞 | C 超时 | C 运行错误 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 指定主线，WASM 20 ms | 186 / 330 | 34 | 8 | 1 | 115 | 24 | 3 | 1 |
| 候选，WASM 20 ms | 186 / 315 | 45 | 12 | 1 | 101 | 24 | 3 | 0 |
| 候选，默认 URL 正常帧率抽查 | 33 / 41 | 14 | 11 | 1 | 6 | 1 | 0 | 0 |

- 指定主线 `5dd96a090b0ee85d758406e602ea42f6e88a1670`，仅带入本轮巡检脚本。候选产品 `ec6640e92bdf606510999723fbfd9cbb0b82ff5a`。旧版 6aff9751、早期试验和中断批次均排除在统计外。
- 司机 3.7.0 的 SHA-256 为 `365c2c888a83f0449cf252c4f10e207ef4548944f31eaa74c66f14248836f818`。局部通道运行时 SHA-256 依次为 `2f179fa4a68d868ce3098b221c841a1cbacbc9cad6dc683a552d23de9dac08a9` 和 `1e38e0d76db84cde088e9e29efbbc800f766ab8615cce63c3cb881ff8fb3c683`。
- 本机 Chrome 打开独立回环端口的计时赛静态包。两版都直接进练习房，选图确认，核对棉花糖 C1、标准档 `cn-s7`，按 F5 倒数。司机只发方向键，首试 44 m/s，失败从起点以 23 m/s 重试。两轮全量均使用 `?gf3044Wasm=1` 和 20 ms 帧推进。
- 按 `practiceLapRule` 核对逐圈时间、出成绩、回房和运行错误。A 要求首试无碰撞、复位或沿途异常。B 包含带异常的首试完赛和重试完赛。其余计 C。复位循环按同圈无进展，45 秒内至少 5 次、落点水平差至多 7 m、里程差至多 18 m。按 `audit-passages` 的 grade 汇总，司机原始 PASS 仍可能有碰撞。
- 新入口预览另测 `ui-smoke/`。当时入口分支未提交的静态包由 `ui.sha256` 标识。点击“单人计时赛”后运河 3/3、高速公路 2/2 均零碰撞零复位回房。正式合流版的入口和静态验证还需复验，`verify-time-trial.mjs` 由入口分支维护。

## 19 张图的支撑面与整场结果

源文件在外层 `work/gf-tracks-cache/unpacked/track_<id>/track.1s`。已发布的网格含原始几何，部分作者声明的实色静态路面未纳入 `mesh.extras.roadRanges`。从[逐节点清单](../../scripts/gf3044/reviewed_road_sections.py)复核源 SHA、节点路径、纹理、有效 road 属性、三角序号和朝上法向，补回 542 面。逐图字节和摘要见 [manifest](../track-export/manifest.json) 中的 `reviewedRoads`。场景差异限于支撑面索引。机关行为仍待实机取证。

19 图基线均为复位循环。下表的首复位里程单位为米，取加速模式 44 m/s 首试，横线表示全程无复位。三项计数按碰撞、复位、沿途异常排列。两种配置均有 11 张 A、4 张 B、4 张 C。

| 图号 | 补面 | 原首复位 | 新首复位 | 加速分级与圈数 | 加速计数 | 默认分级与圈数 | 默认计数 |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| china_I01 | 7 | 2.21 | 253.8 | C 0/3 | 0/5/0 | C 0/3 | 0/5/0 |
| china_I02 | 53 | 571.75 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| china_I03 | 2 | 1632.17 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| china_I04 | 80 | 0.03 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| china_I07 | 46 | 190.65 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| china_I08 | 53 | 571.75 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| china_I10 | 90 | 370.38 | — | A 2/2 | 0/0/0 | A 2/2 | 0/0/0 |
| desert_I05 | 20 | 687.54 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| factory_I06 | 8 | 619.61 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| gold_I06 | 22 | 469.46 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| moonhill_I01 | 4 | 0.03 | 928.56 | C 0/3 | 0/5/0 | C 0/3 | 0/5/0 |
| moonhill_I04 | 6 | 1753.81 | — | A 3/3 | 0/0/0 | A 3/3 | 0/0/0 |
| moonhill_R01 | 8 | 8.82 | 1940.83 | C 0/2 | 0/5/0 | C 0/2 | 0/5/0 |
| nymph_I03 | 36 | 1020.52 | 1020.52 | B 3/3 | 5/3/3 | B 3/3 | 12/3/3 |
| pirate_R01 | 3 | 3697.56 | — | A 2/2 | 0/0/0 | A 2/2 | 0/0/0 |
| tomb_I02 | 38 | 64.56 | 168.85 | B 3/3 | 0/3/0 | B 3/3 | 0/3/0 |
| village_I07 | 8 | 703.61 | 868.46 | B 3/3 | 0/6/3 | B 3/3 | 0/6/2 |
| village_R04 | 46 | 1803.08 | 1803.08 | B 2/2 | 2/2/0 | B 2/2 | 1/2/0 |
| world_I04 | 12 | 0.03 | 323.75 | C 0/2 | 0/5/0 | C 0/2 | 0/5/0 |

- 同键对照用基线方向键重放到原首复位后第 15 帧，逐事件比对通过。17 图在该窗口内消除复位，`nymph_I03`、`village_R04` 首复位仍在。整场为各自闭环驾驶，四张 B 都有复位。四张 C 只改善起步，后续仍循环。
- 542 个新面静态采样都落在作者高度 ±0.02 m 内，相同 XZ 位置另查 204 个异层支撑样本，丢失 0。逐桥双层实驾仍待独立验收。前 20 m 首次复位的循环图从 7 降到 2，剩余 `ice_I02`、`ice_R02` 的 MASK 支撑候选需补纹理 alpha 证据。

## 重点复现与剩余问题

- `world_I03` 原首复位从 415.01 m 回到 354.99 m，台阶两层高 40.613 / 42.011 m，车速冲至 2840.34 m/s，随后出现非有限状态和音频 playbackRate 错误。TS 自动复位在已有 50 m 助跑段末端按四轮位置核对同层支撑，沿用悬架 0.65 m 台阶限值，落点后移到 352.76 m。候选首试最高 45.91 m/s，整场错误消失，仍 C。另开方向跳板时首复位移到 845.70 m，仍循环。此项是 Web 复现与修正，缺原版逐帧对照。
- `village_I01` 首试 1493.26 m 撞钟楼坡口，两档均停滞。离线前探 0.05 m，源 `Road12+@s0` 节点 #490 对应 mesh 36 的 first 24、27，任去一面仍命中，同时移除才消失。坡口碰撞处理待核。
- `ice` 首试在 1370.90 m 撞对岸，约 1367.36 m 复位至 1304.90 m。离线前探 0.2 m，移除 mesh 14 first 390 后命中消失。用旧图 `work/unpacked/track_ice_R01/track.1s` 三顶点反查到 `RoadObj01@s11` #258 的第 130 号三角。默认正常帧率一次 349.282 秒、2/2、A。默认 20 ms 和显式 WASM 正常帧率也各复现循环，稳定性待查。两图隔离试验只在离线探针执行。
- 旧四图加速回归为 `village`、`forest` A，`desert` 超时，`ice` 复位循环。24 张停滞中 22 张记录到碰撞，3 张超时都有复位。原因需逐图核实。

### 加速模式的 B 和 C 清单

B 首试带异常共 12 张，另有 `nymph_I02` 降速重试才成功。

~~~text
castle_I01 china_I05 factory_R01 mine_S03 northeu_I03 nymph_I03
tomb_I02 village_I05 village_I06 village_I07 village_R04 world_R04
~~~

~~~text
复位循环 101
beach_I02 beach_R03 brodi_I01 brodi_R01 castle_I02 castle_I03 castle_I04 castle_I05
castle_R01 castle_R02 china_I01 china_I06 china_R01 china_R02 china_R03 china_R08
desert_I03 desert_I06 desert_I08 desert_I09 factory_I03 factory_I05 factory_I07 factory_R02
fairy_I02 fairy_I03 fairy_R02 fairy_R03 forest_I02 forest_I06 forest_R05 gold_I02
gold_I05 gold_R01 gold_R02 ice ice_I02 ice_I04 ice_I06 ice_R02
jurassic_I02 jurassic_R01 jurassic_R03 mechanic_R01 mine_I01 mine_I02 mine_I03 mine_I04
mine_I05 mine_R02 mine_R03 moonhill_I01 moonhill_I02 moonhill_I05 moonhill_R01 moonhill_R02
nemo_I01 nemo_I02 nemo_I03 nemo_R03 northeu_I04 northeu_I05 northeu_I06 northeu_I07
northeu_I08 northeu_I09 nymph_I01 nymph_R01 nymph_R02 pirate_I01 pirate_I02 pirate_I03
pirate_I04 pirate_I05 pirate_R02 pirate_R03 steam_I01 steam_R02 sword_R02 tomb_I03
tomb_I04 tomb_I05 tomb_R02 tomb_R03 village_C01 village_I08 village_I12 village_R02
village_R05 village_R07 village_R10 village_R12 village_R14 wkc_R05 world_I01 world_I02
world_I03 world_I04 world_R03 world_R05 world_R10

停滞 24
beach_I03 brodi_I02 china_R04 china_R10 desert_I01 desert_R02 factory_I01 factory_R03
fairy_I05 forest_I01 ice_I05 ice_R03 mechanic_I01 mine_C04 mine_R04 moonhill_I03
northeu_R02 steam_R01 tomb_I06 village_I01 village_R03 village_R06 wkc_R01 world_I05

超时 3
desert desert_I07 jurassic_R04
~~~

正常帧率另测上述 19 图、原 9 张 B、运河和高速公路、钟楼、希腊假日、冰山滑雪场。运河 3/3、高速公路 2/2 均 A。原 9 张 B 中 `nymph_I02` 首试循环、重试停滞，`factory_R01` 降速才完赛，其余 7 张首试带异常完赛。其余 153 图的默认帧率表现待验。

### 分岔和联机边界

29 图共 81 条正式分支，两轮各有 4 条被整场尝试经过、41 条局部通过、10 条只验内部、26 条待查。候选另有 259 条未列入分支的候选段、974 个未验证通道。局部试车仍有两处非有限状态，分别为 `desert_I05` branch #2 和 `forest_R05` split #3。前者主路线整场 A，分岔仍待查。联机构建目录 20 图、1424 车，新增完赛图仅列入复查队列，八车起跑、复位、出口、逐圈步号和整场仍需独立验收。

## 证据与复跑

证据根目录为外层 `work/playtests/experience-wave-20261215/maps/`。

- `comparison.tsv` 按图列出基线、候选、默认复验、分级变化、首异常、未在整场尝试经过的分岔和候选段数。原始数据在 `fresh/`、`candidate/`、`realtime/` 的 `run.json`、`<id>.json`、终点或失败截图、回房截图和同名目录旁的日志。静态文件清单见 `baseline.sha256`、`candidate.sha256`。首个中止的 `baseline/` 已排除。
- `factory_R03` 候选首次 44 m/s 截图缺失，补证在 `factory-rerun/factory_R03-44.png`。同版两档复跑均停滞，输入与 travel 逐条相同，低频 trace 有差异。原始记录保留。校验脚本 `matrix.py`、`compare.py` 及 `validation.log` 记录核验过程。
- `fresh-passages/` 与 `candidate-passages/` 各含 `summary.json`、`tracks.tsv`、`branches.tsv`、`passages.tsv`、`unlisted.tsv`、`local-faults.tsv`。源核验见 `source-check.log`、`layers.json`。同键窗口见 `same-input/<id>.json` 和 `replay.log`。墙体定位见 `walls.json`、`wall-source.json`、`ice-source.json`。额外对照见 `jump-check/`、`ice-default20/`、`ice-wasm-raf/`。

在外层 `.worktrees/<独立检出>` 下安装依赖。基线复测时从候选取 `scripts/audit-course-finish.mjs`、`scripts/audit-passages.mjs`、`scripts/support/passage-runtime.ts` 三个巡检文件，保留基线产品与 HEAD。全量命令自动分配回环端口和临时输出目录。遇到非 A 结果巡检退出码为 1，检查 TOTAL 和汇总文件。

~~~sh
npm ci
npm run audit:passability -- --jobs=3 \
  --meta=../../work/gf-tracks-cache/scenes \
  --meta=../../work/gf3044-ui/native-course-cache/rho5/a837f310142e61ddf82977ce14c2920dfcf846e0abba531f80b094641e5c5f4e/scenes
python3 scripts/gf3044/reviewed_road_sections.py --data ../../work/gf-tracks-cache/unpacked
~~~

正常帧率使用 `npm run build:time-trial` 后的 `dist-time-trial`，以独立回环端口静态托管，将根地址填入 `TRIAL_URL`，每次指定全新目录。

~~~sh
node scripts/audit-course-finish.mjs --url="$TRIAL_URL" --jobs=6 \
  --revision="$(git rev-parse HEAD)" --out="$(mktemp -d)" \
  --ids=world_I03,china_I04,village_I04,village,ice,village_I01,china_I01,china_I02,china_I03,china_I07,china_I08,china_I10,desert_I05,factory_I06,gold_I06,moonhill_I01,moonhill_I04,moonhill_R01,nymph_I03,pirate_R01,tomb_I02,village_I07,village_R04,world_I04,mine_S03,village_I06,castle_I01,nymph_I02,china_I05,northeu_I03,village_I05,world_R04,factory_R01
~~~

## 开发自验

`npx tsc --noEmit`、`npm run build`、`npm run build:time-trial`、`node scripts/verify-time-trial.mjs`、`npm run build:online` 均通过。静态验证覆盖 2222 个 GLB、186 图和两份装备目录。候选整场与默认复验均无脚本捕获的控制台错误、页面异常或 HTTP 4xx/5xx。

定向 Playwright 57/57，范围见 `test.log` 的 course-recovery、passage-audit、gf3044-collision、gf3044-direction-jump-probe 和 gf3044-town-finger-bridge。Python 路面测试 9/9，batch05 源面测试 4/4。后者在基线和候选上均遇到预期列表与实际元组类型不一致，修正测试期望类型后通过，三段索引与属性断言值一致。

全量 `npx playwright test --workers=1 --reporter=line` 的执行记录见 `all-tests.log`。报告提交时仍在执行。合流前还需测试部在精确提交的干净检出中独立验收。
