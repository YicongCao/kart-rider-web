# GF3044 漂移物理「反编译 C → WASM 共享核心」研究（方案 C，P0+P1）

范围：方案 C。目标是把原版 `0xA39040`（横向力/横摆力矩）surface-0
路径整理成可编译 C，编译为 WASM 力核，在 Node/Web 中执行并输出可核对
数值。P0 完成转写与构建链；P1 完成本机 Unicorn 原生 oracle 对照
（166 状态全字段 bit-exact）与 TS 侧运行时开关接线（默认 off）。
完整方案与验收口径见 `DRIFT-CURVE-PORT.md`。

## 结论（go / no-go）

- **`0xA39040` surface-0 路径：go。** 本机 Unicorn 原生 oracle 已跑通：
  166 个确定性状态（120 synthetic + 46 条城镇高速下坡高侧滑遥测）、
  20 个输出字段全 f32 **bit-exact（3320/3320，0 ulp）**，可以抽成纯力核。
  P1 已提供 `src/game/gf3044-wasm-kernel.ts` 适配层与
  `gf3044WasmKernel` 运行时开关（默认 off，surface 1/2 或不支持状态
  回退现有 `lateral-physics`）。surface 1/2 记录表、`rec_*` 运行时初值、
  flag6B9 对应物仍待实机取证（见阻塞点）。
- **`0xA387C0`（牵引/制动/驱动）：P0 不可纯化（no-go as pure core）。**
  依赖组件 getter 链（`0x51d1d0`→`0x51f760` 等，`0x949100`=`*(ecx+0x27c)`
  纯读，`0x9564b0`=`0x51d1d0(this+0x580)`）与向量旋转、世界坐标写入，
  必须先拆出纯子段。P1 再处理。
- **`0xA34B40` 整帧函数：明确排除**（164 条 call / 91 个唯一直接目标，
  不在首期范围）。

## 证据盘点

本机（`/private/tmp/`）已有：

- GF3044 内存重建 PE：`/private/tmp/gf3044_dump.bin`
  - SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`
  - image base `0x400000`；**实际布局是平铺的**：文件偏移 = VA − `0x400000`
    （SizeOfImage `0x1397000`，PE 段表 RawOffset 不可用——按段表映射会在
    0xA39040 执行 `00 00` 导致 `UC_ERR_READ_UNMAPPED @ 0x0`）。
- 反汇编：`/private/tmp/rea/A39040.asm`（2,620 行）、`A387C0.asm`、`A34B40.asm`
- Ghidra 伪代码：`/private/tmp/rea/out/A39040.c`、`A387C0.c`、`A34B40.c`
- Ghidra 工程：`/private/tmp/rea/proj/gf.rep`、`gf.gpr`
- 旁证：`work/rea/p3563_drift_physics.md`（P3563 `B53F80` 同构函数，
  偏移不同，可用于交叉核对语义）
- **原生函数 oracle（P1 新增，本机）**：
  `experiments/gf3044-core/native-oracle/`：`oracle.py`（Unicorn x86，
  直执行 `0xA39040`）、`gen-states.mjs`、`compare.mjs` 与产物
  `states.json`（166 状态）/`native.json`/`compare-rows.json`。
- 高侧滑真实工况（oracle 遥测组）：`work/playtests/BV1aXfJBREz6/
  camera-study/web-downhill-early/telemetry.json`（城镇高速下坡角 11，
  s≈3490–3568，230 km/h 入弯、深漂侧滑；46 组状态）。

缺失项（明确列出，未用猜测补全）：

- surface 1/2 的记录表（`this+0xcb4`/`this+0xc98`，按 `mode*0x58` 索引）
  未解码；surface-0 行的运行时初值 `rec_front_add/rec_rear_add/
  rec_drift_mul` 尚未从实机构造/初始化代码定位（oracle 与 P1 接线暂用
  中性值 0/0/1，见阻塞点）。
- `0x6684c0`、`0x4dde00` 等 helper 未单独重建为具名函数，其语义已按
  asm 在调用点折叠进 C 转写（P1 审计项）。
- 事件/音频调用（`0x4dd960/0x678630/0x5be750`）在 oracle 与 WASM 核中
  都是 stub（计数器），未对照游戏内事件系统时序。

## 函数边界与调用约定

### `0xA39040`（横向力/横摆力矩）

- 签名：`void __thiscall FUN_00a39040(this /*ECX*/, float dt /*[ebp+8]*/)`，
  结尾 `ret 4`。无寄存器返回值；力/力矩/状态全部写回对象内存
  （前端 `+0x5fc`、后端 `+0x608`、yaw/roll 等），本核改为由导出函数
  写回平铺结构体中的输出字段。
- 调用量（`experiments/gf3044-core/count-calls.mjs` 可复现口径，
  数字以 `python3`/Node 解析 asm dump 为准）：
  - `FUN_00a39040` 本体 `0xa39040..0xa3ac52`（`ret 4` 主出口）：96 条
    `call`、24 个唯一直接目标、2 条间接（均为时间源虚表
    `call dword ptr [0x1197208]`，调用点 `0xa3994d`/`0xa3a4e4`）。
  - `A39040.asm` dump 文件整体 `0xa39040..0xa3bb9f` 还包含入口后相邻
    函数（尾段 `0xa3ac53..0xa3bb9f`）：合计 244 条 `call`、59 个唯一
    直接目标、6 条间接（`eax`×3、`edx`×1、`[0x1197208]`×2）。
  - **口径澄清（防止 P1 范围误读）**：`docs/gf3044-driving-boundary.md`
    的「33 个被调函数、108 条未解析调用」是 `0xA2E000..0xA3BFFF`
    分析窗口（`0xA34B40` 帧函数）的统计，**与 `0xA39040` 不是同一
    函数**；`A34B40.asm`（`0xa34b40..0xa35dd3`）实测 164 条 call /
    91 个唯一直接目标 / 8 条间接。两函数口径不可混用，P1 以本节
    `0xA39040` 数字为准。
- surface-0 主路径依赖的数学/状态 helper（已按 asm 折叠进 C 转写）：
  - `0x603520` / `0x603500`：min/max（minss/maxss 语义，纯函数）；
  - `0x6684c0`：两分量乘积 getter（ECX 指向组件对象，本函数内用于
    `this+0xa60`，即 v_lateral 分量平方）；
  - `0xA434E0`：转向输入幅值 getter（实读 `+0xa20`）；
  - `0xA43410`：最大转向角 getter（`+0x6ec` × π / 180）；
  - `0x67DDD0`：油门输入 getter（shim 为 `throttle` 字段）；
  - `0xA43810`：f32→double 包装后调 x87 CRT `exp(double)`（`0xfb7a40`）；
  - `0x822470`：立即数写 helper（调用点已折叠为直接写）。
- 副作用调用（surface-0 中 stub 化）：
  - `0x4dd960` / `0x678630` / `0x5be750`：trigger 到期时的事件/音频调用，
    stub 为 `drift_event_fired` 计数器；
  - `[0x1197208]` 虚表时间源：shim 为 `time_now` / `time_prev_drift` 输入；
  - 世界坐标写入（按 `+0x9c` 矩阵旋转 `(front+rear, cornerDraw, 0)` 累加进
    `+0x5fc`，`(yaw, roll, 0)` 累加进 `+0x608`）：改为返回给 TS 积分器处理。

分支结构（按 asm 顺序）：低速（speed ≤ 5，分母 /5、清漂移状态）→ trigger
窗口（front=0，rear=−mass×grip×raw×triggerFactor，flag6B9 ×1.08）→
drift/linger（×slipFactor；drift 用 raw steer，linger 用衰减 steer）→
普通 grip；corner draw 在各分支内设置（trigger/drift/linger→0，
grip→−|front+rear|×factor），公共尾部写 yaw torque
（0.5×front − 0.5×rear）与 miniboost 窗口锁存。

### `0xA387C0`（牵引/制动/驱动）

- 签名：`void __thiscall FUN_00a387c0(this, float param)`，`ret 4`。
- 调用量：70 条 `call`，18 个唯一直接目标，0 条间接。
- 不可纯化的原因：直接依赖组件 getter 链（`0x51d1d0`→`0x51f760` 等，
  `0x949100`、`0x9564b0`）、`0x660130`（矩阵组装）以及向量旋转与世界
  坐标写入；P0 不拆。P1 需先切出纯牵引/制动子段再移植。

## C↔asm 映射表（`gf3044_a39040_surface0.c`）

覆盖 C 文件内每个带地址注释的段（行号以当前提交为准）。`inferred`
表示该段不是逐条对应 asm，而是按 Ghidra 伪码/结构推断后 shim 化，
依据写在备注列。

| C 行号 | 内容 | asm 地址区间 | 备注 |
| --- | --- | --- | --- |
| 22–23 | minf | `0x603520` | comiss/jbe，纯函数 |
| 24–25 | maxf | `0x603500` | maxss 语义，纯函数 |
| 27–31 | raw steer = sign·mag·(π·maxdeg/180) | `0xA3911C..0xA39167` | getter `0xA434E0`(`+0xa20`) / `0xA43410`(`+0x6ec`)；常量 `0xffc950` π / `0x1000d24` 180 |
| 33–46 | steer 衰减 expf(−\|v\|) | `0xA3916F..0xA391FE` | `0xA43810` → CRT `exp(double)`；符号翻转 `xorps [0xfeea40]` |
| 48–68 | steer 组合与历史钳位 | `0xA3905F..0xA392DB` | 油门 getter `0x67DDD0` 提升为 `throttle` shim；钳位条件 throttle≠0 且同号且 \|prev\|<\|steer\|（`0xA39206..0xA392DB`） |
| 70–77 | drift counter gate | `0xA3985A..0xA3985F` | x87 int→double 转换 `(float)(uint32)+0x5a8`；flag6B9=0 时不触发 |
| 86–98 | speed、travel sign | `0xA3905F..0xA390DF`、`0xA390E2..0xA39112` | vForward≤0 时 −1（含 NaN） |
| 100–107 | was_active_or_slip 锁存、清 `+0xa7c` | `0xA39303..0xA39347` | slip getter `0x51d1d0(this+0xa7c)` 折为 `slip_state` 字段 |
| 109–121 | yaw/lateral 项 | `0xA3935E..0xA3939D` | `(yaw·0.5)/speed`、`vLat/speed` |
| 114–121 | flag6B9 横向项除数 | `0xA393DA..0xA394B4` | `min(\|cnt\|·2, 0.99)·0.9+1.14`；除数里的“0.9”实为 `0x3F666667 = 0.9000000357627869`，不是 `f32(0.9)` |
| 123–130 | 自动滑移 | `0xA395E0..0xA39634` | `0x51d1d0(this+0xe00)` 折为字段比较；1.2·\|fwd\|<\|lat\| 且 speed>15 |
| 132–161 | trigger 窗口 | `0xA39641..0xA398F9` | raw steer `0xA39694..0xA39708`；×1.08 `0xA3972F..0xA3974C`；seed `0xA39757..0xA397A7`；事件 `0x4dd960/0x678630/0x5be750` stub 计数；到期写 `0x822470(+0xaa0,0)`/`(+0xaac,0)` |
| 162–206 | drift / linger / roll | 入口 `0xA398FE..0xA39A05`（时间源虚表 `0xA3994D`）；drift `0xA39DD5..0xA39F5F`；linger `0xA39F64..0xA3A014`；roll `0xA3A019..0xA3A079`；intensity `0xA3A083..0xA3A15A`；linger 衰减 `0xA3A160..0xA3A1A4` | `+0x5b4` 时间源 shim `time_prev_drift`；mode-0 record 基址 `lea edx,[ecx+eax+0xc98]`（eax=mode×0x58），front add `+0x30`（=+0xcc8）、rear add `+0x34`、drift mul `+0x38`；drift 分支乘法顺序 `(slipFactor·recMul)·force`；flag6B9 时 roll ×(−0.35)（`0x102fc74`）再存 `+0x5bc`，`drift_intensity=\|scaled roll\|` |
| 207–242 | 普通 grip | `0xA3A1A9..0xA3A647` | steer-lean roll `0xA3A4D6..0xA3A554`：`cmp eax,0x2bc / jbe` 是**无符号**毫秒差（时间源虚表 `0xA3A4E4`），`(uint32)(now−prev)≤0x2bc` 取 roll=0，否则 ×(−4.0)；flag6B9=0 时 roll=−(front+rear)·steerLean |
| 240–242 | grip corner draw | `0xA3A647..0xA3A6B7` | 各分支内设置：trigger/drift/linger→0，grip→−\|front+rear\|×factor（原生负值，TS 适配层取负映射为正向阻力） |
| 243–270 | 低速分支 | `0xA3A760..0xA3A94E` | 分母 /5、清漂移状态、`+0xa9c` 事件 stub 省略；speed≥0.5 才用 steer |
| 271–282 | miniboost 窗口锁存 | `0xA3AB67..0xA3AC32` | 手动松开触发步的精确时序 **inferred**，依赖原生帧序列；`0x822470(+0xad0, 0.5)`；P1 接线中由 TS 保持既有 miniboost 时序（内核输入钉 0） |
| 284–290 | 输出写回 | 提升 | 原生对应 `0xA3A647..0xA3A75B` 经 `+0x9c` 矩阵旋转累加 `+0x5fc`/`+0x608`；由 TS ABI 承接 |
| 293–343 | expd（double） | `0xA43810` 内联 `0xfb7a40` CRT `exp(double)` | 原生 `cvtss2sd → CRT exp(double) → cvtsd2ss`；C 模型用 range-reduced degree-16 Taylor + `2^n` 指数缩放，oracle 范围内 bit-exact |

## ABI 与内存模型

- TS 侧把 `gf3044_state`（**50 字段 × 4 字节 = 200 字节**，`gf3044StateSize()`）
  打包为 f32 平铺结构写入 WASM 线性内存，调用 `gf3044A39040Surface0(ptr)`，
  再从内存读回。模块导出 `memory`，零 imports，不依赖 DOM/Three.js/libc。
  字段顺序以 `wasm-src/gf3044_abi.h` 与 `experiments/gf3044-core/layout.mjs`
  为准（适配层直接复用 layout.mjs，避免双份漂移）。
- 关键原生偏移（与 `gf3044_abi.h` 一一对应）：mass `+0x970`、front `+0x74c`、
  rear `+0x750`、triggerFactor `+0x6fc`、triggerTime `+0x708`、slipFactor
  `+0x714`、lean `+0x72c`、steerLean `+0x730`、cornerDraw `+0x740`、
  maxSteer `+0x6ec`、constraint `+0x6f0`、steerFactor `+0xb38`、
  v_forward `+0xa5c`、v_lateral `+0xa60`、yaw `+0xd4`、surface `+0x1d0`、
  driftInput `+0xa74`、linger `+0xa78`、trigger `+0xa88`、triggerTimer
  `+0xa8c`、driftCnt `+0x5b0/0x5a8/0x5b4/0x5b8`、intensity `+0x5bc`、
  driftEvent `+0xa9c`、miniboost `+0xadc/+0xad0`、flag6B9 `+0x06b9`、
  steer `+0xa24/+0xa28`、slipForce `+0x640`。
- **Grip 单位契约（ABI 边界，必须遵守）**：`front_grip`/`rear_grip` 是
  「原生 `+0x74c`/`+0x750` 的已折叠值」：**`front_grip = FrontGripFactor
  × 9.8`**（`rear_grip = RearGripFactor × 9.8`）。GF3044 原生是
  `mass × grip` 直接相乘，没有 P3563 的 ×9.8；×9.8 已折叠进 grip 字段值。
  TS 侧 `frontGripFactor` 是 5（`docs/handling.md` 的
  `weight = mass * 9.8` 与 `src/game/lateral-physics.ts`），因此 ABI
  边界写入 `front_grip = 5 × 9.8 = 49`。这条契约同时写在
  `wasm-src/gf3044_abi.h` 的 `GF3044_O_FRONT_GRIP` 注释与 TS 适配层
  `src/game/gf3044-wasm-kernel.ts`（`GF3044_WASM_GRIP_FOLD`）。测试 5
  （grip 与生产 TS 交叉验证）证明的是「单位折算后与现有已验证 TS
  等价」，**不是**原生 oracle；原生对照见下节 Unicorn oracle。
- surface-0 记录表字段（oracle 已确认偏移）：基址 `this + mode×0x58 +
  0xc98`，`rec_front_add +0x30`、`rec_rear_add +0x34`、`rec_drift_mul
  +0x38`（mode-0 实际 `+0xcc8/+0xccc/+0xcd0`）。运行时初值尚未捕获，
  oracle 与 P1 接线暂用中性值 0/0/1。
- getter `obj+8`：`0xA434E0` 等 getter 实读组件对象第二个字，值语义等同
  flat 字段值（已按 asm 核对）。
- 常量（f32）：`0.0/1.0/-1.0/0.5/2.0/5/10/15/0.99/1.14/1.08/1.2/0.11/
  0.002/0.004/0.18/0.35/0.2`、`0x3F666667`（0.9000000357627869）、
  π=`0x40490fd8`、`180`。
- 全链路 f32 语义；JS 参考实现先将输入 f32 量化，避免 JS double 除法/
  sqrt 的输入未量化与双舍入问题（对 f32 操作数，`Math.fround(a op b)`
  经 200 万随机样本/算子验证与真 f32 指令 bit-exact）。

## 工具链验证

- `emcc`（Emscripten）：未安装。当前链路不需要；P1 如需 C→wasm 单步产物
  或 libm 对齐时再装，属可选阻塞。
- `clang`：Apple clang 21.0.0，`--target=wasm32-unknown-unknown -O3
  -nostdlib -ffreestanding -fno-math-errno -S` 可用（生成伪 WAT）。
- `wasm-ld`：未单独安装（clang `-S` 流程不需要）。
- `wat2wasm`：系统无，但仓库既有方式 `npx --yes --package=wabt@1.0.39
  wat2wasm` 可用（与 `public/experiments/lateral-step.wasm` 同一来源）。
- Node v26.13.1 的 `WebAssembly.instantiate` 正常。
- Unicorn（Python）：本机已装（`pip show unicorn`），oracle 在本机完成，
  无需 nvidia-yes。

构建链（`wasm-src/build.mjs`）：C → clang `-S` 伪 WAT → 规范化脚本
（处理 `.export_name`、`.functype`、`# %bb` 注释、`end_block→end`、
`offset=`、`f32.select→select`、`inf` 常量、`call name→call $name`）→
wat2wasm。

## PoC 结果

运行方式：

```sh
node wasm-src/build.mjs
node experiments/gf3044-core/run-node.mjs --build
npx playwright test tests/gf3044-wasm-core.spec.ts --workers=1 --reporter=line
```

产物 `experiments/gf3044-core/gf3044-core.wasm`：2,721 字节，零 imports，
导出 `memory`、`gf3044StateSize`、`gf3044SteerAttenuate`、`gf3044SteerUpdate`、
`gf3044A39040Surface0`。这不是 239 B 手写 `lateral-step.wasm` 的替代品，
而是 `0xA39040` surface-0 的逐条转写（cotton6 S7：mass 100 kg、grip 49、
maxSteer 10°、constraint 22.8）：

| 场景 | 可核对数值 |
| --- | --- |
| grip 20 m/s 满舵 | front `355.7240905761719` N，yaw `177.86204528808594`，roll `-3.5572407245635986`，cornerDraw `-64.03034210205078` |
| trigger 首步（手算 −100×49×rad(10°)×0.2 = −171.0422667） | rear `-171.042236328125`，linger `0.4000000059604645`，triggerTimer `0.20000000298023224` |
| 低速 2 m/s | 清漂移状态、roll=0、分母 /5 |
| steer 衰减 `exp(−20/22.8)` | `0.07259675115346909`（全速路径） |

## 差分验证与 oracle 对照（P1 已通过）

**本机 Unicorn x86 原生 oracle 已完成，无需远程取证**：

```sh
cd experiments/gf3044-core/native-oracle
node gen-states.mjs states.json
python3 oracle.py states.json native.json
node compare.mjs states.json native.json
```

oracle 直执行原版 x86（ECX=对象指针、栈上传 float dt），只 stub 四类
边界副作用：时间源虚表 `[0x1197208]`（返回 `time_now` ms）、事件/音频
调用 `0x4dd960/0x678630/0x5be750`、以及防御性跳过 `0xa2ee40`（surface
变更事件，本组未触发）与 `0x66c5e0`（drift-event consume，低速分支清
`+0xa9c` 时触发 12 次，属 stub 预期行为）。其余 helper 在映射内真实执行；
front/rear 在 `0xA3A647`（`ebp-0xc/0x8`）与 `0xA3AA4B`（`ebp-0x80/0x84`）
直接捕获内部 f32，不做重构。

结果（`compare.mjs` 输出，按组分开统计，不合并平均）：

- **全部 166 状态 / 3320 次字段比较：bit-exact 3320（100%），0 ulp，**
  **最大相对误差 0**；exp 相关字段（steer 衰减及其下游）单独统计：0 处
  不一致（`gf3044_expd` 与 CRT `exp(double)` 在本组输入范围内 bit-exact）。
- synthetic 120 状态（覆盖 grip/drift/linger/trigger/低速/自动滑移边界）：
  **2400/2400 bit-exact**。
- **高侧滑组（单列）**：46 条城镇高速下坡角 11 遥测状态（s≈3490–3568，
  200+ km/h 入弯、深漂侧滑、外滑 ≈30 m/s）：**920/920 bit-exact**。
  该组覆盖 v_forward/v_lateral/yaw/steer/throttle 的高侧滑工况，未暴露
  surface-1/2 依赖（surface 均为 0）；`rec_*` 中性初值下未发现偏差。

oracle 过程中发现并修复的 C 转写错误（均已在当前 C 文件与重建产物中）：

- `gf_minf` 语义反了（0x603520 = min）。
- surface-0 record 表偏移：基址 `+0xc98`，front add `+0x30`、rear `+0x34`、
  drift mul `+0x38`。
- drift 分支乘法顺序 `(slipFactor × recMul) × force`，不是逐次乘。
- drift roll：flag6B9 时先 `roll ×= −0.35` 再存 `+0x5bc`
  （`drift_intensity = |scaled roll|`）。
- grip roll：`cmp eax,0x2bc / jbe` 是无符号毫秒差。
- corner_draw 在各分支内设置（trigger/drift/linger→0；grip 才计算）。
- `0x3F666667` ≠ `f32(0.9)`（lat-term 除数）。
- exp：原生是 `cvtss2sd → CRT exp(double) → cvtsd2ss`；C 模型改为 double
  degree-16 Taylor + `2^n` 缩放（`gf3044_expd`），oracle 范围内 bit-exact。
- Unicorn 侧：镜像平铺映射、`[0x11971c0]` 堆指针表重放（组件 id→加数表，
  加减数 0x5A）、`+0x5b4` int 毫秒 `<i` 读写。

其余验证（P0 已有）：

- JS f32 参考（`experiments/gf3044-core/reference.mjs`）对 10 万组随机
  f32 状态与 WASM 全字段 bit-exact。
- `npx playwright` 套件（`tests/gf3044-wasm-core.spec.ts`）5/5 通过：
  构建/导出清单、64 输入 steer 衰减 bit-exact、144 状态 bit-exact、
  常数锚点、与生产 TS `lateral-physics` 抓地路径容差对照。
- 措辞口径：C↔JS 参考一致；**C/WASM ↔ 原生 x86 已由 Unicorn oracle
  逐状态对照**（166 状态 bit-exact），不再使用「未与原生函数对照」。

## TS 接线（P1，默认关闭）

- 运行时开关 `VehicleTuning.gf3044WasmKernel`（默认 undefined/off）。启用
  条件：`gf3044WasmKernel === true && gf3044RoadForces === true && grounded`；
  只有 native surface mode 0 走 WASM 力核，mode 1/2（或不支持状态、
  kernel 未装载完成）整体回退现有 `lateral-physics.ts`，开关关闭时
  行为逐位不变（`tests/gf3044-wasm-kernel-entry.spec.ts` 有 bit-exact 断言）。
- `src/game/gf3044-wasm-kernel.ts`：适配层，字段打包/解包复用
  `experiments/gf3044-core/layout.mjs`；`front_grip = FrontGripFactor × 9.8`
  折算、`dt = FIXED_STEP_SECONDS`（0.002）、`time_now = elapsedSeconds × 1000`
  传入内核；输出写回 `driftState`（inputActive/slipDetected/triggerActive/
  triggerTimer/lingerTimer）与 `previousSteerAngle`，corner draw 做原生帧
  → TS 帧的符号映射（`cornerDrawForwardForce = −corner_draw`）。
- `src/game/gf3044-wasm-browser.ts`：Vite `?url` 装载器（独立模块，Node
  测试与无浏览器调用者不会触碰 `?url` 导入）；vehicle 首次需要时惰性
  装载并挂到共享注册表。
- 内核侧钉死的中性值（阻塞点，不猜值）：`flag_6b9 = 0`、`slip_force_640
  = 0`、`miniboost_latch/window = 0`（TS 保持既有 miniboost 时序）、
  `rec_front_add/rec_rear_add = 0`、`rec_drift_mul = 1`。
- 生产入口对照测试 `tests/gf3044-wasm-kernel-entry.spec.ts`：
  - 开关关闭 / kernel 未装载 → 与 TS-only 路径**逐位一致**；
  - 同一状态 WASM on/off：front/rear/lateral/yaw/roll/cornerDraw/
    steer 在约定容差内（力类相对 1e-5，roll 相对 1e-4）；
  - surface 1/2 → 适配层返回 null（回退）；
  - 整车固定脚本 60 substep：kernel on/off 速度/位姿/偏航在容差内，
    且断言 kernel 确实被调用。

## P1 最小工作清单（更新）

1. ~~原生 oracle 取证~~ → **已完成（本机 Unicorn，166 状态 bit-exact）**。
2. ~~exp 对齐~~ → 已换 `gf3044_expd`（double Taylor），oracle 范围内
   bit-exact；若未来输入超出当前范围需复测 CRT 差异。
3. surface 1/2 记录表与 `rec_*` 运行时初值：从 GF3044 二进制构造/初始化
   代码定位，或上 nvidia-yes 实机捕获（oracle 必采项，当前用中性值 0/0/1）。
4. 拆 `0xA387C0`：切出纯牵引/制动子段（去 `0x51d1d0/0x949100/0x9564b0`
   与向量旋转/世界写入）。
5. 整条轨迹验收目标（非本轮门槛）：s≈3546 提前起漂、230 km/h 入弯、
   零碰墙出弯（城镇高速角 11）；需要 TS 参数/输入脚本配合，不在本轮改
   TS 物理参数。
6. 可选：安装 Emscripten/wasm-ld，评估直接 C→wasm 单步链路。

## 阻塞点（需主 Agent 决策）

- `rec_front_add/rec_rear_add/rec_drift_mul`（`0xcb4/0xc98 + mode×0x58` 表）
  的运行时初值尚未从构造/初始化代码定位；当前 oracle 与接线用中性值
  0/0/1。surface-0 接线不受影响，surface 1/2 与实机对齐前需要取证。
- `0x11971c0` 是指向 256 字节「组件 id→加数表」的堆指针（dump 内是捕获
  期堆地址）；oracle 在 `TABLES_BASE=0x03200000` 重放并写回指针。任何
  后续 oracle/实机工具都要初始化该指针，否则空指针读。
- flag6B9（`+0x6b9`）、`+0x640` 滑移力、`+0xadc` miniboost latch 在 TS
  调谐层没有对应物；P1 接线钉为 0 并记录，未猜值。
- miniboost 窗口锁存的手动松开触发步精确时序仍 `inferred`（依赖原生帧
  序列）；TS 侧保持既有 miniboost 行为。
- 事件/音频调用（3 个）与 `+0xa9c` 事件链仍是 stub；对力/力矩输出无
  影响，但完整行为对齐需要实机事件系统 trace。

## 文件清单

- `wasm-src/gf3044_abi.h`：ABI 结构体 + 偏移/常量注释（含 grip ×9.8 契约）
- `wasm-src/gf3044_a39040_surface0.c`：`0xA39040` surface-0 f32 转写
- `wasm-src/build.mjs`：clang `-S` → WAT 规范化 → wat2wasm
- `experiments/gf3044-core/layout.mjs` / `layout.d.mts` / `reference.mjs` /
  `run-node.mjs` / `gf3044-core.wasm` / `count-calls.mjs`：内存布局、
  JS 参考、冒烟脚本、构建产物、调用量统计
- `experiments/gf3044-core/native-oracle/`：`oracle.py`（Unicorn 原生
  oracle）、`gen-states.mjs`、`compare.mjs`、`states.json`、
  `native.json`、`compare-rows.json`（166 状态对照产物）
- `src/game/gf3044-wasm-kernel.ts` / `gf3044-wasm-browser.ts`：TS 适配层
  与浏览器装载器（P1 接线，默认开关关闭）
- `src/game/vehicle.ts`：`gf3044WasmKernel` 开关与回退分支（默认行为
  逐位不变）
- `tests/gf3044-wasm-core.spec.ts`：内核构建/bit-exact/锚点/TS 等价 5 项
- `tests/gf3044-wasm-kernel-entry.spec.ts`：生产入口 on/off 对照与回退 4 项

未提交任何原版二进制字节；反编译整理后的 C/WAT、构建脚本、测试与文档
均在 `wasm-src/`、`experiments/`、`tests/`、`docs/`（P1 接线新增
`src/game` 两个适配文件与 vehicle.ts 开关，不修改默认物理数值）。
