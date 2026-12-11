# 发布候选跨主题验收 · 535da124

**结论：发布候选尚不能判定通过。** 独立构建、版本核对、两图飞坡首个离散窗和调试菜单检查完成；指定四图中，钟楼与沙漠首轮未完赛。闭环司机及观测包装会注入运行时控制与采集代码，因此严格无注入的用户路径未验证，不能把司机失败直接归因产品。

## 版本与构建

- `origin/main` 回读及待验 SHA `535da124050fcd21f8ad024b01066de74e04c5d0`，tree `ca0524e39e261c13bdf5f8eb680f68e649a6d1b4`。独立 detached worktree，`npm run build` 通过，`git diff --check 7784027a 535da124` 通过。
- 相对 `7784027a0ec41806a47839c3263f5db034988f6d` 共八文件：`DRIFT-CURVE-PORT.md`、`WASM-CORE-PORT.md`、`docs/gf3044-drift-wasm-longitudinal.md`、`src/game/gf3044-wasm-drivetrain.ts`、`src/game/gf3044-wasm-stats.ts`、`src/game/vehicle.ts`、`tests/gf3044-wasm-drivetrain.spec.ts`，以及 `docs/gf3044-drive-camera-writer.md`。无其他运行时代码或 WASM 变更。
- 生产 `dist/index.html` SHA-256 `fdd5a3e99822d2f0f30548484eedddb0b56806fe1b3b85e7da606abf105c3ebc`；18821 个文件的 `dist-files.sha256` 清单本身 SHA-256 `f1ff25dfcadeea3df5fc63dbc8bb75137ab4af40663674bfa0c9502ac0b432c3`。完整逐文件路径、大小和哈希见 `release.json`，清单亦独立保存。

入口及动态 JS：

- `assets/GLTFLoader-CuDdOe4d.js`：`347797b20c1e6759198307d6d4090a9634fac55173a7ff2352020e13257b1206`
- `assets/gf3044-core-shadow-browser-C8WUWRxY.js`：`9c4350aac2959eb363d3e9bfb6a888041bf8eb809f3b161671f2b582b5e5aaac`
- `assets/gf3044-direction-jump-surfaces-CsLIHTSe.js`：`42d35970fe1518456f40520b90aa61b54f88e6bbd4b4952caf3a28fce9f8e65e`
- `assets/gf3044-drive-camera-browser-BsWj8TbS.js`：`28c4deaa01ce52c99e00e8d923f86d77ad3192b59ff47d9d0aa5575e1c184fb1`
- `assets/gf3044-frame-clock-browser-S8SSomyR.js`：`69ee97130faf04da9ce0a1846f23bb00ef4bf1c1bb07c9ecf968278eeb60e4b1`
- `assets/gf3044-native-attitude-browser-bXbMSG57.js`：`f35df912fae2ee490a67e9304d327784f00cc6c47db069df80b5b9818602d6dc`
- `assets/gf3044-wasm-browser-8tCQVbWS.js`：`ef12cc98a0d32937e1fd825faf1edea4f4050564b9425a7d3ae9eb7562f7624d`
- `assets/gf3044-wasm-gauge-browser-51IbFAXv.js`：`96ccd344cd8f187443228afd83b1328a2dc3ddcdae658aa9229d114c56f0b0b7`
- `assets/index-CGfjhtf3.js`：`23005b23c119addcefa1b85776f2ce25d92a96c57fca3773b894fb33905dd215`

## 默认参数：普通练习房 F5

cotton6R、cn-s7；Vite preview `127.0.0.1:56911`，严格端口。司机 3.5.0 读取暴露的游戏路线状态，发合成 KeyboardEvent；观测器包装 `resetVehicle` 与 WebAssembly API，并采集网络、console/pageerror。没有向车辆写入固定姿态或传送，但上述控制和包装属于运行时注入；人工实体键盘及严格无注入验收未覆盖。首次跑四图，失败后对钟楼和沙漠各补一次；高速公路因 ID/名称冲突补跑。

| 图 / 次数 | 结果（圈数 / 成绩 / 回房） | 碰撞 / 复位 | console/pageerror | WASM fetch / 实例化 / 执行 | 失败资源 |
|---|---|---|---|---|---|
| village_I01 首轮 | no-progress，0/3，无成绩，回房否 | 5 / 0 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/village_I01/music.ogg, net::ERR_ABORTED tracks/village_I01/music.ogg |
| village_I01 补跑 | no-progress，0/3，无成绩，回房否 | 6 / 0 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/village_I01/music.ogg, net::ERR_ABORTED tracks/village_I01/music.ogg |
| desert 首轮 | timeout，0/2，无成绩，回房否 | 4 / 11 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/desert/music.ogg, net::ERR_ABORTED tracks/desert/music.ogg |
| desert 补跑 | timeout，0/2，无成绩，回房否 | 5 / 13 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/desert/music.ogg |
| china_C01 首轮 | finish，2/2，290.104 s，回房是 | 0 / 0 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/china_C01/music.ogg, net::ERR_ABORTED tracks/china_C01/music.ogg |
| forest_I07 首轮 | finish，3/3，179.908 s，回房是 | 0 / 0 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/forest_I07/music.ogg, net::ERR_ABORTED tracks/forest_I07/music.ogg |
| village 补充 | finish，2/2，262.406 s，回房是 | 0 / 0 | 0 | 0 / 0 / 0 | net::ERR_ABORTED tracks/village/music.ogg, net::ERR_ABORTED tracks/village/music.ogg |

表中执行数为暴露的横向核、纵向核和集气执行计数之和；实例化钩子统计全部 WebAssembly 实例化。失败资源保留浏览器 requestfailed 原文；`ERR_ABORTED` 并非 HTTP 404，原因未判定。每次独立 JSON、截图、日志和埋点见对应目录。

赛道目录实际映射：`village_I01` 为「城镇 钟楼」、`village` 为「城镇高速公路」，二者不同；`china_C01` 是「龙行华夏 龙之遗迹（道具）」，`forest_I07` 是「森林 熊猫乐园」。按明确 ID 验收并补充高速公路，不把名称相近视为相同赛道。

钟楼两次分别在 s=1493.43 / 1493.36 m 附近停止推进，0/3 圈；复现：普通练习房选 `village_I01`、cotton6R、cn-s7，F5 后由所附闭环司机行驶；预期 3 圈并回房，实际在钟楼处碰撞后无法继续。截图 `default-runs/village_I01-44.png`、`retry-runs/village_I01-44.png`。此现象尚不能判断是司机路线还是产品障碍。沙漠首轮 450 s 上限内 0/2 圈、4 碰撞、11 自动复位；第一处自动复位从 s=2897.29 m 回到 s=2778.23 m，采样日志同时记录后续多次异常；原因未判定。

## B 组飞坡（TS Chase）

flags：`?gf3044Wasm=1&gf3044WasmPhysics=1&gf3044WasmFrameClock=1&gf3044WasmAttitudeWriter=1`。复用旧 `village`/`desert` 脚本、普通 F5 后从起点闭环行驶，运行期包装物理子步与相机采样。首窗条件：相机相对行进方向 |yaw|≤5°、|roll|≤2°，合格离散帧持续至少 200 ms 且帧间隔≤80 ms；不能推断帧间严格连续。

| 图 | 着地模拟时刻 | 首个离散合格窗 | 0–2s 车身 / 相机 roll 范围° | 0–2s 碰撞 / 累计碰撞 / 复位 / 页面错误 |
|---|---|---|---|---|
| village-B | 105.8117 s | [0.7, 200.8] ms | [-2.417, 3.311] / [0, 0.203] | 0 / 2 / 0 / 0 |
| desert-B | 125.6283 s | [0.0, 216.7] ms | [-3.698, 8.064] / [-1.546, 0] | 0 / 2 / 0 / 0 |

对照旧 `village` B 的 188–388 ms，本次 0.7–200.8 ms；本次 117 个采样帧均合格，最大间隔 66.6 ms。对照旧 desert B 的 4.7–221.3 ms，本次 0–216.7 ms；本次 64/119 帧、旧样本 59/118 帧在该 2 秒内超阈值，帧间隔本次最大 49.9 ms。首窗量级相近，但沙漠后续存在离散越界，轨迹不同，不能断言持续收敛或排除新增偏置。

对 `village_I01` 套用旧 `village` 触发点单次在 220 s 超时，停于 s=1421.78 m（10 碰撞）；它不是同赛道飞坡回归，目标飞坡及其相机指标 UNVERIFIED。

## 调试菜单

通过普通房间打开 WASM 调试菜单：默认「姿态写回」「Drive 相机」均显示关闭；两旗启用时显示开启；`gf3044WasmPhysics=0` 时姿态显示「物理对已关闭」，同时开启 Chase 与 Drive 时 Drive 显示「Chase 已覆盖」。各状态见 `debug-ui.json` 与截图；未做 UI 全量回归。

## 未验证和证据

- 严格无运行时注入及人工实体键盘的四图完整比赛；钟楼、沙漠的完赛与回房；`village_I01` 目标飞坡。
- 飞坡帧间严格连续及沙漠有无新增持续偏置；同输入同轨迹原生比较。
- 合并候选全量 Playwright、其他赛道/车型及完整 UI 回归。

命令、原始 JSON、逐帧 CSV、截图、失败资源及脚本见 `/Volumes/SNDK/private-tmp/qa-release-candidate-535da124/`。四图主运行命令：`node audit-release.mjs --url=http://127.0.0.1:56911 --ids=village_I01,desert,china_C01,forest_I07 --jobs=2 --attempts=1 --seconds=450 --revision=535da124050fcd21f8ad024b01066de74e04c5d0 --out=.../default-runs`；补跑命令和驱动参数见对应 `run.json`、日志与脚本。未跑全量 Playwright。
