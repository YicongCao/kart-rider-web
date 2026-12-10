# GF3044 下一批 WASM 扩展候选优先级

状态：只读评估。本文不修改 `src/`、资产或运行时；除本文外只增加
`experiments/gf3044-wasm-expansion/rea.py` 的只读取证命令。未启动
`KartRider.exe`，未操作 Windows 游戏。

对齐文档：`WASM-CORE-PORT.md`（main `2ca1e6a6`，v1）。本文给出建议勾选项和
建议新增 ID，但不直接修改该总方案。

## 1. 结论先行

下一批真正值得直接做 **C/WASM 核** 的只有两类：

1. **碰撞检测 + 贴墙响应**（`0xA3C250/0xA3CF80`，以及 pick/三角形原语）。
   这是当前驾驶手感差距最大、且代码主体可静态执行的候选。**Go**，但要拆开：
   检测/推出/切向阻尼可 Go；`wallCollGauge*` 速度损失仍被 VM 保护，**No-Go**。
2. **ChaseCameraman 每帧更新**（`0xA6CC20`）。vftable 已从 dump 静态解出，
   不再被“vftable 不可读”阻塞。**Go**，先补实机字段/同帧顺序 trace 建 oracle。

以下候选的主要成本不在“把公式搬进 WASM”，而在数据链或 TS 规格：

- 加速带/绿色喷射（`BS/DJ`）、弹射跳板（`JM`）、rail 高速段：**WASM No-Go
  this batch**；先做 `TRK-C13` 赛道 stroke 数据链 + `TRK-C14` 共享玩家状态机，
  再用 TS 按规格实现。
- 冲线后滑行/停车：**WASM No-Go**。原生只是 `A34B40` 的一个比赛状态分支，
  不是独立停车函数；Web 已有 coast/park 演出，缺的是原版逐帧标定。
- 输入/转向平滑、漂移 trigger/linger 的剩余部分：**WASM No-Go**。A39040 已覆盖
  大部分；剩余 `+0x640` 滑动衰减和 surface-1 释放回填应并回现有核。
- N2O/道具/加速器状态机：单机练习赛收益低，**No-Go**。

Surface 模式 1/2 不是“新候选”，而是已经完成大半的延续项：远端
`feat/gf3044-p3-telemetry` 的 `3c3410b8` 已做到 226/226 状态 bit-exact，
但 main 仍只支持 mode 0。**Go：先合分支并把面级 surface 数据链接上**。

### 1.1 推荐顺序

| 批次 | 内容 | 理由 |
|---|---|---|
| P0 | `PHYS-B03/B04` surface 1/2 合并 + 面级 surface 数据链 + `+0x640` | 已有 226/226 oracle，收益覆盖冰山/草地/沙漠；当前 main 仍硬编码 mode 0 |
| P0 | `COL-C01/C02/C03` 碰撞检测 + 响应纯核（gauge 除外） | 角 11 外墙等差异的最大剩余来源；静态代码干净 |
| P1 | `CAM-D04` ChaseCameraman `0xA6CC20` WASM + 实机 trace | 量化差异明确；入口已解，剩余是字段/oracle |
| P1 | `TRK-C13` stroke 数据链 + `TRK-C14` 共享玩家状态机（TS） | 加速带/跳板/rail 的共同前置；不做这一步，三个机制都无法真实验收 |
| P2 | `TRK-C10/C11` TS 行为、`TRK-C09` 跳板垂直物理 trace | 机制从无到有，但不是 WASM 收益 |
| P2 | `PHYS-B05` 悬架/接地纯查询、`RACE-E03` 冲线标定、`PHYS-B06` 输入残项 | 收益或优先级较低，需更多实机证据 |
| 不做 | `COL-C04b` VM 速度损失、`PHYS-B08` N2O/道具 | 依赖 VM/动态取证或超出计时赛优先范围 |

## 2. 证据基线与版本边界

| 项 | 值 |
|---|---|
| 评估仓库 | `/Volumes/INTEL/Projects/kart-rider-remake/kart-rider-web` |
| main 基线 | `2ca1e6a6`（`WASM-CORE-PORT.md` v1）；本任务从 `ee1e6ee0` 起，已 rebase 到 main |
| 交付分支 | `docs/gf3044-wasm-extension-priority`（worktree：`.worktrees/gf3044-wasm-extension-priority`） |
| dump | `/private/tmp/gf3044_dump.bin`，SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f` |
| dump 布局 | flat RVA，文件偏移 = VA − `0x400000`；image base `0x400000` |
| 反编译 | Ghidra 12.2 headless；新增函数在 `/private/tmp/gf3044-wasm-expansion/out/` |
| 取证笔记 | `/private/tmp/gf3044-wasm-expansion/notes-collision.md`、`notes-boost-rail.md` |
| 只读脚本 | `experiments/gf3044-wasm-expansion/rea.py`（Capstone 5.x） |
| 旧评估 | `docs/gf3044-wasm-expansion-candidates.md`、`docs/gf3044-drift-wasm-research.md`、`docs/research/gf3044-drift-feel-audit/notes/02-camera.md` |

注：任务里写的 `docs/gf3044-wasm-research.md` 在仓库中不存在；同主题文件是
`docs/gf3044-drift-wasm-research.md`。

版本边界必须说清：

- `3c3410b8` 位于远端 `feat/gf3044-p3-telemetry`，**尚未合入 main**。main 的
  `src/game/gf3044-wasm-kernel.ts:148` 仍对非 0 surface mode 返回 `null`，
  `src/game/vehicle.ts:1234` 仍硬编码 `surfaceMode: 0`。本文不把远端分支的
  226/226 当成“生产已支持”。
- `feat/gf3044-wasm-camera`、`feat/gf3044-wasm-collision-mechanics` 等分支在
  本次可见仓库中仍指向 `ee1e6ee0`（无独立提交）。因此本文只把 main 可见代码
  计为“已落地”；“进行中”不等于“可验收”。
- `WASM-CORE-PORT.md` 是 main `2ca1e6a6` 的新增文档；本文的 ID 对齐以该版本为准。

## 3. Go/No-Go 口径

本文把“WASM 移植”与“数据链/TS 规格重写”分开，避免用一句 Go 掩盖真正成本：

| 标记 | 含义 |
|---|---|
| **W-Go** | 纯核可在 Unicorn 中直接执行；输入/输出可平铺；宿主依赖可 stub；有明确 oracle 验收 |
| **W-NoGo** | 入口被 VM 保护、依赖不可枚举的宿主对象，或主要成本在数据/表现层；本批不做独立 WASM 核 |
| **Data-Go** | 应做，但先修导出链/协议/TS 行为；WASM 不是第一步 |
| **Blocked** | 缺实机 trace、VM 体或字段语义；不能在当前证据下勾选完成 |

## 4. 对旧评估的关键修正

### 4.1 ChaseCameraman vftable 可静态读取

旧评估 `docs/research/gf3044-drift-feel-audit/notes/02-camera.md` §2.2 认为
vftable 被壳加密、无法静态定位每帧更新函数。这个前提不适用于真正的 vftable：

```text
0xA74850  ChaseCameraman 注册 stub
  -> 0xA74500  factory（分配 0xBC 字节）
  -> 0xA6CB70  constructor
  -> 写入 vftable 0x1030C18
```

dump 实测 `0x1030C18` 的 RTTI 名为 `.?AUChaseCameraman@@`，槽位可读：

| 槽 | 字节偏移 | 函数 | 语义 |
|---:|---:|---|---|
| 0 | `+0x00` | `0xA74C10` | 析构 |
| 8 | `+0x20` | `0xA6CBF0` | reset；写 `this+0x90 = 0` |
| 9 | `+0x24` | `0xA6CC10` | 空实现，返回 0 |
| 10 | `+0x28` | **`0xA6CC20`** | **每帧 update** |
| 11 | `+0x2C` | `0xA6D690` | 同族后续虚方法 |

`0xA6CC20` 范围 `0xA6CC20..0xA6D690`，2672 B；62 个 `call` 站点、34 个唯一直接
目标、0 个间接调用。入口读相机对象 `+0x90`（模式）、`+0x94`（混合）、
`+0x98..0xA4`（四元数）、`+0xA8..0xB0`（位置）、`+0xB4`（FOV）、`+0xB8`
（距离/弹簧槽），尾部把位置、旋转、FOV 分别写到三个输出指针。

结论修正：**入口定位不再是阻塞**。实机 trace 仍需要，但目的变为字段语义、
初始化值和同帧调用顺序，而不是“找不到 update”。

### 4.2 冲线状态是 `+0x1CC`，不是 `+0x73`

Ghidra 在 `A34B40.c` 里写成 `piStack_8[0x73]`，`piStack_8` 是 `int*`，
因此实际字节偏移是 `0x73 * 4 = 0x1CC`。汇编证据：

```text
0xA351CC  cmp dword ptr [edx + 0x1CC], 2
0xA351D8  cmp dword ptr [eax + 0x1CC], 3
```

为 2 或 3 时，`A34B40` 置 `cStack_9 = 1`：

- 跳过 `A38550/A387C0/A39040`（驱动力/纵向/横向力）；
- 跳过整个 `if (cStack_9 == 0)` 的碰撞/悬架块（`A3C250/A3CF80/A3DE90/
  A3E030/A3E2B0` 等）；
- 改调 `A3C050(dt)`，并继续执行 `A3BF10/A35D60/A36000/A41900` 等尾部。

所以原生冲线不是“继续用普通物理 + 刹车”，也不是一个独立停车函数；它是
帧函数里的“无动力 + 特殊完赛姿态”分支。Web 当前 `stepFinishCoast` 仍走
`updateRoute`，会保留碰撞和悬架，这一点需要 trace 标定。

### 4.3 stroke 属性是 `JM/BS/DJ`，不是单字符 `J/B/D`

`0xA46DE0` 的属性查询是 UTF-16、长度为 2：

```text
0x102AC80: "JM"   0x102AC88: "BS"   0x102AC90: "DJ"
```

对应状态：

- `JM`：状态字节 `0x0E`，`+0x65C = now + 1500 ms`，`+0x628 = 1.5`
- `BS`：状态字节 `0x0D`，`+0x65C = now + 1500 ms`，`+0x628 = 1.5`
- `DJ`：状态字节 `0x0F`，`+0x65C = now + 3000 ms`，`+0x628 = 2.0`

旧笔记里的 “J/B/D” 是 Ghidra 只显示首字符的简写；实现和验收必须以两个字为准。

### 4.4 贴墙自动转向与擦墙特效不是同一字段

- `0xA3C250` 在低速贴墙分支写 `+0xD4`（转向输入）。A39040 在
  `0xA39371/0xA3938B` 读取 `+0xD4`，所以它确实进入下一子步的横向力。
- `+0xC74` 是擦墙特效触发标志，`+0xC78` 是特效参数；读取点在
  `0xA3FF10`（每帧 FX 更新），不是 A39040 的力核。静态全代码扫描没有发现
  `[reg+0xC74]/[reg+0xC78]` 的直接力核读取。

因此碰撞核的物理输出应只承诺 `+0xD4`；`+0xC74/+0xC78` 属于事件/表现层
（`VIEW-F05`），不要误并进 A39040。

### 4.5 碰撞检测与碰撞力响应要分开

| 层 | 函数 | 证据 |
|---|---|---|
| 场景拾取 | `0x968AA0` | 遍历全局容器 `0x1190EC8`，结果为三角形质心 `(v0+v1+v2)/3`（`0x102B02C=1/3`） |
| 三角形/平面测试 | `0x996930`、`0x999840` | AABB 预筛 + 带符号平面测试 |
| 检测 + 响应入口 | `0xA3C250`、`0xA3CF80` | 同构、独立字段组；A34B40 每子步都调用 |
| 深墙响应 | `0xA3C250` 内 | 沿质心方向按接近速度 ×0.7 推出；两个速度分量按切向 ×0.1 阻尼 |
| 浅墙/路缘 | `0xA3C250` 内 | `wallCollision` 事件、撞墙计数、音效、gauge 缩放 |
| 低速贴墙 | `0xA3C250` 尾部 | `+0xD4 += (6k+2)*side`；写 `+0xC74/C78` 供 FX |
| wallCollGauge 速度损失 | `0xA35D60` | 入口 `jmp 0x14EB772` 进 VM；残留正文只覆盖充能三档 |

`0xA3C250` 共 3376 B，实测 88 个 call 站点、35 个唯一直接目标、2 个间接
（均为 `[0x1197208]` 时间源）。`0xA3CF80` 共 4272 B，实测 117 个 call 站点、
44 个唯一直接目标、4 个间接（3 个 `[0x1190EBC]` 全局虚调用 + 1 个 kart
vtable `+0x20`）。`0xA3CF80` 的 pick/对象依赖更重，先做 `0xA3C250` 的纯核
更稳。

## 5. 优先级矩阵

表中“WASM”列是独立核的结论；“交付”列是建议的实际第一步。详细签名/依赖/
oracle 见第 6 节。

| ID | 候选 | 原生入口 | Web 现状 | 收益 | Oracle | 风险/量 | 优先级 | WASM 结论 |
|---|---|---|---|---|---|---|---|---|
| `CAM-D04` | ChaseCameraman 每帧更新 | `0xA6CC20` | `chase-camera.ts:82-263`；`game.ts:866-885` | 高，且有量化差距 | 静态入口已解；需相机对象/车辆 stub + 实机字段 trace | 中/中 | P1 | **Go** |
| `COL-C01/C02/C03` | 碰撞检测 + 贴墙响应 | `0xA3C250`、`0xA3CF80`；`0x968AA0`、`0x996930` | `track-collision.ts:361-409`；`vehicle.ts:1748-1843`、`1845-1904` | 高；角 11 外墙差异的直接来源 | 检测/响应可 Unicorn；需场景三角形 fixture、事件/音频 stub | 高/高 | P0 | **Go（gauge 除外）** |
| `COL-C04a` | wallCollGauge 三档充能 | `0xA35D60` 残留正文 | `vehicle.ts:1863-1874` 仅 `pendingGauge *= 0.5` | 中 | 残留公式可静态转写；VM 入口不可整体执行 | 中/中 | P1 | **Go（仅充能公式）** |
| `COL-C04b` | 撞墙速度损失四参数 | `0xA35D60` VM `0x14EB772`；`0xA2FCC0` VM | 无等价 | 中-高 | 静态不可见，需动态 trace/去虚拟化 | 高/高 | P2 | **No-Go / Blocked** |
| `TRK-C10` | 加速带/绿色喷射 `BS` + 喷射 `DJ` | `0xA46DE0` | 无；`vehicle.ts:1065-1078` 的 `boostCharge` 生产路径无输入 | 高，从无到有 | 主体干净；stub `0x537680/0x5376E0/0x51CFF0`；尾部 1 个自 vtable 调用 | 中/中 | P1 | **No-Go**（先 Data/TS） |
| `TRK-C09` | 弹射跳板 `JM` | `0xA46DE0`；垂直施加点未定位 | `suspension.ts:103-219` 自研 crest/gap | 高（跳台图） | 状态机可 oracle；垂直物理缺 trace | 中-高/中-高 | P2 | **No-Go**（先 trace/Data） |
| `TRK-C11` | rail/隧道高速段 | `0xA3E680`；`0xA47365` | 无；仅 `native-assets-only.json:4` 记录 village_I15 | 中-高（解锁特定图） | `0xA3E680` 干净；需 surface 属性/方向 fixture | 中/中 | P2 | **No-Go this batch** |
| `RACE-E03` | 冲线后滑行/停车 | `A34B40` `+0x1CC==2/3`；`A3C050` | `game.ts:919-1023`；`vehicle.ts:835-881`、`883`、`1037`、`1335` | 低（完赛后） | 整帧函数耦合高；需逐帧 trace | 中/小-中 | P2 | **No-Go** |
| `PHYS-B06` | 输入 latch / 漂移 trigger-linger 残项 | A39040 已含主体；`0xA2EC60`；`+0x640` | `input.ts:12-43,126-158`；`vehicle.ts:1180-1205` | 低；`+0x640` 对 surface-1 有真实差异 | `0xA2EC60` 可执行；输入回放无原生 oracle | 低/小 | P2 | **No-Go**（并入 A39040） |
| `PHYS-B03/B04` | surface 模式 1/2 + 记录表 | `0xA39040` 读 `+0x1D0`；表 `+0xC98 + mode*0x58` | `track-surface.ts:15-33`；`vehicle.ts:1053-1065,1234`；`gf3044-wasm-kernel.ts:148` | 高；冰山/草地/沙漠 | 远端已 226/226 bit-exact；实机 `rec_*` 仍待补 | 中/中 | P0 | **Go（延续/合并）** |
| `PHYS-B05` | 四轮支撑/悬架/接地 | `0xA3DE90` | `suspension.ts:46-280` 自研 | 中；拱桥/坡顶/落地 | 小函数可执行，但依赖场景 pick；需 fixture | 中/中 | P2 | **条件 Go**（纯地面查询） |
| `PHYS-B08` | N2O/boost/道具状态机 | A387C0 相位/道具门；配置表 | `vehicle.ts:1086-1128,1527-1535` 已有 | 低（单机练习赛） | 可做但证据/收益低 | 中/中 | 不做 | **No-Go** |

## 6. 分项评估

### 6.1 `CAM-D04`：ChaseCameraman `0xA6CC20`

**原生地址/签名**

- 注册：`0xA74850`；factory：`0xA74500`；ctor：`0xA6CB70`；vtable：
  `0x1030C18`；RTTI：`.?AUChaseCameraman@@`。
- 每帧 update：`0xA6CC20`。签名按调用与尾部写回推断为
  `void __thiscall update(this, uint32 timeMs, vec3* outPos, quat* outRot,
  float* outFov)`；`ECX=this`，栈参数 2/3/4 是输出指针，参数 1 是时间/上下文。
- 范围/调用：`0xA6CC20..0xA6D690`，2672 B；62 call 站点 / 34 唯一直接目标 /
  0 间接。

**依赖**

- 基类/时间：`0xA66E40`、`0xA66EB0`、`0xA66D30`、`0xA677A0`。
- 车辆速度组件：`0xA75010` → `0x51C230`（缓存 `kart+0x218` 的浮点组件）。
- 四元数/矩阵/向量：`0x6605C0/0x6605A0/0x660720/0x666FF0/0x666FA0/
  0x65F950/0x667050/0x6A0C90/0xEB8D00` 等。
- 相机对象字段：`+0x90` 模式、`+0x94` 混合、`+0x98..0xA4` 旋转、
  `+0xA8..0xB0` 位置、`+0xB4` FOV、`+0xB8` 距离/弹簧槽。
- 未发现该入口的间接调用；难点在 callee 语义和车辆字段，不在函数指针分派。

**Web 当前实现**

- `src/game/chase-camera.ts:82-263`：`ChaseCamera`、手写 yaw/look 弹簧、
  `driftRoll`/`driftPitch` 临界阻尼、坡顶/下坡启发式。
- `src/game/game.ts:866-885`：把 `ChaseCameraPose` 写入 Three 相机；
  `rotateZ(roll)`、FOV 更新。

**收益（量化）**

`docs/research/gf3044-drift-feel-audit/notes/02-camera.md` §1 已给出同工况对比：

- 原版 pitch 摆幅 **5.6–6.6°**；Web **2.78°**（约 2–2.4 倍差距）。
- 原版 roll **−5.84…+4.63°，std 2.14°**；Web **0…4.97°，std 1.83°**，
  且是单向 bank，缺少原版的高频变化。
- 原版地平线 **37–123 px**；Web **168.5–198.7 px**，最深位置约 4.5 倍差距。

这不是参数微调能解决的结构差异；WASM 更新的收益直接落在漂移镜头可读性。

**Oracle 可行性**

- 静态入口已解决；可在 Unicorn 中给相机对象、车辆 stub、时间源、输出缓冲，
  直接跑 `0xA6CC20`。
- 实机仍建议在 `0xA74850` 注册后读全局 `0x1194904` 的实例，确认运行时
  vtable 指针确实为 `0x1030C18`，并抓槽 10 的调用；这能把“静态槽位”与
  “运行时实例”对上，但不再是入口定位的前置。
- 需要实机同帧数据：相机 `this+0x90..0xB8`、车辆位置/朝向/速度/漂移相/
  boost、时间戳；至少覆盖首弯漂移、松漂、下坡、直线、N2O。
- 先用 synthetic fixture 对 34 个 helper 分类；再把 0xA39040 的 166 字段口径
  扩展为相机 fixture。目标可先做 f32 逐字段 bit-exact，至少做到位姿/FOV
  1e-5 级。

**风险/工作量/顺序**

- 风险中：输出语义（位置/旋转/FOV）清楚，但 `+0xB8` 弹簧槽、模式字节和
  同帧顺序需要 trace 才能定。
- 工作量中：反编译清理 + helper stub 2–3 天量级；oracle/实机对照另计。
- 建议 P1，在 surface/碰撞之后；可与 `TRK-C13` 数据链并行。

**Go/No-Go：W-Go。** 不再等“vftable 解包”；等的是实机 trace。

### 6.2 `COL-C01/C02/C03`：碰撞检测与贴墙响应

**原生地址/签名**

- `uint8 __thiscall collide(this, float dt, float steepness, uint8* outFlag)`：
  `0xA3C250`（第一组）、`0xA3CF80`（第二组/同构字段组）。
- `0xA3C250`：3376 B；88 call 站点 / 35 唯一直接目标 / 2 间接
  （`[0x1197208]` 时间源）。
- `0xA3CF80`：4272 B；117 call 站点 / 44 唯一直接目标 / 4 间接
  （3 个全局 `[0x1190EBC]` 虚调用 + 1 个 kart vtable `+0x20`）。
- 检测原语：`0x968AA0`（pick，返回质心）、`0x996930`（三角形相交）、
  `0x999840`（带符号平面）、`0x6AA0F0`（dot3）。

**检测 vs 力响应**

1. **检测**：沿 kart 朝向 `this+0xA44 × s` 发射线；`s=this+0x220`，`s>1`
   时乘 0.4；遍历 pick 结果；`dot3(centroid, this+0xC0) < 0` 即判定 kart
   在墙面外侧。
2. **深墙力响应**：`centroid.z > 0.65 || this+0xDB0` 时，位置沿质心方向按
   接近速度 ×0.7 推出；两个速度分量按墙面切向投影 ×0.1 阻尼；穿透平方写
   `+0xAEC`；调 `A362E0(0)`。
3. **浅墙/路缘**：派发 UTF-16 `wallCollision`（`0x102FAA4`），撞墙计数
   `+0xDD0++`，音效链，按 `+0x824` 缩放 `+0xAAC`。
4. **低速贴墙**：`|vel| < 100 && !+0xA74 && +0x188` 时，写
   `+0xD4 += (6k+2)*side`，并置 `+0xC74/+0xC78`（后者是 FX，不是力核）。

**Web 当前实现**

- `src/game/track-collision.ts:361-409`：`queryWall` 用 4 m cell 网格 +
  车身 OBB×三角形，取最深顶角；没有原版射线 pick、质心平面、0.65 阈值。
- `src/game/vehicle.ts:1748-1843`：`updateRoute` 先处理墙体接触，再处理
  路线半宽回退接触。
- `src/game/vehicle.ts:1845-1904`：`resolveWallContact` 做位置推出、
  `closingSpeed*(1+restitution)` 冲量、`restitution=0.5`、yaw 冲量；
  与原版 0.1 切向阻尼 + 0.7 推出 + `+0xD4` 转向不同。

**收益**

- 角 11 外墙的 A39040 on/off 对照已经证明：抓地/直线 ≤1e-5 km/h、漂移
  ≤0.103 km/h；Node 首次碰墙都在 `s=3563.21`，浏览器都在第 136 帧。
  也就是说，剩余“外抛 + 撞墙后行为”不能靠继续改 A39040 解决，碰撞/路线
  响应是直接候选。
- 原版贴墙滑动是“位置推出 + 速度切向阻尼 + 转向辅助”的连续响应；Web 是
  “冲量 + yaw 启发式”，在斜墙、连续贴墙、车头先撞时会出现不同停/滑行为。
  具体差异幅度仍需同输入 trace，但机制差异明确。

**Oracle 可行性**

- `0xA3C250` 可执行：两个间接只是时间源，事件/音频可 stub；场景容器可用
  fixture 三角形填充。需要 kart 状态、pick 容器、`+0x818/+0x824` 配置、
  输出 flag。
- `0xA3CF80` 也可执行，但 4 个间接调用（全局事件对象 + kart vtable）和更多
  字段组需要额外 stub；建议第二轮再做。
- 先在实机抓 `0xA3C250` 入口/出口的 kart 位置、速度、`outFlag`、质心/法线，
  再以同一 fixture 跑 Unicorn vs WASM。目标：位置/速度/flag 逐字段 f32
  bit-exact；至少推出距离/切向速度 1e-5 级。

**风险/工作量/顺序**

- 风险高：场景数据 ABI、kart 字段多、事件/音效副作用要剥离；`0xA3CF80`
  还有 4 个间接。
- 工作量大：建议先 TS 规格重写 `0xA3C250` 的检测+深墙响应，再抽纯核；
  `0xA3CF80` 后置。
- P0。`COL-C03` 的 `+0xD4` 需要 ABI 增加 `wall_steer` 输入；当前
  `experiments/gf3044-core/layout.mjs` 没有该字段，不能直接接生产。

**Go/No-Go：W-Go（检测+响应）；`COL-C04b` W-NoGo。**

### 6.3 `TRK-C10`：加速带/绿色喷射 `BS` 与 `DJ`

**原生地址/签名**

- 玩家/GoAiKart 驱动更新：`0xA46DE0`，
  `void __thiscall update(this, uint32 nowMs)`；`0xA46DE0..0xA47DC9` 约
  4073 B；71 call 站点 / 29 唯一直接目标 / 1 间接（尾部自 vtable
  `+0xE4` 沿轨道推进）；vtable `0x102FD6C` 槽 56（`+0xE0`）。
- 属性查询：`0x537680/0x5376E0`；校验和状态读写：`0x51D1D0/0x51CFF0`；
  进度：`0x51FA20`。
- `BS`：`0x102AC88`，状态 `0x0D`，计时 `+0x65C = now+1500`，乘数
  `+0x628 = 1.5`；写点 `0xA470F4..0xA47120`。
- `DJ`：`0x102AC90`，状态 `0x0F`，计时 `+0x65C = now+3000`，乘数
  `+0x628 = 2.0`；写点 `0xA4717B..0xA471A8`。
- 效果消费：`0xA3FF10` 按状态字节播放 `boosterZone`/`boosterDelivery`；
  句柄由 `0xA32E40` 初始化（`+0xC0C/+0xC1C`）。

**依赖/壳化**

- `0xA46DE0` 主体干净，只有尾部 1 个自 vtable `+0xE4` 调用；它写的是
  checkpoint 状态字节和车辆计时/乘数字段，宿主必须提供属性容器、状态读写
  和“沿轨道推进”回调。
- `0xA3FF10` 是效果/音频调度，不是物理核；WASM 不应把效果单例搬进去。

**Web 当前实现**

- 没有 `BS/DJ` 运行时代码。
- `src/game/vehicle.ts:1065-1078` 有 `boostCharge` 累加，但生产
  `surfaceAt` 只来自 `trackSurface(track.id)`（`game.ts:573`），
  `track-surface.ts:15-33` 不返回 `boostCharge`；因此这是死路径。
- `track_data.py:10-20` 只保留 ToRoad 的 positions/frames，丢掉 property/
  stroke 属性；`route.py:132-149` 的 `route.json` 只有点/up/f/curvature。

**收益**

机制从 0 到 1；对含加速带/绿色喷射的图是直接可见的速度差。因为没有原版
Web trace，暂不能量化；但“数据完全缺失”本身已足以列为高收益。

**Oracle 可行性**

- 容易（切片）：stub `0x537680/0x5376E0` 返回 `BS/DJ` 存在，stub `0x51CFF0`
  记录状态写，给 `nowMs`，即可断言状态字节/计时/乘数；整函数执行还需
  stub 尾部 `+0xE4` 轨道推进。
- 轨道触发几何（stroke 段范围、进入/退出）需要资产数据；这是 `TRK-C13`
  的前置，不是 oracle 难题。

**风险/工作量/顺序**

- 风险中：真正的风险在数据链和效果事件，不在状态机。
- 工作量中：先导出 stroke 属性/Segment，再 TS 实现状态机；WASM 化最后做。
- P1（数据链），WASM 不做。

**Go/No-Go：W-NoGo；Data/TS-Go。**

### 6.4 `TRK-C09`：弹射跳板 `JM`

**原生地址/签名**

- 同一 `0xA46DE0`：`JM` 在 `0x102AC80`，状态 `0x0E`，计时
  `+0x65C = now+1500`，乘数 `+0x628 = 1.5`；写点
  `0xA46FF1..0xA47028`。
- 效果消费同上：`0xA3FF10` 的 `boosterJumpZone` 句柄 `+0xC14`。

**垂直物理缺口**

- `0xA46DE0` 只给出 1.5× 速度乘数；没有找到跳板专用垂直冲量/重力改写。
- `0xA3DE90` 是四轮/机身地面拾取（416 B；13 call / 12 唯一 / 1 间接），
  不是跳板发射器。
- `A34B40` 另有 `A3E030/A3E2B0` 等轨道/接地阶段，但没有证据表明它们直接
  消费 `JM`。跳板的“起跳”很可能在 stroke 对象或另一个物理分支里，当前
  **未定位**。

**Web 当前实现**

- `src/game/suspension.ts:46-280`：四轮探测、`CREST_CLEARANCE=0.08`、
  `gapLaunchSpeed`、`MAX_GAP_APEX=1.25` 的自研 crest/gap 启发式。
- 没有跳板/`JM` 数据，也没有原版垂直冲量参数。

**收益**

对跳台图是机制从无到有；但“1.5× 状态”本身并不等于跳板，若只实现乘数会
得到“贴地加速”的错误手感。必须先补垂直 trace。

**Oracle 可行性**

- `JM` 触发/计时/乘数可 oracle；垂直物理不能，因为入口未定位。
- 需要实机在跳板前/后逐帧抓 kart 位置、垂直速度、接地、`+0x628/+0x65C`、
  stroke 属性；至少覆盖一整段腾空/落地。

**风险/工作量/顺序**

- 风险中-高：垂直物理未知，容易用 Web 启发式“看起来像”掩盖差异。
- 工作量中-高；P2。

**Go/No-Go：W-NoGo；Data/TS-Go（先 trace）。**

### 6.5 `TRK-C11`：rail/隧道高速段

**原生地址/签名**

- `bool __thiscall railUpdate(this)`：`0xA3E680..0xA3E89F`，543 B；
  25 call / 15 唯一直接目标 / 0 间接。
- 读当前表面属性容器（`0x95AF10/0x958EF0`），`0x5D61C0("rail", 0)`；
  沿轨道方向点积 ≥0 时清 `+0xBE4`，用 `0x660900` 写三组吸附方向，返回 1；
  否则 `+0xBE4 += dt`，超过 0.5 s 置 `+0x5F8=1`。
- 速度乘数：玩家 `0xA47365` 检查 `"rail"`，`0xA47377` 写
  `+0x628=2.0`；AI 对应 `0x9525C6`。
- 属性表：`0x102294C` 起有 `rail/minVelocity/maxVelocity/accelFactor/
  resistFactor/gravityFactor`；逐字段消费点仍未完全核对。

**Web 当前实现**

- 无 rail 运行时代码。
- `village_I15` 的 `RoadObj002_rail`（`rail="highSpeed"`/`"kazamaspeed01"`、
  `surface="BS2.0"`）只在 `scripts/gf3044/native-assets-only.json:4` 记录，
  因出口缺口/单面墙/机制缺失被降级为 assets-only。
- `route.json` 不携带 rail 段属性，无法在运行时识别进入/离开。

**收益**

中-高：能解锁 `village_I15` 一类高速段；但只影响特定赛道，低于全局碰撞/
surface。`BS2.0` 与 surface mode 0/1/2 的映射仍未确认，不能把 2.0× 和
surface 表混为一谈。

**Oracle 可行性**

- `0xA3E680` 很干净，可用 surface 属性容器、kart 朝向/轨道方向、时间 fixture
  直接 Unicorn；断言返回值和吸附方向。
- 速度乘数在 `0xA46DE0`，可与 `0xA47365` 一起测；五参数限速需要真实
  rail 参数，当前只能 fixture。

**风险/工作量/顺序**

- 风险中：rail 数据/参数消费未完整；工作量中。
- P2；先 `TRK-C13` 导出 rail 段，再 TS 实现吸附/限速，纯核 later。

**Go/No-Go：W-NoGo this batch；Data/TS-Go。**

### 6.6 `RACE-E03`：冲线后滑行/停车

**原生行为**

- `A34B40` 在 `0xA351CC/0xA351D8` 比较 `[this+0x1CC]` 与 2/3；
  成立时 `cStack_9=1`。
- 跳过 `A38550/A387C0/A39040`，跳过 `cStack_9==0` 的碰撞/悬架块，改调
  `A3C050(dt)`（完赛姿态/矩阵），继续 `A3BF10/A35D60/A36000` 等尾部。
- 因此“滑行/停车”的解算分散在 `A34B40` 的状态门控、`A3C050` 和尾部
  函数中，不是独立可移植的停车核。

**Web 当前实现**

- `src/game/game.ts:919-1023`：`finishRace`、`beginFinishCoast`、
  `updateFinish`；保留完赛回放/镜头。
- `src/game/vehicle.ts:835-881`：`beginFinishCoast/stepFinishCoast`；
  `883`：`park`；`1037`：`substep(input, finishCoast=true)`；`1335`：
  完赛制动。
- Web 的 `stepFinishCoast` 仍调用 `updateRoute`，保留墙体/悬架接触；
  原版完赛分支跳过这些块。两者是否产生可见差异，需原版冲线 trace。

**收益**

低：只影响冲线后的几秒；但若完赛滑行在墙上卡住，会直接影响回放观感。

**Oracle 可行性**

- 整帧 `A34B40` 不适合直接 Unicorn（4755 B、164 call / 91 唯一 / 8 间接）；
  需要把完赛分支抽成小 fixture 或实机逐帧 trace。
- 需要 `+0x1CC` 状态切换、速度/位置/时间、碰撞/悬架是否触发的完整序列。

**风险/工作量/顺序**

- 风险中；工作量小-中；P2。

**Go/No-Go：W-NoGo；TS trace 标定 Go。**

### 6.7 `PHYS-B06`：输入/转向平滑、漂移 trigger/linger 残项

**已覆盖**

A39040 已包含 steer 衰减、steer history clamp、trigger/drift/linger、
低速清除、miniboost 窗口。P1 oracle 已 3320/3320 bit-exact；不需要另起
输入平滑 WASM。

**独立残项**

- `0xA2EC60`：漂移输入 latch，480 B；7 call / 6 唯一 / 0 间接；
  `+0xA78<=0` 且输入按下时置 `+0xA74=1/+0xA88=1`，`+0xADC=(v_forward>0)`。
- surface-1 释放：`0xA2ED4E` 写 `+0x640 = 10*(worldSpeed/120)^2`
  （`0xFE6A9C=10`、`0xFF5F98=120`）；A39040 在 surface-1 漂移/linger
  路径按 dt 衰减 `+0x640`。
- Web `setOriginalDriftInput` 已映射 latch；`+0x640` 目前只有布尔
  `slipDetected`，没有这个浮点力，也没有 surface-1 释放回填。

**Web 输入层**

- `src/game/input.ts:12-43`：`SteeringOwnership` 最近按键所有权。
- `src/game/input.ts:126-158`：2 ms 边沿回放；这是 Web 宿主层，不是原生
  纯函数。

**收益/风险**

收益低：A39040 已等价；唯一真实差异是 surface-1/草地/冰面释放后的
`+0x640`。风险低，工作量小。

**Oracle**

`0xA2EC60` 可直接执行；`+0x640` 可在 A39040 fixture 中逐字段验证。输入
事件回放没有原生 oracle，不需要为此做 WASM。

**Go/No-Go：W-NoGo；并入 PHYS-B04/B06 的 TS/核适配。** P2。

### 6.8 `PHYS-B03/B04`：surface 模式 1/2 + 记录表

**原生**

- A39040 读 surface mode `+0x1D0`；行基址 `+0xC98 + mode*0x58`，
  group2 从 `+0xCB4` 起。
- mode 0/1/2 的 divisor、grip add、drift mul、linger add/steer scale 等
  在 `0xA36890` 初始化；部分 `rec_*` 无静态写入者，需实机初值。

**已完成/未完成**

- 远端 `3c3410b8`：surface 1/2 路径 226/226 状态 bit-exact，含 46 状态
  角 11 遥测；`+0x640` 浮点贯穿。**尚未合 main**。
- main：`gf3044-wasm-kernel.ts:148` 非 0 返回 `null`；
  `vehicle.ts:1234` 硬编码 0；`track-surface.ts` 用整图手写乘子。

**Web 数据链缺口**

- `scripts/gf3044/track_data.py:10-20`：只保留 ToRoad positions/frames；
  property/attributes 没进入 route。
- `scripts/gf3044/route.py:132-149`：`route.json` 只有 points/up/f/
  curvature；没有每段/每面的 surface 标签。
- `game.ts:573`：`surfaceAt` 只返回整图 `trackSurface(track.id)`；
  `vehicle.ts:1053-1065` 读统一倍率。

**收益**

高：冰山/沙漠/森林当前是整图近似；mode 1/2 bit-exact 已经证明数学路径
可用。真正要做的是把面级 surface 数据送进 route/kernel，并把 `+0x1D0`
从数据链填进去。

**Oracle**

- 已有 226/226；剩余是实机 `rec_*`、mode 1/2 运行时初值和 `+0x640`
  的完整状态。`feat/gf3044-p3-telemetry` 的实机采样仍在进行中。

**风险/工作量/顺序**

- 风险中：数据链/导出比数学核更难；工作量中。
- P0；先合并 `3c3410b8`，再做面级 surface 导出和 `+0x1D0` 接线。

**Go/No-Go：W-Go（延续/合并），Data-Go。**

### 6.9 `PHYS-B05`：四轮支撑/悬架/接地

**原生**

- `0xA3DE90`：四轮/机身地面拾取，416 B；13 call / 12 唯一 / 1 间接；
  在 `A34B40` 的碰撞/悬架块内调用。
- 依赖场景 pick / 三角形测试；不是独立纯数学函数。

**Web**

- `src/game/suspension.ts:46-280`：自研四轮探测、crest/gap、弹簧；
  与原版 `0xA3DE90` 结构不同。

**收益/风险**

中：拱桥/坡顶/落地/跳台都受影响；但完整悬架核需要场景 ABI，且与
`COL-C01` 共享 pick 数据。P2；先做纯地面查询 fixture，不要直接搬整段。

**Go/No-Go：条件 W-Go（纯地面查询）；完整悬架 W-NoGo this batch。**

### 6.10 `PHYS-B08`：N2O/boost/道具状态机

- A387C0 已有纵向力核；boost 相位、道具门控和配置表仍有未映射字段。
- Web 现有 boost/N2O 行为是 P3563/演示参数，单机练习赛的可见收益低于
  碰撞/相机/surface。
- 没有独立 WASM 收益；等 `RACE-E01` 整帧内核化时再一起处理。

**Go/No-Go：W-NoGo；本项目前不做。**

## 7. 对 `WASM-CORE-PORT.md` 的建议

以下只给建议，未修改主文档。

### 7.1 建议勾选

| ID | 建议 | 证据 |
|---|---|---|
| `CAM-D02` | 改为 `[x]` | `0xA74850 -> 0xA74500 -> 0xA6CB70 -> vtable 0x1030C18`；槽 10 `0xA6CC20` 已定位；RTTI 可解析 |
| `PHYS-B03` | 保持 `[x]`，但把“待合 main”写成合并门 | 远端 `3c3410b8` 226/226 bit-exact；main 仍未合，不能算生产 |

### 7.2 建议不要勾选/调整状态

| ID | 建议 |
|---|---|
| `COL-C01/C02` | 保持 `[ ]`。静态入口已定位，但当前 main 可见代码没有落地实现；把“进行中”改成“取证完成/待实现”更准确 |
| `COL-C03` | 保持 `[ ]`。物理自动转向写 `+0xD4`，但 ABI 还缺 `wall_steer` 输入；`+0xC74/C78` 是 FX，不是力核 |
| `COL-C04` | 拆成 `COL-C04a`（三档充能，Go）和 `COL-C04b`（VM 四参数速度损失，Blocked） |
| `TRK-C09/C10/C11` | 保持 `[ ]`。没有 `TRK-C13` 数据链时无法真实验收；“进行中”不应被读成已落地 |
| `TRK-C13` | 提前到 P0；它是 C09/C10/C11 的共同前置 |
| `RACE-E03` | 保持 `[ ]`，并补一条验收：原生 `+0x1CC==2/3` 分支跳过碰撞/悬架块，Web `finishCoast` 当前保留它们 |
| `PHYS-B06` | 保持 `[ ]`，但明确只做 `+0x640`/surface-1 残项；主体已在 A39040 |

### 7.3 建议新增 ID

| 新 ID | 内容 | 为什么现有 ID 不够 |
|---|---|---|
| **`TRK-C14`** | 玩家/GoAiKart 驱动更新 `0xA46DE0` 的共享层：`JM/BS/DJ/rail` 属性查询、状态字节 `0x51CFF0`、计时 `+0x65C`、乘数 `+0x628`、rail 2.0×，以及尾部 `+0xE4` 轨道推进回调 | C09/C10/C11 是三个机制，实际共用同一个玩家更新；不把共享层拆出来会重复实现/互相矛盾 |
| **`COL-C04a`** | `0xA35D60` 残留正文的三档充能公式（`a<0.2` 3.0/s；`a<0.5` 1.5/s；否则 `dt/(2a)`） | 这是可静态转写的部分，和 VM 速度损失风险完全不同 |
| **`COL-C04b`** | `0xA35D60` VM 体 + `0xA2FCC0` VM 参数拷贝：`wallCollGaugeMaxVelLoss/MinVelBound/MinVelLoss/CooldownTime` 的精确消费 | 当前静态不可见；必须动态取证/去虚拟化，不能和 C04a 混勾 |
| **`RACE-E07`**（可选） | 原版冲线无动力段 trace：`+0x1CC` 2/3 切换、速度/位置曲线、碰撞/悬架是否触发 | `RACE-E03` 同时包含内核化和表现；独立 trace 可避免过早勾选 |

## 8. 建议批次与验收

### 8.1 P0：先把“已有证据”变成可验收能力

1. **surface 1/2 合并**
   - 合并 `3c3410b8`；把 `gf3044-surface-records.ts` 和 `+0x640` 浮点接入
     生产；把 `+0x1D0` 从数据链填入，而不是硬编码 0。
   - 导出 ToRoad/property 的 `surface/surfaceIndices/stroke` 与 route 段范围；
     先覆盖冰山/草地。
   - 验收：226/226 保持；冰山/草地 A/B 无回退；mode 0 行为不变。

2. **碰撞检测 + 深墙响应纯核**
   - 先 TS 规格重写 `0xA3C250` 的 detection/deep-wall/shallow-wall 分支；
     事件/音效/gauge 留在宿主。
   - 再抽 C/WASM 纯核：输入 kart 位置/朝向/速度、pick 命中、阈值；输出
     位置/速度/`+0xD4`/outFlag。
   - 验收：角 11 外墙 fixture 位置/速度/flag bit-exact；连续贴墙不出现
     Web 当前冲量式“弹开/粘住”；`0xA3CF80` 可后置。

### 8.2 P1：相机与共享状态机

1. **ChaseCameraman `0xA6CC20`**
   - 用实机 trace 建相机 fixture；Unicorn 对 C/WASM 逐字段对照。
   - TS adapter 保留 Three 的位姿/FOV 写入，删除 drift 弹簧和 descent
     启发式；默认关闭 + kill switch。
   - 验收：pitch/roll/horizon 指标向原版收敛（5.6–6.6°、roll std ~2.1°、
     horizon 下限 ~37 px 档）；直线/下坡/撞墙不穿地。

2. **`TRK-C13` + `TRK-C14`**
   - 导出 `JM/BS/DJ/rail` stroke 段与属性；实现共享玩家状态机（TS）。
   - 先做 `BS/DJ` 的 1.5×/2.0× 与计时，再做 rail 吸附/2.0×。
   - 验收：触发点/计时/乘数逐帧对照；效果事件只由状态字节驱动；
     不把 `BS2.0` 猜成 surface mode。

### 8.3 P2：低收益/高不确定项

- `TRK-C09` 跳板：先抓垂直速度/落地 trace，再决定是否值得 WASM。
- `TRK-C11` rail：先 TS + 数据链，纯 rail snap 核可 later。
- `PHYS-B05` 悬架：先做 `0xA3DE90` 纯地面查询 fixture。
- `RACE-E03` 冲线：先 trace，再校准 Web finishCoast。
- `PHYS-B06`：只补 `+0x640`/surface-1，不新建 WASM。
- `PHYS-B08`：不做。

## 9. 独立取证/验收清单

| 项 | 需要的实机数据 | 需要补的静态证据 | 验收 |
|---|---|---|---|
| 相机 | `this+0x90..0xB8`、位姿/FOV、车辆状态、同帧时间戳；直线/漂移/松漂/下坡/N2O | helper 语义、`+0xB8` 弹簧槽、同帧顺序 | Unicorn vs WASM 位姿/FOV；镜头量化指标 |
| 碰撞 | `0xA3C250` 入口/出口 kart 位置/速度/`+0xD4`/outFlag；角 11 外墙 | `0xA3CF80` 4 个间接、事件/音效剥离、场景 ABI | 位置/速度/flag bit-exact；贴墙连续子步 |
| surface | `+0x1D0` mode、`rec_*` 初值、面级 surface 标签；冰山/草地 | 导出链属性保留、mode 切换事件 | 226/226；mode 0 无回退 |
| `BS/DJ` | stroke 段、状态字节 `0x0D/0x0F`、`+0x65C`、`+0x628` | 触发几何、效果事件 | 状态/计时/乘数精确 |
| `JM` | 跳板前后位置/垂直速度/接地/`+0x628` | 垂直冲量施加点 | 腾空/落地曲线 |
| rail | `rail` 属性、方向/吸附、5 参数、出/入口 | 逐字段消费点、`BS2.0` 映射 | 吸附方向/2.0×/限速 |
| 冲线 | `+0x1CC` 切换、速度/位置/碰撞/悬架序列 | `A3C050` 与尾部函数语义 | coast 曲线/是否撞墙 |
| 悬架 | `0xA3DE90` 轮位/接触/高度 | 场景 pick fixture | 接地高度/四轮接触 |

## 10. 证据与复现命令

```bash
shasum -a 256 /private/tmp/gf3044_dump.bin

# 相机注册/构造/vtable/槽位
python3 experiments/gf3044-wasm-expansion/rea.py find-vtable 0xa6cb70 16
python3 experiments/gf3044-wasm-expansion/rea.py vtable 0x1030c18 16

# 玩家 JM/BS/DJ/rail 状态机写点
python3 experiments/gf3044-wasm-expansion/rea.py disasm 0xa46f70 90
python3 experiments/gf3044-wasm-expansion/rea.py disasm 0xa47340 30

# 碰撞入口与贴墙响应
python3 experiments/gf3044-wasm-expansion/rea.py disasm 0xa3c250 40
python3 experiments/gf3044-wasm-expansion/rea.py disasm 0xa3c3d0 80

# 冲线门控
python3 experiments/gf3044-wasm-expansion/rea.py disasm 0xa351b0 20

# 本报告引用的 call/unique/indirect 口径
python3 experiments/gf3044-wasm-expansion/rea.py stats 0xa6cc20 0xa6d690
python3 experiments/gf3044-wasm-expansion/rea.py stats 0xa3c250 0xa3cf80
python3 experiments/gf3044-wasm-expansion/rea.py stats 0xa3cf80 0xa3e030
python3 experiments/gf3044-wasm-expansion/rea.py stats 0xa46de0 0xa47dc9
python3 experiments/gf3044-wasm-expansion/rea.py stats 0xa3e680 0xa3e89f
```

Ghidra 反编译入口与函数清单见
`/private/tmp/gf3044-wasm-expansion/out/{A6CC20,A3C250,A3CF80,A46DE0,
A3E680,A3DE90,A34B40}.c`；旧评估与量化口径见
`docs/gf3044-wasm-expansion-candidates.md` 和
`docs/research/gf3044-drift-feel-audit/notes/02-camera.md`。

## 11. 明确不做/不要误判

- 不把 `A34B40` 整帧函数搬进 WASM：4755 B、164 call / 91 唯一 / 8 间接，
  阶段语义未闭合；它应作为集成顺序参考，而不是首个核。
- 不把 `0xA3FF10`（效果/音频调度）、`0xA0BC30/0xA091A0`
  （`GoItemBoundWall/BoundRoad` 道具效果）当物理碰撞核。
- 不把 `+0xC74/+0xC78` 当 A39040 力核输入；它们是 FX 标志/参数。
- 不把 `BS2.0` 直接等同于 2.0× 或某个 surface mode；该映射仍是低置信缺口。
- 不在没有实机 trace 时声称“碰撞速度损失已还原”或“冲线滑行已对齐”。
