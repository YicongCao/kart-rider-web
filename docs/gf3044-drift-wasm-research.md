# GF3044 漂移物理「反编译 C → WASM 共享核心」P0 可行性研究

范围：方案 C 的 P0 阶段。目标是把原版 `0xA39040`（横向力/横摆力矩）surface-0
路径整理成可编译 C，编译为 WASM 力核，在 Node/Web 中执行并输出可核对数值。
完整方案与验收口径见 `DRIFT-CURVE-PORT.md`。

## 结论（go / no-go）

- **`0xA39040` surface-0 路径：go。** 可以在 P1 抽成纯力核（本 PoC 已实现
  surface-0 全分支的 f32 WASM 版本），前提是 TypeScript 侧接管输入采样、
  时间源、事件回调和世界坐标写入；surface 1/2 记录表与 `rec_*` 默认值需要
  原生 oracle 取证后才能补齐。
- **`0xA387C0`（牵引/制动/驱动）：P0 不可纯化（no-go as pure core）。**
  依赖输入/游戏相位查询（`0x51d1d0`、`0x949100`、`0x9564b0`）与向量旋转、
  世界坐标写入，必须先拆出纯子段。P1 再处理。
- **`0xA34B40` 整帧函数：明确排除**（164 条 call / 93 个直接目标，
  不在首期范围）。

## 证据盘点

本机（`/private/tmp/`）已有：

- GF3044 内存重建 PE：`/private/tmp/gf3044_dump.bin`
  - SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`
  - image base `0x400000`；代码段 RVA `0x1000`、文件偏移 `0x1000`，
    文件偏移 = VA − `0x400000`。
- 反汇编：`/private/tmp/rea/A39040.asm`（2,620 行）、`A387C0.asm`、`A34B40.asm`
- Ghidra 伪代码：`/private/tmp/rea/out/A39040.c`、`A387C0.c`、`A34B40.c`
- Ghidra 工程：`/private/tmp/rea/proj/gf.rep`、`gf.gpr`
- 旁证：`work/rea/p3563_drift_physics.md`（P3563 `B53F80` 同构函数，
  偏移不同，可用于交叉核对语义）

缺失项（明确列出，未用猜测补全）：

- 本机没有 GF3044 原生函数 oracle：没有 Frida/调试器对 `0xA39040` /
  `0xA387C0` 的同帧力/力矩 trace；现有实机 fixture 只含速度计抽样，
  不含力样本。因此全部差分验证未与原生函数逐状态对照（见下文）。
- surface 1/2 的记录表（`this+0xcb4`/`this+0xc98`，按 `mode*0x58` 索引）
  未解码；其运行时初值 `rec_front_add/rec_rear_add/rec_drift_mul` 未捕获。
- `0x6684c0`、`0x4dde00` 等 helper 未单独重建为具名函数，其语义已按
  asm 在调用点折叠进 C 转写（P1 审计项）。

## 函数边界与调用约定

### `0xA39040`（横向力/横摆力矩）

- 签名：`void __thiscall FUN_00a39040(this /*ECX*/, float dt /*[ebp+8]*/)`，
  结尾 `ret 4`。无寄存器返回值；力/力矩/状态全部写回对象内存
  （前端 `+0x5fc`、后端 `+0x608`、yaw/roll 等），本 PoC 改为由导出函数
  写回平铺结构体中的输出字段。
- 调用量：capstone 汇编中 244 条 `call`，61 个唯一直接目标，另含
  `call eax`×3、`call edx`×1、虚表间接 `call [0x1197208]`×2（时间源，
  即 GetTickCount 类调用）。
- surface-0 主路径依赖的数学/状态 helper（已按 asm 折叠进 C 转写）：
  - `0x603520` / `0x603500`：min/max（minss/maxss 语义，纯函数）；
  - `0x6684c0`：两分量乘积 getter（ECX 指向组件对象，本函数内用于
    `this+0xa60`，即 v_lateral 分量平方）；
  - `0xA434E0`：转向输入幅值 getter（实读 `+0xa20`）；
  - `0xA43410`：最大转向角 getter（`+0x6ec` × π / 180）；
  - `0x67DDD0`：油门输入 getter（shim 为 `throttle` 字段）；
  - `0xA43810`：f32→double 包装后调 x87 CRT `exp`；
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
普通 grip；公共尾部写 yaw torque（0.5×front − 0.5×rear）、corner draw
（−|front+rear|×0.18，flag6B9 下 ×0.35 进 `+0x5bc`）与 miniboost 窗口锁存。

### `0xA387C0`（牵引/制动/驱动）

- 签名：`void __thiscall FUN_00a387c0(this, float param)`，`ret 4`。
- 调用量：70 条 `call`，18 个唯一直接目标。
- 不可纯化的原因：直接依赖 `0x51d1d0`（游戏状态/相位查询）、`0x949100`、
  `0x9564b0`（输入/模式查询）、`0x660130`（矩阵组装）以及向量旋转与世界
  坐标写入；P0 不拆。P1 需先切出纯牵引/制动子段再移植。

## ABI 与内存模型

- TS 侧把 `gf3044_state`（49 字段 × 4 字节 = 196 字节，`gf3044StateSize()`）
  打包为 f32 平铺结构写入 WASM 线性内存，调用 `gf3044A39040Surface0(ptr)`，
  再从内存读回。模块导出 `memory`，零 imports，不依赖 DOM/Three.js/libc。
- 关键原生偏移（与 `gf3044_abi.h` 一一对应）：mass `+0x970`、front `+0x74c`、
  rear `+0x750`、triggerFactor `+0x6fc`、triggerTime `+0x708`、slipFactor
  `+0x714`、lean `+0x72c`、steerLean `+0x730`、cornerDraw `+0x740`、
  maxSteer `+0x6ec`、constraint `+0x6f0`、steerFactor `+0xb38`、
  v_forward `+0xa5c`、v_lateral `+0xa60`、yaw `+0xd4`、surface `+0x1d0`、
  driftInput `+0xa74`、linger `+0xa78`、trigger `+0xa88`、triggerTimer
  `+0xa8c`、driftCnt `+0x5b0/0x5a8/0x5b4/0x5b8`、intensity `+0x5bc`、
  driftEvent `+0xa9c`、miniboost `+0xadc/+0xad0`、flag6B9 `+0x06b9`、
  steer `+0xa24/+0xa28`。
- **Grip 语义差异（关键）**：GF3044 原生是 `mass × grip` 直接相乘，没有
  P3563 的 ×9.8；×9.8 已折叠进 grip 字段值。flat ABI 中 `front_grip` 应传
  49（5×9.8），而不是 5。
- getter `obj+8`：`0xA434E0` 等 getter 实读组件对象第二个字，值语义等同
  flat 字段值（已按 asm 核对）。
- 常量（f32）：`0.0/1.0/-1.0/0.5/2.0/5/10/15/0.9/0.99/1.14/1.08/1.2/0.11/
  0.002/0.004/0.18/0.35/0.2`、π=`0x40490fd8`、`180`。
- 全链路 f32 语义；JS 参考实现先将输入 f32 量化，避免 JS double 除法/
  sqrt 的输入未量化与双舍入问题（对 f32 操作数，`Math.fround(a op b)`
  经 200 万随机样本/算子验证与真 f32 指令 bit-exact）。

## 工具链验证

- `emcc`（Emscripten）：未安装。P0 不需要；P1 如需 C→wasm 单步产物或
  libm 对齐时再装，属可选阻塞。
- `clang`：Apple clang 21.0.0，`--target=wasm32-unknown-unknown -O3
  -nostdlib -ffreestanding -fno-math-errno -S` 可用（生成伪 WAT）。
- `wasm-ld`：未单独安装（clang `-S` 流程不需要）。
- `wat2wasm`：系统无，但仓库既有方式 `npx --yes --package=wabt@1.0.39
  wat2wasm` 可用（与 `public/experiments/lateral-step.wasm` 同一来源）。
- Node v26.13.1 的 `WebAssembly.instantiate` 正常。

构建链（`wasm-src/build.mjs`）：C → clang `-S` 伪 WAT → 规范化脚本
（处理 `.export_name`、`.functype`、`# %bb` 注释、`end_block→end`、
`offset=`、`f32.select→select`）→ wat2wasm。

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

## 差分验证与 oracle 对照情况

**未与原生函数逐状态对照**：本机没有 GF3044 原生 force oracle（Frida/
调试器/trace 均无；实机 fixture 只有速度计抽样，无同帧力样本）。因此下列
结果只证明「C 转写 ↔ JS 独立重译」和「常数级手算锚点」一致，不证明
与原版 x86 逐状态一致；这是 P1 的原生对照项。

- JS f32 参考（`experiments/gf3044-core/reference.mjs`）对 10 万组随机
  f32 状态与 WASM 全 49 字段 bit-exact（0 处不一致）。
- `npx playwright` 套件 5/5 通过：构建/导出清单、64 输入 steer 衰减
  bit-exact、144 状态 bit-exact、常数锚点、与生产 TS `lateral-physics`
  抓地路径容差对照（TS 为 double 精度且有意保留 P3563 差异，仅做公式级
  容差校验）。
- 最大绝对误差：对文档常量锚点 ≤ 3.1e-5（trigger rear，f32 舍入）；
  非 bit-exact 的来源只有 expf（见下）。

### 已知偏差与审计点

- **expf ulp**：原生走 x87 CRT `exp(double)`；本核用 f32 Taylor（每步
  `Math.fround` 对齐）。与 CRT 的实现差异在 ±1–2 ulp 级，导致含 exp 的
  输出（steer 衰减、front/rear 力）可能非 bit-exact。剔出 exp 因子后其余
  全部 bit-exact。P1 若要求 exp bit-exact，需换成与 MSVC CRT 一致算法。
- surface 1/2 路径返回 `GF3044_KERNEL_SURFACE_UNSUPPORTED (-1)`；
  `rec_*` 三个字段在 surface 0 默认取 0/0/1（运行时初值未捕获）。
- 事件/音频调用为计数器 stub；世界坐标应用交给 TS 积分器。
- miniboost 窗口锁存在手动松开触发那一步的精确时序依赖原生帧序列
  （C 注释已标注）。

## P1 最小工作清单

1. 原生 oracle 取证（nvidia-yes/Frida）：≥100 组同状态输入对照
   `0xA39040`，捕获 `rec_*` 默认值、surface 1/2 记录表、事件行为、
   `[0x1197208]` 时间源语义。
2. exp 对齐：确定 CRT `exp(double)` 位级行为，替换 f32 Taylor。
3. 拆 `0xA387C0`：切出纯牵引/制动子段（去 `0x51d1d0/0x949100/0x9564b0`
   与向量旋转/世界写入）。
4. TS 集成：ABI 封装（写内存/读回）、与现有 `lateral-physics` 行为差异
   评估与回退开关、每帧 memcpy 开销评估。
5. 可选：安装 Emscripten/wasm-ld，评估直接 C→wasm 单步链路。

## 阻塞点（需主 Agent 决策）

- 「未与原生函数逐状态对照」的验收缺口只能靠远程取证（GF3044 二进制
  目前在 nvidia-yes 上）或 Frida trace 关闭；需要主 Agent 安排取证窗口。
- surface 1/2 记录表与 `rec_*` 初值同样依赖实机取证。
- 若验收要求 exp 位级一致，需要先拿到 CRT `exp` 的实现版本信息。

## 文件清单

- `wasm-src/gf3044_abi.h`：ABI 结构体 + 偏移/常量注释
- `wasm-src/gf3044_a39040_surface0.c`：`0xA39040` surface-0 f32 转写
- `wasm-src/build.mjs`：clang `-S` → WAT 规范化 → wat2wasm
- `experiments/gf3044-core/layout.mjs` / `reference.mjs` / `run-node.mjs` /
  `gf3044-core.wasm`：内存布局、JS 参考、冒烟脚本、构建产物
- `tests/gf3044-wasm-core.spec.ts`：5 项验证

全部改动仅在 `wasm-src/`、`experiments/`、`tests/`、`docs/`；未改
`src/game` 生产路径，未提交任何原版二进制字节。
