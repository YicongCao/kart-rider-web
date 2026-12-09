# P3563 漂移与赛道碰撞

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

Web 在漂移收尾保留朝实际行进方向反打的转向余量。松 Shift 后最多 400 ms 内可以接入。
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
- 支撑力矩使用实测半宽 `0.766791 m`、半长 `0.817228 m` 和 native 的 `0.1`
  力矩比例。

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

## 已知差距

- **GF3044 国服 `cotton6` / `village_R01` / 标准速度（`cn-s7`）两组独立实机同按键回放对照及残余差异（均保留原始残差，不调参凑数）：**
  - **工况 1（首右弯早起漂，`tests/fixtures/gf3044-village-cotton6-s7.json`）**：
    - 撞墙前 `0.50–6.65 s` 全部 **14/14 点**在 `±5 km/h` 内（固定步长最大误差 `4.45 km/h` @ `6.05 s`，实机浏览器最大 `3.6 km/h` @ `6.05 s`）。
    - `6.24 s` 起出现首次地标/集气分叉（原版 `view-12.jpg` 更贴右内弯路沿、N₂O ~45%；Web 偏外且 N₂O `96%`、`6.43 s` 提前满 1 槽）；原版 `6.65–7.00 s` 撞右内弯路沿（`view-15.jpg` `撞击1次`、`101 → 85 → 2 → 3 → 0 km/h`），Web 晚至 `7.586 s` 才轻擦（`impactSpeed=2.89 m/s`、`149.5 km/h` 滑出）并在 `7.912 s` 误触 N₂O（`200.5 km/h`）。
  - **工况 2（独立二次采样：首弯晚起漂完整出弯 + 反弯连漂，`tests/fixtures/gf3044-village-cotton6-s7-linked.json`，对照 `execution/linked-vs-candidate.json`）**：
    - 直道与首弯入弯 `1.00–6.30 s` 全部在 `±5 km/h` 内（`5.0 s` `193.43 vs 193`、`5.6 s` `196.12 vs 196`、`6.1 s` `192.35 vs 193`、`coll=0`）。
    - **纯物理手感残差（碰墙前、无碰墙掩盖）**：
      1. **中段反打降速略深（`6.50 s`）**：Web `169.42` 对原版 `176 km/h`（`-6.58 km/h`，`coll=0`）。
      2. **出弯回正后提速偏早/偏快（`8.00–9.00 s`）**：`7.50 s` `138.71 vs 137 km/h`（`+1.71`）仍贴合，但 Web 于 `7.31 s` 提前结束自动滑移回正，致 **`8.00 s` `153.05 vs 142 km/h`（`+11.05 km/h`，`coll=0`，`boost=none`）**、`8.50 s` `168.84 vs 160`（`+8.84`）、`9.00 s` `179.30 vs 173`（`+6.30`），随后 `9.50 s` 收敛至 `186.24 vs 182`（`+4.24`）。
      3. **晚段拱门柱碰撞与集气分叉**：原版约 `9.8 s` 撞击隧道拱门右柱（`9.90 s` `14 km/h`）；Web 偏左穿门（`coll=0`、`190.15 km/h`）并在 `11.228 s` 首次撞反弯外墙，且 `7.00 s` 已提前满 1 槽、`11.00 s` 满 2 槽 N₂O。
  - **单屏采集限制**：单张实机屏幕无法读出世界坐标、精确横向米数与偏航角，横向与姿态仅做地标定性对照；GF3044 随包 `zeta_cn_ksv.rho`（29 份 KSV 均为 fast、装备 ID `1160`、城镇仅 `village_R07` 且无按键边沿）仍不作为 `village_R01` + `cotton6` 输入真值。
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
- **支撑几何来自共享实机候选。** 半宽/半长/0.8 探点由支撑力矩残差支持，
  未独立读到每个 getter；当前 `contact-force` 单测验证公式和输入样本。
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
