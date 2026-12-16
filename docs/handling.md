# 单人计时赛与多人竞速车辆物理

## 单人内核选择

练习房「设置 → 物理内核」决定下一次发车使用的内核。重新开始和加载失败后的重试沿用该局选择。浏览器按站点保存 `kart-rider-remake.menu-physics-engine.v1`。首次进入或值无效时使用 KartSim，禁用存储时当前页面仍可切换。切换不改变速度频道、HUD 风格和计时纪录的分组。

| 选择 | 驾驶路径 | 发车后确认方式 |
| --- | --- | --- |
| TS | 原 TypeScript 车辆 | `kartGame.snapshot().physicsEngine` 为 `gf3044`，`kartGame.gf3044RaceCoreStats()` 为 `null` |
| WASM | 单实例 [RaceCore](gf3044-race-core.md) | 车辆类型为 `gf3044`，行驶时 `kartGame.gf3044RaceCoreStats().substeps` 递增。加载失败时沿用 TS 回退 |
| KartSim | 与多人竞速共用的 `KartSimVehicle` | `kartGame.snapshot().physicsEngine` 为 `kartsim` |

显式 GF3044 车辆调试链接或已保存的车辆实验优先。此时点击「调试配置 → 恢复默认」可清除实验并恢复练习房选择。`?gf3044Debug=1` 以默认 KartSim 打开，保留个人偏好。`?gf3044Wasm=0` 选择 TS，`?gf3044WasmRaceCore=1` 请求完整竞赛内核，`?gf3044Wasm=1` 仅开启横向力、纵向驱动和集气三项实验。独立相机开关 `?gf3044WasmCamera=1` 不改变车辆选择。

## KartSim 依赖

选择 KartSim 时，发车和重新开始都创建 `KartSimVehicle`。它将键盘和触控边沿交给上游 `DrivingInputAccumulator`，由 `AL.update` 按绝对毫秒时间拆步，执行悬架、轮胎、车身、漂移、集气和碰撞。宿主读取车身和轮胎状态，继续管理倒计时、圈门、检查点、完赛演出、相机和 HUD。[车辆适配](../src/game/kartsim-vehicle.ts) · [发车入口](../src/game/game.ts)

根目录的 `npm ci` 会执行 `prepare`。本地包 `@kartsim/physics` 从 `kbl13350/KartSim` 稀疏检出 `client/src`，固定提交为 `6c631c8ca1c8ad5986823602b1b5da181052a9e4`。上游客户端位于子目录，物理入口由本仓库提供。构建器直接打包 `generated/driving.js` 中的 `AL` 和上游物理模块，在 `vehicle.js`、`formats.js`、`library.js` 中选择所需声明，避免初始化整套客户端。后续构建校验检出版本和源码状态。使用 `--ignore-scripts` 安装时需另行执行 `npm run prepare`。[版本](../packages/kartsim-physics/package.json) · [构建器](../packages/kartsim-physics/build.mjs) · [导出接口](../packages/kartsim-physics/index.ts)

车型取现有 `kart_meta.json` 的 BodyParam 属性和目录的 `engineGrade`，由上游 `createBodyParamSpec`、`vehicleVisualParameters`、`vehiclePhysicsParameters` 合成。缺少属性时使用上游默认值。碰撞尺寸优先取单车原包半宽、半长，缺项使用共享尺寸。[支撑尺寸来源](gf3044-support-geometry.md)

| 练习房频道 | KartSim 版本 | 上游速度码，按左列顺序 |
| --- | --- | --- |
| S7、S0、S1、S2、S3、S4 | 国服 | 7、3、0、1、2、4 |
| 初级、L3、L2、L1、Pro | 国服复古 | 1、2、3、4、5 |
| L3 | 韩服复古 | 2 |

赛道将现有碰撞三角形及七图原包中的静态路面交给 `StaticTrackSurface`。道路描述用 `staticRoadIssue` 校验，车轮通过 `queryTrackRay` 取样，车身调用 `surface.queryObb`。AL 消费复位面 `리셋`、集气面 `bcharge`、冰面跳板 `점프` 和保留原始顺序的 DJ 三元组。动态机关、rail 及缺失的面属性仍待逐图取证。[赛道适配](../src/game/kartsim-track.ts) · [路面来源与整场记录](playtests/kartsim-start-surfaces.md)

运行 `npx playwright test tests/kartsim-vehicle.spec.ts tests/kartsim-track.spec.ts --workers=1`。车辆用例独立打包同一提交的完整上游模块，以同车、同图、同输入逐帧核对车身、轮胎、公开状态、比赛统计及时间。该对照的参照物是 KartSim，GF3044 原生轨迹需另取实机记录。

## 多人竞速

服务端和浏览器本车预测都通过 [KartSimMotion](../src/online/simulation/kartsim-motion.ts) 驱动同一个版本的 `KartSimVehicle`。频道固定为 `cn-s7`，每步 2 ms。漂移松键后的衰减、集气、松油再按触发的小喷和氮气库存均由 AL 更新。赛道空间索引按 TRK2 场景共享。每步先更新车辆，再由联机 WASM 统一求解车车接触并回写车身，最后提交圈门和复位。比赛成绩以服务端为准。复位面由 KartSim 按轮胎接触判断，避免 RaceCore 再按车身高度命中下层复位面。联机保留越界和坠落保护。

CP4 同时保存 RaceCore 赛事状态和 KartSim 驾驶状态。恢复时按场次和座位核对配置，继续处理尚未确认的按键。旧路径可在兼容测试中用 `SimulationOptions.engine` 指定 `"race-core"`，保留 CP3。单人调试开关不改变联机内核。[多人协议与目录](product/multiplayer.md)

用 `npm run build:online` 生成车表与赛道，再运行 `npx playwright test tests/mp-simulation.spec.ts tests/kartsim-checkpoint.spec.ts tests/mp-wire.spec.ts --workers=1`。运河棉花糖 C1 的 140 ms 和 700 ms 两组输入逐步对照计时赛、服务器和本车预测。另用棉花糖 SR 在松油后重建预测器，验证下一次给油仍能触发小喷。上述对照使用相同起点和输入，排除其他车辆接触。

## GF3044 实验与 P3563 漂移、碰撞基线

城镇高速的三份端游板车录像、棉花糖 C1 浏览器实测、反打轨迹与末段双坡试验见[板车驾驶对照报告](playtests/town-highway/README.md)。

韩服 L3 的棉花糖 SR 首弯另有逐帧速度读数、同图 Web 按键回放，以及氮气和完赛演出的对齐方案。[棉花糖 SR 对照报告](playtests/l3-cotton-sr/README.md)

## 证据边界

这份实现不是用曲线拟合去“看起来像漂移”。横向轮胎、漂移触发时序、自动滑移、
四轮支撑和刚体积分都来自 P3563 二进制反编译与实机采集。仍有未闭合的模块，
本文在“已知差距”中逐项列出，不把局部证据当成完整等价移植。

| 来源 | 证据 | 用途 |
| --- | --- | --- |
| P3563 `KartRider.exe`，`FUN_00B53F80` | 反编译、反汇编、实机同状态力/力矩对照 | 前后轴滑移角、漂移 factor、trigger 后轴力、侧倾力矩 |
| P3563 `FUN_00B53380` | 反编译、实机载荷/力矩样本 | 四轮弹簧力、车身 up 方向、支撑力矩 |
| P3563 `FUN_00B53610` | 反编译、逐子步实机 trace | 油门牵引、负前速恢复力、自动滑移推力切换 |
| P3563 `FUN_00B48960` / `FUN_00B4EFC0` | 反编译、2 ms 子步调用顺序 | Shift 入口、trigger、linger、转向 |
| P3563 `Launcher.dll` | S7 与 `cotton1` 参数合成 | 质量、最大转角、抓地系数、阻力、推力 |
| 2004 demo 重建 | 已归档的 lateral / trajectory oracle CSV | 公式与积分结构的独立对照 |
| 实机采集 | `work/rea/town_first_bend_20261128/`、`work/rea/p3563_paired_drift_20261128_0027/` | 首弯、直道、持续漂移、自动滑移 |
| KSV 回放 | 31 个回放、17 条原版赛道、218 个 player record、7454 段漂移 | 效果分布对照，不是同赛道逐弯坐标映射 |

2004 oracle 的力最大误差为 `0.000149 N`，横摆力矩 `0.0000284 N·m`，位置
`1.07e-5 m`。这份 oracle 使用 demo 的 `driftTriggerFactor=0.05`，不是 P3563
的 `0.2`；它证明公式和积分复现，不证明 P3563 全链路等价。

## 固定步与状态机

车辆内部固定步长是 **2 ms**。每个子步的原版顺序是：

```text
B53380 支撑/接触
B53610 转向与纵向力
B48960 Shift 入口（只在按键事件帧调用）
B53F80 横向轮胎、trigger/linger、自动滑移
```

Shift 按下时，如果 linger 已归零：

```text
inputActive = true       // AF4
triggerActive = true     // B08
triggerTimer = 0         // B0C，下一子步播种 0.2 s
lingerTimer = 2 * 0.2    // AF8 = 0.4 s
```

- trigger 窗口为 **0.2 s**，期间前轴力为零，只有后轴触发力。
- trigger 窗口内 linger **不递减**；trigger 结束后才开始从 0.4 s 倒数。
- 松 Shift 只清 `inputActive`，不清 trigger 或 linger。早松 Shift 不会把低抓地
  窗口砍成“按下后 0.4 s”。
- trigger + linger 结束后才允许下一次 Shift 触发。
- 速度 `<= 5 m/s` 时清空 AF4/AF8/B08/B0C，低抓地状态不会在停车后残留。
- 自动滑移在 `AF4 == 0 && B08 == 0` 时检测：速度 `> 15 m/s` 且
  `|vLateral| > 1.2 * |vForward|` 进入 active。P3563 的门槛是 15 m/s，
  不是 2004 demo 的 5 m/s。

`src/game/lateral-physics.ts` 的 trigger/active/linger 已由
`tests/original-physics.spec.ts` 覆盖；零舵不会结束按住 Shift 的漂移，只有
松 Shift 或低速清除会结束。

旧 Web 调校在漂移收尾保留朝实际行进方向反打的转向余量。松 Shift 后最多 400 ms 内可以接入。
在按下反舵的一刻，横向滑移越重，辅助权重越高。接近接入时限时权重逐渐变小。
反打期间按这一权重介入行进方向和横摆，并在侧滑收回时逐步交还轮胎转向。
松开反舵或改按另一方向会结束辅助。

城镇高速的回归检查松 Shift 后 150、180、248、250、252 ms 两侧反打，并在松开反舵后
继续观察 600 ms，覆盖与真实护栏的碰撞。首弯在 90–110、140–160 和 390–410 ms 三段用
2 ms 间隔复跑反打，比较出弯位置与航向。P3563 实机回放沿用已有速度与航向容差。

## 横向轮胎

高速普通/漂移分支：

```text
speed      = hypot(vForward, vLateral)
travelSign = vForward > 0 ? +1 : -1
yawTerm    = 0.5 * yawRate / speed
frontSlip  = steerAngle * travelSign - vLateral/speed - yawTerm
rearSlip   =                         - vLateral/speed + yawTerm

frontForce = weight * FrontGripFactor * frontSlip
rearForce  = weight * RearGripFactor  * rearSlip
lateralForce = frontForce + rearForce
yawTorque    = 0.5 * frontForce - 0.5 * rearForce
```

其中 `weight = mass * 9.8`，不是世界重力 `58.8`。trigger 分支为
`frontForce = 0`、`rearForce = -weight * FrontGripFactor * rawSteer *
MaxSteerAngle * DriftTriggerFactor`。按住 Shift 的漂移使用原始 `rawSteer ×
MaxSteerAngle` 全锁角；普通抓地使用速度衰减后的 `+0xAA4` 转角。active/linger
分支的前后轴力都会乘 `DriftSlipFactor`。

实机同状态对照中，横向力最大误差 `0.00230 N`、横摆力矩 `0.000165 N·m`、
侧倾力矩 `0.000029 N·m`、有效转角 `3.3e-8 rad`。这是在 surface 0 的普通
路面上取得的，不是全部表面模式。

## 支撑、重力和防穿透

P3563 的地面支撑不是一条“贴地弹簧”，而是四个轮载沿车身 up 轴施加的力：

```text
springForce = max(0, 2940 * compression + damping * dCompression/dt)
wheelForce  = springForce * max(0, dot(groundNormal, bodyUp)) * bodyUp
```

- 压缩方向阻尼 `0`，回弹方向阻尼 `588 N/(m/s)`。
- 静止压缩约 `0.5 m`，四轮合计约 `4 × 1470 = 5880 N`。
- 世界重力为 `-58.8 m/s²`，与 `mass=100` 的 `5880 N` 对消。
- 支撑力矩的默认回退半宽为 `0.766791 m`、半长为 `0.817228 m`；GF3044 同版
  有源车型改用逐车 `ReKart.rootBounds`，见
  [逐车支撑几何](gf3044-support-geometry.md)。力矩比例仍是 native 的 `0.1`。

悬架空中弹道与地面支撑共用 `58.8 m/s²` 世界重力。这个取值结合城镇末段双坡的
端游录像和 Web 路线回放验证，仍缺同车、同档、同路线的客户端跳跃实机采样。

连续坡顶由路面相对悬架的分离触发。离地沿用过滤后的上坡垂速，首个空中子步按
垂速推进位置。冰山一类断口用同一弹道计算到对岸所需的速度，并限制补速产生的最高升幅。

每个空中子步沿车身参考点的位移查询真实碰撞三角面，取从表面上方穿过的第一个交点。
上升中的车也可以在迎面的上坡上落地。桥下经过时按穿越方向排除上层桥底。接地时以命中的
坡面为基准采轮下高度，按车身与路面的相对速度压缩悬架。城镇末段约 200 km/h
飞坡回归要求首坡与第二坡之间有明确的地面接触。慢速贴地、冰山断崖和上下桥层各有独立回归。

Chrome 回放用练习房进入城镇，按住油门再设置初始车位与速度。在里程约 1607 m、初速
50 m/s 的固定用例里，旧版最深穿到沥青碰撞面下约 5.75 m。修复后全段保持正常路面
接触，采样中的最大负净空小于 0.01 m。末段约 200 km/h 的首跳由 2.45 s、131 m
缩至 0.75 s、41 m，接地后完成第二跳。森林首段高速上坡也能复现：旧版穿入路面下
约 4.70 m，修复版负净空约 0.03 m，随后恢复四轮接触。

比赛用局部平面路线判断是否飞离赛道，避免冰山大落差因三维最近点还停留在坡顶而误复位。
错过断崖并掉到赛道路面以下时，自动复位退回上一次有效路面之前的连续路段，
为重新加速留出距离。森林的水下河床从可驾驶碰撞中排除。

### 防穿透边界

实机支撑射线必须覆盖从全伸展到 bump stop 的行程。Web 早期实现只从静止压缩
`0.5 m` 处向下查地面；一旦底盘下沉超过 0.5 m，射线看不到路面，四轮支撑同时
消失，车身会持续下坠。森林 7 弯曾复现到接地状态下刚体低于车道 `63.73 m`。

现在：

- 支撑射线延伸到 `2 × 0.5 = 1.0 m` 的全压缩行程；
- 接地时车身相对行程限制在 `[-1.0, +0.5] m`，并在 bump stop 处清除同向速度；
- 支撑弹簧在 1.0 m 压缩处钳位，不会因为 `|distance| > 0.5` 直接判为无接触。

`tests/contact-force.spec.ts` 用 `-40 m/s` 的垂直入射和平面地面验证底盘不会
穿过路面；`tests/support/drift-course.ts` 还会把“接地状态下下沉超过 1.05 m”
作为逐弯失败条件。

## 抓地驾驶

抓地阶段直接使用上面的 P3563 双轴轮胎模型，不再使用之前的限幅自行车模型。
转向输入是键盘的 `-1/0/1`；左右键采用“最近按下者拥有转向”的仲裁，松开旧
方向不会取消仍按住的新方向。`Route.query` 的横向基已修正为驾驶员右侧正方向。

首弯对照来自 `townb02.ndjson` 与实际 HUD：

- 原版 `+2.879 s` 的前向轴航向为 `106.194°`。
- Web 正式回放为 `105.443°`，误差 `0.751°`。
- 八个 HUD 采样点最大误差 `5.63 km/h`，上限保持 `< 9 km/h`。
- 测试同时检查三个时刻的有符号航向/侧滑，并验证左右镜像。

`tests/grip-lap.spec.ts` 在确定性 `KartVehicle` 台架上验收城镇高速整圈。
25 m 原控制器按前方峰值曲率和航向变化给出单一目标，未计入到弯道的距离，并在超出目标
`2 m/s` 后才刹车，实测 `131.78 s` / `0.250153`。保留超目标即刹的策略、去掉
全程限速后，25 m 实测 `141.98 s` / `0.257443`，仍超过 `< 0.25` 门槛。
此前的 `157.66 s` / `0.125288` 使用了 `32.73 m/s` 的全程限速。

现在键盘驾驶器以 `25 m` 或 `40 m` 为基础扫描距离，按当前速度计算制动距离，
加上一个采样步的行程，按需扩大扫描范围。从 `Route.query` 插值进度沿路线量出
到各点的距离 `d`，含跨终点的距离。用各点导出的局部切向夹角计算经验弯速
`vCorner`，再以 `vAllowed² = vCorner² + 2ad` 反推当前速度，取所有点和巡航目标
`45 m/s` 中的最小值。`a` 取车辆现有的标称抓地减速度 `20.7 m/s²`。

超出目标速度即全刹，目标速度以下 `2 m/s` 内滑行。逐点规划单独运行时的峰值
侧滑比为 `0.252482`。侧滑比达到 `0.21` 时，驾驶器松开会加剧侧滑的转向，
仍允许向速度方向修正。两个键盘用例都断言实发转向值集合为 `{-1, 0, 1}`，
并检查巡航目标未受弯道限制时的实际速度超过 `42 m/s`。

| 控制方式 | 基础预瞄 | 圈时 | 最大侧滑比 | 最大偏离中心线 | 巡航段实测峰值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 模拟量 | 25 m | 133.27 s | 0.182707 | 3.25 m | 45.21 m/s |
| 离散键盘 | 25 m | 128.60 s | 0.219565 | 3.93 m | 43.23 m/s |
| 离散键盘 | 40 m | 128.60 s | 0.219565 | 3.93 m | 43.23 m/s |

三组均无碰撞、无逆行、无漂移，圈时低于 `191.43 s`，最大侧滑比低于 `0.25`。

## 每弯漂移验收

`tests/support/drift-course.ts` 是不依赖浏览器、DOM、`Game` 或 `KartView` 的
确定性模拟器。它使用共享的 `KartVehicle`、`Route`、`TrackCollision`，再加
测试侧的弯道分析、三 GLTF 解析和驾驶控制器。控制器 100 Hz 采样，车辆内部
仍按 2 ms 固定步积分，键盘转向只允许 `-1/0/1`。路面倍率直接调用生产
`trackSurface()`；冰山使用 `grip=0.64`，不再以测试专用的 `grip=1.0` 代替。

四条赛道从生产 `Route` 提取真实弯，过滤小于 20 m 的导出伪段：

| 赛道 | 真实弯 | 通过 |
| --- | ---: | ---: |
| 城镇高速 | 13 | 13 |
| 沙漠旋转工地 | 27 | 27 |
| 森林发夹 | 33 | 33 |
| 冰山滑雪场 | 21 | 21 |
| 合计 | 94 | 94 |

每个弯独立从弯前起漂，验收条件：

- 弯内漂移覆盖率至少 0.8，最大断档不超过 0.25 s；
- 单次漂移 episode 至少 0.9 s；
- 弯末速度航向误差不超过 45°，最终车身航向误差不超过 30°；
- 弯内侧滑中位数 20°–70°；
- 漂移保速 0.75–1.2；
- 无碰撞、无倒车、无离路、无接地穿透；
- 起漂必须在弯体之前，并覆盖弯体入口。

当前 94 个弯全部一次通过，report 在 `test-results/drift-corners/<track>.json`。
每个弯还必须提供一段完整、可测的 active/linger effect；trigger 不计入。

## 与原版 KSV 的效果对照

KSV fixture 只保存统计量，不保存原始逐帧数据或玩家名：

```bash
python3 scripts/ksv_drift_reference.py \
  --inputs /path/to/ksv-directory \
  --out tests/fixtures/drift-reference.json
```

比较方法按原版脚本的 10 Hz 位置差分：

- 只取 KSV effect 2/3 对应的 active/linger；trigger 不算。
- 10 Hz 重采样，允许一个 tick（0.2 s）的断点，最少 4 个 tick（0.4 s）。
- 侧滑用速度航向减车身航向，速度低于 5 m/s 的样本不计。
- 横向/纵向速度用相邻采样位置差分，不用 Web 的瞬时速度字段直接冒充原版口径。
- effect 时长不足 0.4 s 的弯没有完整样本组，报告会显式列出，不用截断样本凑数。

原版 KSV 分布与 Web 的逐弯完整 effect 中位数：

| 赛道 | 保速 | 横摆率 | 侧滑角 |
| --- | ---: | ---: | ---: |
| 城镇 | 0.9991 | 30.13 °/s | 42.81° |
| 沙漠 | 0.9951 | 61.02 °/s | 49.71° |
| 森林 | 0.9969 | 43.22 °/s | 45.78° |
| 冰山 | 0.9932 | 41.97 °/s | 54.30° |
| 原版 p25–p75 | 0.837–1.0175 | 28.352–91.043 °/s | 41.414–60.045° |

四条赛道的三项中位数都落在原版 IQR 内，`effectIqrMisses` 为空，
`truncatedEpisodes=0`。Web 原始整段漂移时长中位约 1.98–5.21 s，KSV corpus
的 duration 中位为 1.5 s；这是“整弯持续按住 Shift”的验收策略造成的口径差异，
报告中只作描述，不参与 effect 判定。

## 共享运行时与单机资产根

测试入口支持显式资产根：

```bash
KART_DRIFT_ASSET_ROOT=/path/to/standalone/assets \
  npx playwright test tests/drift-corners.spec.ts --reporter=line
```

资产根布局：

```text
tracks/<track>/route.json
tracks/<track>/track.gltf
tracks/<track>/track.bin
```

`tests/shared-drift-runtime.spec.ts` 会把城镇资产复制到临时根，改写
`route.json.length` 为哨兵值，再通过 `loadTrack("village", root)` 读回该值，
证明测试没有写死 `public/assets`。仓库没有独立单机工程或单机运行时二进制，
因此这里只验证“共享运行时 + 不同资产根”的机制，不声称已经实际驱动单机版。
单机版要复用这套验收，必须共用 `KartVehicle`、`Route`、`TrackCollision` 的
同一实现；如果使用另一套物理代码，结论不能直接迁移。

## 频道 × 车型参数合成

`src/game/kart-tuning.ts` 将频道基表与车型 `kart_meta.json` 的 `parameters` 合成为 `VehicleTuning`，并在 `Game.resetRaceState()` 注入当前选中车型的 `KartVehicle`：

- **实际 GF3044 来源**（`bin/国服GF3044_经典画面版/KartRider_GF_3044.zip.001+.002`，与 `work/client/` 的 P3563 独立区分）：
  - `KartRider_GF_3044/Data/zeta_00000.rho5` 内 `zeta_/cn/content/channel.xml`（25,608 B，MD5 `125c4d66d9bb8ccf2da87f48130b21bc`）及 `class.xml`（2,168 B，MD5 `4b4fa005f04a73a65d8cd08da2c8c8e0`）确认现役默认速度码为 `createSpeed='7'`（统一/标准速度 `S7`，代码 ID `cn-s7`），`createSpeed='4'` 为无限加速（`cn-s4`），`3/0/1/2` 对应停用的 `S0/S1/S2/S3`。
  - `KartRider_GF_3044/Data/kart_00000.rho5` 内 `kart_/cotton6/param@cn.xml`（1,312 B，MD5 `803ff98c0b904fcdcdb1fd654058813d`，与 `public/assets/karts/cotton6/kart_meta.json` 一致）与 `kart_/cotton1/param.xml`（274 B，MD5 `bc07abf08b02ed55dcc6355bc9e921df`）提供车型 `<BodyParam>` 属性。
  - `KartRider_GF_3044/Launcher.exe`（3,908,096 B，SHA-256 `52d7e51e02d0982dff45e85239f9b87b4740c4669566669f22929d00d27ba401`）的 `ExcData.SpeedType::SpeedTypeData`、`ExcData.SpeedPatch::SpeedPatcData`（默认关闭 `SpeedPatch_Use=0`）、`KartRider.StartGameData::GetDefaultSpac`/`GetKartSpac`/`PrStartTimeAttack` 及内置资源 `Profile\KartSpec.xml` 直接给出国服全部 10 档速度基表（`7` 标准/Integration、`3` 慢速S0、`0` 普通S1、`1` 快速S2、`2` 高速S3、`4` 无限加速、`10` 复古初级&S1、`11` 复古L3&S2、`12` 复古L2、`13` 复古L1&S3、`14` 复古Pro）与加性合成后的单车参数。其中 `<id82>`（棉花糖SR `cotton6`）与 `<id11>`（`cotton1`）等 13 辆经典 C1~SR/Z7 车与公式 12/12 逐位一致；与 P3563 `Launcher.dll` 相比，10 档国服速度中 9 档完全相同，唯独 `cn-retro-l1`（`SpeedType=13` `复古L1&S3`）GF3044 为 `DragFactor=0.801 / ForwardAccelForce=2900 / DriftEscapeForce=3700 / DriftMaxGauge=6000`（P3563 为 `0.772 / 2700 / 3550 / 5550`），且 `kr-retro-l3` 仅存在于 P3563 `Launcher.dll`（GF3044 无韩服复古项）。
- **频道与车型解耦**：默认频道固定为 `cn-s7`（对应 GF3044 计时赛菜单“标准速度”），不把 `S7` 误标为 `L3`，也不把选择 `cotton6` 隐式绑定成 `L3`。复古 `cn-retro-l3`（GF3044 `SpeedType=11` `复古L3&S2`）与 `kr-retro-l3`（仅 P3563 `L3() + KR()`，含 `+0.18` `TransAccelFactor`）作为独立频道显式标注来源，通过 `kartGame.setSpeedChannel(...)` / `startTrack(track, kart, channel)` 切换。
- **字段量纲、缩放与生效阶段**（遵循 GF3044 `Launcher.exe` `GetKartSpac`/`GetDefaultSpac` 与 `KartSpec::GetScaledValue(raw * scale + fallback, default)`）：
  - `ForwardAccelForce` / `BackwardAccelForce` / `GripBrakeForce` / `SlipBrakeForce` / `DriftEscapeForce`（单位 N）：与频道基表相加，分别作用于普通抓地与按住 Shift 牵引、倒车、对齐/侧滑制动和自动滑移替代推力（`B53610`）。
  - `DragFactor`（N/(m/s)²）、`AirFriction`（N/(m/s)）、`Mass`（kg）、`SteerConstraint`（m/s）、`MaxSteerAngle`（deg）、`Front/RearGripFactor`、`CornerDrawFactor`：与频道基表相加。
  - `DriftLeanFactor`（m）：`raw + 0.07`（缺省 `0.07`），不与频道相加；`SteerLeanFactor`（m）：`SpeedType + raw + 0.01`。
  - `DriftMaxGauge`：`S4` 强制 `GameType.S4_DriftMaxGauge = 1`，其余为 `SpeedType + raw`；`NormalBoosterTime`（ms → s）：`(SpeedType + 3000 + raw) / 1000`。
  - **变形加速与小喷分阶段**：`BoostAccelFactor`（缺省 `1.5`，加频道 `BoostAccelFactor` 增量）用于普通 N₂O 与不展形小喷（`f00`，例如 `cotton1` 全部加速及 `cotton6` 小喷，S7 为 `1.494`、CN L3 为 `1.5`）；仅当 `UseTransformBooster=true` 且 `TransAccelFactor > 0.5` 时，N₂O（`boostKind === "nitro"`）生效 `nitroBoostAccelFactor = SpeedType.TransAccelFactor + TransAccelFactor`（未显式声明 `TransAccelFactor` 的变形车按 GF3044 `KartSpec.xml` 缺省 `1.8`，如 `formula2` S7 为 `1.7955`；`cotton6` 显式声明 `1.62`，在 S7 为 `1.6155`、CN L3 为 `1.62`）。
- **兼容与回退**：直接调用 `new KartVehicle()` 继续沿用 `DEFAULT_TUNING`（P3563 S7 实机采集基线，对应 GF3044 `KartSpec.xml` `<id0>`），不破坏既有单测；缺少物理参数或 `kart_meta.json` 的车型（1,456 辆导出车中的 7 辆，含可选车 `rudolf8`、`wolverine`）在 `cn-s7` 下回退到 `DEFAULT_TUNING` 并标记 `fallback-default-tuning`，在非 S7 频道回退到频道基表 `fallback-channel-base`。

`tests/kart-tuning.spec.ts` 覆盖 GF3044 频道与 `<id82>`/`<id11>`/`<id109>` 逐项核对、全量 1,456 车元数据校验、`cotton1` S7 复现 P3563 速度表小喷曲线（65→107 km/h）、`cotton6` N₂O 与小喷分阶段推力验证、城镇高速直线/首右弯/反向第二弯（单漂与二次起漂）的确定性同输入回放、Windows GF3044 实机同按键回放对照（`tests/fixtures/gf3044-village-cotton6-s7.json` + `scripts/compare-gf3044-native.mjs`），以及独立端口浏览器正常菜单选车、重跑、换车和频道切换。

## GF3044 棉花糖 SR 同输入复演

GF3044 内存快照 SHA-256 为 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`。
`0xA34B40` 内部按至多 2 ms 分步，在牵引阶段 `0xA387C0` 之后调用横向力阶段 `0xA39040`。
普通路面上，触发和按住 Shift 的分支使用原始舵角。松键之后，`0xA39F64` 对 linger 和自动滑移使用
速度衰减后的 `+0xA24` 舵角，两轴仍乘 `DriftSlipFactor`。有源车型配置的 GF3044 频道采用这个释放规则。
旧 Web 反打辅助仍用于兼容调校和 P3563 回放。

`0xA2E533–0xA2E59A` 从车型 `ReKart.rootBounds` 取悬架半宽和半长，半宽上限为 `0.98 m`。
X 轴跨度为车宽、Y 轴跨度为车长；两者都按原版 f32 先做减法再乘 `0.5`，半宽再与
`0.9800000190734863` 取较小值。1,299 辆可选车在 GF3044 原包解析到逐字节相同的模型并
进入运行查表；125 辆只在 P3563 镜像有模型，保留共享回退；282 辆触发半宽钳制。
棉花糖 SR 的两轴半尺度为 `0.838955 m` 和 `1.167375 m`，模型 SHA-256 为
`94ed5a8856b20be4aaf7508a26cf1ae3be4b7ca6dd19a1f73d841343a8d9b63e`。
逐车来源、轴向、钳制、缺失分类和实际四轮探点见
[GF3044 逐车支撑几何](gf3044-support-geometry.md)。
`0xA26AB1–0xA26AC9` 取世界速度向量的模并乘 `3.6`。Web 码表和 `speedKmh` 采用同一口径，
避免侧倾时丢失车身平面以外的速度分量。

三组输入使用 `cotton6`（物品 `82`）、标准速度（`cn-s7`）、城镇高速（`village_R01`）、
静止过 GO 和普通沥青。GF3044 `track_00001.rho5` 中该赛道的 `track.1s` 与现有赛道源字节一致
（SHA-256 `85f4bccb58587fa3e6d384e8af1f26606d3693a1085cceef00858bdc0d45f994`），
`track@zz.bml` 也以 `village_R01` 定义两圈竞速。第一弯对照位于平路，Web 路面高度约 `26.850 m`。
Web 从生产路线首点起步。原机截图能确认赛道和起跑地标，起跑姿态仍缺同步坐标。

| 原机输入 | 纳入区间 | 中点误差 ≤5 km/h | 最大绝对中点误差 |
| --- | --- | ---: | ---: |
| 首次起漂、反打 | 0.50–6.65 s | 14/14 | 3.87 km/h |
| 晚起漂、出弯 | 1.00–9.50 s | 15/15 | 3.60 km/h |
| 独立短按 Shift | 0–5.80 s | 55/59 | 23.59 km/h |

固定步按原始键沿推进，比较截图采集区间中点的最近子步，并保留整段采集窗口的速度误差。
第一组 `6.05 s` 为 `173.95 vs 175 km/h`（`−1.05`），第二组 `6.50 s` 为
`172.78 vs 176`（`−3.22`）、`8.00 s` 为 `145.58 vs 142`（`+3.58`）。
两组各自纳入统计的整个截图窗口均在 `±5 km/h` 内。回放夹具保存了原始时间窗。
[首组](../tests/fixtures/gf3044-village-cotton6-s7.json) · [第二组](../tests/fixtures/gf3044-village-cotton6-later-turn.json)

从浏览器正常房间实时发键复演，两组在对应区间的最大误差约为 `3.4` 和 `3.8 km/h`。
脚本按采集区间中点排程，并输出实际请求时间与碰撞、漂移和加速状态。
[浏览器复演脚本](../scripts/compare-gf3044-native.mjs)

独立短按组来自 `work/gf3044-ui/web/art/sr-holdout.json`。约 `0.11 s` 的 Shift 点按之后，
`5.556 s` 松油，`5.680 s` 再按。`5.60`、`5.70`、`5.80 s` 的 Web 中点误差依次为
`+9.44`、`+16.26`、`+23.59 km/h`。`5.80 s` 整个采集窗口约为 `+22.82` 至 `+24.37 km/h`，
原机画面仍是零碰撞、零加速。Web 此时仍在自动滑移。原机缺少同帧前速、横速、偏航、
轮载和键沿生效时刻，无法确认原机何时退出低抓地或各项力的贡献。`0.50 s` 的中点偏差
为 `+5.41 km/h`，也计为超差。原机随后碰撞的区间单列。此前补充的 `gf-opposite` 输入在
`1.00–9.50 s` 的 14 个中点最大偏差为 `2.56 km/h`，Web 在该区间最后 1 秒内已先发生擦碰。

第一组原机约 `6.65–7.00 s` 碰到内侧路沿，第二组约 `9.8 s` 碰到隧道拱门柱。
两组 Web 固定步的首次计数碰撞分别出现在 `7.176` 和 `12.356 s`。集气也会提前发槽。
碰撞后的速度用于记录差距。
单屏有码表、碰撞计数和可见地标，无法给出原机同步世界坐标、精确横向米数或偏航角的误差界。
随包 KSV 缺少这几次输入的按键边沿，无法补齐状态。

### GF3044 普通路面松油和制动

`0xA2E860/0xA2EAC0` 分别存油门和刹车键值。`0xA387C0` 优先处理油门，
两键松开时高速车仅沿用 `0xA3BBA0` 的空气线性阻力和接地二次阻力。
棉花糖 SR S7 的系数为 `3 N/(m/s)` 和 `0.68 N/(m/s)²`，正常牵引
`2280 N`，自动滑移替代牵引 `3200 N`。主动制动先把世界速度归一化，再移除车身 up
方向的分量。剩余向量沿路面牵引方向的投影超过 `0.8` 时使用 `2070 N`，否则使用
`1415 N`。从静止制动前速要低于 `0.5 m/s` 且低速计时超过 `0.2 s` 才进入倒车。

`0xA3905F/0xA3958B–0xA39634` 在每个接地子步用车身前、横速的平面模长重判自动滑移。
松开 Shift 且起漂窗口结束后，平面速度必须超过 `15 m/s`，横速绝对值须大于前速绝对值的
`1.2` 倍。条件退出后，剩余的 linger 仍可维持低抓地。SR S7 正常前后轴系数均为
`5 × 9.8 × mass`，低抓地时均乘 `0.2`。`0xA3A019` 用世界速度判断漂移侧倾力矩的
`10 m/s` 分档。普通 GF3044 比赛从 `resolveKartTuning()` 接入这些规则。

`0xA34B40` 只要 `0xA37420` 命中任意单轮即执行 `0xA387C0` 与 `0xA39040`，牵引和前后轴
横向力不再按单轴接触比例衰减。`0xA39303–0xA39347` 在清零 `+0xA7C` 前记录是否处于手按
漂移或自动滑移，`0xA3AB67–0xA3AC32` 仅在退出该状态、`+0xADC` 有效且 `+0xAD0` 归零时
开启 `0.5 s` 小喷窗口；仅走完 linger 而未进入自动滑移的短按不会触发小喷。`0xA3A854`
在低速（`≤ 5 m/s`）及 `0xA3C250` 在零保气车型撞墙时会清空 `+0xADC`。

复跑前两组仍分别为 14/14、15/15，整个截图采集窗口内最大绝对误差分别为
`4.58`、`4.82 km/h`。原短按组 `sr-holdout.json` 按其记录键沿复演仍为 `55/59` 中点在
`±5 km/h` 内（`5.80 s` 原机 `147 km/h`，Web `170.59 km/h`，误差 `+23.59 km/h`）。
排查该次采集脚本与独立子进程重放（四组对照 `trial-a-lift`、`trial-b-full`、
`trial-e-early-lift`、`trial-f-early-full`）确认：旧采集脚本在同一 Python 进程中用线程
发键并与 `ImageGrab` 竞争 GIL，导致 `shift` 按下原定 `4.88 s` 却在发键后延迟记为
`4.975 s`（+95 ms），跨越了自动滑移分叉边界。在无偏斜子进程发键下：

- 按原记录键沿（`shift@4.975 s`）重放，实机与 Web 均维持自动滑移：`trial-a-lift` 碰撞前
  `31/31` 中点在 `±5 km/h` 内（`5.81 s` 为 `172 vs 170.91 km/h`，最大中点误差 `-4.68 km/h`），
  `trial-b-full` `30/30` 中点在 `±5 km/h` 内（最大中点误差 `+3.40 km/h`）。
- 仅将 `shift` 按下恢复至原定 `4.880 s` 重放，实机与 Web 均在 `5.49 s` 退出低抓地：
  `trial-f-early-full` 碰撞前 `27/27` 中点在 `±5 km/h` 内（最大 `+4.16 km/h`，弯内最大
  `+1.11 km/h`）；`trial-e-early-lift` 修复上述小喷窗口规则前因 `5.696 s` 误发小喷产生
  `+9.73 km/h` 偏差并提前撞墙，修复后碰撞前 `28/28` 中点全部收敛到 `±5 km/h` 内（最大
  `-3.65 km/h`，零误发小喷）。

旧 `sr-holdout.json` 的记录键沿本身带采集延迟，不对其记录时刻拟合物理参数，仍保留其原始
未通过结果并附四组独立子进程对照证据。

城镇高速有 8 份可解码的两圈 KAP，每份含位置和可选标记。
GF3044 `zeta_cn_ksv.rho` 的 29 份 KSV 含位置、车身四元数和效果状态，
档位均为 `fast`，车型 ID 均为 `1160`，城镇记录只有 `village_R07`。
同输入三组的原版证据仍来自码表、地标和采集端键沿。

以 `d0636167` 两圈验收驾驶器记录的键沿固定重放，关闭旧反打辅助时，
原版 SR 支撑尺寸与旧尺寸分别在 `3.750`、`3.772 s` 碰到同一侧护栏。
打开旧辅助后，两种尺寸均在 `4.450 s` 首次碰到另一侧护栏。首撞分叉跟随操舵路径，
尺寸造成的提前量约 `0.022 s`。这些结果来自同一组键沿，旧驾驶器闭环运行时会按车位重新发键。

另一次从常规房间用 Chrome 键盘事件完成 SR S7 两圈，用时 `137.394 s` 和
`136.194 s`，碰撞计数为零。驾驶器改为预判曲率、靠赛道中线抓地行驶，取消旧脚本的
定点漂移和加速。逐时刻物理对照仍使用原机记录的键沿。

## 已知差距

- **表面模式 1/2 与 `+0x65C` 未移植。** 实机 paired trace 的 surface 都是 0。
  冰山等赛道目前使用 Web 的 grip 倍率，不是 P3563 的完整 surface 表；不能声称
  冰山漂移已逐帧等价。
- **空中弹道尚缺端游实机采样。** Web 用世界重力与视频中的起落时长对照。端游同车、同档、
  同赛道路点的离地垂速和逐帧位置仍待采集。
- **4200 N 是采集值，不是全局常数。** 城镇首弯这场 S7/棉花糖配置实测自动滑移
  推力为 `4200 N`；Launcher 的 2600 + 1600 合成来源尚未独立闭合。其他车型或
  速度模式需要各自采集，不能直接套用。
- **live trace fixture 只有 12 个采样，截至 0.846 s。** 侧向速度由速度模长
  重建并带符号推断；它是短时回归，不是完整 P3563 长漂移证明。2004 oracle 和
  同状态力对照补足公式层，但不能替代同场景长 trace。
- **逐车支撑尺寸有版本边界。** 1,299 辆可选车的 GF3044 原包模型与
  `DataPack2` 镜像逐字节一致，进入运行查表；125 辆（XUN 等）只在 P3563 镜像存在，
  CSV 标为 `p3563-only`，不能声称 GF3044 同版，并保留共享回退。89 辆
  `missing_model` 继续回退到
  `0.766791 m / 0.817228 m`，其中 84 辆虽有 GF3044 模型但缺 Web 可加载资产。
  `0.8` 探点间距、弹簧和阻尼仍来自 P3563，`contact-force` 单测验证公式和输入样本。
- **KSV 是跨 17 条赛道的 corpus，不是同赛道逐弯映射。** 城镇没有原版 KSV
  回放，因此城镇只做硬指标和跨赛道分布检查，不声称逐弯对应原版。
- **逐弯测试证明“可通过”，不证明“最快”。** 驾驶器是确定性验收器，不是人类
  最优线路；圈速上限由 `tests/grip-lap.spec.ts` 单独约束。
- **练习 D 的小喷差异仍记录为 known gap。** 原版记录中该次补油点火，Web
  不点火；测试明确记录差异，没有通过放宽阈值隐藏。

## 验收命令

交付前必须运行：

```bash
npm run verify
```

单独的快速回归：

```bash
npx playwright test \
  tests/kart-tuning.spec.ts \
  tests/grip-lap.spec.ts \
  tests/drift-corners.spec.ts \
  tests/drift-reference.spec.ts \
  tests/original-physics.spec.ts \
  tests/original-trajectory.spec.ts \
  tests/p3563-drift-trace.spec.ts \
  tests/contact-force.spec.ts \
  --reporter=line
```
