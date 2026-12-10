# 镜头（漂移镜头不一致）调研笔记 — 定案：WASM 移植原版相机更新逻辑

TS 只把 WASM 输出的相机位姿（position/target/roll/pitch/fov/yaw）挂到 Three 相机，
不做参数拟合。本笔记按【实现规格 + 证据】收敛。

## 1. 量化证据（同工况：城镇高速首弯漂移，参考片 TIME 4.99–6.59）

方法口径见 `data/camera-quantification.json`：

- **参考片**（`BV1aXfJBREz6.mp4`，1280×720 有效区 x160–1120，30 fps，天空分割求地平线）：
  - 地平线 y：37–123 px（对应俯仰摆动；按 vFOV 50°/55°/60° 估 pitch 摆幅 5.6°/6.1°/6.6°）；
  - 地平线斜率（roll 代理）：min −5.84°、max +4.63°、std 2.14°。
- **Web 当前 main `944c96ec`**（含 c6edab4f 漂移弹簧，`camera-probe-v2.mjs` 实跑
  first-drift，960×720，约 60 fps）：
  - camRoll 0–4.97°，std 1.83°；camPitch −16.58°…−13.8°（摆幅 2.78°）；
  - 地平线 168.5–198.7 px（原版最深 37 px）；FOV 61.5–62.6°。
- **Web c6edab4f 前**（12-09 21:20 遥测）：camPitch −15.74°…−13.26°，roll 恒 0。
- yaw 跟随滞后（旧报告 `docs/playtests/town-highway/drift-camera-gf3044.md`）：Web 漂移中
  跟随“移动方向”误差 ≤2.8°，松漂后低通（7.0/s）峰值 +10.5°、约 0.3 s 恢复；原版同
  工况的 yaw 滞后尚无逐帧数据（需 P3-A，见 §5）。

结论：差异既有“参数量级差”（原版 pitch 摆幅 5.6–6.6° vs Web 2.8°；原版 roll
±5.8°/std 2.14° 带明显振动成分 vs Web 单向 bank 0–5°；原版地平线可压到 37 px），也有
“结构差”（原版摆动/振动是漂移状态连续驱动的高频响应，Web 是 c6edab4f 手工加的两个
临界阻尼弹簧）。按已定口径不再调参，直接移植原版更新逻辑。

## 2. 静态定位证据与局限（GF3044 dump）

### 2.1 已定位（asm/字节级证据）

- ChaseCameraman 类注册构造 stub：**`0xa74850`**（`push 0; push 0xa74500; push
  0x117acd4; push <TD 0x1030f10>; mov ecx, 0x1182cac; call 0x4e7240`），注册结果写入
  全局槽 **`0x1194904`**。同族注册 stub：FinalCameraman `0xa69540`、ReCameraman
  `0xa69580`、SpotCameraman `0xa695c0`、Attach `0xa74810`、Drive `0xa74890`、
  Face `0xa748d0`、Fixed `0xa74910`、Gaze `0xa74950`、KartRe `0xa74990`、
  MoveTo `0xa749d0`、Side `0xa74a10`、SoftSurround `0xa74a50`、Surround `0xa74a90`、
  Top `0xa74ad0`。类名字符串 TD 见 `/tmp/gf3044_strings.txt`。
- 车辆帧链：车辆对象 vftable 基址 **`0x102f928`**，槽 `+0x30` = 帧函数 **`0xa34b40`**
  （`A34B40.asm`/`out/A34B40.c` 已有）；相邻槽 `+0x34` = `0xa35ba0`。帧链内
  牵引 `0xa387c0`、横向力 `0xa39040`（P1 已 oracle）。

### 2.2 静态局限（必须写明的证据）

- GF3044 dump 的 `.rdata` 类指针区被壳加密：ChaseCameraman 的 TD 字符串 VA
  `0x1030f10` 唯一引用在注册 stub `0xa74864` 的立即数里；COL/vftable 数据字节为
  高熵密文（stub 引用的 `0xa74500` 处 dword 序列 `55 8b ec 51…` 是代码不是表；
  全局槽 `0x1194904` 处为 `0x27520569` 密文，运行时才解密）。
- 因此 **vftable 槽位（含每帧相机更新函数地址）无法从本 dump 静态读出**。P3563
  解包镜像同样受壳（`pfzfkeis` 段），TD `0x125af34` 的引用 `0xb90514` 落在代码区
  （假阳性），不能交叉恢复。
- 原版相机更新“是否在 0xA34B40 帧链内”：帧链内无对 cameraman 的直接调用（A34B40
  的 164 个 call 无相机函数特征）；相机更新应在游戏主循环的渲染前阶段，与车辆帧
  同帧先后执行。该帧循环函数本身也在壳化数据区，静态无法圈定入口。

### 2.3 P3-A 动态取证（一次性成本，做完后本规格落地）

1. 实机在 `0xa74850`（ChaseCameraman 注册）下断，跟踪注册返回的 factory 对象与全局槽
   `0x1194904`，解出 vftable 指针；
2. dump vftable 槽位（预计 20–40 个），对其中每帧调用的 update 槽下断，抓
   this+offset 字段（相机位姿/FOV/目标点/弹簧状态）逐帧 trace；
3. 在 `0xa34b40` 帧函数出口与相机 update 入口各取一次时间戳，确认同帧调用顺序；
4. 同帧同时抓车辆状态（沿用 P3-A 的 A39040 状态 166 字段口径）供 oracle 建 fixture。

## 3. WASM 实现规格（方案：按原版内存布局在 WASM runtime 模拟）

耦合评估：原版相机依赖车辆对象（pos/yaw/slip/speed/drift 相/boost）与时间源，耦合度
与 A39040 同量级，**不需要**把整个 D3D/相机对象链搬进 WASM。按主 Agent 口径采用
“原版内存布局模拟”：在 WASM 线性内存里开辟一段与原版 this 布局同构的相机状态块，
每帧由 TS 写入车辆输入、WASM 执行原版更新公式、TS 读回位姿。

### 3.1 状态块（WASM 内存布局，偏移对齐原版待 P3-A 确认）

```text
[in]  dt_ms f32          [in]  kart.x/y/z f32×3
[in]  kart.yaw, speed, vLat, slipAngle f32
[in]  driftPhase u32, boostKind u32, grounded u32
[in]  routeGrade f32（路线坡度采样）
[state] camera position/target/fov/yaw/roll/pitch + 原版弹簧状态槽（每字段原版
        this+offset 对齐，首期按 P3-A trace 结果定）
[out] posX/Y/Z, tgtX/Y/Z, roll, pitch, fov, yaw  f32（追加在尾部，ABI v2）
```

宿主接口（导入函数，参照 `gf3044-wasm-kernel.ts` P1 约定）：
`time_now_ms() -> u32`、`sqrt/sin/cos/atan2/exp`（或 kernel 内自实现）、
`route_grade_sample(x,z) -> f32`（坡度查表，也可作为输入数组拷入）。

### 3.2 移植步骤

1. P3-A 取证（§2.3）→ 得到原版相机 update 地址与字段语义；
2. Ghidra 反编译 → 清理为纯 C（去掉 D3D/渲染调用，保留数学），编译 C→WASM
   （沿用 `experiments/gf3044-core` 构建链）；
3. Unicorn 原生 oracle：用实机同帧车辆状态跑原函数 vs WASM，目标 f32 bit-exact
   （P1 口径 3320/3320、0 ulp）；覆盖：首弯漂移、下坡、直线、N2O、松漂尾段；
4. TS 适配层 `src/game/chase-camera.ts` 改为：组装输入 → 调 WASM → 输出映射到
   Three 相机（position/lookAt/rotateZ(roll)/fov），删除 drift 弹簧与 descent
   启发式（WASM 输出为准）；
5. 验收：`npx playwright test tests/camera-and-ride.spec.ts`；移动端 390×844 不穿地
   不抖动；量化表（§1）复测——验收目标直接取原版参考片指标（pitch 摆幅
   5.6–6.6°、roll std ~2.1°、地平线下限 ~37 px 档），不做中间拟合。

### 3.3 风险与工作量

- 风险：壳化 vftable 使静态验证缺失，P3-A 取证未完成前无法开写；原版相机可能依赖
  更多组件（碰撞射线/路线缓存），若超出“车辆+时间源”范围需扩展状态块与宿主接口。
- 工作量：取证 1 天；反编译/清理/ABI 2 天；oracle+对照 1 天；TS 挂接+测试 1 天。

## 4. 待用户确认

- 移动端 390×844 下原版构图是否也要逐帧对齐（原版为 4:3/16:9 桌面）。
- 相机移植范围：只移植漂移跟随（ChaseCameraman update），还是连 Start/Finish
  演出机位（FinalCameraman/AttachCameraman）一起纳入。

## 5. P3-A 接口清单

- trace schema 增补：`cam{t_ms,posX,posY,posZ,tgtX,tgtY,tgtZ,roll,pitch,fov,yaw}` 逐帧，
  与 `kart{t_ms,…}` 同帧对齐；
- vftable/字段 dump：ChaseCameraman 实例 this 布局（相机状态+弹簧槽位 offset 表）；
- A39040 状态字段：现有 166 字段口径不变，追加 `front_slip/rear_slip(rad)`、
  `drift_intensity`（供 oracle fixture 与镜头输入对齐）；
- ABI 扩展点：`wasm-src` 头文件与 TS 适配层字段只允许末尾追加，保持现有偏移兼容。
