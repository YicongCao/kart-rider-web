# GF3044 碰撞检测与赛道机制 WASM 可移植性评估（P3-B）

- 结论先行：本轮为**只读取证评估**，不改 `src/`、资产或运行时。原版
  `0xA39040`（横向力）与 `0xA387C0`（纵向）已在前两轮做到 bit-exact
  WASM 并默认关闭；本轮的碰撞与赛道机制链条目前 **0 覆盖**。取证确认
  了撞墙检测/响应主体、加速带/跳板状态机与 rail 高速段执行入口，并给出
  4 个可立即进入 P3 实现的候选与各自的前置取证需求。
- 一句话结论：
  - 碰撞检测/响应（必查项 1）：**部分 Go**。检测与响应主体
    `0xa3c250/0xa3cf80` 及其 pick 原语可静态还原；`wallCollGauge*` 的
    速度损失公式落在 VM 保护区（`0xa35d60` 主体被虚拟化），需要动态取证。
  - 加速带/跳板/rail（必查项 2/3/4）：**数据链 Go，行为 Go（TS 按规格重写）**。
    三者都是「赛道 stroke 属性 → 状态字节 → 效果/速度乘数」结构，执行入口
    均已定位；Web 侧目前三者**完全缺失**（相关数据在导出链被丢弃）。
  - 其他候选（必查项 5）：surface 0/1/2 选择收益最高；悬架/接地、boost 相位、
    漂移剩余进核按成本排序其后；输入时序收益最低。

## 证据基线

| 项 | 值 |
|---|---|
| dump | `/private/tmp/gf3044_dump.bin`，SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，flat RVA，image base `0x400000` |
| 反编译 | `/private/tmp/rea/`（Ghidra 12.2 工程 + `out/A39040.c` 等）；本轮新增解函数在 `/private/tmp/gf3044-wasm-expansion/out/`（160+ 个 `.c`） |
| 取证笔记 | `/private/tmp/gf3044-wasm-expansion/notes-collision.md`（412 行）、`notes-boost-rail.md`、`notes-web.md`（187 行） |
| 可复现脚本 | `experiments/gf3044-wasm-expansion/rea.py`（xref / 反汇编窗口 / 浮点常量读取，Capstone 5.0.7）；Ghidra 批解用 `/Users/cong/ghidra_scripts/DecompFns.java` |
| Web 基线 | `kart-rider-web @ main 9e196d63`；本分支 `docs/gf3044-wasm-expansion` 由 main 新建 |

### 保护壳影响（本轮关键前置发现）

镜像整体受代码虚拟化保护：约 **2.6 万条 rel32 跳转**指向
`0x1400000..0x1790000` VM 区（VM handler、位移代码与垃圾指令交织）。
kart 物理簇 `0xa2e000..0xa3ffff` 基本干净，仅两处受影响：

| 函数 | 影响 | 证据 |
|---|---|---|
| `0xa2fcc0` | 整函数 VM thunk（入口即 `jmp 0x1528e24`）；残留正文 `0xa30154..0xa3018b` 显示它把 config 的碰撞参数拷贝到 kart `+0x818/+0x824` | capstone 直读 |
| `0xa35d60` | 入口条件满足时 `jmp 0x14eb772` 进 VM；`0xa35e90..0xa35fe5` 残留完整原始正文（含 wallCollGauge 充能公式） | capstone 直读 |

结论：本簇的碰撞/赛道机制大部分可静态还原；但 `wallCollGauge*` 的速度
损失精确公式与玩家 kart 的 J/B/D 对等实现位于 VM 体内，需要动态取证
（x64dbg 断点或对 VM 区单独分析），这是 P3 实现前的主要前置项。

## 必查项 1：碰撞检测与响应

### 调用链

```text
0xa34b40 帧函数（2 ms 子步，0xa34cb8 把毫秒累计钳到 500）
  ├─ 0xa3545e: call 0xa3c250(this, dt, 0.65f, &out)   撞墙检测/响应主体
  ├─ 0xa354f2: call 0xa3cf80(this, dt, 0.65f, &out)   同构第二组（另一车体/字段组）
  ├─ 0xa35370: call 0xa35d60(this, &dt, &flag)        碰撞 gauge / 速度损失（VM 化）
  ├─ 0xa35380: call 0xa36000(this, &dt, &flag)        贴墙/卡死判定 → 复位标志
  └─ 0xa35360: call 0xa3bf10(...)                     硬复位写回（位置归零）
```

检测原语（全部干净可静态分析）：

| 地址 | 角色 | 语义 |
|---|---|---|
| `0x968aa0` | 场景三角形拾取（pick） | 射线-三角形测试；结果第 0 向量 = 命中三角形**质心**（`(v0+v1+v2)/3`，`0x102b02c`=1/3），另回传 `+0x28/+0x40/+0x44` 三个 vec3 与来源 item |
| `0x996930` | 三角形相交原语 | AABB 预筛 + 法向符号测试；`0x999840` 平面两侧带符号测试 |
| `0x6aa0f0` | `dot3` | 三点积（a3c250 用它做平面侧判定） |
| `0x666fa0/0x666ff0/0x667050/0x65f950/0x660130` | vec3 工具 | 缩放 / 取负 / 加 / 减 / 叉积 |

### 检测与响应语义（`0xa3c250`，`0xa3cf80` 同构）

- 射线沿 kart 朝向发射（`this+0xa44 × s`，`s = this+0x220 > 1 时 ×0.4`），
  对场景三角形逐个 pick；循环上限 `this+0xe5c`。
- 判定：`dot3(质心, this+0xc0) < 0` 即 kart 位于墙面外侧 → 进入响应。
- 深墙分支（`质心.z > 0.65` 或 `this+0xdb0`）：
  - 位置沿质心方向按接近速度 ×0.7 推出（`0xffb124`=0.7）；
  - 两个速度分量（`+0xcc/+0xd0`）按墙面切向投影 ×0.1 阻尼
    （`0xffe790`=0.1）——**贴墙滑动的速度投影**；
  - 穿透量平方记入 `+0xaec`；随后调 `0xa362e0(0)`。
- 浅墙/路缘分支：派发 UTF-16 事件名 `wallCollision`（`0x102faa4`）→
  `0xa349a0`，撞墙计数 `+0xdd0++`，音效链 `0x678630/0x5bdf40/0x5be750`，
  并按 `GET(+0x824)`（墙撞 gauge 缩放，来自调参 `chargeInstAccelGaugeByWall`）
  缩放 `+0xaac`。
- 低速贴墙自动转向（`|vel| < 100 && !this+0xa74 && this+0x188`）：
  `this+0xd4 += (6.0*k + 2.0) * side`，并置 `+0xc74=1`、`+0xc78=0.3k+0.1`
  供漂移核 `0xA39040` 读取——这是「角 11 外墙贴墙滑动」的操纵辅助。

### 数据结构与 kart 字段

| 字段 | 内容 |
|---|---|
| `+0xc0..0xc8` | kart 位置（撞墙响应直接改写） |
| `+0xcc/+0xd0` | 速度分量（贴墙阻尼） |
| `+0xd4` | 贴墙自动转向输入（漂移核消费） |
| `+0xa28` | 撞墙标志（响应分支清零） |
| `+0x9c/+0x90/+0xa44/+0xa38/+0xa50` | 3×3 朝向矩阵、原点、射线方向、两个速度/方向向量 |
| `+0xdd0` | 撞墙计数 |
| `+0xaac` | wallCollGauge 累加器；`+0xaa0` 当前碰撞平衡值；`+0xa9c` 贴墙接触标志 |
| `+0x818/+0x824` | 调参拷贝（antiCollideBalance / chargeInstAccelGaugeByWall），由 VM 函数 `0xa2fcc0` 从 config `+0x88/+0x8c` 拷贝 |

调参解析：`antiCollideBalance@0x101255c`、`chargeInstAccelGaugeByWall@0x10125bc`、
`wallCollGaugeCooldownTime@0x1012688`、`wallCollGaugeMaxVelLoss@0x10126a4`、
`wallCollGaugeMinVelBound@0x10126bc`、`wallCollGaugeMinVelLoss@0x10126d8`
——名字只出现在 `0x7a95a0`（kart 调参加载器，1635 行），存入配置属性树。

wallCollGauge 充能公式（`0xa35d60` 的 VM 前残留正文，`0xa35e90..0xa35fe5`）：

```c
// 入口条件：(*flag || this+0x188) && !组件(this+0xe00) && this+0xa9c && this+0xa5c >= 0
a = GET(this+0xaa0);
if (a < 0.2f)       gauge(this+0xaac) += 3.0f * dt;
else if (a < 0.5f)  gauge(this+0xaac) += 1.5f * dt;
else                gauge(this+0xaac) += dt / (2.0f * a);
```

MaxVelLoss/MinVelBound/MinVelLoss/CooldownTime 的精确消费点位于 VM 体内，
静态不可见（残留缺口，见「未验证项」）。

### 自动复位

- 判定：`0xa36000` 在速度低于阈值（`kart+0x110 <= +0x144`）且贴墙/卡死
  条件下置 `+0xe7d` 复位标志，同时给 gauge 补能。
- 消费：getter `0x6c2aa0` → `0x6c0ea2/0xe58ebf/0xe59ede` 触发状态机转换。
- 复位点搜索：`0xa32590`（当前位置附近随机采样 + 向下射线 `(0,0,3.0)` pick
  地面），结果写 `+0xc8c/c90/c94`；硬复位写回在 `0xa3bf10`。

### Web 对应与误差来源

| 原版 | Web 现状 | 误差来源 |
|---|---|---|
| `0x968aa0` 射线 pick + 质心平面判定 | `track-collision.ts:361-409` `queryWall`：4 m cell 网格 + 车身系 OBB×三角形取最深顶角 | 判定模型不同：质心平面侧判定 vs OBB 深度；Web 无 pick 射线、无 `0.65` 陡峭度阈值 |
| 推出 0.7 + 切向 0.1 阻尼 + 贴墙自动转向（`+0xd4`） | `vehicle.ts:1845-1901` `resolveWallContact`：位置推出 + 冲量 `closingSpeed*(1+restitution)`、车头贴墙转向权宜 | 响应公式不同：原版是速度投影阻尼 + 转向输入进漂移核；Web 是单次冲量 + 启发式 yaw 冲量 |
| wallCollGauge* 充能/速度损失 | 无；Web 只有 `collisionCount` 与 `pendingGauge *= 0.5`（`vehicle.ts:1863-1874`） | 原版按 `+0xaa0` 分三档充能、按 MinVel 门控速度损失；Web 完全缺失 |
| `0xa36000` 贴墙卡死判定 + `0xa32590` 复位点搜索 | `course-recovery.ts`：`courseRecoveryDelay`（离线 1 s / 低于桥面 0.2 s）+ `automaticRecoveryIndex` 向后找 50 m 连续地面 | 判定条件不同（Web 按路线走廊距离，原版按速度阈值 + 贴墙状态）；复位点选择策略不同 |
| GoItemBoundWall/BoundRoad 道具类（vtable `0x102e66c/0x102e5a8`） | 无对应 | 原版还有「贴墙道具」状态机，经 `+0x188/+0xa9c` 与物理衔接；Web 缺失 |

### Go / No-Go 与建议

- **Go（部分）**：`0xa3c250/0xa3cf80` 检测+响应分支、`0x968aa0` pick 原语、
  贴墙转向公式均为干净代码，可抽 WASM 核（力/位置写回平铺结构，同 P2 方案）
  或先按规格 TS 重写。
- **No-Go（本轮）**：`wallCollGauge*` 速度损失精确公式与玩家 kart 的 J/B/D
  对等链在 VM 体内，直接进 WASM 核前必须动态取证。
- 建议：P3 先 TS 按规格重写 `0xa3c250` 响应分支（贴墙滑动 + 贴墙转向 +
  计数/事件），同时动态取证 `0xa35d60` VM 体补全 gauge 链。

## 必查项 2：绿色喷射加速装置（boosterZone）

- 场景声明：不是独立碰撞体，而是**赛道 stroke 的属性**。stroke 带宽字符
  属性 `BS`（`0x102ac88`）且 flag 表 `0x10f1280` 查询通过时命中
  （`0x952040` 内 `0x537680(obj, idx, 2, L"BS")`）。
- 状态机：`0x952040`（GoBasicAiKart 驾驶更新，vtable `0x102ab40` 槽 +0xe0）
  写状态字节 `0x51cff0(0xd)`（写 checkpoint 流 `this+0x1b0`），计时
  `+0x197 = now + 1500ms`，速度乘数 `+0x18a = 1.5`（`0xffdf4c`）。
- 效果消费：`0xa3ff10`（每帧 FX 更新，仅由帧函数 `0xa34b40@0xa359db` 调用）
  按状态字节分派：`0xd` → 用句柄 `+0xc0c`（"boosterZone"，`0xa32e40` 初始化）
  播效果（优先级 0xc）。
- 速度/加速度施加：AI kart 链已还原——`0x952040` 内
  `速度[+0x184] += [+0x186]*[+0x187]*[+0x217]*dt`（上限 `[+0x185]*2.0`），
  乘数 `[+0x18a]` 参与距离积分，经 `0x953340` 沿轨道前进。玩家 kart
  （GoPlayKart）的对等实现疑似在 `0xa4xxxx` 类方法（与 `0x9525c6` 同型的
  rail 属性检查存在），**未逐行确认**（缺口）。
- 触发几何：stroke 段本身；相关常数 `0x102acc4=0.65`（触发半径候选）、
  `0x10155b8=30`、`0x101a8b0=0.8` 出现在 `0xa3c250` 轨道属性/运动逻辑中。

### Web 对应与误差来源

- Web **完全没有加速带**：`scene.py:110-112` 把含 NaN 的隐藏 booster/water
  节点连同几何一起跳过；`road.surface=bcharge` 面在
  `export_collision.py:45-48,117-121` 只当地面接触导出，`boostCharge`
  字段（`vehicle.ts:315,1065-1078`）在生产中是死代码。
- 误差来源：机制数据（stroke 属性）在导出链丢失 + 行为缺失，属于「完全缺失」
  而非近似误差。

### Go / No-Go

- **Go（TS 按规格重写优先）**：`0x952040` 状态机已还原到字段级，可先按规格
  TS 实现（stroke 属性触发 + 1.5×/1500ms + 效果事件），后续再考虑进 WASM。
- 前置取证：玩家 kart 对等链（`0xa4xxxx`）+ 触发几何半径确认。

## 必查项 3：弹射跳板（boosterJumpZone）

- 触发：stroke 宽字符属性 `JM`（`0x102ac80`）+ 进度条件（`0x51fa20()>=5`），
  状态字节 `0x51cff0(0xe)`，计时 1500ms，乘数 1.5——与 boosterZone 的直接
  效果**完全相同**，仅判定属性不同（J vs B + flag 表）。
- 效果：`0xa3ff10` 状态 `0xe` → 句柄 `+0xc14`（"boosterJumpZone"）播效果。
- 与普通坡道差异：原版跳板是「stroke 属性触发 + 效果」，起跳垂直速度/重力
  处理的**施加点未确认**（缺口，置信度低-中）；重力相关常数线索
  `0x10155b8=30`、`0x102cdd8=-1.5` 出现在 `0xa3c250`。
- 变体线索：`village_L03_03_withoutJump@0x103ec0c` 仅一处代码引用
  （`0xb9c93b`，无跳板变体关卡置 `+0xa14=0`）。
- P3563 复核（2026-12-10）：`ltejump` 工厂分支 `0xbfcc7f` 分配 `0x130`
  字节并调用 `0xabf840`；vtable `0x12561cc` 的 RTTI 为
  `.?AUGoItemBanana@@`，slot 13（`+0x34`）= `0xac05d0`。该接触函数派发
  `0x8b/0xc` 事件，但反编译正文没有直接写车辆垂直速度/重力/高度。
  237 个 `ltejump` 的源数据复核、选中实例和 P3-A 采集请求见
  `docs/gf3044-jump-takeoff.md`。

### Web 对应

- Web 无跳台实现；只有悬架坡顶/间隙弹道启发式
  （`suspension.ts:148-158,242-266`，`gapLaunchSpeed`/`CREST_CLEARANCE`），
  与原版「跳板事件」模型不同。原生 `ltejump` 237 个 movable 声明在导出时
  被丢弃（`export_collision.py:121-123`）。

### Go / No-Go

- **Go（TS 按规格重写，数据链先行）**：先导出 stroke 属性 `JM` 与触发体，
  再按 `0x952040` 的 0xe 分支实现；起跳物理在实机遥测取证前先按
  「垂直速度改写 + 正常重力」实现并标注待验。

## 必查项 4：隧道/高速段全程加速（rail）

### 数据来源

- `rail.bml`（`track_common.rho` 内，728 B）六属性：`id、accelFactor、
  gravityFactor、max/minVelocity、resistFactor`（`docs/track-export/
  collision-format.md:101`）。仓库内无独立 rail.bml，参数随原生 Data 分发。
- 场景声明：`track.1s` 的 road 属性树——`rail="highSpeed"`/`"kazamaspeed01"`、
  `surface="BS2.0"/"BS1.0"`（village_I15 `RoadObj002_rail` 实测；同图因
  rail/BS2.0 出口缺口在 `scripts/gf3044/native-assets-only.json:4` 被降级
  为 assets_only）。

### 二进制执行入口

- 属性名是数据驱动：宽字符表 `0x102294c`（imageName/rail/minVelocity/
  maxVelocity/accelFactor/resistFactor/gravityFactor），查表函数
  `0x5d61c0(name, idx)` 返回下标或 -1。
- rail 执行函数 `0xa3e680`（帧链 `0xa34b40 → 0xa37a30@0xa37a4a → 0xa3e680`）：
  - 取当前表面属性容器（`0x95af10/0x958ef0`）→ `0x5d61c0(L"rail", 0)`；
  - 命中且沿轨道方向点积 ≥ 0 → 清 `+0xbe4` 计时、三次 `0x660900` 写吸附
    方向向量（**轨道吸附**），返回 1；
  - 否则 `+0xbe4 += dt`，超过 0.5 s 置 `+0x5f8=1`。
- 速度效果：`0x952040` 检查 rail 属性存在 → 速度乘数 `+0x18a = 2.0`（否则
  计时结束回 1.0），乘数落到距离积分；`0x9525c6` 为直接证据。
- 结论：rail 是「**轨道吸附 + 速度乘数**」机制；minVelocity/maxVelocity
  是限速边界，accelFactor/gravityFactor/resistFactor 是吸附段物理倍率，
  逐字段消费点位于 `0x95ddxx/0xa473xx` 一带，**未逐字段核对**（缺口，中置信）。

### Web 对应

- Web 无 rail 实现；无任何 highSpeed/BS2.0 运行时代码（仅
  `native-assets-only.json` 与 manifest 有记录）。唯一近似是
  `route.json` 半宽与 KAP 路线，无吸附、无限速。

### Go / No-Go

- **Go（TS 按规格重写）**：执行入口与乘数已定位；实现为「rail 路段吸附 +
  2.0× 乘数 + min/max 限速」，前置取证补 rail.bml 参数表（各 id 的数值）与
  五字段消费点核对。

## 必查项 5：其他 WASM 高保真候选（收益/成本排序）

| 排名 | 候选 | Web 现状 | 二进制证据 | 建议 | 收益 | 成本 |
|---|---|---|---|---|---|---|
| 1 | surface 0/1/2 选择 | `track-surface.ts:15-26` 整图手写乘子；`vehicle.ts:1053-1065` 每子步取常量 | 三表 `+0xc98/cf0/d48`（行 0x58）；A39040 按 `+0xcb4` 选表；切换事件 `0xa2ee40` | 修数据链（面级 surface 导出）+ A39040 mode 选择接 W | 高 | 中-高 |
| 2 | 悬架/接地 | `suspension.ts` 自研 crest/gap 启发式；`contact-force.ts` B53380 弹簧已移植 | `0xa3de90` 轮位拾取接地；A34B40 接地门控 | T：按 `0xa3de90` 规格对齐；W 可选 | 中 | 中 |
| 3 | boost/Nitro 状态机 | `vehicle.ts:1086-1128,1527-1535` 完整但参数为 2004 demo 证据；`surfaceAt` 是常量 | 调参 `boostAccelFactor@0x1012498`、`boostAccelFactorOnlyItem@0x1012540`；A387C0 相位旗标 | T：逐相位对齐 A387C0 相位，再 W | 中-高 | 中 |
| 4 | 漂移状态机剩余 | `gf3044-wasm-kernel.ts:159,170-184` 钉中性值 | `+0x640` slip force、`+0x6e5×1.08`、flag6B9、miniboost latch | W（延续 P2 方案 C，逐项 oracle 必采） | 高 | 中-高 |
| 5 | 碰撞响应（墙冲量/防穿） | `vehicle.ts:1748-1901` | `0xa3c250` 响应分支 + wallCollGauge（VM 缺口） | T 先行，W 待 VM 取证 | 高 | 高 |
| 6 | 加速带/跳板 | 无 | `0x952040` 状态机已还原 | T 按规格重写 | 高 | 中 |
| 7 | rail 高速段 | 无 | `0xa3e680` + 2.0× 已定位 | T 按规格重写 | 中 | 中 |
| 8 | 输入时序 | `input.ts:126-158` 2 ms 边沿回放 | 原版窗口消息 + 2 ms 子步、帧尾 1 ms 步 | T 微调 | 低-中 | 低 |

## 可立即进入 P3 的候选（含前置取证）

### 候选 1：surface 0/1/2 数据链 + 模式选择（推荐优先）

- 范围：把 `TexProperty.road@surface`（DF0.3/BS1.0/BS2.0/리셋/bcharge）与
  `ToRoad.surfaceIndices` 导出为面级标签；`0xA39040` 的 `+0xcb4` 模式选择
  接 WASM；mode 1/2 表行接 oracle。
- 前置取证：mode 1/2 表行（`+0xc98/cf0/d48`）初值与语义实机必采；`0xa2ee40`
  切换事件时序；Web 侧 `track-surface.ts` 整图乘子的迁移方案。
- 预估收益/风险：高收益（冰山/沙漠/森林当前是整图近似）；风险中（表行未解码）。

### 候选 2：加速带 + 跳板（boosterZone/boosterJumpZone）TS 按规格重写

- 范围：导出 stroke 属性 `BS`/`JM`（修复 `scene.py:110-112` 的 booster 节点
  跳过问题，导出属性而非几何）；按 `0x952040` 状态机（1500ms、1.5×、
  效果事件）实现；跳板先按垂直速度改写实现并标注待验。
- 前置取证：玩家 kart 对等链（`0xa4xxxx` 类方法）逐行还原；触发几何半径
  （0.65 候选）确认；booster 效果事件到 HUD/音效的 Web 接线。
- 预估收益/风险：高收益（当前完全缺失，直接可见的驾驶差异）；风险低-中。

### 候选 3：rail 高速段 TS 按规格重写

- 范围：`rail.bml` 参数表随 Data 分发；按 `0xa3e680`（吸附方向 + 0.5 s 超时
  置 `+0x5f8`）与 `0x952040` 的 2.0× 乘数实现轨道吸附 + 限速。
- 前置取证：minVelocity/maxVelocity/accelFactor/gravityFactor/resistFactor
  逐字段消费点（`0x95ddxx/0xa473xx`）与数值实机必采；rail 路段遥测
  （village_I15 出口）。
- 预估收益/风险：中收益（解锁 village_I15 类图）；风险中（五字段未逐项还原）。

### 候选 4：贴墙滑动/碰撞响应进 WASM 核

- 范围：`0xa3c250` 响应分支（推出 0.7 + 切向 0.1 阻尼 + 贴墙转向）纯化为
  核；`wallCollGauge*` 速度损失补全后并入。
- 前置取证：`0xa35d60` VM 体动态取证（wallCollGauge 四参数消费点）；
  `+0xc0..0xd0` 字段全语义 oracle 必采。
- 预估收益/风险：高收益（角 11 外墙等贴墙体验）；风险最高（VM 依赖）。

## 未验证项与证据路径

- `0xa35d60` VM 体（`0x14eb772`）内 wallCollGauge MaxVelLoss/MinVelBound/
  MinVelLoss/CooldownTime 的精确消费：静态不可见，需动态取证。
- 玩家 kart（GoPlayKart）的 J/B/D 状态机与 rail 2.0× 乘数的对等实现
  （`0xa4xxxx` 类方法）：仅见同型属性检查，未逐行还原。
- GoStrokeAcceleratable 对象内部把 `[stroke+4]` kart 加速的施加函数：未定位。
- 跳板起跳（垂直速度/重力）施加点：未确认。
- rail 五字段逐项消费点与数值：未核对（属性表与执行入口已确认）。
- 未跑游戏内验证：本任务只读，未启动 dev server、未改动 `src/`。

证据路径：`/private/tmp/gf3044-wasm-expansion/notes-*.md`（三份取证笔记）、
`/private/tmp/gf3044-wasm-expansion/out/*.c`（160+ 个新增 Ghidra 伪代码）、
`/private/tmp/rea/out/{A39040,A387C0,A34B40}.c`（P2 基线）、
`docs/track-export/collision-format.md`、`docs/kartrider-gf3044-resource-format.md`
（轨道格式基线）、`experiments/gf3044-wasm-expansion/rea.py`（可复现脚本）。
