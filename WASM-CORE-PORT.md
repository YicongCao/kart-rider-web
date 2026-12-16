# 跑跑卡丁车计时赛内核 WASM 整体移植方案

状态：长期主线文档 · v1（2026-12-10）
范围：GF3044 计时赛（练习计时赛）内核；Web 端 Three.js/WebGL 呈现。

## 0. 一句话目标

把原版计时赛的**帧循环、车辆物理、碰撞、赛道机制、相机、比赛逻辑**按原版内存布局和
执行顺序搬进 WASM；TypeScript/WebGL 只负责输入、渲染、HUD、音频和资源加载。
最终验收标准不是「看起来像」，而是**同一输入在 Web 与原版得到同一轨迹、同一碰撞、
同一圈时**。

这不是把若干力公式零散改写成 WASM，而是逐步收敛成一个可独立运行的
`gf3044-core.wasm` 内核。现有 P1/P2 力核是它的第一块，不是终点。

## 1. 原则

1. **原版逻辑优先**：能在二进制里找到的实现，不在 TS 里拟合；找不到时先取证，不猜。
2. **固定子步与确定性**：沿用原版 2 ms 子步；同一输入序列必须可重放。
3. **先 oracle 后集成**：纯数学函数先对原生 x86 做 bit-exact；带场景/对象依赖的函数
   先做逐帧 trace 对照，再接默认路径。
4. **默认关闭**：每个 WASM 子系统先以 `?gf3044WasmXxx=1` 合入；A/B 和全赛道回归通过后
   才打开默认，保留 kill switch。
5. **证据分级**：`asm` / `ghidra` / `trace` / `inferred`；未验证的项不能勾选完成。
6. **进度可追溯**：完成一项就在本文件打勾，并在「进度日志」追加日期、证据、commit。

## 2. 目标架构

```text
键盘/触控 ──> TS Input ──core_set_input──┐
                                         ▼
                                  ┌──────────────┐
                                  │ gf3044-core  │  WASM 线性内存
                                  │  .wasm       │  ├─ game/race 状态
                                  │              │  ├─ kart 对象（原版偏移）
                                  │ 2 ms step    │  ├─ camera 对象
                                  │ 帧循环       │  ├─ scene/route/surface
                                  └──────┬───────┘  └─ 事件队列
                                         │ core_get_state / camera / events
                                         ▼
                          Three.js / WebGL 渲染 + DOM HUD + 音频
```

### 2.1 内核职责

- 输入锁存、2 ms 固定子步、时间累计与钳制（原版 `0xA34B40` 帧链，累计钳到 500 ms）。
- 车辆对象全部状态：位置/朝向/速度/侧滑/漂移相位/集气/氮气/悬架/接地/碰撞。
- 场景查询与碰撞响应：三角形 pick、墙面响应、贴墙滑动、自动复位。
- 赛道机制：跳板、加速带、rail 高速段、移动/机关对象。
- 相机：ChaseCameraman 更新与完赛/回放相机。
- 比赛逻辑：圈门、路线进度、逆行、冲线、滑行停车、练习目标/纪录事件。

### 2.2 宿主职责

- 读取键盘/触控/手柄，写入输入位掩码。
- 上传赛道数据（route、ToRoad 门、碰撞三角形、表面/对象类型/stroke 属性）。
- 读取内核状态，驱动 Three.js 车辆/场景/相机。
- DOM HUD、音频事件、菜单、设置、存档。
- 资源加载、WASM 装载/回退、性能监控。

### 2.3 内存与 ABI（草案，CORE-A05 定稿）

线性内存分区：

| 区域 | 用途 |
|---|---|
| `0x00010000` | game/race 状态 |
| `0x00020000` | kart 对象（与原版 `this+offset` 同构） |
| `0x00030000` | camera 对象与弹簧状态 |
| `0x00040000` | 输入、计时器、事件队列 |
| `0x00100000` | 场景三角形、route、surface 表 |
| `0x01000000` | scratch / 临时缓冲 |

首批导出（名称可调整，语义固定）：

```text
core_init(config_ptr, config_len) -> i32
core_load_track(track_ptr, track_len) -> i32
core_reset(kart_id_ptr, kart_len) -> i32
core_set_input(buttons, steer, throttle, brake)
core_step(dt_ms) -> i32
core_get_state(ptr) -> i32
core_get_camera(ptr) -> i32
core_get_events(ptr, cap) -> i32
```

原版绝对指针 → WASM 偏移通过固定翻译表；vftable 调用 → 函数索引分派；
D3D/音频/文件 IO/时间源 → 宿主 import 或 stub，不进入核心内存模型。

## 3. 工作分解与进度

勾选表示该行写明的工作和验证已经完成。分支测试、主线可选和默认启用分别记录在 §6；赛道目录的 186 项与已验证完赛的赛道数分别统计。

### A. 基础设施

- [x] **CORE-A01** 原生 dump、SHA-256、Ghidra/Capstone/Unicorn 工具链
- [x] **CORE-A02** 函数级 oracle 管线（ECX/栈参数、f32 对照）
- [x] **CORE-A03** Windows 客户端矩阵与 agent 启动手册（`docs/windows-native-clients.md`）
- [x] **CORE-A04** P3563 非提权客户端可 attach，内核签名 `0xB53F80` 匹配
- [ ] **CORE-A05** 统一 core ABI、内存布局、指针翻译表。[四阶段已共享同一车辆槽](docs/gf3044-core-shared-slice2.md#指针与字段翻译)，完整帧链和跨对象指针仍待移植。
- [ ] **CORE-A06** 场景数据上传格式（三角形/法线/表面/对象类型/stroke）。[四个真实路面三角形的上传及回读已验](docs/gf3044-core-shared-slice2.md#场景事件与回放)，赛道选面接管待验。
- [ ] **CORE-A07** 事件总线（碰撞/跳板/加速/落地/圈门/完赛）。[小喷实跑及碰撞、落地合成事件已验](docs/gf3044-core-shared-slice2.md#场景事件与回放)，其余比赛事件待接线。
- [ ] **CORE-A08** 同输入回放与确定性 harness。[两次 721 个 2 ms 状态哈希完全一致](docs/gf3044-core-shared-slice2.md#场景事件与回放)，覆盖暂停与重开，完整比赛回放待验。

### B. 车辆物理

- [x] **PHYS-B01** 横向力 `0xA39040` C/WASM，native oracle 3320/3320 bit-exact
- [x] **PHYS-B02** 纵向 `0xA387C0` C/WASM，291 状态 2037/2037 + 全量 732 状态 7100/7100
- [x] **PHYS-B03** 横向力函数覆盖路面模式 0、1、2。在给定原生记录的 226 组输入上通过 6,328 项逐位比较。比赛中的路面选择与误差验收见 PHYS-B09。
- [ ] **PHYS-B04** `flag6B9`、`+0x614`、`+0x80c/+0x818`、`+0x640`、`rec_*` 状态映射
  - [x] 普通姿态数值切片的 `+90/+9C/+C0/+CC`、`+5FC/+608`、`+944` 和解码质量接入单独 ABI，按 GF3044 x86 oracle 对照。
- [ ] **PHYS-B05** 四轮支撑/悬架/接地与坡面投影完整化。[姿态 P1](docs/gf3044-native-attitude-oracle.md) 已定位 `A37420/A38550/A3BF10/A3E2B0`，同版场景与落地 trace 待验。
  - [x] `A3BF10` 与 `A3E2B0` 转写 WASM，可选 `gf3044WasmAttitude=1` 由浏览器正常 F5 执行，TS 持有车辆与相机所有权。 [窄纵切证据](docs/gf3044-native-attitude-oracle.md#姿态-wasm-窄纵切)
- [ ] **PHYS-B06** 漂移触发/linger/miniboost 状态机完整化
  - [x] 可选 WASM 路径接入 A39040 的真实 `+0xadc` latch 与 `+0xad0` 剩余窗口；TS 按 `0xA36180` 倒计时、按 `0xA2E860` 在下一次油门按下消费。仅漂移、提前/超时补油、松漂中 N₂O 四组 WASM/TS 离散结果一致；连漂 WASM 3 次、TS 回退 0 次（已知旧缺口，off 路径未改）。P3563 角 11 快照的 `+0xb1c` 活跃期作为 trace 旁证。 [静态证据与场景表](docs/gf3044-drift-wasm-mini-window.md)
  - [ ] 同版 GF3044 漂移实车 trace、`+0xe00` 语义、`+0xa1c` 刹车消费和自动滑移换面小喷事件仍缺证据；默认关闭。
- [ ] **PHYS-B07** 从漂移开始到满槽入账的集气过程
  - [x] 单步集气量。GF3044 原生函数与 WASM 在 157 组输入上的 f32 结果逐位相同。 [逐状态对照](https://github.com/YicongCao/kart-rider-web/blob/50183616759336c5c4107a3abeb165d4ab47d811/docs/gf3044-drift-wasm-gauge.md)
  - [ ] 同版实车、相同输入下的加倍阶段、满槽帧、道具入账帧及 HUD 动画起点。
- [ ] **PHYS-B08** N2O/boost/inst-accel 状态机
- [ ] **PHYS-B09** 物理内核默认上线 gate（A/B 达标 + kill switch）
  - [x] 普通入口停用独立姿态写回、Drive 相机、贴墙反打，覆盖旧链接、保存值、加载失败、运行中抛错和开关否决。[测试](tests/gf3044-debug-menu.spec.ts) · [使用与回退边界](docs/gf3044-debug-menu.md#单实例与故障回退验收)

### C. 碰撞与赛道机制

- [ ] **COL-C01** 场景 pick `0x968AA0` / 三角形相交 `0x996930` WASM 化。[`0x969720` 射线观察](docs/gf3044-scene-ray-compute.md)已可运行，真实场景候选配对仍待验。
- [ ] **COL-C02** 碰撞响应 `0xA3C250/0xA3CF80` WASM 化（进行中）
  - [x] 普通计时赛可单独启用 `0xA3C250` 静态墙速度响应；原生逐位对照、浏览器同输入 A/B 和缺包回退见 [碰撞证据](experiments/gf3044-collision/README.md)。
  - [ ] 全 WASM 组合独立验收、动态对象 `0xA3CF80` 和原生场景查询串接。
- [ ] **COL-C03** 深墙推出、切向阻尼、低速贴墙自动转向 `+0xd4`
- [ ] **COL-C04** wallCollGauge / 撞墙速度损失 / 撞墙计数
- [ ] **COL-C05** 卡死检测与自动复位，禁止无限坠落
- [ ] **COL-C06** 拱桥/高架/多层地面：抬升、桥面碰撞、桥下通行
- [ ] **COL-C07** 城镇钟楼等可穿越建筑/装饰物
- [ ] **COL-C08** 城镇手指等窄路/装饰物碰撞与完赛
  - [x] 城镇手指常规车道。棉花糖 SR 从练习房发车，连续驾驶经过桥面及终点门一圈，0 碰撞、0 复位。
  - [ ] 桥面极右边缘的可通行范围与原版对照，三圈完整计时赛及其他车型验证。
- [ ] **TRK-C09** 跳板/飞坡：起跳、腾空、落地、速度保持（进行中）
- [ ] **TRK-C10** 加速带/绿色喷射装置（进行中）
- [ ] **TRK-C11** rail/隧道高速段（进行中）
- [ ] **TRK-C12** 移动平台/机关对象
- [ ] **TRK-C13** 赛道导出补齐 `road/surface/objectType/stroke` 字段

### D. 相机

- [x] **CAM-D01** TS 临时横滚/俯仰/陡坡地平线修正（非最终实现）
- [x] **CAM-D02** ChaseCameraman 注册、vftable、update 函数定位（静态 `0x1030C18` / `0xA6CC20`；运行时实例待 P3-A）
- [x] **CAM-D03** 相机对象原版布局与 WASM 状态块（GF3044 `0xBC` 前缀 + ABI v3；宿主字段语义见未验证项）
- [x] **CAM-D04** 相机更新逻辑 C/WASM（`0xA6CC20` 转写；Unicorn 四组 750 帧静态对照通过）
- [ ] **CAM-D05** 直线/漂移/松漂/下坡/撞墙逐帧对照（四组 Chase 静态对照已过；air7 的 Drive 有出口，逐帧输入与前态待采）
- [ ] **CAM-D06** 相机默认上线

### E. 比赛逻辑

- [ ] **RACE-E01** 帧循环/2 ms 子步/时间源/暂停重开
- [ ] **RACE-E02** 圈门、路线进度、逆行判定
- [ ] **RACE-E03** 冲线、失去动力、滑行停车、停车后左右摇摆
- [ ] **RACE-E04** 完赛统计、纪录、自动回房
- [ ] **RACE-E05** 练习目标/阶段
- [ ] **RACE-E06** 起跑倒计时、起步喷火、车灯

### F. 表现层

- [x] **VIEW-F01** 186 图导出、资产审计、原图 HUD 资产
- [x] **VIEW-F02** 练习房在[早期参考录像布局与后期 GF3044 经典布局](docs/ui/gf3044-race-hud.md)间切换并记住选择。
  - [x] 普通发车可见车手、英文计时、银边指针表、底部气槽、金色倒数、白色 `START`、金色 `LAP 2`、粉色 `FINAL LAP` 和蓝色 `FINISH`。见 `tests/hud-era.spec.ts` 与 `tests/race-feedback.spec.ts`。
  - [ ] 对照[参考帧](docs/playtests/l3-cotton-sr/README.md)继续核实原生表盘分层、指针角度和头像动画。现有表盘为 Web 重建，尚无 LUCCI 余额来源。
- [x] **VIEW-F03** 跨圈持久胎痕。`tests/gf3044-skid-marks.spec.ts` 在老化 180 秒后对比实际渲染像素，覆盖重开清除及环形覆盖。
- [x] **VIEW-F04** 仪表/车灯/喷火/音效入口
- [ ] **VIEW-F05** 核心事件驱动的碰撞/跳板/加速特效
- [ ] **VIEW-F06** WebGL 只读消费核心状态，禁止在渲染层补物理
- [ ] **VIEW-F07** 桌面/移动端性能与回退
  - [x] 高分屏 3D 缓冲预算、慢帧降档与重开恢复。`tests/scene-resolution.spec.ts` 覆盖画布大小、HUD 布局与模拟时间。
  - [ ] 在 M4 Mac 和移动设备实测帧时间与画面清晰度。

### G. 验收

- [ ] **VAL-G01** 函数级 oracle 覆盖率与报告
- [ ] **VAL-G02** 轨迹级 A/B（同输入、同起点、同车、同图）
- [ ] **VAL-G03** 全赛道单圈完赛矩阵（至少每图一款车，逐步扩到多车）
- [ ] **VAL-G04** 无限坠落/穿模/漏门专项回归
- [ ] **VAL-G05** 默认 on + kill switch + 独立验收
  - [开发服务器 WASM 请求全部中断时的驾驶、追车相机与竞赛内核回退](tests/gf3044-camera-ownership.spec.ts)（[生产构建的内联范围](docs/gf3044-debug-menu.md)）。
- [ ] **VAL-G06** 独立测试部按精确 SHA 验收

## 4. 特殊赛道专项

以下问题是「整体内核」而不是单点修补的典型样本。每项都必须用原版实机 trace 与 Web
trace 对照，禁止只靠猜几何或手工加一块隐形地面。

### 4.1 城镇手指（`village_I02`）

- 现象：多款赛车无法跑完全程，疑似窄路/装饰物碰撞、车辆包围盒或支撑尺寸不匹配。
- 选图时记录精确 ID。目录还含城镇手指（道具）`village_C01`、手指2 `village_R02` 和破碎手指 `village_R10`。[赛道清单](public/assets/tracks.json)
- `6df2d38d` 恢复了 `village_I02` 的 `Object01_Geom` 节点 #55 中带石桥路面属性的 8 个三角形。修复前棉花糖 SR 在常规车道失去支撑，两次复位。修复后的独立验收从练习房 F5 发车，用键盘跟随器连续驾驶，以 1 分 41.37 秒通过首圈终点门，HUD 进入第 2/3 圈，碰撞和复位均为零。桥顶车高约 11.09 m，下桥后回到 8.58 m。横向偏移 +7.5 m 的两次运行结果不同，+8 m 处静态查询缺少桥面。 [桥面来源](https://github.com/YicongCao/kart-rider-web/blob/6df2d38df9abffc48aa6ff6349ba3d7e47811f99/docs/track-export/collision-format.md) · [正常发车与桥边对照](https://github.com/YicongCao/kart-rider-web/blob/7baf0ce482abc6a4a36e4faa2bb623e07e2dd0a7/docs/playtests/town-bridge/README.md)
- 取证：原版同一车同一图完整跑一圈的逐帧位置/碰撞/复位；Web 同输入 trace；对比首个
  分叉点。
- 目标：`COL-C08` 完成，单圈可完赛，无异常复位。

### 4.2 城镇钟楼（`village_I01` 穿越钟楼段）

- 现象：车辆直接穿过钟楼/建筑，疑似对象类型或 `road` 标记未导出，或碰撞面朝向错误。
- P3563 从正常计时赛入口跟随同一条路线试跑，三次都从约 33 m 降至约 27 m，然后在同一检查点复位。三次复位后的世界坐标均为 `[283.658, 774.259, 17.124]`，车速为零。26 秒处的两次路线里程跳变发生时，车仍在约 13.29 m 高度连续行驶。复核 Web 时分别对照世界坐标、高度和速度。这条输入未完成一圈，成功穿越路线和 GF3044 同版表现仍待核实。[P3563 逐段坐标和速度](https://github.com/YicongCao/kart-rider-web/blob/ffbea732322128adacd15e55f6a902a247c7e74c/experiments/gf3044-p3-telemetry/capture/bell_lap2.summary.json)
- 取证：场景对象清单、`TexProperty`/`surface`、原版 pick 命中；确认哪些面应为实体、
  哪些应放行。
- 目标：`COL-C07` 完成，穿模消失且不误封路线。

### 4.3 拱桥（垫高与桥下通行）

- 现象：拱桥不抬升车辆，车辆穿模后随机无限坠落。
- 先用实际路线和坐标确定玩家遇到的桥。已有城镇运河 `village_I04` 节点 #148 的桥冠、坡面及桥下穿行记录，可作对照。手指、钟楼仍需各自整圈验收。[运河拱桥 COL-011](docs/track-export/collision-format.md)
- 疑似原因：桥面三角形未按 ground/road 导出；多层地面查询只取最低层；缺失地面时没有
  原版复位；kart 支撑尺寸与桥面不匹配。
- 取证：原版过桥逐帧高度/接地/pick 结果；Web 同位置 pick 结果；桥面三角形与 `road`
  标记。
- 目标：`COL-C06` + `COL-C05` 完成，车辆被桥面抬升，桥下可通行，失地面触发复位而
  不是无限坠落。

### 4.4 跳板、加速带、rail/隧道

- 现象：Web 侧目前基本缺失或只有视觉；原版有独立状态机与速度乘数。
- 目标：`TRK-C09..C12` 完成，触发点、速度、时长、落地与 rail 出口行为与原版一致。

## 5. 里程碑与退出标准

| 里程碑 | 内容 | 退出标准 |
|---|---|---|
| M0 | 工具链与证据 | dump/反汇编/Unicorn/实机客户端可用（已达成） |
| M1 | 物理内核 | 力核 + 集气 + 状态映射 bit-exact/trace 达标，默认可开 |
| M2 | 碰撞内核 | pick/响应/贴墙/复位 WASM 化，角 11 与拱桥通过 |
| M3 | 赛道机制 | 跳板/加速带/rail/移动对象接入，至少 3 图验证 |
| M4 | 相机内核 | ChaseCameraman 逐帧对照通过，默认可开 |
| M5 | 比赛逻辑 | 圈门/冲线/滑行/纪录由内核驱动 |
| M6 | 统一 core | 单一 `gf3044-core.wasm` 跑完整计时赛，WebGL 只读呈现 |
| M7 | 全覆盖 | 186 图单圈完赛矩阵 + 多车抽检 + 独立验收 |

## 6. 比赛入口与移植进度

练习房「设置 → 物理内核」提供 TS、WASM（RaceCore）和 KartSim，默认使用 KartSim `AL`。单人开发、普通生产及静态计时赛共用这个入口。GF3044 分项实验仍可从调试面板进入。多人竞速的服务端与浏览器本车预测统一使用 KartSim，联机 RaceCore 负责车车接触与赛事判定。[入口与对照方法](docs/handling.md)

2026-12-11 的主线状态见[内核和玩家反馈交接](docs/playtests/2026-12-11-integration.md)。其中列出可在比赛中执行的 WASM、仍由 TS 负责的部分、未放行的候选及工作树恢复提交。

### 2026-12-10 基线

练习房默认使用 TS 物理。`?gf3044Wasm=1` 同时开启横向力、纵向驱动与漂移集气，`?gf3044Wasm=0` 优先关闭三项。可用 `?gf3044WasmPhysics=1` 只开横纵向力，或用 `?gf3044WasmGauge=1` 只开集气。[比赛入口](src/game/game.ts) · [开关优先级](src/game/gf3044-wasm-flags.ts)

| 模块 | 本版本的比赛路径 | 已取得的证据与下一项验收 |
|---|---|---|
| 车辆力与路面 | 开启三核后，练习房赛道沿用整图路面参数。车轮接触没有提供显式模式时，横向核使用模式 0。 | 226 组合成状态通过 6,328 项原生比较。实际发车只走过模式 0，仍需补齐面级数据和模式 1 的同版记录。 |
| 漂移、集气与氮气 | 漂移输入、松漂小喷、集气入账、氮气槽位及释放仍有 TS 状态。 | `50183616` 的集气核在 157 组合成状态与 GF3044 原生结果逐位相等。仍需按同车、同速度档核对加倍阶段、满槽时刻及槽位入账帧。 |
| 悬架、碰撞与复位 | 四轮接地、桥面高度、墙面查询及脱轨复位仍走 TS。 | `5c0b8013` 的墙面响应通过 78 组、1,638 项原生比较，三角形相交及拾取各通过 56 组。该分支实际连入比赛的是墙面速度响应，接触面与推出深度仍由 TS 提供。实车验收见 §4。 |
| 赛道机关 | 跳板、加速带、隧道 rail 和移动对象尚无经主线整圈验证的 WASM 状态机。 | 以一个原生装置串起场景属性、触发面、车速或垂直速度、持续时间和离开装置后的轨迹，再扩到其他赛道。 |
| 摄像机 | 跟车、下坡、完赛镜头默认仍由 TS 更新。`?gf3044WasmCamera=1` 可独立叠加在 `?gf3044Wasm=1` 三核上；与 `?gf3044WasmFrameClock=1` 互不启用。 | `32553382` 已将 GF3044 追车相机的逐帧更新移入可选 WASM。四组共 750 帧合成车辆输入下，WASM 与原生函数的位置、目标点、视野和横滚一致。车辆姿态矩阵和宽视野触发条件仍需同版实机同帧核验。 [函数对照结果](https://github.com/YicongCao/kart-rider-web/blob/325533829ca1a8d6f2adda928ae616bfa1aa4bdf/experiments/gf3044-camera/validation.json) |
| 帧循环、比赛规则与回放 | 普通发车仍走原 TS 帧路径。`?gf3044WasmFrameClock=1` 可独立叠加在 `?gf3044Wasm=1` 三核之上；圈门、逆行、冲线及纪录事件仍在 TS。 | 分支实现 500 ms 积压、≤2 ms 拆步、尾步当帧消费和带时间戳输入边沿；同版 PE 反汇编复核整数毫秒 `0/1/2/16/17/499/500/501` 的步长边界及 `0x102ACB8 = 0.001f`。暂停与转屏边界是宿主契约，原生暂停分支未定位；仍缺同版本逐子步 trace、整车 A/B 和默认上线，完整 RACE-E01 未勾选。[帧时钟切片](docs/gf3044-wasm-frame-clock.md) · [原版帧边界](docs/gf3044-driving-boundary.md) |

三核分支 `1a9ab2ab` 已通过可选开关的独立验收。普通房间 F5 发车后，测试部一次自然驾驶采得横向力 2,441 次、纵向驱动 681 次、集气 681 次 WASM 执行。默认发车三个计数均为零。此版加载三份 WASM，各自实例化和分配线性内存。CORE-A05 的下一步是让三个函数在一次车辆更新中共享同一份车辆状态。 [横纵向加载器](https://github.com/YicongCao/kart-rider-web/blob/1a9ab2ab754201016b834ecd7b183999d3e5ff25/src/game/gf3044-wasm-browser.ts) · [集气加载器](https://github.com/YicongCao/kart-rider-web/blob/1a9ab2ab754201016b834ecd7b183999d3e5ff25/src/game/gf3044-wasm-gauge-browser.ts)

PHYS-B09 仍待放行。实际车轮接触采样缺少显式的路面模式。在注入模式的对照中，模式 1 因缺 GF3044 同版记录而回退，模式 2 的速度最大差为 1.495 km/h，验收上限为 0.1 km/h。还需在原版和 Web 的同车同图记录中核对接触面、漂移相位和轨迹。 [三种路面的逐组速度对照](https://github.com/YicongCao/kart-rider-web/blob/1a9ab2ab754201016b834ecd7b183999d3e5ff25/experiments/gf3044-ab/physics-default-gate-summary.json)

车型支撑分支已从 GF3044 原包取得 1,424 辆可选车中 1,299 辆的支撑半宽和半长。408 组原生函数对照逐位一致，两种尺寸的车已从正常练习房采到四轮探点。其余 125 辆仍用共享回退。悬架弹簧、阻尼和坡面投影仍列在 PHYS-B05。 [车型来源与支撑几何](https://github.com/YicongCao/kart-rider-web/blob/7102315a8f13aa799c2fdd836c5de22b00ca13af/docs/gf3044-support-geometry.md)
P3-A 已在 P3563 单机采得直线（`c5c1ec51`）和城镇高速第 11 弯（`96840860`）。该弯实机与 Web 从相近位置高速起漂，均碰外墙，首碰里程约差 1.6 m。车型、速度、起漂位置和客户端版本应随样本保留。GF3044 的逐帧状态仍需同版本核对。

在 `main@6d63d6b5` 的练习房选「早期」并以默认速度发车，实际显示 GF3044 数字仪表和中文计时。早期样式以 BV1aXfJBREz6 的 960×720 游戏画面为准，核对倒数（11.5 秒）、末圈（67 秒）和完赛（117.57 秒）。1280×720 的视频左右各有 160 像素黑边，比对头像及其他元素前先裁掉。

Web 已呈现跨圈胎痕、仪表、车灯和提示音。[共享核心第二段](docs/gf3044-core-shared-slice2.md)通过正常 F5 跑四个共享阶段，场景上传与事件记录已有最小验证。M6 验收统一内核从发车运行到回房，M7 验收 186 图逐图完赛和多车型抽检。

## 7. 进度日志

每完成一项，在这里追加一行；`[x]` 必须有可复现证据或独立验收。

### 2026-12-16 · 练习房物理内核选择

- [x] trace (Web) · 同一赛道按 KartSim、WASM、TS、KartSim 顺序发车，核对车辆类型、赛道路面、相机和 RaceCore 子步。覆盖暂停重开、偏好保存、存储不可用和调试开关优先级。见 `tests/menu-flow.spec.ts` 及 `tests/gf3044-options-panel-layout.spec.ts`。
- [x] trace (Web) · 从设置选择三种内核，经正常入口用棉花糖 C1、标准速度在城镇运河各跑三圈。实时驾驶 TS 148.994 秒、WASM 149.206 秒、KartSim 149.094 秒，均零碰撞、零复位并显示成绩后回房。WASM 场共 74,647 个 RaceCore 子步。外层证据在 `work/playtests/physics-selector-20261216/realtime/`。此项验证发车选择，不覆盖原生逐步一致性和全赛道完赛。

### 2026-12-16 · 多人竞速默认使用 KartSim

- [x] trace (Web) · 默认同用计时赛的 `KartSimVehicle` 和 `cn-s7`。联机每 2 ms 更新一次，WASM 通过 `gf3044RaceOnlineKartSimCommit` 提交圈门、复位及完赛，保留旧 RaceCore 驾驶对照。运行 `node wasm-src/build-race-core.mjs`，产物 SHA-256 为 `a3fbafc36710eae7093632104ac21d21678aac0efb9bc0ab25969f70498a5af4`。
- [x] trace (Web) · `tests/mp-simulation.spec.ts` 对照棉花糖 C1 短按 140 ms 与长按 700 ms，逐步核对单人、联机权威状态和本车预测。松键后的衰减与集气一致。棉花糖 SR 在松油后从 CP4 恢复，下一次加速触发小喷。默认和兼容路径分别完成 20 图圈门复核及起跳中回滚。
- [x] trace (Web) · `mine_S03` 混合八车的棉花糖 C1 曾在约 868–886 m 复位四次。首个位置的车轮命中正常道路，原 RaceCore 的车身高度查询却触发下层复位面。KartSim 路径改由车辆报告复位面接触，保留越界和坠落保护。八车复跑零复位，真实复位面仍生效。回归见 `tests/mp-simulation.spec.ts` 和外层 `work/playtests/mp-kartsim-20261216/integration/{mine-hits,mine-before,mine-fixed}.log`。
- [x] trace (Web) · 首版联机包的本地双浏览器在城镇运河完成三圈并结算。外层证据为 `work/playtests/mp-kartsim-20261216/integration/{gate,final-race,pack-final}.log`。[驾驶复验](docs/handling.md) · [目录与线协议](docs/product/multiplayer.md)
- [ ] GF3044 原生车车接触逐步对照、动态 rail、实体手机及公网八人长赛仍待验证。

### 2026-12-15 · 单人赛道支撑与自动复位

COL-C05 / VAL-G03 复查。Web 实跑中 `world_I03` 在 354.99 m 复位时前后轴分别落在 40.613 和 42.011 m，随后出现非有限状态。TS 自动复位沿既有 50 m 助跑段回查四轮，按悬架既有跨步高度筛选落点。两档定向复跑均仍有复位循环。另有 19 图按源节点补回 542 个路面三角。详见[整场巡检](docs/playtests/course-finish-audit.md)。原生复位规则、统一内核路径与完整通关仍待验证。

### 2026-12-15 · 多人 V2 目录与安全复位

- [x] `trace`（Web WASM）在 `1a32592b` 的 TRK2 / CP3 / wire3 上，联机专用 `gf3044RaceOnlineTrackCommit` 使用网格区至路线区之间的剩余内存，容量 376,832 项，达到上限或单桶超过 2,048 项即拒绝。旧 `gf3044RaceTrackCommit` 容量仍为 262,144 项。实测 `forest_I04` 提交 347,473 项。场景包的网格计数和运行时重建结果须一致。
- [x] 联机实例在提交路线后通过 `gf3044RaceOnlineResetOffset` 写入只读复位表，自动复位和 R 键共用 TRK2 位姿。导出时先验原点，失效时只在当前横断面或同向、同层的前序路点搜索。纵向回退最多 15 m，横向偏移最多 3 m，高差小于 3 m，校验投影进度、实际墙体、最大车身和 WASM 接地。含复位面的图额外检查前方 5 m 中线及左右车宽边缘。发车网格按整组后移检查，`tomb_I04` 后移 0.5 m。映射明细在 `dist-online/reset-mapping.json`。
- [x] `factory_I08` 提交 118 个方向跳板三角形，三圈单车触发 27 次，空中恢复 CP3 后连续 500 步世界存档一致。`mine_S03` 初版八车混跑中 `saber6` 在路点 368 重复复位并 DNF，加入驶离检查后同输入复位 4 次并在 111,189 步完赛。4 张新增图共 32 个混跑席位全部完赛。
- [x] `node wasm-src/build-race-core.mjs`、`npm run build:online`、`npx playwright test tests/mp-simulation.spec.ts tests/mp-wire.spec.ts tests/duel-simulation.spec.ts --workers=1`。放行 20 图、1,424 车。每张图的场景 SHA-256、试车速度上限、横向目标及圈门步号记录在 [multiplayer-verified.json](scripts/multiplayer-verified.json)。新增或变更的场景须先完成八车发车、复位和规定圈数试车，再更新该表。脚本按图 ID 与场景摘要双重校验，失败写入 `dist-online/excluded.json`。
- [ ] 另有 166 图待复核，含两张一圈图、rail、warp、未完整导出的机关、复位/发车支撑、网格饱和与试车未完赛。逐 ID 证据在外层 `work/playtests/multiplayer-v2-20261215/catalog-expansion/`。联机房间实机进出、八端显示及全组合整场仍需独立验收。

<details>
<summary>本次独立联机构建的目录与排除明细</summary>

构建 ID `9911e228cf2b717933702ef8378a5e90e3871717d833178ab09ae83bdc5b9805`，WASM SHA-256 `46a6216576ba93fdbcf7efeabcdb38a42f7fe08d4ce0408b6ccb6da884bab554`。集成后取重新生成的 `dist-online/site/duel.json`。

放行 2 圈（5 图）`village`、`mine_S03`、`village_R08`、`wkc_R03`、`wkc_R09`。

放行 3 圈（15 图）`desert_I04`、`factory_I04`、`factory_I08`、`forest_I04`、`forest_I07`、`gold_I03`、`jurassic_I01`、`tomb_I01`、`tomb_I04`、`tomb_R01`、`village_I02`、`village_I03`、`village_I04`、`village_I05`、`wkc_R07`。

下表按筛查阶段记录拦截原因，同一张图可命中多项。试车未通过包括自动驾驶器卡点，仍需逐图定位。

| 原因 | 图数 | ID |
| --- | ---: | --- |
| 发车位内核试放失败 (`grid-pose-core`) | 2 | `fairy_I04`、`fairy_I05` |
| 发车位缺支撑 (`grid-pose-support`) | 5 | `china_I01`、`china_I04`、`ice_I02`、`moonhill_I01`、`world_I04` |
| 发车位碰墙 (`grid-pose-wall`) | 1 | `world_R10` |
| 网格达到容量上限 (`grid-saturated`) | 23 | `china_I05`、`china_I10`、`china_R10`、`desert_I07`、`ice_I05`、`ice_I07`、`ice_R02`、`ice_R03`、`mine_R02`、`mine_R03`、`nemo_R03`、`northeu_I02`、`northeu_I03`、`northeu_I09`、`northeu_R02`、`steam_R02`、`tomb_R03`、`village_R07`、`village_R09`、`wkc_R01`、`wkc_R04`、`world_I05`、`world_R05` |
| 机关提取不完整 (`mechanic-incomplete`) | 2 | `beach_I03`、`desert_I01` |
| 通过放置检查但尚无完整圈赛通过记录 (`race-unverified`) | 9 | `china_R04`、`forest_I01`、`moonhill_I02`、`moonhill_I05`、`moonhill_R01`、`sword_I01`、`village_I06`、`village_R06`、`world_R04` |
| 轨道机制未接入 (`rail`) | 2 | `jurassic_R03`、`nemo_I03` |
| 复位点内核试放失败 (`reset-core`) | 30 | `forest`、`beach_I01`、`brodi_I01`、`castle_I01`、`castle_I02`、`china_I08`、`china_R08`、`desert_I03`、`desert_I05`、`desert_I09`、`factory_I03`、`factory_I05`、`factory_R01`、`fairy_I02`、`fairy_R02`、`forest_I05`、`forest_I06`、`gold_I01`、`gold_I04`、`gold_R01`、`mine_I03`、`nemo_I01`、`northeu_I06`、`nymph_I02`、`nymph_I03`、`nymph_R01`、`pirate_I03`、`pirate_R02`、`tomb_I03`、`village_R14` |
| 复位点缺同层支撑 (`reset-support`) | 114 | `desert`、`beach_I02`、`beach_R03`、`brodi_I01`、`brodi_I02`、`brodi_R01`、`brodi_R02`、`castle_I01`、`castle_I02`、`castle_I03`、`castle_I04`、`castle_I05`、`castle_R01`、`china_C01`、`china_I02`、`china_I03`、`china_I06`、`china_I07`、`china_I08`、`china_R01`、`china_R02`、`china_R03`、`china_R08`、`desert_I05`、`desert_I06`、`desert_I08`、`desert_R02`、`desert_R04`、`factory_I01`、`factory_I03`、`factory_I05`、`factory_I06`、`factory_I07`、`factory_R01`、`factory_R02`、`factory_R03`、`fairy_I02`、`fairy_I03`、`fairy_R02`、`fairy_R03`、`forest_I02`、`forest_I03`、`forest_I05`、`forest_I06`、`forest_R05`、`gold_I02`、`gold_I04`、`gold_I05`、`gold_I06`、`gold_R01`、`gold_R02`、`ice_I04`、`ice_I06`、`jurassic_I02`、`jurassic_R01`、`jurassic_R04`、`mechanic_I01`、`mechanic_R01`、`mine_C04`、`mine_I01`、`mine_I02`、`mine_I03`、`mine_I04`、`mine_I05`、`mine_R04`、`moonhill_I03`、`moonhill_I04`、`moonhill_R02`、`nemo_I01`、`nemo_I02`、`northeu_I04`、`northeu_I05`、`northeu_I06`、`northeu_I07`、`northeu_I08`、`nymph_I01`、`nymph_I02`、`nymph_I03`、`nymph_R01`、`nymph_R02`、`pirate_I01`、`pirate_I02`、`pirate_I03`、`pirate_I04`、`pirate_I05`、`pirate_R01`、`pirate_R02`、`pirate_R03`、`steam_I01`、`steam_R01`、`sword_R02`、`tomb_I02`、`tomb_I05`、`tomb_I06`、`tomb_R02`、`village_C01`、`village_I01`、`village_I07`、`village_I08`、`village_I12`、`village_R02`、`village_R03`、`village_R04`、`village_R05`、`village_R10`、`village_R12`、`wkc_R05`、`wkc_R06`、`world_I01`、`world_I02`、`world_I03`、`world_R03`、`castle_R02`、`village_R14` |
| 复位点碰墙 (`reset-wall`) | 23 | `beach_I02`、`desert_I03`、`desert_I09`、`desert_R02`、`factory_I03`、`factory_I05`、`factory_R01`、`forest_I05`、`forest_I06`、`gold_I04`、`gold_R01`、`ice_I03`、`jurassic_R04`、`mine_I03`、`northeu_I06`、`nymph_I03`、`nymph_R01`、`pirate_I03`、`sword_R02`、`village_I01`、`village_I08`、`village_R04`、`world_I03` |
| 传送未接入 (`warp`) | 1 | `ice` |

</details>

### 2026-12-15 · 连续时钟与双人赛跨圈恢复

`trace`（Web）在整合版本 `aea87a81` 的城镇运河上，将过线前最后 0.1% 路段的快照交给新实例并重放后续输入。两个车位第二圈的 `lastLap` 分别从 50.416、50.394 秒误变为累计的 101.664、101.560 秒。R1 的 `lap_start_step` 位于事件环之后，旧双人快照没有复制它。

将 `lap_start_step` 与输入队列的 `input_head` 互换，前者进入快照覆盖区，后者与仅用于排队的字段相邻。单步双人模拟不使用输入队列。保持 540 字节，恢复数据版本升至 2。`node wasm-src/build-race-core.mjs` 重建内核。`tests/duel-simulation.spec.ts` 对两个车位每圈新建恢复实例，逐次核对过线完整帧与整数步圈时。两车仍在 76,034 和 75,997 步完赛。证据在外层 `work/playtests/merge-main-20261215/checkpoint-before.log` 和 `checkpoint-after.log`。这组结果验证 Web 恢复路径，原生漂移和速度窗口仍待验证。

### 2026-12-15 · 单人练习房接入 KartSim

- [x] `trace`（Web）使用本地包 [@kartsim/physics](packages/kartsim-physics/package.json) 固定上游 `6c631c8ca1c8ad5986823602b1b5da181052a9e4`。四组车、图和频道的 12,000 帧共 93,000 个子步，逐帧核对包内 AL 与独立编译的上游 AL 的车身、轮胎、状态和计数。[车辆对照](tests/kartsim-vehicle.spec.ts)
- [x] `trace`（Web）七图起跑带按原包静态道路索引补入 KartSim 场景。棉花糖 C1 标准速度在全部 186 图分别起步一秒、复位后再行驶一秒，均可接地前进。另从练习房选择棉花糖 SR，在城镇高速公路按 F5 实时完成两圈，263.006 秒，零复位并回房。[赛道回归](tests/kartsim-track.spec.ts)
- [x] `trace`（Web）两处复位面触发 AL 复位请求，`village_R14` 的 `bcharge` 增加集气，`world_I03` 和 `nemo_I01` 的方向跳板经 AL 积分后分别沿世界坐标 −Z 和 +Z 起跳。[机关回归](tests/kartsim-track.spec.ts)
- [x] `trace`（Web）七图的 71 个原始静态节点提供 1,522 个三角形。统一驾驶脚本在五图零复位完赛，在 `ice_R02` 和 `moonhill_R01` 反复复位。沿实际冰面和断桥调整键盘行车路线后，后两图均可零复位完成两圈。冰图节点 1956 的 `점프` 已用相同几何、相同输入的去标签对照验证。[静态索引与驾驶记录](docs/playtests/kartsim-start-surfaces.md)
- [ ] GF3044 原生逐帧轨迹、动态机关、rail 和全图完赛待验。M1 至 M7 按原生与各自里程碑口径另验。Web 证据在外层 `work/playtests/physics-kartsim-20261215/` 的 `target-ramps.log`、`grids-ramps.log`、`roads/` 与 `realtime/village.json`。

### 2026-12-14 · 双人运河邀请赛

- [x] [共享模拟](src/online/simulation.ts)在 Node 与浏览器中复用现有 RaceCore，每车一份独立状态。540 字节快照含碰撞冷却、复位键和圈门。服务端用 2 ms 步号计时，客户端恢复快照后重放待确认输入。场景内容与哈希见[来源记录](docs/asset-provenance.md#双人邀请赛)。
- [x] [双端三圈](scripts/test-online.mjs)的键盘车和模拟触控车分别在 76,052 和 78,701 步完赛。以服务器实际采纳的输入在 Node 和 Chromium 中回放，逐步快照串的哈希、圈门序列、分圈和总时一致，终点快照与服务器记录一致。证据在外层 `work/playtests/multiplayer-20261214/touch-final.log`、`replay-final.log`、`simulation/resets-full.json`。
- [ ] 本轮未核对 GF3044 实机完整轨迹、原版起步窗口或全部赛道。M6、M7 仍待独立验收，单人驾驶默认值不变。[联机范围与限制](docs/product/multiplayer.md)

### 2026-12-14 · v0.1.0 静态计时赛

- [x] `main@cd0dc73ba6176acba4d13d546ebc6ec8f7aa213f` 上的三核预设进入独立 `time-trial` 构建。首次打开且无保存配置时使用 `?gf3044Wasm=1`，分别启用横向力、纵向驱动和集气。显式 `gf3044*` 链接优先，普通开发和生产构建的默认值不变。未改动力学、计时和圈门。
- [x] 在 `/kart/` 下用 [发布验证脚本](scripts/verify-time-trial.mjs) 检查资源、车库、F5、加速和漂移。无参数与显式 `1` 都观察到三个模块实际执行，显式 `0` 三项执行数为零。比赛相机为 `chase-ts`，三组均未启动 RaceCore。
- [x] 浏览器键盘输入，城镇运河、棉花糖 SR，三次过线累计为 50,680、100,512、150,344 ms。完赛写入一次，自动回房后再次 F5 正常。证据在外层 `work/playtests/release-v0.1.0/complete.log`、`verify-final.log`、`scenes.log` 和 `release/verify-archive.log`。打包来源和校验值见[素材记录](docs/asset-provenance.md#v010-静态计时赛)。
- [x] [Pages](https://yicongcao.github.io/kart/) 部署 `f384d651`，同场景在线三圈累计 50,614、100,444、150,276 ms，写入一次、回房再发车通过。另验城镇、东方明珠之夜、冰山、森林和沙漠五组发车，包含 844×390 与 667×375 模拟触控。线上证据为同目录的 `online-race.log`、`online-scenes.log`、`measure-pages.log`、`verify-pages.log`。独立验收见 `release/qa/ACCEPTANCE.md`。
- [ ] 单实例连续模拟、同版实机逐帧对照与全赛道逐图完赛仍需单独验收。此次发布不计为 M6 或 M7 通过。[多人竞速提案](docs/product/multiplayer.md)以服务端和浏览器可复现同一局为前置条件。

### 2026-12-14 · 竞赛内核连续输入、冲线和圈门回退

`feat/wasm-race-clock-r1` 基于 `cd0dc73b`，复用 `d3078986`、`92154ac9`。
`trace`（Web）普通 F5 的可选竞赛内核在输入分段前保留帧首最多 500 ms，固定
2 ms 步按起点锁存输入。十分钟 300,000 步读数从 602.317261 s 修正为 600 s。
六组按键的 128,220 份回放快照逐字节一致，事件及最终机关状态相同。
`village` 选点过线保存 418 ms，帧末 466 ms。96% 处注入异常仍能正向计圈，
反向折返不增圈。第二圈注入无效圈时后沿用已提交的圈门、进度和首圈过线时刻，
整场 442 ms、最佳圈 110 ms，仅写一条纪录。上述时间来自受控选点。

生产构建 `village`、`cotton6` 练习房选图选车后 F5，595.3 ms 卡帧推进 250 步，
刹车在截断区间按下后下一步生效。转屏覆盖 844×390 和 667×375。
见[内核证据与边界](docs/gf3044-race-core.md#2026-12-14-连续输入计时和圈门交接)
和外层 `work/playtests/wasm-20261214/clock/`。默认路径不变。原生短尾步、
GF3044 两组速度窗口差异、自然整圈及独立验收仍待核对，CORE-A08、RACE-E01/E02/E03 保持开放。

### 2026-12-14 · 计时赛 HUD、跨圈胎痕和高分屏渲染

`fix/race-feedback-and-performance` 的实现为 `3e355a75c91cf929ccdb753675b003702d3d5622`，基线 `0dc7e105`。本次只改显示、资源、测试和文档，不改物理、圈门、WASM 实现或默认值。[调试菜单清单](docs/gf3044-debug-menu.md)逐项核对了 19 个开关，建议 9 项继续投入、7 项留作诊断与兼容、3 项重做独立写回或经验补偿。

- **VIEW-F02**　原「早期」GF3044 经典界面移到「后期」，包括车型专属仪表和韩服 L3 特例。原 GF3229 扁平族退出产品切换。新「早期」默认显示参考录像布局。2026-12-14 在城镇运河复现首圈最佳时临时提示为空，改为第二圈和末圈横幅各与本次圈时共用 1.1 秒动画，右上 BEST 常驻。补入早期倒数、起跑及第二圈投影，按参考帧调整指针盘和集气显示。重建部分和未验证项见[素材说明](docs/asset-provenance.md)与[两套 HUD 的对照](docs/ui/gf3044-race-hud.md)。
- **VIEW-F03**　旧胎痕顶点在 5.5 秒后完全透明。现由着色器在 5.5 秒内淡至原覆盖率的 78%，之后保持至环形覆盖或本场结束。这是 Web 显示策略，原生寿命待取证。正常练习房选城镇高速公路、棉花糖 SR、标准速度，F5 后用浏览器键盘输入跑完两圈。首圈 137.544 s，第二圈回到首弯时首圈 36 段仍在路面可见，最老一段已过 135.54 s。整场 273.522 s，零碰撞，回房纪录 04′33″52，无页面或资源错误。另有[同机位像素对照](tests/gf3044-skid-marks.spec.ts)。
- **VIEW-F07**　3D 主画布的像素比最高为 2，按约 415 万像素预算限制高分屏超采样，保留 CSS 像素分辨率下限。小喷离屏缓冲按约 207 万像素封顶。比赛中每 90 帧检查一次，至少 30 帧超过 22 ms 时将主画布像素比乘以 0.85，降至 1 后停止。窗口尺寸变化或重开时重新计算。DOM、物理步长与比赛计时独立。

以下为 Apple M6、Chrome Metal、DPR 2、生产构建下的单次直线采样，两版均使用各自的默认 HUD、`?gf3044Debug=1` 与棉花糖 SR。固定直行 4.9 秒，按相邻两次 `world.render()` 返回的时间间隔统计。压力场景使用 Chrome 四倍 CPU 降速。新旧两版均约 60 FPS，像素下降量不能换算为帧率增益，仍待 M4 实机复核。

| 赛道与 CSS 视口 | 每帧像素，改前 → 改后 | 帧间隔 P95，ms | 每帧主线程耗时均值，ms |
|---|---|---|---|
| `village` 1728×1117 | 7,720,704 → 4,144,884 | 17.8 → 17.5 | 4.128 → 2.469 |
| `village` 2560×1440 | 14,745,600 → 4,145,805 | 17.7 → 17.3 | 3.308 → 3.321 |
| `world_R04` 1728×1117，压力场景 | 7,720,704 → 4,144,884 | 18.5 → 17.9 | 5.183 → 4.034 |

本地证据在外层 `work/playtests/race-feedback-20261214/`。`hud-compare.html` 区分定值画面对照与实跑，`keyboard-race.json` 保存实跑按键和状态，`probe.mjs`、`before-perf-*`、`after-perf-*`、`before-stress-*`、`confirmed-stress-*` 保存测量过程和数据。实跑后另调了气槽字样对比度、小屏底距与提示清理，复测了 HUD 切换、过线和结算。`npx tsc --noEmit`、`npm run build`、11 个相关 Playwright 文件共 68 项通过。尚未做全仓回归或独立合并验收。

### 2026-12-14 · 单实例试跑与旧实验退役

以 `cd0dc73b` 为基线，`feat/wasm-continuous-r1` 整合 `00eb9290` 的时钟和 `69ef3673` 的隔离，采纳[19 项分工](docs/gf3044-debug-menu.md)。练习房「仅竞赛内核」清空其他 18 项选择。菜单和 F5 入口共用开关判定。普通开发服务和生产版停用旧姿态写回、Drive 相机和贴墙反打。保留三项的链接、保存和复制，旧行为仅在 `legacy-controls` 专用开发服务上做对照。默认值保持关闭。

`trace`（Web）外层 `work/playtests/wasm-20261214/integrated/` 中，旧链接保存刷新后 F5 零实例。仅竞赛内核启动一份 WASM，模块损坏、驾驶中抛错或物理对否决时仍可加速，旧三项均未接管。`factory_R02` 受控撞墙点的四组对照中，旧贴墙参数不改变后续 100 步车态。[相邻子步按键对照](docs/gf3044-race-core.md#相邻子步按键对照)加入短按和晚漂的四组输入，十组回放共比较 223,428 份快照。`PHYS-B09` 仍缺同版轨迹、全赛道回归与独立放行，三项重做仍需验证原生执行顺序和输入状态。

### 2026-12-12 · 单写者竞赛内核纵切

新增可选 `?gf3044WasmRaceCore=1`。显式开启后，一份 WASM 会话拥有固定 2 ms 子步、
车辆状态、四轮支撑与接地、纵向/横向力、漂移集气、小喷、氮气、静态墙碰撞、复位、
追车相机、路线进度、圈门、逆行和冲线；TS 只提供输入、赛道三角形/路线、Three.js
呈现、HUD、音频、菜单、存档和装载回退。车辆 `step`/`stepSubstep`/`resetPose`、
起步喷和完赛滑行在附加后都转发到同一内核，暂停边界清空 WASM 帧余量。默认入口保持
零 WASM 请求与实例化。[ABI、所有权与边界](docs/gf3044-race-core.md)

`tests/gf3044-race-core.spec.ts` 覆盖 ABI 尺寸、确定性状态哈希、自然闭环圈门与冲线、
墙面事件、暂停余量、完赛滑行/停车、空中漂移姿态延续与落地回收，以及生产 F5 的
实际 WASM 车辆与相机 writer；统一 kill switch 下保持零请求。
该纵切使用 Web 侧统一物理和相机，不是 GF3044 原生 bit-exact 复刻；rail、移动机关、
原生 ToRoad 门和同版整场 trace 仍为 UNVERIFIED，RACE-E01/E02/E03、PHYS-B09、
CAM-D05/D06 与 M6 均不勾选。

### 2026-12-12 · 单写者竞赛内核接入静态加速带与方向跳板

`?gf3044WasmRaceCore=1` 现在从已发布赛道场景上传作者静态机关三角形，WASM 单写者
负责中心/四轮检测、状态和速度写回。加速带来源为 GF3044 `track.1s` 的
`road.surface=bcharge`，生成 5 图 30 段静态范围（`beach_I03`、`beach_R01`、
`beach_R02`、`beach_R03`、`village_R14`）；移动 `bcharge` 范围排除。方向跳板复用
已有 `road.surface=DJx/y/z` 范围，仅在 `?gf3044DirectionJump=1` 时上传。

WASM 新增 2,048 × 64 B 机关区、`MechanicCommit`、状态/触发计数和 0.3 秒方向跳板冷却。
加速带事件 `14` 使用 `kind=4`、`1.5x/1500 ms`；方向跳板事件 `15` 按
`(X,Z,-Y)` 写世界速度。TS 只抽取世界空间三角形和参数，并消费状态做表现；触发、
计时和速度写回不在 TS。缺 mesh/范围、非法 surface、越界索引或非法 kind 会抛错，
`Game.attachRaceCore()` 回退已有 TS 路径。路线区从 `0x00800000` 移到 `0x00900000`，
避开 `village_R14` 的 259,578 个空间网格 entry；机关区位于 `0x00A00000`。

`tests/gf3044-race-core.spec.ts` 定点对照：`village_R14` 同一初始位姿，WASM 加速带
触发后 1 秒 boost 剩约 0.5 秒、1.5 秒内到期回到 `kind=0` 且只触发一次，2 秒时
前向速度 44.54 vs 对照 32.29 m/s，碰撞 0；`world_I03` 的 `DJ0/128/110` 写入
110 m/s 垂直速度、清接地、冷却 0.3 秒，继续 0.6 秒仍腾空且只触发一次，碰撞 0、
复位 0；生产 F5 在 `village_R14` 上传非零机关并置位状态 `0x1`，坏机关范围回退 TS。
无参数和统一 kill switch 仍为零 WASM 请求/实例化。详细 ABI、状态位、导出命令与边界见
[`docs/gf3044-race-core.md`](docs/gf3044-race-core.md#静态赛道机关)。

加速带 `bcharge` 到原生玩家 `BS`/`0x952040` 的映射仍为 `inferred`（AI 状态机
已证，玩家对等链未逐行定位）；方向跳板玩家状态 6、落地和同版实机 trace 未取证。
TRK-C09/C10 保持开放，不勾选。

### 2026-12-12 · 竞赛内核机关来源与整组完整性修复

独立验收对 `b93a6307` 判 FAIL：把 `village_R14` 首个加速带范围从 mesh 105
改绑到存在但来源不符的 mesh 106 后，内核仍上传错绑面；清零 mesh 105 的全部 69 个
索引后，内核仍以剩余 mesh 112 的 12 面启用。根因是 TS 抽取只校验 mesh 存在和范围
边界，退化面仅计入 skipped，未校验发布节点身份和每段完整产出。

修复后，每个 `bcharge` 范围必须满足：

- 导出记录的 `texture` 命中发布 mesh 自身或父节点名；
- 每图清单的 `rangeCount`/`triangleCount` 必须与行数及总三角形数一致；
- `count / 3` 个源三角形全部产出，任一退化/越界/重叠都会让整组抽取抛错；
- 索引值必须是非负安全整数并落在 POSITION 范围内；
- `Game.attachRaceCore()` 捕获后不安装内核，继续 TS 路径，不保留部分机关。

正常数据仍为 5 图 30 段：`village_R14` 35 面（mesh 105 的 23 面 + mesh 112 的
12 面），`beach_R01` 156、`beach_R02` 56、`beach_R03` 44、`beach_I03` 2 面，
skipped 均为 0。`tests/gf3044-race-core.spec.ts` 新增错误 mesh、全退化索引、
多范围组越界和清单改短 `count` 回归；正常 `village_R14` 加速带 A/B 与
`world_I03` 方向跳板 A/B 保持 0 碰撞、0 复位。

### 2026-12-12 · 方向跳板组级完整性与来源校验

独立验收又对 `dc8449d3` 判 FAIL：保持 `world_I03` 清单不变、只把 mesh 141 的前
6 个源索引清零后，内核仍以剩余 4 面挂载；把首段 `count` 从 6 改到 3 或删除首段，
也分别以 5 面或 4 面启用。根因是上一轮完整性校验只覆盖加速带，DJ 退化面仅计入
`skipped`，清单也没有组级总量和发布节点身份。

方向跳板清单升级为格式版本 2：33 图 136 段、920 个源三角形；每图记录源
`track.1s`/`track.gltf`/`track.bin` SHA-256、`rangeCount`、`triangleCount`，每段
记录 `mesh`/`first`/`count`/`surface`/`node`/`texture`/`property`/`gltfNode`。
导出器遇到空纹理、非整数源节点或多个发布节点会失败；`--check` 可逐字节核对清单。
运行时要求组级行数和总三角形数一致、`gltfNode` 等于 Three.js 关联节点、节点名
命中 texture，并在朝向过滤前要求每段非退化源三角形数等于 `count / 3`。任一源段
为空、变短、缺失、越界、重叠或来源不符，整组机关拒绝安装并回退 TS，不再上传
剩余面。

`tests/gf3044-race-core.spec.ts` 新增 `world_I03` 真实网格首段 6 索引清零、清单
首段 `count=3`、删段、错 `gltfNode` 四类回归；前两类覆盖抽取器整组抛错与生产 F5
`stats/mechanics=null`、`chase-ts` 可驾驶。正常 `world_I03` 仍上传 6 面并置位
状态 `0x2`，`DJ0/128/110` A/B 保持单次触发、0.3 秒冷却、0 碰撞、0 复位；
`village_R14` 35 面 A/B 与两个 kill switch、坏 WASM 回退保持通过。

### 2026-12-12 · 单写者竞赛内核 village 假墙修复

测试部在同版 `village / cotton1 / cn-s7` 核心跑中发现起跑直道 `s≈207.9 m` 出现
首碰，后续在 `s≈534 m` 停滞。逐子步复算定位到 `t=5.85194 s`：车辆仍在直道中心、
`steer=0`，核心却从 `41.833 m/s` 变为 `27.037 + 23.236i m/s`；TS 影子同帧无碰撞。
墙体候选来自空间哈希桶中的远端三角形 `#1066`，其无限平面距车仅 `0.775 m`，但
三角形最近边界约在 `199 m` 外；旧 `core_wall_query()` 在候选投影落在面外时比较的是
平面距离，而不是真实边界距离。

修复只在面外候选上增加 XZ 最近边界距离过滤，不改半径、路面选层、速度响应或 TS
回退路径。`tests/gf3044-race-core.spec.ts` 新增真实 `village` 起跑直道 210 m 回归。
生产预览正式 F5 核心 2/2 圈：`134.593 s + 134.252 s = 268.845 s`，0 碰撞、0 复位，
成绩屏显示并回房；`forest_I07` 120 s 有界样本首圈 `62.385 s`，结束仍以 `s=1820.1`
行进、0 碰撞。WASM `bfd91637…`。真实入口驱动仍是无漂移巡航，漂移、腾空和原生
同版对照保持 UNVERIFIED。

### 2026-12-12 · 单写者竞赛内核飞坡与落地相机收敛

`feat/gf3044-race-core-air-camera` 修复竞赛内核的坡顶支撑、腾空姿态和追车相机：
四轮支撑改为接触平面并夹在中心面 ±0.09 m；腾空落地在子步末 XZ 查询、只接受下降
接触；坡顶按滤波道路爬升与自由落体比较起跳。车身姿态改为平滑目标，保留
`driftPose` 0.45 s；释放漂移后的空中 yaw spring 不锁 yaw。`setPose`/复位清空
support history 与姿态；路线 hint 命中窗口边缘或距离超过 400 m 时全局重捕获。
相机移植 slip/travel lead、漂移 yaw 响应 5.5/7.0、侧倾 0.058/±5.6°，并修正
`up = forward × right` 的基向量方向（真实 F5 截图曾暴露上下颠倒）。

固定 2 ms 键流、真实 `route.json`/`coreGeometry()` 的前后对照（`before` 为
`main@1242feaa` 同管线重建，不是原生 trace）：village 末段双坡由 0 次真实腾空变为
2 次，时长 0.764/0.366 s，落地 0–0.2 s 相机 yaw 误差 0.004°/0.005°、roll 0°。
desert 漂移飞坡空中 body up.y 由 -0.976 变为 0.879，落地相机 yaw 误差由 -63.106°
降到 -0.051°；制动后 0–2 s 最大 yaw 误差由 176.876° 降到 3.367°，roll 0.099°，
复位由 1 次降到 0。village 与 desert 真实 F5 入口均保持 `race-core-wasm` 相机
writer；坏 WASM 响应仍回退 TS，默认入口与 kill switch 保持零请求。

`tests/gf3044-race-core.spec.ts` 15 项（含双坡、desert 漂移姿态/落地/2 s 相机、
`setPose` 路线重捕获、高位甲板 support history、纯 yaw 四元数、双图 F5 入口、坏
模块回退、默认零请求）。最终 WASM 28,310 bytes，SHA-256
`1cb03f169244c738b250f8835985bfa9049dd5d15c638d0e238e437703b15270`。证据在
`work/playtests/gf3044-race-core-air-camera/`。仍缺 GF3044 同版起飞/落地/相机
trace，空中阻尼 1.25/3.5 与姿态收敛率均为 `inferred`；RACE-E01/E02/E03、
PHYS-B09、CAM-D05/D06 与 M6 继续不勾选。

### 2026-12-12 · 竞赛内核宿主提交门与运行时故障回退

测试部对 `6092d181` 的专项指出：`StepFrame` 后宿主只检查相机 `initialized`，
注入 camera owner=0 后首帧仍记 `race-core-wasm`；注入相机位置 NaN 后连续
109/109 帧保留非有限位姿。根因在宿主提交边界，不在正常飞坡物理；基线同样存在。

`KartVehicle` 现在在每次 WASM step 后校验 ABI/子步/时间、完整车辆与比赛状态有限、
四元数单位长度，以及相机 initialized/owner=1/位置/target/up/FOV/basis。owner 非法、
任一字段非有限或运行时导出抛错时，当帧停止 WASM writer，以最近有效 frame 恢复 TS
车辆和漂移锁存，并用当前输入重放该帧 TS step；stats/snapshot 立即为空，camera
trace 同帧切换到 TS。`Game` 在相机写入前再次校验作为防御层。`initialized=0` 只让
该帧相机走 TS，坏 owner/非有限输出则整帧回退。`gf3044RaceCoreFault()` 暴露最后
拒绝原因，下一次比赛准备可重新附加 WASM。

正式 `tests/gf3044-race-core.spec.ts` 增至 23 项，新增纯提交门向量与生产 F5 故障
注入：owner=0、相机位置 NaN、车辆四元数 Infinity/NaN、相机 basis 退化、FOV 非法、
运行时 step 抛错。每类断言注入后的首条 trace 即 TS、无 NaN/Infinity 传播、stats 与
snapshot 同帧为空、松键前已自动回退、漂移锁存可退出；运行时抛错用例在下一次 F5
重新启用 `race-core-wasm`。正常 village/desert 飞坡、0.448 s `driftPose` 清除、
零重入/零复位、落地 2 s 相机收敛、坏模块/坏 ABI 与默认零请求回归保持。WASM 未改，
重建哈希不变：28,310 bytes，SHA-256
`1cb03f169244c738b250f8835985bfa9049dd5d15c638d0e238e437703b15270`。

生产 `dist` F5 故障注入 5/5 组通过：owner=0、相机位置 NaN、车辆四元数
Infinity/NaN、运行时 step 抛错均在首条 camera trace 切到 `chase-ts`，随后
128–129 帧全部为 TS，有限性/漂移锁存/stats/snapshot 检查为零异常，下一场 F5 重新
启用 WASM。两图复验：village 337/337、desert 607/607 步保持 `driftPose`，落地
0.448 s 清除，零重入/零复位/零 respawn；落地 0–2 s 行进方向相机 yaw 峰值
0.869°/1.026°，2 s 时 -0.022°/-0.040°。baseline desert 为 510/510、最低 body
up.y -0.97592、落地相机 yaw 峰值 179.205°；baseline village 旧核在 6 组键流变体下
均未起跳，落地对照仍 UNVERIFIED。证据见外层
`work/playtests/gf3044-race-core-output-gate/`；无原生同版 trace，不宣称逐帧一致。

### 2026-12-12 · 失地与阻力离线对照

[A3B990、A3BA12 与 A3BBA0](docs/gf3044-air-force-chain.md) 在显式外供地面上游快照、解码值和字符串的条件下，同版 Unicorn 68/68 组、1496/1496 字一致，max ULP 0，ABI 拒绝 100/100。同源 WASM 重建一致。宿主接线、实车配对和整步仍待验证，保留原有里程碑状态。

### 2026-12-12 · Phase 1a 整数帧时间旁路

在离线检查点 `e9b1682c` 上接入[宿主旁路诊断](docs/gf3044-kernel-port-program.md#phase-1a-宿主旁路诊断)。显式 `gf3044WasmVehicleStep=1` 仅重放可无损映射的比赛帧，TS 保留全部写权。开发自验 11 项通过，默认 F5 零 WASM，受控 400/2,000 步 TS 快照无首差。证据见外层 `work/playtests/gf3044-vehicle-step-1a-20261212/`。宿主独立 QA 待验，PHY 未完成。

### 2026-12-12 · Phase 0 内核台账

在 `e0996e02` 核对普通 F5 入口、现有写权、共享 ABI 与离线证据，见[逐模块台账与 Phase 1 提案](docs/gf3044-kernel-port-program.md)。先验时间边界，再验接触与分阶段交接。整步、默认切换和独立整车 QA 仍为 UNVERIFIED，本次无产品变更。

### 2026-12-11 · 原生姿态 P1

`feat/gf3044-native-attitude-oracle` 的 [静态定位、trace schema、Unicorn 和 ABI v2 草案](docs/gf3044-native-attitude-oracle.md) 在 `1449b70c681fc8c8e1775c9005964feb18837358`。6 个合成物理子步核对 203 个 f32 字和 25 个离散项，750 个归档合成相机更新核对 9,750 个 f32 字，均逐位或逐值一致。P3563 的 157 帧为代理，分歧另记。普通 F5 的 WASM 请求、实例化与执行均为 0。命令见 [原生移植工作流](docs/gf3044-native-port-workflow.md)，完整证据在 `/Volumes/SNDK/private-tmp/gf3044-native-attitude-oracle-vSHIsQ/REPORT.md`。

地基完成，接管未完成。CORE-A05 侧槽和单 writer 仍是草案，CORE-A06/COL-C01/C06 的真实选面、碰撞和跨层桥面复验仍待验。PHYS-B04/B05 待同版车辆字段、四轮命中、力与力矩前后快照，CAM-D05 待实际相机 writer、目标 basis 与落地帧同步。同版 trace 到齐后，在 `village` 和 `desert` 逐子步核对首触地与抓地恢复。

### 2026-12-11 · 原生姿态 WASM 窄纵切

`feat/gf3044-native-attitude-wasm` 在实现提交 `05a5b2c21329efe3902c39d02478fef7bcef2910` 将 `0xA3BF10` 与 `0xA3E2B0` 编译成可选 WASM。Node 对同版 Unicorn，1,210 组、21,780 个 ABI 输出字逐位一致（含 4,848 个速度阶段原样保留字）。另用 2,034 条同版 `A39040` 接地快照给姿态 oracle 喂入实车数值，36,612 个输出字与 x86 一致。留档 `diagnostic_fixed.jsonl` 的入口与真实积分输出未配对。

生产构建普通 F5 开旗执行 249 个真实车辆 2 ms 子步，拒绝 0、输出有限，默认请求/实例化/执行均为 0。800 步同输入检查中默认与观察路径逐步 TS 快照一致。完整证据在 `/Volumes/SNDK/private-tmp/gf3044-native-attitude-wasm-evidence/REPORT.md`。目前为 compute-only。PHYS-B04 的剩余状态映射、PHYS-B05 的 `A37420/A38550` 和原生接触、碰撞间隔、特殊模式、CAM-D05 的实际相机 writer 与双坡落地 trace 仍待验。

### 2026-12-11 · air7 同版对照与姿态写回试验

`feat/gf3044-air7-attitude-writer` 实现提交 `72dc62d1f504b6f8d2d5c27ed85b38f153c7e0e1`。11,040 个 `A3E2B0` 出口转换通过，其中 361 个原生 1 ms 尾步。`A3BF10 → A3E2B0` 和单段 `A3E2B0` 合计 397,404 字的 WASM/Unicorn 对照逐位一致。组合回放在主飞行与首触地 277/277 步对实录逐位一致，全程 10,924/11,039，首差在子步 4240。原生 `A3BA12` 的空中 `−30ω` 分量接入无轮命中的普通飞行。`gf3044WasmAttitudeWriter=1` 普通 F5 写回位置、姿态、线速和角速，选面、墙、跳板、扫掠及落地恢复继续使用宿主路径；P2 compute-only 保留。默认 F5 零 WASM，基线对照 1,600/1,600 步一致。`village / cotton6` 默认及显式全开完成飞坡、生产构建双圈、成绩和回房。复跑及限制见 [air7 报告](docs/gf3044-air7-attitude-writer.md)，逐子步证据在 `/Volumes/SNDK/private-tmp/gf3044-air7-attitude-evidence/`。

CORE-A05/A06、PHYS-B04/B05 和 COL-C01/C06 继续开放。仍缺已配对的 `A3BF10` 前后快照、原生轮触点/面选择、桥层与碰撞恢复的同版和独立 QA。CAM-D05 继续开放。695 帧来源是 `A6A400`，`A6CC20` 重建有首帧位置差；实际相机输入、前态与分派仍待取证。相机选项独立，未切换所有权。

### 2026-12-11 · air7 writer 空中漂移锁存复查

`fix/gf3044-air7-writer-drift` 实现提交 `9eac6185af691ce73291fe639c267e74b9bdc625`，从独立 QA 判定 FAIL 的 `5d52216e` 切出。按 `0xA3B99C–0xA3B9BC` 和 air7 trace 同步无支撑飞行中的手漂、侧滑、触发锁存清零，保留原生 linger。三方固定 2 ms 同种子对照中，无 Shift active 为默认 101、仅力核 102、旧 writer 599、候选 writer 45 步。普通 F5 与原生空中姿态复查见 [air7 报告](docs/gf3044-air7-attitude-writer.md#独立-qa-失败的落地漂移复查) 和 `/Volumes/SNDK/private-tmp/gf3044-writer-drift-diagnostic-wt/evidence/REPORT.md`。

独立 QA 分支级及合并候选级均为 PASS，全量 Playwright 411/411，已快进合入 main `1b7a796d`。PASS 范围为本次修复、专项及自动化测试门。复验数据见 [air7 独立 QA 结论](docs/gf3044-air7-attitude-writer.md#独立-qa-结论)。

CORE-A05/A06、PHYS-B04/B05、COL-C01/C06、CAM-D05 继续开放。仍为 UNVERIFIED 的项目包括 `A6CC20/A6A400` 相机前态、实际分派及落地收敛，`desert` 完整圈，桥下与上层真实选层，本次候选完整比赛成绩与回房，以及其他车型和赛道。

### 2026-12-11 · CAM-D05 air7 相机分派复查

固定镜像的 RTTI 和虚槽 `+0x28` 确认 `0xA6A400` 为 `DriveCameraman`，`0xA6CC20` 为 `ChaseCameraman`。air7 的 695 个出口全部为 Drive，两个类的状态布局不同。严格 Drive 入口探针的第一个缺采读是帧时钟 `0xA66E4A` 的 `this+0x78`。相机分派的实际调用者、同帧目标及场景结果仍需配对采集，CAM-D05 保持开放。见 [分派与采集契约](docs/gf3044-drive-camera-dispatch.md)。

### 2026-12-12 · CAM-D05 Drive 纯函数核

`feat/gf3044-drive-camera-compute` 从 `6a6986e4` 建实验分支。转写 `0xA6A400` 的时钟、速度、朝向、位置与 FOV 数学段，宿主提供已解析的选择与场景状态。1,541 组合成输入经同版 Unicorn 与 WASM 对照，20,033 个原生输出字逐位一致。air7 695 帧均缺完整输入，其中 694 帧在普通 FOV 分支假设下的基础 FOV 字一致。实验未接入浏览器相机，CAM-D05 保持开放。见 [ABI 与复跑](docs/gf3044-drive-camera-compute.md)。

### 2026-12-12 · CAM-D05 Drive 实验 writer

`feat/gf3044-drive-camera-writer` 从 `a87731bc` 增加默认关闭的 `gf3044WasmDriveCamera=1`。比赛阶段消费 Web 车辆状态，写 Drive 相机位姿与 FOV，TS 并行推进以支持当帧完整回退。场景输入暂用宿主普通分支与中性效果。默认 F5 零 WASM；显式开旗、坏模块及无效输出回退见 [接线与证据](docs/gf3044-drive-camera-writer.md)。真实分派、落地收敛及 `A6A400` 整帧同版对照保持 UNVERIFIED。

### 2026-12-12 · CAM-D05 P3-A run10 实录诊断

`c737fa87` 上复用现有 WASM，从实录前态和目标候选输入得到 200/226 个整帧逐位相同，位置和 FOV 各 226/226。首差在滤后四元数，隔离 basis 2,034/2,034 字相同。浏览器 `village / cotton6R` F5 开旗仍复现落地横滚至 `−22.881°`。CAM-D05 保持开放。[ABI 字段与续采](docs/gf3044-drive-camera-compute.md#p3-a-run10-实录诊断) · [浏览器数据](docs/gf3044-drive-camera-writer.md#p3-a-run10-落地复查)

### 2026-12-12 · CAM-D05 目标四元数离线复核

`c976522b` 上用固定镜像取得目标 WXYZ，再用 x86 oracle 与现有 WASM 对实录回放。run10 逐帧及连续模式均为 226/226 整帧逐位一致。run11 的四元数为 214/214，速度首差出现在车辆复位时的 seq 5054。场景对象实况与 Web 落地仍待验，CAM-D05 保持开放。[离线证据与缺口](docs/gf3044-drive-camera-compute.md#run10-目标四元数离线复核)

### 2026-12-12 · air7 writer desert 正式 2 圈独立验收

`main@39f60ea9` 的独立生产 dist 由测试部重建，`desert / cotton6` 正式 2 圈第 2 场通过：圈 1 `136.861 s`、圈 2 `270.323 s`，5 次碰撞、0 次复位，显示成绩并自动回房。末坡空中 `1.1499 s`，writer `applied=147,163`、`appliedAirborne=4,266`、`rejected=0`；独立 dist 入口 `cb245b8c…` / `fc814d08…`。第 1 场 600 s 超时、0/2 圈、13 次复位，首复位 `s=2897.96`；复位前支撑与输入未采，单列失败样本、未归因。桥层仅 `village_I04` 上层与 `village_I01` 桥下各自局部 0 碰撞，不能合并为同一桥上下贯通；原生 `A6CC20/A6A400` 相机对齐仍 UNVERIFIED。测试部原 agy 配额耗尽，改用测试部 `gpt-6.1-terra` 完成，报告已注明换模。报告 `/Volumes/SNDK/private-tmp/qa-main39-air7/REPORT.md`。

| 日期 | 项目 | 证据 | Commit/分支 | 状态 |
|---|---|---|---|---|
| 2026-12-10 | PHYS-B01 横向力核 | 166 状态 / 3320 项 f32 bit-exact | `49437a35` | 完成 |
| 2026-12-10 | PHYS-B02 纵向力核 | 291/2037 + 732/7100 bit-exact | `2bb67b4c` / `86726ffd` | 完成 |
| 2026-12-10 | PHYS-B03 路面分支 | 226 组输入、6,328 项原生逐位比较 | `3c3410b8` | 函数对照通过 |
| 2026-12-10 | CORE-A04 P3563 实机 | kernel `0xB53F80` 签名匹配、Frida 可 attach | `feat/gf3044-p3-telemetry` | 完成 |
| 2026-12-10 | PHYS-B07 集气 | 157 组输入的集气增量与原生逐位相同，整车 A/B 的 20,010 项动力学比较相等 | `50183616` | 单步已验，满槽与入账帧待实机 |
| 2026-12-11 | PHYS-B06/B07 主线复测 | `dd5ebacd` 的 `cotton6 / cn-s7` 练习房 F5 三连漂，横向 WASM 小喷 3 次、默认及显式关闭各 0 次；角 11 两组仍撞外墙。[记录](docs/gf3044-drift-wasm-mini-window.md#7-2026-12-11-主线复测) | `integration/gf3044-drift-physics-pass` | 回归与证据，PHYS-B06 仍开放 |
| 2026-12-11 | PHYS-B06 默认 TS 手动松漂 | TS 在释放前捕获有效的手动漂移状态。为修复默认入口遗漏小喷，有意改变 `decbed26` 保留的关闭路径行为。默认、显式关闭和横向 WASM 的 F5 三连漂各小喷 3 次、零碰撞。[记录](docs/gf3044-drift-wasm-mini-window.md#8-默认-ts-路径的手动松漂修复) | `integration/gf3044-drift-physics-pass` | 默认路径修复，同版原生时序仍待验 |
| 2026-12-12 | PHYS-B06 离线计时器 | [0xA36180 对照](docs/gf3044-mini-timer.md) 同版 Unicorn 与 WASM 6,121/6,121 向量、24,484/24,484 字逐位一致，最大 ULP 0。另拒绝 22/22 个非法输入。无参 village/cotton1 F5 零 WASM 请求及实例化。 | `feat/gf3044-mini-timer-oracle` | 只验证三项计时和退出请求。宿主共用余量无法映射，未接产品，分派副作用和实车时序待验，PHYS-B06 保持开放。 |
| 2026-12-10 | COL-C02 碰撞 | 地址/语义已定位，WASM 实现中 | `feat/gf3044-wasm-collision-mechanics` | 进行中 |
| 2026-12-11 | COL-C02 静态墙 | 复用 `f7a560dd` 原生 oracle 与内核；普通 F5 中 WASM 回写水平速度，TS 保留网格查询与位置推离；独立开关、二进制缺包回退 | `feat/gf3044-static-wall-wasm`（基线 `39d73350`） | 可独立试玩，全组合待验 |
| 2026-12-10 | CAM-D02/D03/D04 相机静态核 | GF3044 vftable `0x1030C18`、update `0xA6CC20`；ABI v3；Unicorn 750 帧 pos/target/FOV/roll `0`、rotation `5.96e-8`、pitch `1.39e-6°`、yaw `4.99e-6°`；默认 off golden 逐位；菜单+F5 实测 `ts`/`wasm` 路径；844×390 横屏构图。实机相机 trace 与撞墙未到。 | `32553382` | CAM-D02..D04 完成；D05 部分；D06 未开始 |
| 2026-12-10 | 主线调用入口与整圈验收盘点 | §6 记录正常发车的调用路径、P3563 角 11 和各分支的验证范围 | `420fa1fa`、`96840860`、`50183616`、`5c0b8013`、`7c46b27d` | 双力核可分别试玩，统一内核与逐图验收继续 |
| 2026-12-10 | 城镇钟楼实机复现（COL-C07） | P3563 记录 76.066 s，三次回到同一检查点，见 §4.2 | `ffbea732` | 已采得复位样本，整圈待验 |
| 2026-12-10 | 三核联合发车（PHYS-B09） | 生产构建 `?gf3044Wasm=1`，默认皮蛋／棉花糖 C1 在城镇高速 F5 发车。持续加速至约 4.27 秒，再按 Shift＋右。到 4.43 秒，横向、纵向、集气分别执行 2,200、1,122、75 次。去掉参数，三项均为零。可用 `kartGame.gf3044WasmStats()` 读取计数。 | `1a9ab2ab` | 实验入口可玩。另一次冷启动至 1.88 秒，纵向 941 步仍在回退，已定位到与横向共用的两秒加载重试间隔。默认上线待验。 |
| 2026-12-10 | 三核冷启动 | 发车准备阶段并行加载，每个模块独立重试。开发部生产构建 F5 首个 16 ms 内横纵向各执行 8 次。到 1.682 秒，横向执行 841 次、纵向 834 次、集气 7 次。纵向首请求失败的浏览器用例约 2.05 秒后独立重试。 | `a2e96059` | 显式开关，默认关闭 |
| 2026-12-10 | RACE-E01 首切片：帧时钟/子步/输入回放 | WASM 500 ms/2 ms/尾步当帧消费；支撑/悬架也按实际尾步积分；12 项步长、尾步与回放断言；正常 F5、暂停/恢复/重开、默认关闭浏览器用例通过。CORE-A05 临时时钟 ABI、CORE-A08 回放切片；完整帧循环与比赛规则未完成 | `9f3c451c` / `ad0692cd` / `586e65b8`（`feat/gf3044-wasm-frame-clock`） | 可试玩，默认关闭 |
| 2026-12-10 | RACE-E01 帧时钟离线复核 | 同版 PE `7aa1c9d9…`：`0/1/2/16/17/499/500/501` ms 的步长序列、`0x102ACB8 = 0.001f`、500 ms 闭区间上界、1 ms 尾步当帧消费且超界不结转；暂停/重开仍为宿主契约；14 项时钟用例、F5 入口 2 项、`tsc` 与 `build` 通过 | `5ccf2d4a`（`feat/gf3044-wasm-frame-clock`） | 可试玩，默认关闭；RACE-E01/M6 未勾选 |
| 2026-12-10 | RACE-E01 帧时钟 + 手机边界合流 | 以 `79309a9c`（三核预热、手机 `a4e5570c`、桥面）为基线合入 `41f0849f`。竖屏挂起/回横屏双侧 `resetRacingClock(false, true)`，清 WASM `pending`、输入沿和默认旧路径 2 ms 余量；挂起期间物理/倒计时/帧计数冻结。15 项时钟与余量、正常 F5 入口 2 项、`844×390`/`667×375` ×（三核+帧时钟/默认/显式关闭）6 项、手机与输入 15 项、`tsc`、`build` 通过。 | `integration/gf3044-frame-clock-landscape`（父提交 `41f0849f`，基线 `79309a9c`） | 可独立验收，默认关闭；RACE-E01/M6 未勾选 |
| 2026-12-11 | RACE-E06 Web 起步喷输入判窗 | 运维在 `2afe4bae` / `39d73350` 的大城堡泡沫厨房、棉花糖 SR、844×390 横屏下，分别采得 GO 后 `93.7 / 119.0 / 120` ms 与 `88.6 / 109.3 / 102` ms（事件 / 回调 / 首个油门子步），均漏喷。键盘与触控统一使用可信油门上升沿的事件时间判定产品 GO ±100 ms，由首个可用子步消费，每局一次。`tests/start-boost-event-time.spec.ts` 覆盖延迟窗内、真实晚按、倒数长按/短按、松开重按、转屏、暂停与重开。 | `fix/gf3044-start-boost-event-time`，基线 `2afe4bae` | Web 宿主验证。原生起步判窗的同版实机对照待补。 |
| 2026-12-10 | CAM-D05 切片：相机 + 帧时钟 + 手机合流 | 以 `81094321` 为基线合入 `32553382`。`?gf3044Wasm=1` 上分别只开时钟、只开镜头、两者都开；`844×390`/`667×375` 各 3 项，共 6 项普通 F5 通过。竖屏倒计时/racing 的物理、帧统计与相机位姿冻结，回横屏不补时、无幽灵输入；关闭项分别保持 `ts`/旧帧路径。相机原函数 7 项、时钟回归 23 项、手机/输入 15 项、HUD 6 项、`tsc`、`build` 通过。 | `integration/gf3044-camera-landscape`（基线 `81094321`，相机提交 `32553382`） | 显式开关，默认关闭；CAM-D05 仍缺实机相机 trace，D06 默认上线未做 |
| 2026-12-10 | CAM-D05 试玩构图校准（非原生投影验收） | 玩家反馈“追车镜头看起来有点远”。以 GF3044 4:3 参考把原生 75/110 横 FOV 换算为 59.8404°/93.9329° 纵 FOV，原生 `out_fov` 以 `nativeFov` 保留；WASM position/orientation、ABI、默认 off 路径不变。真实 F5 `village`+`cotton6`：1024×768、844×390、667×375 同帧 A/B 车身屏高 21.03–21.09%→28.00–28.21%，地平线 19.94%，镜车距离 6.99 m；缺包回退 `ts-fallback`；构图 6/6、相机 7/7、回归 24/24、`tsc`/`build`/dist 冒烟通过。横向 FOV 语义仍为 `inferred`，P3-A 实机 trace 未到。 | `a1095467`（`feat/gf3044-camera-framing`） | 试玩校准可交付；CAM-D05 实机逐帧未勾选，D06 未做 |
| 2026-12-11 | TRK-C09 方向弹射接入在服后继 | `151802fd` 上的生产构建，Nemo 四参数 F5 三圈 237.940 s，6 次 WASM 赋值、900 次冷却；同 URL 只断机制包走 TS 三圈 238.390 s；beach 三圈 309.520 s、零执行、未取包 | `9e127bba` | 显式开关，独立组合与在服切换分别验收，上层板和同版实机待补 |
| 2026-12-10 | CORE-A05 首个三核共享状态纵切 | 单实例/单内存（1 memory、3 pages、0 imports）；canonical 588 B；归档向量 66017/66017 逐位一致；连续 400+200 步与独立三核一致；双槽 reset/交错隔离；共享 host 边界 164 B/步（独立三核对照 2128 B/步） | `feat/gf3044-core-shared-state@c226ee8b` | 实验完成，CORE-A05 未勾选（生产接线与完整指针翻译表未做） |
| 2026-12-10 | CORE-A05 影子接入正常练习房 | `?gf3044CoreShadow=1` 默认关；旧路径同子步快照后并行跑共享三核，不施力。直线/入漂/松漂/二次入漂/重开 48,630 项对照全 exact；真实键盘练习房 517/517 子步、0 mismatch；host 352 B/步、C 内部 824 B/步；P3563 代理实态 53/53（非 GF3044 oracle） | `feat/gf3044-core-shadow-practice@71f93328` | 实验完成，CORE-A05 未勾选（完整帧链/指针翻译/默认接管未做） |
| 2026-12-10 | CORE-A05 影子集成漂移窗口（第二段） | 合入 `decbed26`；窗口/latch/`drift_event` 每步同步（48 写/192 B、27+16 读/172 B、共 364 B）。九组严格 103,724 项：103,540 exact、184 signedZero（`airborne` 的 `roll_torque`/`corner_draw` 各 92）、0 numericMismatch；九个场景的车辆 `state` 逐步 0 mismatch。真实练习房 509/509 子步、窗口消费 `windowGrant=2`/`consumed=1`/小喷 1 次。 | `integration/gf3044-core-shadow-drift-window@4b6eff9f`（基线 `7253fab7` + `decbed26`，merge `18b5fa63`） | 实验完成，CORE-A05 未勾选（同版 GF3044 trace、完整帧链/指针翻译/默认接管未做） |
| 2026-12-10 | PHYS-B06 漂移窗口（可选路径） | A39040 接入真实 `+0xadc/+0xad0`；`tests/gf3044-drift-window.spec.ts` 的仅漂移、提前/超时补油、松漂中 N₂O、连漂（3 次）五场景 WASM/TS 离散结果一致。P3563 角 11 `+0xb1c` 活跃期作 trace 旁证。静态写入/消费链见 [文档](docs/gf3044-drift-wasm-mini-window.md)。 | `feat/gf3044-drift-release` | 可选 WASM 路径已接线，离线 WASM/TS 回退五组离散结果一致；默认关闭。同版实车漂移窗口、`+0xe00`、刹车消费与自动滑移小喷待验，尚未做真实练习房 F5 连续漂移验证 |
| 2026-12-11 | TRK-C11 玩家高速轨离线切片 | 玩家待吸附、距离/高度、导向/退出及夹速 35 组，TS、实验 WASM 各逐位一致；AI 倍率另验 6 组。定位 `in:next`、课程游标及两项速度单位。[证据](docs/gf3044-player-rail.md) | `feat/gf3044-player-rail`，基线 `17e7bc5c` | 入口事件与游标未绑定，普通 F5 玩家接管待证 |
| 2026-12-11 | TRK-C11 作者路线与离线游标 | 四图复建 ToRoad 课程、候选进出门与 offset 0/1 采样。侏罗纪 8 条 KAP 共 16 对有限门交点；Nemo 传送、村庄双材质 ID 与接缝保留待证。[证据](docs/gf3044-player-rail-route.md) | `feat/gf3044-player-rail-route`，基线 `c981f1af` | 已把玩家原生断点与字段发 P3-A，实车调用与写回待验 |
| 2026-12-11 | CORE-A05/A06/A07/A08 共享核心第二段 | 单实例四阶段直接读写 588 B 同址车辆槽，66,017 项归档对照逐位一致。城镇高速的四个三角形回读 64 项逐位一致。F5 实测小喷事件，碰撞与落地通过合成用例。两次 721 × 2 ms 回放的状态哈希一致。[布局与复跑](docs/gf3044-core-shared-slice2.md) | `integration/gf3044-core-shared-slice2` | 默认关闭。完整指针图、场景选面、比赛事件和整局回放待验。 |
| 2026-12-11 | main 收口：透明 helper、默认 TS 松漂小喷、共享核心第二段 | 合入 `9b8dc284`（`transparency` 材质按贴图 alpha 裁剪，全量 364/365，唯一失败为并行导航竞态，干净树 5/5）、`33b81be8`（清 `inputActive` 前保留手动漂移状态，独立 F5 三变体 mini 1/2/3、零碰撞零错误；610 ms 边界仅 WASM 老路径）、`efb4b278`（默认关闭共享核心影子纵切，1600 步对位 exact、66,017/66,017、回放确定性）。合并后 `tsc`、生产构建、定向 29/29、GF3044/漂移/物理/材质 226/226 与合并产物漂移 F5 三变体通过；`03dc0281` 重新生成独立力核/仪表 WASM 产物。 | merge `6ecf074f`；最终 main `03dc0281` | A05–A08 未勾选；完整内核接管、真实碰撞/落地、赛道选面、同版实机 trace 与 M6/M7 仍未验 |
| 2026-12-11 | 相机所有权审计 | 用帧级回放拆出 `countdown-grid-ts → chase-wasm → reset-hold → finish-ts`；撞墙 collisionCount `0→1` 时 writer 不变，缺包全程 `chase-ts-fallback`；新增 `cameraOwner`/`cameraTrace()`，相机公式与默认 off 未改。 | `feat/gf3044-camera-ownership` | 倒计时开场/完赛仍缺同版 trace；CAM-D05/D06 不勾选 |
| 2026-12-11 | PHYS-B05 支撑面切换与起飞 | Web 2 ms 记录显示，侏罗纪 R03 中心探点丢失后从轮组支撑切回上层三角面，旧 TS 将 0.350 m 的高度差换算成约 175 m/s 的起飞速度。仅在相邻中心命中且高度变化符合支撑坡度时使用差分，其余情况以支撑坡面和水平速度估计爬升。普通 F5 同司机、TS 纵向的故障区域峰值垂直速度绝对值从 174.66 降至 9.73 m/s。70 项定向回归、`tsc`、生产构建通过。 | `fix/gf3044-crest-contact-velocity`（基线 `39d73350`） | TS 修复待独立验收。GF3044 原生悬挂、接地和起飞尚未还原，PHYS-B05 保持未勾选。 |
| 2026-12-11 | COL-C06 侏罗纪决斗场桥坡 | 同司机 F5 全开和 TS 纵向对照均在 s3189 驶出 38.5 m 的下层面。恢复 s1870–1921 的原版 `<road/>` 桥坡和连接片，以及前往 s3195 的四片上层道路接缝。坡面重复 UV 保留经过周期接缝的合格 MASK 裁剪，参见 COL-015 至 COL-017。 | `fix/gf3044-jurassic-r03-support`（基线 `9a1f3002`） | 静态几何修复，待独立验收。 |
| 2026-12-11 | 练习房 WASM 调试入口 | [图形化调试菜单](docs/gf3044-debug-menu.md)管理十二个现有 URL 开关，回显运行时优先级，支持本地保存、刷新、复制与清除配置。 | `feat/gf3044-debug-menu` | 无参数默认路径继续执行 TS。 |
| 2026-12-12 | 角 11 漂移诊断 | 横向 `A39040` 6,328/6,328 bit-exact，高侧滑 1,288/1,288。纵向 `A387C0` 漂移段 225 次回退、0 次成功，面采样无显式 surface mode。[六次 A/B](docs/playtests/town-highway/corner11-drift-diagnosis.md) · [采集规格](docs/playtests/town-highway/native-drift-trace-request.md) | `docs/corner11-drift-diagnosis`，采样 `6a6986e4` | 缺 GF3044 同版逐子步 trace，待配对 surface mode 与原生漂移相。PHYS-B06/B07/B09、TRK-C09 保持未勾选。 |
| 2026-12-12 | 角 11 纵向回退归因 | 普通房间 F5 注入固定初态后，持漂至首碰前 225 次适配器拒绝都命中 `driftInputActive`。同版函数 oracle 生产核 2,037/2,037，实验全量核 7,100/7,100。[相位读点与待采字段](docs/gf3044-drift-wasm-longitudinal.md#十角-11-相位取证与回退计数) | `fix/gf3044-drivetrain-fallback-diagnostics` | 新增回退计数。实际相位进入、退出和系数组装待同版实车配对。 |
| 2026-12-12 | 角 11 原生纵向相位取证 | [原生写入链与回放](docs/gf3044-a387c0-native-phase.md)区分计时事件、雷电、加速效果、上一子步自动侧滑与 ReKart 动画槽。49 个状态 343/343 f32 字逐位相同，35 项写入观测。普通练习房生产预览首碰 s3563.755–3563.760，持漂窗仍有 225 次适配器拒绝。 | `docs/gf3044-a387c0-native-phase`（基线 `535da124`） | 交付取证。仍缺调用时组件值、原生接触/路面和宿主分项配对。 |
| 2026-12-12 | A387C0 原生相位写入链 | [建车与子步写入](docs/gf3044-a387c0-native-phase.md)定位 `+0xE00` 的 grip 赛制建车门和 `+0x938` 的赛制写入及倍率拷贝。Unicorn 244/244 状态与输出字、纵向 357/357 ABI 字逐位一致。 | `docs/gf3044-a387c0-phase-writers`（基线 `d4777f85`） | 文档取证。仍缺实际规则对象、逐子步接触/力分项、事件与动画槽更新配对。 |
| 2026-12-12 | PHYS-B05 四轮支撑计算 | [`A37420` 命中后计算与 `A38550` 支撑力](docs/gf3044-native-support-compute.md)已接入 `gf3044WasmSupport=1` 观察路径。GF3044 Unicorn 516 个向量、9,804/9,804 字逐位一致。 | `feat/gf3044-support-compute`（基线 `ea30fd5d`） | TS 持有写入。原生场景查询、实车接地和配置配对仍待验，PHYS-B05 保持开放。 |
| 2026-12-12 | COL-C01 场景射线 | [`0x969720` 候选过滤与选择](docs/gf3044-scene-ray-compute.md)接入 `gf3044WasmSceneRay=1` 观察路径。GF3044 Unicorn 543 个向量、8,145/8,145 字逐位一致。生产 F5 默认零 WASM，四组固定 400 子步的 TS 选面与车辆状态一致。 | `feat/gf3044-scene-ray-compute`（基线 `a7ac6d7e`） | TS 负责选面。原生容器收集、属性与多层场景配对仍待验。 |

## 8. 风险与对策

- **VM 保护区**：`0xA35D60`、`0xA2FCC0` 等会跳进 `0x1400000+` 虚拟化区；纯静态不可读。
  对策：保留残留正文 + 逐帧 trace + Frida 动态取证；不能确认的公式不写死。
- **壳化 `.rdata`**：部分类指针区仍不可读；ChaseCameraman 的 vftable
  `0x1030C18` 已可静态读取，旧“全部不可读”结论不能套到所有类。运行时实例
  仍需注册断点 + dump。
- **D3D/场景耦合**：pick 与渲染对象链耦合。对策：把场景三角形作为纯数据输入，
  pick 在 WASM 内执行；D3D 只做展示。
- **浮点差异**：x87 双精度/CRT `exp` 与 f32 差异。对策：oracle 逐位对照，必要时用
  double 中间量。
- **范围过大**：禁止 big-bang 重写。对策：按里程碑逐子系统替换，始终保留 TS 回退。
- **数据缺失**：导出链丢 `road/surface/objectType/stroke` 会导致拱桥/钟楼类问题。
  对策：`TRK-C13` 先补齐导出，再加碰撞代理，禁止手工伪造。

## 9. 下一步（按顺序）

1. 开发组整合双力核、路面 1/2 和集气，以正常 F5 发车证实各模块实际调用。默认启用取决于真实路面、同输入轨迹和回退验收。
2. 帧循环组用带时间戳的输入验证 GF3044 子步、余量、暂停重开，再把已验证模块接入共享状态。P3-A 保有 Windows 操作时段，优先交付有版本信息的路面、相机与装置样本。
3. 测试部独立定位手指与钟楼的首次失地或异常复位。碰撞组据坐标追查原始路面、选面及悬架，复验桥面抬升、桥下通行和整圈完赛。
4. 相机组并行转写已定位的 GF3044 更新段，并用实机同帧数据验收。碰撞与赛道机制组验证跳板、加速带与 rail 的触发和退出。
5. 接入圈门、冲线和纪录事件，完成统一内核整场回放。以逐图单圈、多车型、性能及回退结果决定整包放行。

## 10. 维护规则

- 任何 Agent 完成一项，必须：勾选对应复选框；在进度日志加一行；写明证据与 commit。
- 未通过 oracle 或实机 A/B 的项，不得勾选。
- 分支合并 main 前，必须更新本文件并跑对应定向回归。
- 新增 WASM 子系统统一使用 `?gf3044WasmXxx=1`，默认关闭；验收后再改默认值。
