# GF3044 计时赛内核移植台账

2026-12-12，审计基线 `e0996e02af4f61408e80fa11f598bfcd7bfade6b`。本表记录此提交的调用关系与已有证据。阶段号表示交付顺序，长期勾选仍以 [M0–M7](../WASM-CORE-PORT.md) 为准。timer 已通过独立离线 QA。其他历史数字取自链接中的报告，本次文档审计没有复跑。整车、PHY、默认接管均为 **UNVERIFIED**。

## Phase 0 入口与所有权

[练习房选图、选车、F5](../src/ui/menu.ts#L873) → [创建车辆与准备模块](../src/game/game.ts#L803) → [比赛帧与输入边沿](../src/game/game.ts#L429) → [车辆](../src/game/vehicle.ts) → 比赛更新、相机与 HUD。默认 Web 帧先限到 100 ms，按宿主事件切分。显式时钟路径才调用 push/take 和 stepSubstep。单点 groundHeight、扫掠 sweepGround 与赛道倍率 surfaceAt 不能互换，倍率无法标识原生撞面。

[旧旗解析](../src/game/gf3044-wasm-flags.ts)中的 `gf3044Wasm` 对双力与集气有优先级。[入口](../src/game/game.ts#L75)中的 scene-ray 和 support 检查两个总旗，attitude 观察、共享 shadow 有独立条件。全局关停覆盖仍待逐项测试。新切片只接受 `gf3044WasmVehicleStep=1`，`gf3044Wasm=0` 或 `gf3044WasmPhysics=0` 任一个均否决，不能连带开启其它 writer。无参数必须保持 **0 请求、0 实例化、0 执行**。

表中“已实现”限于已有可选写回的列明字段。“仅计算”包括 compute-only 和离线 oracle，均无该项产品写权。“未实现”指该边界尚无可用 WASM 接管，可能已有 TS。地址为 GF3044 十六进制 VA。`asm`、`ghidra`、`trace` 只证明链接所覆盖的局部，`inferred` 只用于规划。每一行都须过通用门，最后一列另列局部门与下一项取证。

| 模块与证据 | 原生范围 | 类别和当前路径 | 前置依赖 | 未通过的门与最小下一步 |
|---|---|---|---|---|
| [时钟与输入](gf3044-wasm-frame-clock.md) · [入口测试](../tests/gf3044-frame-clock-entry.spec.ts) | A34B40，102ACB8，asm | 已实现 · opt-in writer，Web f64 步长 | 整数毫秒、事件队列 | UNVERIFIED · 单验原生 f32 秒、1 ms 尾步，再比对宿主边沿与暂停 |
| [共享核心](gf3044-core-shared-slice2.md) · [布局](../wasm-src/gf3044_core_shared_abi.h) | A387C0 → A39040 → A35D60 等，asm | 仅计算 · compute-only，六槽 shadow | 指针翻译、宿主速度与门控 | UNVERIFIED · 复核阶段交接，区分宿主注入与同址串接，补事件消费 |
| [整步前置与分派](gf3044-native-attitude-oracle.md) | A37240、A37420、A3C050，asm | 未实现 · 组合入口 | 暂存力、基向量、模式 | UNVERIFIED · 采集 +5FC/+608 与投影前后，隔离模式 2/3 |
| [场景射线](gf3044-scene-ray-compute.md) · [F5](../tests/gf3044-scene-ray.spec.ts) | 969720、968AA0、996930，asm | 仅计算 · compute-only | 原生候选、射线、排序与过滤 | UNVERIFIED · 比对同版候选顺序、桥层、并列面及 sweep |
| [四轮探测与载荷](gf3044-native-support-compute.md) · [F5](../tests/gf3044-support-compute.spec.ts) | A376C8..A37A1E、A38550..A387B7，asm | 仅计算 · compute-only | 四轮命中、前压缩、模式、力矩 | UNVERIFIED · 配对真实轮序、接触掩码、落地沿和输入力 |
| [纵向力与驱动](gf3044-drift-wasm-longitudinal.md) · [相位](gf3044-a387c0-native-phase.md) | A387C0、A7B3C0，asm | 已实现 · opt-in writer，受适配门限制 | 接地、档位、相位与增益 | UNVERIFIED · 复核角 11 的 225 次回退与有滑移的调用 |
| [横向力](gf3044-drift-wasm-ab.md) · [字段](gf3044-drift-wasm-state-map.md) | A39040，asm | 已实现 · opt-in writer，局部力核 | 纵向出口、车体系投影 | UNVERIFIED · 同步真实输入与纵横向交接字 |
| [路面模式](../WASM-CORE-PORT.md) · [入口](../tests/gf3044-wasm-core.spec.ts) | A39040 内 surface 1/2，asm | 已实现 · opt-in writer，力核分支 | 原生 surface、命中面 | UNVERIFIED · 真实 surface 1/2 轨迹和选面来源 |
| [失地与阻力](gf3044-air-force-chain.md) | A3B990、A3BA12、A3BBA0，asm | 仅计算 · 离线 Unicorn 68/68，1496/1496 字一致 | 无接触分支、角速度、外供地面快照与解码值 | UNVERIFIED · 配对失地与接地汇合后的净力 |
| [姿态观察](gf3044-native-attitude-oracle.md) | A3BF10、A3E2B0，asm | 仅计算 · compute-only，独立快照 | +B2C、+944、三轴角速、碰撞后速度 | UNVERIFIED · 采集同版 A3BF10 前后与积分入口 |
| [air7 姿态写回](gf3044-air7-attitude-writer.md) | A3BF10 → A3E2B0，trace | 已实现 · opt-in writer，位置、姿态、线速、角速 | 宿主选面、墙、落地恢复 | UNVERIFIED · 查实录第 4240 步首差与碰撞间隔 |
| [静态墙](../experiments/gf3044-collision/README.md) · [入口](../tests/gf3044-wasm-collision.spec.ts) | A3C250，asm | 已实现 · opt-in writer，速度响应 | 真实墙接触、相对速度 | UNVERIFIED · 贴墙与桥下逐触点轨迹，隔离相邻墙 |
| [动态碰撞](gf3044-wasm-expansion-candidates.md) · [宿主](../src/game/vehicle.ts) | A3CF80，inferred 映射 | 未实现 · unsupported | TrackWallContact 缺参、+CC/+D0 缺独立状态 | UNVERIFIED · 分列双方接触量和角速来源，先提最小状态拆分 |
| [推离、切向阻尼、复位](gf3044-native-attitude-oracle.md) · [复位事件](../tests/gf3044-hud-wrongway-reset.spec.ts) | A3DE90、A3E030 为邻接边界，具体归属待定位 | 未实现 · TS | 碰撞后补探、路线与安全点 | UNVERIFIED · 分离响应和恢复写入，复跑角 11、拱桥与复位 |
| [漂移窗口](gf3044-drift-wasm-mini-window.md) · [测试](../tests/gf3044-drift-window.spec.ts) | A39040 内 +ADC/+AD0，asm | 已实现 · opt-in writer，窗口子集 | 漂移门控、前态 | UNVERIFIED · 配对授予、清除和补油消费 |
| [漂移状态机与 linger](gf3044-drift-wasm-state-map.md) | A39040 周边，完整范围待定位 | 未实现 · TS | 转向、接地、滑移相位 | UNVERIFIED · 连漂、反打、离地、衰减逐沿 trace |
| [小喷计时](gf3044-mini-timer.md) | A36180..A362D2、A2E860，asm | 仅计算 · 离线 oracle | +AD0、+AC4、+1A8、+E44 | UNVERIFIED · 提案拆出小喷余量与相位，隔离 boostRemainingValue 的其它来源 |
| [集气](gf3044-drift-wasm-gauge.md) · [入口](../tests/gf3044-wasm-gauge.spec.ts) | A35D60，asm 残段 | 已实现 · opt-in writer，局部累积 | 宿主速度、漂移和碰撞门控 | UNVERIFIED · 取证受保护入口及跨槽、满槽边沿 |
| [N₂O 与其它 boost](gf3044-mini-timer.md) · [宿主](../src/game/vehicle.ts) | A2EE40 分派，完整范围待定位 | 未实现 · TS | 集气、相位、独立余量 | UNVERIFIED · 区分起步、小喷、道具增益请求和实际相位 |
| [方向跳板](gf3044-direction-jump.md) | A3B0E0，asm | 已实现 · opt-in writer，赋速及冷却 | DJ 触发和参数 | UNVERIFIED · 玩家触发、冷却与落地完整 trace |
| [AI stroke](../wasm-src/gf3044_track_mechanics.c) · [玩家边界](gf3044-player-rail.md) | 952040，asm | 仅计算 · 对玩家仅有参考价值 | AI J/B/D 数据 | UNVERIFIED · 分离玩家加速带与 AI 倍率证据 |
| [玩家 rail](gf3044-player-rail.md) · [路线](gf3044-player-rail-route.md) | A30810、A362E0、A3E680、A37B22..A37C4F，asm | 仅计算 · 离线子段 | 原生游标、入口与路线 | UNVERIFIED · 采集进出沿与游标，验证跨段连续性 |
| [加速带与移动机关](../src/game/vehicle.ts#L1891) · [范围](product/gf3044-port-scope.md) | 玩家入口待定位 | 未实现 · 完整玩家链 | 对象类型、变换、时间和碰撞 | UNVERIFIED · 三图以上交叉复核触发、移动与退出 |
| [Chase](gf3044-drift-wasm-camera.md) · [分派](gf3044-camera-ownership.md) | A6CC20，asm | 已实现 · opt-in writer | 目标姿态、前态、帧级分派 | UNVERIFIED · 真实 Chase 首帧与遮挡，双开时核查优先级 |
| [Drive](gf3044-drive-camera-writer.md) · [入口](../tests/gf3044-drive-camera.spec.ts) | A6A400，trace | 已实现 · opt-in writer | 帧级分派、目标与相机前态 | UNVERIFIED · 同版多车切换、重置、视野与完整圈 |
| [完赛与回放相机](gf3044-camera-ownership.md) | 待定位 | 未实现 · TS | 冲线、滑行与相机交权 | UNVERIFIED · 追踪分派、切镜与回房清理 |
| [圈门、进度、逆行](../tests/gf3044-hud-wrongway-reset.spec.ts) · [范围](product/gf3044-port-scope.md) | 待定位 | 未实现 · TS | ToRoad 门、方向、车辆路径 | UNVERIFIED · 同版跨门、漏门、逆行与恢复时刻 |
| [冲线、滑行、成绩与回房](../tests/race-feedback.spec.ts) · [纪录](../src/game/practice-records.ts) | 待定位 | 未实现 · TS | 合法圈数、计时与事件顺序 | UNVERIFIED · 整场计时、单次写纪录、旧存档兼容与回房 |

历史对照可从[进度日志](../WASM-CORE-PORT.md#L260)复查。横向 3,320/3,320，surface 226 组 6,328 项，纵向 291 状态 2,037/2,037，集气 157 组。场景 543 组 8,145/8,145，支撑 516 组 9,804/9,804，姿态 1,210 组 21,780 字含原样保留字。共享 shadow 有 66,017 项比较与两次 721 步哈希。这些计数不可相加作为整步 oracle，缺少的 max ULP、实车出口和跨阶段证据仍为 UNVERIFIED。

## Phase 1 分片提案

1. **1a 时间边界重放**，预计 `feat/gf3044-vehicle-step-shadow`。每比赛帧只旁路观察一次，独立实例输入同一对时间戳，重放 [A34B40](gf3044-driving-boundary.md) 的 u32 毫秒差、上限 500、最多 250 步、1 ms 尾步和 f32 秒。逐字比对 TS 参考与同版 Unicorn。单列真实 TS 调用的步长、键位与状态快照。宿主分数毫秒、事件拆步和 100 ms 限幅不能冒充原生输入，无法建立同一边界时报告 unsupported。先跑 400，再跑 2,000 个固定 2 ms 步。此片不获取车辆写权。
2. **1b 输入与接触重放**。先冻结子步前态、输入、A37240 前置量和真实候选。依序重放四次场景查询、A37420 及 A38550。分别记录 TS 注入、原生采集、上阶段输出来源。未命中保留有效掩码，缺测与 miss 分开。任一原生必填量缺失则拒绝整帧，先交映射和最小状态拆分提案。
3. **1c 力与姿态分段输出**。以接触 AL 或 +DB0 决定 A38550 → A387C0 → A39040 或失地 A3B990，汇合 A3BBA0 → A3BF10。墙、动态碰撞、补探可改变速度，A3E2B0 必须读取真实的间隔后状态。未证实的分派（含 A3C050 模式 2/3）拒绝。相机按帧更新。逐段比较入口、出口及生产者到消费者之间的原始字，最后才允许连续串接。TS 仍为权威。

### 首个 ABI 与原子性

1a 建议独立小端 ABI v1，查询版本、槽长、偏移和容量，单次 replay 完成帧级事务。输入为 previousMs、nowMs 两个 u32。输出为钳制毫秒、步数和有序 `(u32 dtMs, f32 dtSeconds)`。宿主先校验字段存在、范围、精度和布局，再校验所有输出、总和、尾步与位模式。TS 实际步日志单独存放，禁止二次消费输入或二次推进车辆。

1b/1c 再提版本化 begin/step/end。帧头含版本、字节数、帧序、步数、有效位、状态。逐步块含序号、时间、输入、前态、接触有效位、分阶段来源与输出。偏移、步幅和上限须由真实字段表确定。保留共享 v1 六个 588 B 槽、`0x20f10` 调用记录、`0x21000` 事件及至 `0x30000` 的场景区域，独立内存不得写穿旧布局。

缺包、坏包、错误版本/导出/尺寸、越界、trap、NaN/Infinity、缺参或首差均丢弃整帧暂存，只发布失败原因和首差位置。禁止补零、推造命中、沿用旧结果或部分写回。观察期只执行一次原 TS 帧。writer 期先保存帧前状态与输入，成功才一次提交，失败从帧前执行一次完整 TS，事件、计时和纪录不得重复。

### Phase 1a 宿主旁路诊断

`trace`（浏览器）与源码核对。普通 F5 进入比赛后，`Game.frame` 用相邻 rAF 时间差算秒，先限到 100 ms。`input.advanceFrame` 可按输入变化和锁存时刻分段，每段调用一次 `KartVehicle.step`。车辆保留不足 2 ms 的余量。`asm`（A34B40）使用整数毫秒，限到 500 ms，并在奇数间隔执行 1 ms 尾步。两个入口只能在部分帧逐步对齐。

仅显式 `?gf3044WasmVehicleStep=1` 在重置比赛时加载独立模块。`gf3044Wasm=0` 或 `gf3044WasmPhysics=0` 均优先关闭。保留原面板，通过 `kartGame.gf3044VehicleStepStats()` 读取本局统计，关闭时返回 `null`。

| 原 TS 帧观测 | 宿主处理 |
|---|---|
| 原始 previousMs、nowMs 是正向递增的正 u32，间隔为偶数且 ≤100 ms，单段起点和时长与原始区间一致，前后余量均为零 | TS 推进后将原始两端原样写入 ABI v1，模块就绪时只调用一次 `replay` |
| 独立帧钟、分数时间戳、无效区间、限幅、拆段、区间不符、余量或奇数尾步 | 计入 `unsupported` 和 `reasons`，跳过重放，不取整、不拼段、不补步 |
| 加载或 ABI 检查失败、trap、帧头或任一步的毫秒和 f32 秒字不符 | 保留 TS 整帧，记录状态或拒绝原因。输出首差的帧号从 1 开始，步号从 0 开始，帧头步号为 `null` |

`accepted` 和 `steps` 只统计完整通过校验的时间重放。适配器没有车辆写权，不消费输入或事件。逐步状态对照由测试在实际 TS 子步返回后采集，比较无参数与开启旁路两次运行。

**2026-12-12 开发自验**。运行 `npx playwright test tests/gf3044-vehicle-step.spec.ts tests/gf3044-frame-clock-entry.spec.ts --workers=1 --reporter=line`，11 项通过。证据位于外层 `work/playtests/gf3044-vehicle-step-1a-20261212/`。首次启动缺少对应版本的 Chromium shell，按现有帧钟测试约定改用系统 Chrome。

- 真实 rAF 练习房 F5 加 W 发车。无参数、`=0`、`=true` 和两种总关停均为零 WASM 请求、实例化和执行。开启时观察到分数帧跳过，车辆正常加速。
- 受控场保留 F5、倒计时和实际帧循环，关闭绘制并手动传入时间戳。16 ms × 50/250 帧分别通过 400/2,000 步重放。各追加 6 帧覆盖输入拆段、102 ms 限幅、奇数尾步、跨帧余量和分数时间。两组各 490/2,090 个 TS 子步的输入、步长、状态和物理快照一致，无首差。
- 坏包、错误版本、越界偏移、trap、步数 251、末步 NaN 和 Infinity 各与无参对齐 24 个 TS 子步。故意注入的步数首差在第 1 帧，预期 8。两种非法秒字首差在第 1 帧步号 7，均拒绝整帧。

测试部独立通过的 `e9b1682c` 仅覆盖离线切片，报告在 `/Volumes/SNDK/private-tmp/qa-vehicle-step-e9b1682c/REPORT.md`。宿主独立 QA、全量 Playwright、完整比赛与同版实车逐步对照仍待验证。PHY 保持未完成。

## 后续阶段与退出门

| 阶段 | 依赖与交付顺序 | 退出条件（均 UNVERIFIED） |
|---|---|---|
| 2 | 1c 后逐片选面、支撑、姿态 opt-in writer，复用 air7 的已证范围 | 每片单独验所有权、同帧拒绝与回滚，TS 同输入快照对照 |
| 3 | 先动态接触与角速映射，再碰撞、推离、切向阻尼、补探与自动复位 | 角 11、拱桥、钟楼与城镇手指逐触点复现，缺状态停止接线 |
| 4 | 漂移与 linger → 小喷状态拆分 → 集气/N₂O → 玩家 rail 与移动机关 | 同版各沿状态、触发归属、至少三图机制实跑 |
| 5 | 帧级相机分派与 writer → 圈门、逆行、冲线、滑行、成绩、回房 | 多车整场同输入 trace，旧存档与事件一致 |
| 6 | 统一 core、全量回归、回滚演练与独立验收 | 默认切换须另报批准，未批准保持无参数零 WASM |

每片先发 proposal，独立分支、单个实现提交、普通 push。记录 commit/tree、基线、命令、证据路径、首差及未验项。测试部干净检出精确 SHA 独立 QA，失败按复现修复后提交新 SHA 重验，仅主 Agent 合 main。不得跨片合包放行。

### 通用验收与整个内核完成定义

- [ ] 同版 GF3044 镜像 SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`。逐片记录 Unicorn 向量数、逐位 exact/总数、max ULP、保留字及首差。P3563 仅作行为代理。场景与对象另需 GF3044 实车同车、图、起点、输入的逐帧 trace。
- [ ] 400 → 2,000 步逐步对照原始状态和物理快照，覆盖尾步、失地、着陆、墙、漂移、增益、暂停及重开。分别报告宿主与原生差异、拒绝数、首差帧/步/字段/期望及实际字。
- [ ] 普通菜单 F5 验无参数、单旗真实执行、两个总关停、缺包/坏包/坏 ABI/非法输入/NaN、整帧 TS 回退、重新进房。无意外请求错误、console error 或 pageerror。执行 tsc、build、定向及全量 Playwright、diff --check。
- [ ] [计时赛范围](product/gf3044-port-scope.md)与[清单](track-export/manifest.json)动态核对。基线 186 可跑图逐图单圈、38 仅资产图不伪造路线。保留 village、forest、desert、ice 旧 ID 与碰撞。多车整场、桌面浏览器、触控横屏 844×390 和 667×375、竖屏暂停恢复、性能与回房纪录均有证据。
- [ ] 单一 core 从输入到成绩完整闭环，默认路径可切换，统一 kill switch 能关闭所有路径，TS fallback 与回滚演练通过。主 Agent 审核默认变更并取得独立 QA 后才可标 default-on。任一未验门保留 UNVERIFIED，不能宣称 PHY 或整个内核完成。
