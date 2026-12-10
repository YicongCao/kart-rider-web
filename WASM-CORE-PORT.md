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

图例：`[x]` 已完成并验证；`[ ]` 未完成；行尾 `进行中` 表示已有 Agent/分支。

### A. 基础设施

- [x] **CORE-A01** 原生 dump、SHA-256、Ghidra/Capstone/Unicorn 工具链
- [x] **CORE-A02** 函数级 oracle 管线（ECX/栈参数、f32 对照）
- [x] **CORE-A03** Windows 客户端矩阵与 agent 启动手册（`docs/windows-native-clients.md`）
- [x] **CORE-A04** P3563 非提权客户端可 attach，内核签名 `0xB53F80` 匹配
- [ ] **CORE-A05** 统一 core ABI、内存布局、指针翻译表
- [ ] **CORE-A06** 场景数据上传格式（三角形/法线/表面/对象类型/stroke）
- [ ] **CORE-A07** 事件总线（碰撞/跳板/加速/落地/圈门/完赛）
- [ ] **CORE-A08** 同输入回放与确定性 harness

### B. 车辆物理

- [x] **PHYS-B01** 横向力 `0xA39040` C/WASM，native oracle 3320/3320 bit-exact
- [x] **PHYS-B02** 纵向 `0xA387C0` C/WASM，291 状态 2037/2037 + 全量 732 状态 7100/7100
- [x] **PHYS-B03** surface 1/2 分支 C/WASM bit-exact（分支 `3c3410b8`，待合 main）
- [ ] **PHYS-B04** `flag6B9`、`+0x614`、`+0x80c/+0x818`、`+0x640`、`rec_*` 状态映射
- [ ] **PHYS-B05** 四轮支撑/悬架/接地与坡面投影完整化
- [ ] **PHYS-B06** 漂移触发/linger/miniboost 状态机完整化
- [ ] **PHYS-B07** 集气 `0xA35D60` C/WASM + oracle + 满槽时序（进行中）
- [ ] **PHYS-B08** N2O/boost/inst-accel 状态机
- [ ] **PHYS-B09** 物理内核默认上线 gate（A/B 达标 + kill switch）

### C. 碰撞与赛道机制

- [ ] **COL-C01** 场景 pick `0x968AA0` / 三角形相交 `0x996930` WASM 化
- [ ] **COL-C02** 碰撞响应 `0xA3C250/0xA3CF80` WASM 化（进行中）
- [ ] **COL-C03** 深墙推出、切向阻尼、低速贴墙自动转向 `+0xd4`
- [ ] **COL-C04** wallCollGauge / 撞墙速度损失 / 撞墙计数
- [ ] **COL-C05** 卡死检测与自动复位，禁止无限坠落
- [ ] **COL-C06** 拱桥/高架/多层地面：抬升、桥面碰撞、桥下通行
- [ ] **COL-C07** 城镇钟楼等可穿越建筑/装饰物
- [ ] **COL-C08** 城镇手指等窄路/装饰物碰撞与完赛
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
- [ ] **CAM-D05** 直线/漂移/松漂/下坡/撞墙逐帧对照（四组静态原生对照已过；实机相机 trace 与撞墙未到）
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
- [x] **VIEW-F02** 早期/后期 HUD 切换（已合 main）
- [x] **VIEW-F03** 跨圈持久胎痕（TS，已合 main）
- [x] **VIEW-F04** 仪表/车灯/喷火/音效入口
- [ ] **VIEW-F05** 核心事件驱动的碰撞/跳板/加速特效
- [ ] **VIEW-F06** WebGL 只读消费核心状态，禁止在渲染层补物理
- [ ] **VIEW-F07** 桌面/移动端性能与回退

### G. 验收

- [ ] **VAL-G01** 函数级 oracle 覆盖率与报告
- [ ] **VAL-G02** 轨迹级 A/B（同输入、同起点、同车、同图）
- [ ] **VAL-G03** 全赛道单圈完赛矩阵（至少每图一款车，逐步扩到多车）
- [ ] **VAL-G04** 无限坠落/穿模/漏门专项回归
- [ ] **VAL-G05** 默认 on + kill switch + 独立验收
- [ ] **VAL-G06** 独立测试部按精确 SHA 验收

## 4. 特殊赛道专项

以下问题是「整体内核」而不是单点修补的典型样本。每项都必须用原版实机 trace 与 Web
trace 对照，禁止只靠猜几何或手工加一块隐形地面。

### 4.1 城镇手指（精确 trackId 待定位）

- 现象：多款赛车无法跑完全程，疑似窄路/装饰物碰撞、车辆包围盒或支撑尺寸不匹配。
- 取证：原版同一车同一图完整跑一圈的逐帧位置/碰撞/复位；Web 同输入 trace；对比首个
  分叉点。
- 目标：`COL-C08` 完成，单圈可完赛，无异常复位。

### 4.2 城镇钟楼（穿越钟楼段）

- 现象：车辆直接穿过钟楼/建筑，疑似对象类型或 `road` 标记未导出，或碰撞面朝向错误。
- 取证：场景对象清单、`TexProperty`/`surface`、原版 pick 命中；确认哪些面应为实体、
  哪些应放行。
- 目标：`COL-C07` 完成，穿模消失且不误封路线。

### 4.3 拱桥（垫高与桥下通行）

- 现象：拱桥不抬升车辆，车辆穿模后随机无限坠落。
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

## 6. 当前进度（2026-12-10）

已完成：

- P1 横向力核与 P2 纵向力核已合 main，原生 oracle bit-exact；默认关闭。
- surface 1/2 分支已在 `feat/gf3044-p3-telemetry` 验证 bit-exact（`3c3410b8`）。
- P3563 实机已跑通直线 trace：`straight.jsonl` 37.5 MB，内核 `0xB53F80` 签名匹配，
  3D 画面正常；角 11、surface 1/2、相机实例/同帧 trace、跳板、撞墙采集进行中。
- GF3044 ChaseCameraman 的静态 vftable `0x1030C18` 与 update `0xA6CC20` 已定位；
  C/WASM 已按反汇编转写，Unicorn 四组 750 帧对照 position/target/FOV/roll 为 0；
  可选路径默认关闭。P3-A 相机实例/同帧 trace 仍未到。
- 早期/后期 HUD、跨圈胎痕、仪表/车灯/喷火、练习房入口已合 main（表现层）。

进行中（分支）：

- `feat/gf3044-p3-telemetry`：P3-A 实机 trace（直线已出，角 11/表面/相机/跳板/碰撞待补）。
- `feat/gf3044-drift-wasm-gauge`：集气 `0xA35D60` WASM + oracle。
- `feat/gf3044-drift-wasm-default`：状态映射与物理默认上线评估。
- `feat/gf3044-wasm-camera`：ChaseCameraman 静态核已交付；实机相机 trace 待 P3-A。
- `feat/gf3044-wasm-collision-mechanics`：碰撞响应 + 跳板/加速带/rail。
- `docs/gf3044-wasm-extension-priority`：其它 WASM 候选优先级矩阵。

未开始：

- 统一 `gf3044-core.wasm` 运行时与 ABI 定稿。
- 城镇手指/钟楼/拱桥专项。
- 比赛逻辑（圈门/冲线/滑行/纪录）内核化。
- 全赛道完赛矩阵与默认上线验收。

## 7. 进度日志

每完成一项，在这里追加一行；`[x]` 必须有可复现证据或独立验收。

| 日期 | 项目 | 证据 | Commit/分支 | 状态 |
|---|---|---|---|---|
| 2026-12-10 | PHYS-B01 横向力核 | 166 状态 / 3320 项 f32 bit-exact | `49437a35` | 完成 |
| 2026-12-10 | PHYS-B02 纵向力核 | 291/2037 + 732/7100 bit-exact | `2bb67b4c` / `86726ffd` | 完成 |
| 2026-12-10 | PHYS-B03 surface 1/2 | 分支 bit-exact vs native oracle | `3c3410b8` | 完成（待合 main） |
| 2026-12-10 | CORE-A04 P3563 实机 | kernel `0xB53F80` 签名匹配、Frida 可 attach | `feat/gf3044-p3-telemetry` | 完成 |
| 2026-12-10 | PHYS-B07 集气 | 规格/证据已定，WASM 实现中 | `feat/gf3044-drift-wasm-gauge` | 进行中 |
| 2026-12-10 | COL-C02 碰撞 | 地址/语义已定位，WASM 实现中 | `feat/gf3044-wasm-collision-mechanics` | 进行中 |
| 2026-12-10 | CAM-D02 相机 | vftable 待 P3-A dump | `feat/gf3044-wasm-camera` | 已被下条静态复核取代 |
| 2026-12-10 | CAM-D02 采集请求 | 已向主 Agent 发 P3563 vftable/update/同帧字段/四场景请求；分支仍无相机 trace | `feat/gf3044-wasm-camera` | 已被静态核行取代（运行时仍待） |
| 2026-12-10 | CAM-D03/D04 相机 WASM 骨架 | demo vftable `0x00572650`/update `0x00444C30` 公式转写；四组公式 trace 最大 pos `2.08e-5`、角 `7.04e-5°`；GF3044/P3563 实机 trace 未到 | `feat/gf3044-wasm-camera` | 已被静态核行取代 |
| 2026-12-10 | CAM-D02/D03/D04 相机静态核 | GF3044 vftable `0x1030C18`、update `0xA6CC20`；ABI v3；Unicorn 750 帧 pos/target/FOV/roll `0`、rotation `5.96e-8`、pitch `1.39e-6°`、yaw `4.99e-6°`；默认 off golden 逐位；菜单+F5 实测 `ts`/`wasm` 路径；844×390 横屏构图；测试 Vite 隔离端口 `53284`/`53743` 且断言 `httpServer.address()`，未占主 Vite `5173`/预览 `4178`；实机相机 trace 与撞墙未到 | `feat/gf3044-wasm-camera`（本次提交） | CAM-D02..D04 完成；D05 部分；D06 未开始 |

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

1. P3-A 交付角 11、surface 1/2、相机实例/同帧 trace、跳板、撞墙 trace。
2. 集气/相机/碰撞三个 WASM 分支先出可运行增量，默认关闭。
3. 完成 `CORE-A05` 统一 ABI，把 P1/P2/集气收敛到 core 状态块。
4. 用拱桥/钟楼/城镇手指三张图做「特殊赛道专项」，先修导出与 pick，再补响应。
5. 比赛逻辑内核化，最后做全赛道完赛矩阵和默认上线。

## 10. 维护规则

- 任何 Agent 完成一项，必须：勾选对应复选框；在进度日志加一行；写明证据与 commit。
- 未通过 oracle 或实机 A/B 的项，不得勾选。
- 分支合并 main 前，必须更新本文件并跑对应定向回归。
- 新增 WASM 子系统统一使用 `?gf3044WasmXxx=1`，默认关闭；验收后再改默认值。
