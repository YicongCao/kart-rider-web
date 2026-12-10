# 城镇手指 / 城镇钟楼拱桥复核

日期：2026-12-10

范围：`village_I02`（城镇 手指）与 `village_I01`（城镇 钟楼）。
这是**分支级验收**，不是合并候选全量验收；未运行全量 Playwright/audit，
未占用 Windows 前台，也未使用 5173。

## 结论

| 检查项 | 判定 | 说明 |
|---|---|---|
| I02 中心线 / 常规车道过桥 | **通过** | 候选 `c49d63b6` 正常入口整圈，过终点门，圈数 1，0 碰撞/0 复位 |
| I02 桥面全宽 / 极右边缘 | **未完全通过** | `+8 m` 静态无桥面；`+7 m` 直行通过，`+7.5 m` 两次运行结果不一致 |
| I01 城镇钟楼桥端 | **失败（未修）** | cotton1 在 `s≈1493.53, z=-566` 撞停；cotton6 也无法通过（基线停 `s≈1483.8`，576372bb 停 `s≈1493.53`） |
| 正常菜单/F5 完成整圈 | **通过（I02，c49d63b6）** | 真实入口 + 真实游戏循环；输入是合成键盘跟随器，不是人工手打 |
| 全量回归 / 合并候选 | **未验证** | 本次仅分支级定向测试 |

## 版本与环境

| 名称 | 精确版本 | 用途 |
|---|---|---|
| 基线 | `main@420fa1fa35a544f7596c81057c30cb2a499edfc4` | 原复现对照 |
| 宽候选 | `576372bb126908d011052ea14e1c1f7d16375539` | COL-014 + 分支测试/文档；代码修复提交 `e3025dd8` |
| 窄候选 | `c49d63b63bc82cbbb958583b55a1adaf905ef121` | 相对当前 main 仅新增 COL-014 |
| 窄候选新头 | `6df2d38df9abffc48aa6ff6349ba3d7e47811f99` | 相对 `c49d63b6` 仅改测试端口隔离；产品树相同 |

`c49d63b6` 所在树比 `420fa1fa` 新，含主线上无关的 HUD/文档提交；
桥相关的 `src/game/collision-mesh-ranges.json` 与
`scripts/gf3044/collision-exceptions.json` 只新增 COL-014。下表的前后对照
针对桥行为，不是整棵树的等价比较。

- macOS，Playwright headless Google Chrome `158.0.8127.108`，`--workers=1`。
- 正常入口对照使用测试进程自建 Vite：候选 `127.0.0.1:5397`、main
  `127.0.0.1:5398`、`c49d63b6` `127.0.0.1:5399`，独立 cacheDir 位于
  `/tmp/town-qa/vite-cache-*`。新头 bridge spec 使用其隔离端口
  `127.0.0.1:58430`。未连接或重启主线 5173。
- 车型：`cotton6`（棉花糖 SR）、`cotton1`（棉花糖 C1）。
- 正常入口跟随器是测试用合成键盘输入（转向符号已用独立探针校正），
  因此下文写作“正常入口连续驾驶”，不冒充人工实驾。

## I02 城镇手指

### 静态桥面

- 桥视觉网格：`v_bridge00`，glTF mesh 6 / node 7，原 `roadRanges=null`。
- COL-014 选定 `node=55` 的 8 行、每行 `count=3`（3 个 glTF 索引构造
  1 个三角面），合计 24 个索引、8 个三角面；`TrackCollision` 每次
  `i += 3`，以 `vertex(i..i+2)` 构造一面，
  索引起点 `117,123,129,135,165,171,177,183`；`xz` 范围
  `[111.29,-295.57,127.36,-264.44]`，`minY=8.4`。
- 候选桥面中心高度：
  `z=-266.15 y=8.925` → `z=-278.17 y=11.032` → `z=-294.99 y=8.693`；
  桥后 `z=-302.19` 回到 `y=8.578`。桥面不再是 `null`。
- 横向覆盖：`-8..+7.5 m` 静态有桥面；`+8 m` 在
  `z=-266.15..-294.99` 为 `null`。这不是全宽修复。

### 基线 main 复现

- 正常入口（I02，cotton6，20 m/s 连续驾驶）：在
  `t≈98.08, s=1964.38, z=-267.48, y=8.22` 首次失地
  （`surfaceHeight=null`，`vy=-6.47`），继续下落到 `y=-3.05,
  z=-277.84`；自动复位两次，圈数 0。截图显示车在桥面下方。
- 调试起点（`restorePhysicsSnapshot`，s=1934.2192，z=-237.3192，
  v=32 m/s）：
  - cotton6：`z=-265.47` 首次失地，复位到 `s≈1912.82, z≈-216.05`。
  - cotton1：`z=-268.07` 首次失地，下坠到 `y=-0.74`，两次复位到
    `z≈-213.5`。
- 结论：用户报告的“桥下失地/复位循环”在基线上可稳定复现。

### 候选 c49d63b6 / 6df2d38

正常入口连续驾驶（I02，cotton6，20 m/s，菜单选图→选车→F5）：

- 完整一圈，`lap=1`，HUD 显示 `2/3`，最佳单圈 `01:41:37`。
- `collisionCount=0`，自动复位 0 次，`phase=racing` 继续。
- 入桥：`s=1965.41, y=9.49, deck=9.49, grounded=true`。
- 桥顶：`s=1978.19, y=11.09, deck=10.99`；仅 1 个 100 ms 采样
  `grounded=false`（约 0.1 s 轻微腾空，0.10 m 高于桥面），下一采样恢复接地。
- 出桥：`s=1992.93, y=8.58`；`s=1997.95, y=8.58`，回到正常路面。
- 终点门：正常从起点连续驾驶越过终点，圈数从 0 到 1；不是
  `route-wrap` 代替完赛。开发部 `full-lap.ts` 的 route-wrap 数值未用作本结论。

调试起点（同一 `s=1934.2192, z=-237.3192, v=32 m/s`）：

- cotton6：桥顶 `s=1978.26, y=11.21, deck=10.98`，0 碰撞、0 复位；
  出桥后继续到 `s>1998`。本次末尾 `s≈146.78` 是 route wrap，不作为圈数证据。
- cotton1：桥顶约 `y=11.19, deck=11.07`，0 碰撞、0 复位，出桥后
  `s≈1997.21, y=8.58`。
- 结论：原 `z≈-265..-278` 的失地/复位循环在候选产品数据上不再出现。

新头 bridge spec（`6df2d38`，`tests/gf3044-town-finger-bridge.spec.ts`）：
3/3 通过（cotton6 22、cotton1 25.9、cotton6 34.4 m/s），隔离 Vite
`127.0.0.1:58430`。该 spec 使用 `startTrack` + `resetPose` 注入到
`z=-262`，是**调试起点**，不是正常菜单/F5；正常入口证据见上。

### 横向边界

- `+7 m` 调试起点直行：0 复位，过桥。
- `+7.5 m`：`c49d63b6` 一次运行 0 复位；`576372bb` 一次运行在
  `s≈1978.9, lateral≈8.55` 首次失地（`deck=null`），随后在
  `s≈1998.8` 自动复位 1 次。两次结果不一致。
- `+8 m` 静态桥面为 `null`。
- 因此只确认“中心线 / 常规车道”修复；桥面全宽与极右边缘**未通过/未验证**，
  不能写成“整座桥全宽已好”。

## I01 城镇钟楼

- 静态：`F_road00`（mesh 37 / node 38）有 `roadRanges [[0,168]]`；
  `fence11`（mesh 36 / node 37）有 `roadRanges [[0,66]]`。
- 路线 `s≈1500.36..1512.36` 在 `z≈-564.96` 垂直下降，`f=(0,-1,0)`，
  `y≈25.76→13.76`；这些采样点的 `groundHeight` 全为 `null`。
- 桥端 fence 的 `queryWall(285.32,31.37,-566,yaw=0)` 返回接触，
  `depth≈0.493`。
- 调试起点（s=1449.9475，v=24 m/s）：
  - `c49d63b6` cotton1：停在 `s=1493.53, x=285.34, y=31.37, z=-566`，
    速度 0，`collisions=2`，复位 0。
  - 576372bb cotton1 / cotton6：也停在该点，`collisions=2`、复位 0。
  - 基线 cotton1：停点相同；基线 cotton6 更早停在
    `s=1483.8, y=29.36, speed=0.5`（0 碰撞），同样无法继续。
- 车辆不是下坠，而是被桥端实体 fence/缺失后续桥面挡住，无法完成钟楼段。
  **I01 仍失败，不能视为已修。**
- 本次未跑 I01 正常菜单整圈；仍缺 P3-A 对
  `s≈1492.36..1512.36` 垂直跳变/桥端 fence 的逐帧 trace。

## 未验证 / 残余风险

- 正常入口整圈只在 `c49d63b6` 产品树完成一次；`6df2d38` 只因测试文件不同，
  产品树相同，按共享范围引用，未重复长距离驾驶。
- 正常入口使用合成键盘跟随器，不是人手实驾；I02 其他车型、其他速度档未逐一实跑。
- I02 桥面全宽、极右边缘不稳定；`+8 m` 静态无桥面。
- I01 正常菜单整圈、P3-A trace、钟楼/桥端修复均未验证；I01 当前判定失败。
- 反向/逆向通过不属于该赛道有效完赛路径，未作为验收项。
- 未跑合并候选要求的全量 Playwright、全量 audit、Windows 原生入口。

## 证据索引

原始文件和截图在工作区（不提交）：
`work/playtests/town-bridge-2026-12-10/`

- 基线旧证据：`probe-I02.json`、`I02-cotton6-probe.json`、
  `I02-cotton1-probe.json`、`I02-normal-cotton6-fall-first.png`、
  `I02-normal-cotton6-fall-900ms.png`、`I01-cotton1-probe.json`、
  `I01-cotton6-probe.json`。
- main 正常入口 20 m/s 对照：
  `main-420fa1fa-normal/I02-normal-cotton6-20ms.json` 及
  `I02-normal-*-main-420fa1fa.png`。
- 宽候选 576372bb：`r2-candidate-576372bb/`（teleport、normal、static、logs）。
- 窄候选 c49d63b6：`narrow-c49d63b6/`（normal 整圈、32 m/s teleport、
  +7.5 m 边界、I01、static、logs）。
- 新头 6df2d38 bridge spec：`narrow-6df2d38/run-bridge-spec-6df2d38.log`。
- 所有文件校验：`work/playtests/town-bridge-2026-12-10/SHA256SUMS.txt`。
- 测试探针/驱动脚本副本：`r2-candidate-576372bb/tools/r2-drive.spec.ts`、
  `main-420fa1fa-normal/tools-main-ab-drive.spec.ts`、
  `narrow-c49d63b6/tools/r2-drive.spec.ts`；均未合入产品代码。

## 复现命令

```bash
# 静态桥面探针（基线 QA 树）
cd .worktrees/gf3044-town-bridge-qa
./node_modules/.bin/esbuild docs/playtests/town-bridge/probe.ts \
  --bundle --platform=node --format=esm --loader:.wasm=file \
  --outfile=/tmp/town-bridge-probe.mjs
node /tmp/town-bridge-probe.mjs village_I02
node /tmp/town-bridge-probe.mjs village_I01

# 候选正常入口整圈（测试脚本在工作区 evidence/tools）
cd .worktrees/gf3044-town-bridge-qa-c49
QA_PORT=5399 QA_CACHE_DIR=/tmp/town-qa/vite-cache-c49 \
  npx playwright test tests/gf3044-town-bridge-c49.spec.ts \
  --workers=1 --reporter=line -g "village_I02 normal-menu continuous drive"

# 新头 bridge spec（隔离端口由 6df2d38 自带）
cd .worktrees/gf3044-town-bridge-qa-c49
npx playwright test tests/gf3044-town-finger-bridge.spec.ts --workers=1
```
