# GF3044 原生姿态 P1

基线 `337dfe718876e2188bab9118728dc8e355ef98a0`。P1 提供原版函数定位、采集契约、离线回放和 ABI v2 草案。`e958d688` 中的 `gf3044_core_shared_attitude.c/.h` 是 `inferred` Web TS 镜像。生产入口继续沿用基线，当前分支没有角色、相机或 WASM 装载代码变更。

## 原生函数与调用顺序

静态证据使用 PE32 已映射快照 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，基址 `0x400000`。下表地址为 VA。所列车辆函数均为 x86 `__thiscall`，`ECX=kart`，`dt` 为 f32 秒。`0xA34B40(kart, nowMs)` 在普通车辆分支以最多 2 ms 拆步，奇数帧差的最后一子步为 1 ms。

| 原生调用或字段 | 可确认的契约 | 证据 |
|---|---|---|
| `0xA2E4E0`，`0xA2E533–0xA2E59A` | 车型初始化从 `rootBounds` 算 `+650/+654` 半宽半长。`0xA30AB0/0xA30C96/0xA30DE8` 是 `0xA30930` 范围内的尺寸消费者。四轮路面探测入口另有直接证据。 | asm，[既有几何 oracle](gf3044-support-geometry.md#原生-oracle) |
| `0xA35205 → 0xA37240(kart, dt)` | `+AF4/+B00` 分别移入 `+5FC/+608` 后清暂存，清 `+B10`。`0x660500` 按列提取 `+9C` basis，缓存右轴 `+A38`、上轴 `+A44`、前轴 `+A50`，更新 `+A5C/+A60/+A6C` 速度投影。 | asm |
| `0xA3521D → 0xA37420(kart, dt, specialMode) → AL` | 循环调用 `0x969720(scene, hit*, origin*, direction*, flags)`，用 `kart+68` 取场景。该函数比较 `0x9682D0` 与 `0x969620` 返回的候选，返回 `0/1/2`。`hit+0x00/+0x0C` 是点和法线。车辆函数写 `+9C4` 四个接触字节、`+994` 四法线、`+9C8` 命中法线的算术平均、`+9D4/+9E4` 压缩和压缩差。`+188` 与返回 AL 表示任一轮命中。`+AE8` 先暂存旧 `+188`，退出时写成首触地边沿。特殊车辆分支随后可在 `0xA35230` 清该边沿。 | asm，ghidra，Unicorn 跑实际探测消费者，以给定四个 scene hit 代替引擎查询 |
| `0xA3527A → 0xA38550(kart, dt)` → `0xA387C0` → `0xA39040` | 在普通模式，`AL != 0` 或 `+DB0 != 0` 进入支撑与有地驱动。`+794/+798/+79C` 供弹簧和两向阻尼，压缩差除以 dt。正轮载乘接触法线与车身 up 的点积，沿 up 写世界力 `+5FC`。局部轮臂 `(signX*halfWidth, -signY*halfLength, 0)` 和垂直轮载叉积乘 f32 `0.1`，加到局部力矩 `+608`。末尾加 `+5EC × decoded(+644)`。横向力随同一门控在当步恢复执行。 | asm，ghidra，独立轮载合成向量 |
| `0xA352FF → 0xA3B990(kart)`，之后 `0xA3530C → 0xA3BBA0(kart, specialMode)` | 普通无命中且 `+DB0 == 0` 的分支清 `+A74/+A7C/+A88`，加空中力与角阻尼。`0xA3BBA0` 在两分支之后累加阻力。抓地重新启用与漂移状态重新进入是两个事件。 | asm，ghidra。实车落地时的 `+A74/+A7C/+A88` 和路面记录待 trace |
| `0xA35360 → 0xA3BF10(kart, dt)` | `+B2C` 加入 `+5FC`。力检查后执行 `v(+C0) += (F / decoded(+644)) × dt`。角速度三轴自 `+CC` 开始，`+D4` 为第三分量。`+944` 原始 3×3 先与 ω 相乘，再把 `ω × (+944 · ω)` 从 `+608` 扣除，经同一矩阵和 dt 积到 `+CC`。`0x6788A0` 的索引决定矩阵乘序，回放按原始 9 个 f32 写入。`+944` 系数来源与标定沿用原始数据，字段物理名待实车确认。 | asm，ghidra，独立运动向量 |
| `0xA3545E → 0xA3C250` → `0xA3CF80` → `0xA3DE90`（中间含计时和状态调用）→ `0xA35545 → 0xA3E030(kart)` | 普通路径在运动更新后处理静态/动态碰撞。`0xA3E030` 对 1–3 个探轮命中的情况对缺轮作偏移复探，若补齐四轮，给 `+C8` 加 `0.18f`。此段可影响姿态函数读到的速度。 | asm。碰撞、补探几何和顺序的活动分支待 trace |
| `0xA35558 → 0xA3E2B0(kart, dt)` | 普通位置/姿态积分。`0xA3E3EB` 累加 `position(+90) += v(+C0) × dt`。`0xEB8D00` 把 `+9C` basis 转成临时 **wxyz**，`0xA2D230/380/530` 做 `q += (q × [0,ω]) × (dt/2)`，`0xA2D8D0 → 0xA04B20` 归一化并写回 basis。`0xA3E50D–0xA3E66C` 允许最多四次重算，只减小 `+CC/+D0`，前三次乘 `0.1f`，末次清零，直到 basis up 的 Z 分量达 `0.5f`。`+AF0` 或模式 4/6 会跳过这段。`0xA26110` 的 scale 类别 1 还会在积分前清 `+CC/+D0`。 | asm，ghidra，非零 yaw 与倒置重算向量逐元素 bit-exact |
| `0xA35415 → 0xA3C050(kart, dt)` | 车辆模式 2/3 在该分支更新位置。姿态仍使用四元数积分辅助函数，模式 3 读取 `+B9C` 然后组合 `+B78` 写 `+9C`。普通 `0xA3E2B0` 的限制不能直接套用到此处。 | asm，未纳入本轮复演 |
| `0xA6CC20(camera, nowMs, outPos*, outBasis*, outFov*)` | `ECX=ChaseCameraman`。目标位置 `+90`、行主序 basis `+9C`、速度 `+C0`、尺度 `+220`。vtable 静态槽已定位。该 VA 不是车辆 `0xA34B40` 的直接调用；按实际 camera writer 和目标采样序号关联，不把每个车辆子步强制当成 camera 帧。 | asm，ghidra，合成靶场下执行原版 ChaseCameraman。运行中的 writer、阶段与父帧关系待同版 trace |

倒置合成向量经过限倾后，basis 仍倒置而相应角速度归零。这验证了限倾的回退行为，落地时如何恢复要看接触力和实机分支。`0xA3E2B0` 开头使用均值法线 `+9C8` 的速度修正需要 `+1D0==2 && +63C && decoded(+AC4)>0`。它与无条件把车身 up 投到地面法线不同。常规四轮力在 `0xA38550` 通过接触法线影响荷载和后续角速度。本轮没有定位出独立的通用「落地时重置姿态」函数。判别实验见下。

## 判别实验与采集缺口

- 同车同坡录最后一个空中步、首个 `+188:0→1`、后 200 ms。记录 `0xA35222` 的 AL、`+188/+AE8/+DB0`、各轮 `0x969720` 调用入口与原始命中返回、`+994/+9C4/+9C8/+9D4/+9E4`。同时记录 `+18C` 对应的可重定位选面/材质 ID，区分补探和主探。单记录最后一帧的 `grounded` 无法重建首个恢复的阶段。
- 在 `0xA38550`、`0xA3BF10`、`0xA3E2B0` 前后逐子步采 force、torque、位置、速度、`+CC/+D0/+D4`、九个 basis 原始字、`+944` 与解码标量。记录 `+1CC/+1D0/+63C/+AF0/+AC4` 和 `+A74/+A7C/+A88`。比对普通与指定面或跳板模式，分别判断「支撑力恢复」「速度定向」「姿态限倾」和「漂移仍活跃」。在 `0xA3E4F1` 和 `0xA3E59A` 记录进入/重写次数，可区分真实的法线修正和纯限倾。
- 同一会话在实际相机 writer 的入口/出口记录 class/vtable/slot、`now_ms`、目标车辆及已提交子步、目标原始 basis 与速度、相机原始 9 个矩阵字、位置、FOV、内部状态及效果条件。如果实车 writer 不是 `0xA6CC20`，按独立地址定位后再扩 oracle。只按 `Date.now()` 对齐的 P3563 行用于代理观测。

## Trace 合同 `gf3044-native-attitude-trace/v1`

[逐行 JSON Schema](../experiments/gf3044-native-attitude/trace.schema.json) 和 [跨行校验器](../experiments/gf3044-native-attitude/trace.py) 共同定义格式。一文件一个车辆/比赛 epoch，先写 header，再写连续 post step。暂停无物理步，复位/重开另起文件。原始记录可另存，写入本 schema 时保留来源 SHA-256 和版本。`source_sha256` 对实车为采集来源归档哈希，另在 `provenance` 明确可执行文件和映射快照哈希、赛道/车/线路、hook 版本以及本次 `imageBase`。

- `step`、`sim_ms`、`frame` 是 u32。`sim_ms` 是子步结束的模拟时刻，非墙钟。`fixed-2ms` 拒绝 1 ms；`native-ms` 允许帧尾 1 ms，保留真实的帧划分。下采样的 P3563 用 `proxy-sparse`；其 `sim_ms` 为代理观测时间，跳号保留。`dt` 是秒，可写原始 f32 `0.0020000000949949026` 或等价 JSON 字面值。`input_bits` 采用采集归一位掩码 `0` 油门、`1` 刹车、`2` 左、`3` 右、`4` 漂移、`5` N₂O。其它位保留，原始键沿并存。
- 车辆位置与速度用原生世界 `(X,Y,Z)`，米与 m/s，Z 向上；角速度用车体三轴 rad/s。`basis` 为 `+9C..+BC` 同序 9 个 f32，行主序，列 `[right, back, up]`。`quaternion` 是以同一数值矩阵计算的 Hamilton `xyzw`，不转置，先取最大分量稳定求解，再归一，令 `w >= 0`，`w` 为零时首个非零 xyz 为正。需要原始字比较时使用 `basis`；四元数是可视化诊断值。Web 世界转换位置/方向时使用 `(X,Z,-Y)`，渲染的局部轴变化单独定义并验符号。
- `wheels` 顺序按 `0xA37420` 原生 probe index 0–3，`contact` 布尔值、`compression` 为米、`support_height` 为命中点世界 Z，miss 为 `null`；原始撞面数据放 `x86.probe.hits` 或独立原始附件。`support_normal` 是有效轮法线均值的单位化表示，普通空中步为 `null`。原生未单位化的均值另见 `x86.probe.expected_normal`。`was_grounded` 来自本子步之前的 `+188`，`landing = !was_grounded && grounded` 是观测边沿；比较特殊分支实际 `+AE8` 时保留原始采集值。
- `camera` 包含 `writer_va`、世界位置、可选原始 basis、派生 `xyzw` 和以度为单位的 `fov`。`updated=false` 表示持有前一子步的观测，字段必须完全相同。首次输出前可为 `null`。同版要求核心车辆字段齐全；代理和合成可在缺测时填 `null`，不可用零伪造测量。
- `x86` 是可选的函数边界快照。`probe` 指 `A37420` 前的实际参数和四次 `969720` 返回，`loads` 与 `probe` 放在同一行，复用 probe 的输出并从 `A38550` 入口补已累加力和力矩。`motion` 是 `A3BF10` 的独立前后状态，`inertia` 保存 `+944` 原始顺序，`extra_force` 对应 `+B2C`。`attitude.state` 是碰撞与补探后的 `A3E2B0` 入参，顶层 pose 字段对应其出口。`probe_normal` 为进入姿态函数前的未归一 `+9C8`，`cached_right` 是早先缓存的 `+A38`，`model_scale` 是 `+20C`，`probe.scale` 是 `+218`。`camera` checkpoint 的目标字段来自调用实际读取的对象，`before` 记录 `+80/+90..+B8`，以 `null` 从会话开头或上次输出连续运行。`orientation_wxyz` 在这个字段名下保留内部原始顺序。无 checkpoint 的行经校验后输出空 stages。

## ABI v2 草案

以原生 **basis** 为运算和传输权威。原 ABI v1 六辆车仍在 `0x20000 + 588 × slot`。提议将 6 × 192 B 姿态 sidecar 放在 `0x22000`，范围 `[0x22000, 0x22480)`，避开 ABI v1 诊断 `0x20F10`、事件 `0x21000`、影子姿态实验 `0x21200` 和场景控制 `0x23000`。全部字为小端 32 位，所有地址是 WASM 线性偏移。

| 偏移 | 字段 | 类型和空间 |
|---|---|---|
| `0x00` / `04` / `08` / `0C` | `step` / `epoch` / `valid` / `input_bits` | u32，`valid=1` 表示已发布 |
| `0x10` / `14` | `contact_mask` / `previous_contact_mask` | u32，位 0–3 为原生探轮顺序 |
| `0x18` / `1C` / `20` / `24` | `grounded` / `was_grounded` / `landing` / `support_valid` | u32，值 0 或 1 |
| `0x28` / `34` | `position` / `velocity` | f32×3，原生世界 m 与 m/s |
| `0x40` | `basis` | f32×9，原生行主序 |
| `0x64` | `angular_velocity` | f32×3，车体 rad/s |
| `0x70` | `torque` | f32×3，车体 N·m，最终扭矩来源待同版实车确认 |
| `0x7C` / `8C` | `compression` / `previous_compression` | 各 f32×4，米 |
| `0x9C` | `support_height` | f32×4，原生世界 Z；mask 为 0 的轮对应字清零 |
| `0xAC` | `support_normal` | f32×3，原生世界，单位向量，未命中清零 |
| `0xB8` / `BC` | `dt` / 保留 | f32 秒 / u32 写零 |

草案导出 `core_attitude_version() -> 2`、`core_attitude_offset(slot_ptr) -> i32`、`core_attitude_size() -> 192`。由 `core_step` 发布同一步的姿态与接触，在独立的边界 `core_get_attitude_quaternion(slot_ptr, out_ptr)` 可导出派生 `xyzw` 给观察者。所有接受槽指针的导出验证 `ptr == 0x20000 + 588*i`、`0 <= i < 6` 及目标完整区间。派生输出要求可写 16 B、4 B 对齐并避开 ABI 内部区，失败返回错误且无部分写入。

接管后 WASM 对每个子步只发布一次完整状态。宿主提交按键、配置和场景，不回写姿态；渲染和相机读同一个 `epoch/step`。`core_reset_at` 清该车历史、两套 contact mask 和 landing，设新 epoch、identity basis 与零角速度，标 `valid=0`。由首次有效的支撑结果同时建立上一状态与当前基线，避免首样本就发落地事件。暂停不发布；重开重新 seed。导入、场景数据、版本或子步失败时在可重启边界保持或切回 TS 整车 writer，角色与相机采用同一份已提交快照。不能在同一子步由两侧拼写物理输出。ABI 仅为草案，当前无导出、接管或新 URL 开关。

## 验证边界

回放直接执行以上 GF3044 x86 边界，场景边使用捕获命中、受保护标量用捕获解码值，浮点 `sqrt` 和相机 effect/target/predicate 边界复用既有 Unicorn shim。运行 `0xA34B40` 全帧、`A3C050`、碰撞后补探、跨对象指针、跨帧落地抓地与活动相机 writer 仍待证。`gf3044-live` 标签须附可追溯快照，不等同于完成游戏整段回放。复现命令和分阶段验收见 [原生移植工作流](gf3044-native-port-workflow.md)。

## 姿态 WASM 窄纵切

`?gf3044WasmAttitude=1` 在普通 F5 起跑时延迟下载独立 `.wasm`，加载就绪后对真实车辆的各子步执行 `0xA3BF10 → 0xA3E2B0`。两段数学由 [C 转写](../wasm-src/gf3044_native_attitude.c) 实现，保留 f32 舍入顺序、`+944` 的两次矩阵乘法、basis 与临时 wxyz 互转、surface-2 速度分支和四次限倾回退。Node 用阶段掩码 `1`（速度）、`2`（姿态）和 `3`（顺次）分别与 Unicorn 比较。连续执行时不插入碰撞、补探或道具处理。

[独立 ABI v1](../wasm-src/gf3044_native_attitude_abi.h) 是 208 B 的同步暂存槽，和上面的共享 core ABI v2 草案独立。导出 `gf3044NativeAttitudeVersion/Size/Offset/Step`。输入使用原生 Z-up，basis 行优先、列为 `[right, back, up]`，角速度为 `+CC/+D0/+D4`。阶段成功写回位置、basis、速度、角速度，并消费原生 surface pending 位。无效输入或非有限结果拒绝发布。接地和轮接触位预留用于后续支撑链。

浏览器以 **compute-only** 模式运行。宿主从 Web 坐标按 `(x,-z,y)` 转到原生世界；以 `[right,-forward,up]` 组列。TS 提供接触、`rideHeight + supportDisplacement`、已有轮胎/悬架/重力/阻尼与 Web 纠偏力矩，`+944` 暂用 Web 对角惯量，原生 surface/车型特殊模式在浏览器中置普通值。WASM 输出仅从 `kartGame.gf3044NativeAttitudeStats()` 读取。正常驾驶、落地、碰撞和相机仍由既有 TS 路径控制。断包、损坏模块或 ABI 不匹配由 TS 继续开车。浏览器 800 步同输入检查中，影子开关两侧的 TS 逐步快照一致。

```sh
# CLANG 指向带 wasm-ld 的 clang，本次使用 WASI SDK 27。
CLANG=/path/to/wasi-sdk/bin/clang node wasm-src/build-native-attitude.mjs
exp=experiments/gf3044-native-attitude
python "$exp/wasm_vectors.py" "$EVIDENCE/synthetic-vectors.json"
node "$exp/compare-wasm.mjs" "$EVIDENCE/synthetic-vectors.json" "$EVIDENCE/synthetic-compare.json"
# 同版 trace 到位后，使用 schema v1 中的 motion/attitude checkpoint。
python "$exp/wasm_vectors.py" "$EVIDENCE/native-vectors.json" --trace "$EVIDENCE/native.jsonl"
node "$exp/compare-wasm.mjs" "$EVIDENCE/native-vectors.json" "$EVIDENCE/native-compare.json"
```

合成样本 1,210 个向量，18 字暂存结果共 21,780/21,780 逐位一致，其中速度单阶段的 4,848 字为原样保留的 position/basis。相对 GF3044 live trace 的报告单独输出原始 basis 的逐步绝对误差及 ULP、首个分歧步和 ±200 ms 落地窗口。`A37420/A38550`、实际 native surface/车型字段、`A3C050` 模式 2/3、积分间碰撞和动态接触、同版相机输出仍待独立核对。

同版 `diagnostic_fixed.jsonl` 的 2,034 条 `A39040` 入口快照可用 `wasm_vectors.py --lateral-diagnostic` 当姿态求值输入。WASM 与 Unicorn 共 36,612 个输出字逐位相同。所有采样均接地，日志没有 `A3E2B0` 出口，也没有起跳或落地观测，不能用于比较实车输出或判定收敛。
