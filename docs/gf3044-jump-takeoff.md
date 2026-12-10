# GF3044 跳板/飞坡（TRK-C09）离线取证

状态：**离线源数据与静态接触链已提交；垂直起跳、腾空积分和落地仍阻塞**。
`TRK-C09` 不勾选。本分支不修改相机分支，也不把 `JM` 的 1.5× 距离状态当成起跳。

## 1. 结论

- 3 张未发布地图共有 **237** 个 `ToMovableObject` 声明
  `object type=ltejump`：`beach_R05` 84、`jurassic_R02` 73、
  `moonhill_R06` 80。
- P3563 场景工厂确实把 `ltejump` 字符串映射到一个 0x130 字节对象，构造器
  `0xABF840` 写入 vtable `0x12561CC`；该 vtable 的 RTTI 是
  `.?AUGoItemBanana@@`，槽 13（`+0x34`）= `0xAC05D0`。
- `0xAC05D0` 只做距离/球员检测、调用 `0xAB7D30(2/5)` 并派发事件
  `0x8B/0xC`；反编译正文没有直接写车辆垂直速度、重力或位置高度。
- 因而 `ltejump` 目前只能证明是源数据里的运行时对象/接触候选，**不能证明
  它就是主动弹射触发器**；事件消费者和垂直冲量施加点尚未定位。
- 当前 Web 的 `gf3044WasmTrackMechanics` 对 `jump` 接触只产生 native 状态
  `0xe`、1500 ms、1.5× 距离乘数，不产生任何垂直运动。12/20/28 m/s 三组
  同输入复现的起跳高度、飞行时间、竖直速度均为 0。
- 默认 off、缺 WASM、无触发器三条路径均有测试；没有新增伪造的垂直物理。

## 2. 源数据与选中实例

审计脚本：`scripts/gf3044/audit_jump_takeoff.py`。fixture：
`tests/fixtures/gf3044-jump-takeoff.json`。脚本只读本地 `.rho`，不复制原始
归档到仓库。

| 地图 | 归档 SHA-256（前 12） | track.1s SHA-256（前 12） | ltejump |
|---|---|---:|---:|
| `beach_R05` | `87a777c5bb0f` | `e1af19f8f009` | 84 |
| `jurassic_R02` | `c74c5277e0ff` | `516a99fc933b` | 73 |
| `moonhill_R06` | `4fa9cb640a91` | `7a9b0cdc54a1` | 80 |

三张图都在 `docs/track-export/manifest.json` 的 `excludedUnnamed`，不在
`public/assets/tracks`，因此目前没有可从普通 Web 比赛菜单进入的 `ltejump`
赛道。普通入口回归仍按未改动的 `village` 路径验证。

### 选中：`beach_R05 / mo_ltejump041`

独立重扫把所有 `ltejump` 实例绑定到作者 `ToRoad` 中心线后，优先选
**跨在中心线上的成对实例**：

- 实例：`mo_ltejump041`，配对 `mo_ltejump040`，间距 **1.658 m**。
- native 位置：`(224.729767, 1297.509277, 341.471985)`。
- Web 位置（`x,z,-y`）：`(224.729767, 341.471985, -1297.509277)`。
- parent basis：
  `[[-9.775e-08,-0.6,0],[0.6,-9.775e-08,0],[0,0,0.6]]`，scale `1`。
- 子节点 `#mo_ltejump041`：无 geometry/vertexData，bounds 无效；不要再用
  child 的重复 transform 乘一次。
- 最近作者路面：`RoadObj01`，`meta.roads[7]`，segment 0，
  `t=0.707871256`；中心线点 `(224.724492, 341.437683, -1297.509277)`，
  forward `(1.5e-07,0,-1)`，中心线距离 **0.0347 m**，高度差
  **0.0343 m**。
- `track.1s` 的作者 course 段：`RoadObj01`，`start=start`，
  `end=end2`，`final=end`，是真实比赛路面段（Web 因未命名而不发布）。

对照：`moonhill_R06` 首个实例 `mo_ltejump006`（以及 `007`）距中心线
**4.383 m**；它不是文件里最靠近作者的实例。`beach_R05` 的 `040/041`
正好夹住中心线，更适合做同输入复现和 P3-A 定点采集。

### 负对照

- `village_L03_03`：`ltejump` 0，J/B/D stroke 属性 0；已有
  `tests/fixtures/gf3044-jump-village_L03_03.json` 的
  `strokeAttributes: null` 保持不变。
- `mine_R03`：`ltejump` 0；track.1s 里有 3 处 UTF-16 `JUMP` 字符串
  （`JUMP06/08/09` 一类节点名），但它们不是 `object type=ltejump`，
  不能计入触发器。

## 3. P3563 静态地址与类边界

本次使用的本地镜像：

```text
/Volumes/INTEL/Projects/kart-rider-remake/work/rea/p3563_unpacked_image.exe
SHA-256 548d7024504bf8f7b735bb8b2210815965c1eed76ed0466ef5231ac9de1bc368
size    22,903,296 B
PE32, image base 0x400000, VA = fileOffset + 0x400c00
```

交接摘要里记录的旧 SHA `93f6b26f...` 与当前文件不一致；本次所有地址都在
当前 `548d...` 镜像上逐字节复核。若 P3-A 使用另一镜像，必须重新核对地址。

| 项 | P3563 地址/值 |
|---|---|
| `ltejump` UTF-16 | `0x12615C0` |
| 场景工厂 `ltejump` 分支 | `0xBFCC7F` |
| 分配大小 | `0x130` |
| 构造器 | `0xABF840` |
| vtable | `0x12561CC` |
| RTTI TypeDescriptor | `0x13D3FC4` = `.?AUGoItemBanana@@` |
| 接触槽 | slot 13，`+0x34` = `0xAC05D0` |
| 变体初始化 | `0xABF890(1)` 把 `this+0x20` 设为 `6` |
| 事件常量 | `0x8B`、`0xC` |

复核字节：

- `0xBFCC7F` 以 `68 C0 15 26 01` 开头（`push 0x12615C0`）；
- `0xBFCCBD` 的 `E8 rel32` 目标为 `0xABF840`；
- `0xABF840` 以 `55 8B EC` 开头，构造器写入 vtable `0x12561CC`；
- vtable 槽 0 = `0xAC1C00`，槽 13 = `0xAC05D0`；
- `0x13D3FC4+8` 的字符串为 `.?AUGoItemBanana@@`；
- `0xAC05D0` 以 `55 8B EC 81 EC FC 00 00 00` 开头。

**边界解释**：`ltejump` 工厂分支确实构造了 `GoItemBanana` 运行时类，但
`GoItemBanana` 的接触函数没有直接垂直写入。可能的情况包括：`ltejump`
只是道具/拾取代理、事件消费者在另一 kart/场景状态机、或该镜像的
`ltejump` 语义与 Web 预期不同。现有静态证据不足以选其中一种。

`0xAC05D0` 的接触链概要：

```text
distance/player checks
  -> 0xAB7D30(2/5)
  -> event 0x8B / 0xC
  -> no direct write to kart vertical velocity / gravity / y
```

事件 `0x8B/0xC` 的接收者、是否改写车辆状态、是否间接产生垂直冲量，均未定位。

## 4. 普通坡顶离地与主动弹射

Web 现有的 `KartSuspension`/地面探测已经能处理普通坡顶离地、间隙落地和
上坡接住：

- `tests/flight-duration.spec.ts`：Town Highway 双 crest 的普通腾空；
- `tests/landing-sweep.spec.ts`：间隙 + 上坡落地；
- `tests/handling.spec.ts`：合成 ramp/crest 的悬架压缩与离地。

这些是**普通地形弹道**，不是原版 `ltejump` 主动弹射。TRK-C09 需要证明
触发器在接触时施加了一个独立于地形落差的垂直冲量；当前证据没有给出该
冲量、重力改写或落地速度保持规则。

`wasm-src/gf3044_track_mechanics.c` 只实现 `JM` → state `0xe`、
1500 ms、1.5× 距离乘数，并把 `GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED`
置位。不能把 1.5× 位移当成起跳验收。

## 5. 当前 Web 同输入复现

fixture 的 `reproducer` 固定：

- 车型：`cotton6`，channel `cn-s7`；
- 场景：`beach_R05`，`RoadObj01`，`meta.roads[7]` 的直线段；
- 起点：中心线前 20 m，`(224.729764, 341.437683, -1277.509277)`；
- yaw：`3.1415925`（沿 Web `-Z`，对应 native `+Y`）；
- 地面高度：`341.437683`（该段路面平）；
- 接触：在源 pad XZ ±1.5 m 的子步标记 `jump=true`。这是测试采样窗口，
  **不是原生触发半径**；
- 时长：3 s，固定 2 ms 子步，`throttle=1`。

测试输出（`JUMP_TAKEOFF_CURRENT`）：

| 入速 m/s | 接触时刻 s | 最大离地高度 m | 飞行时间 s | max abs(vy) m/s | on 距离 m | no-trigger 距离 m | 乘数 | status |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 12 | 0.890 | 0 | 0 | 0 | 134.674 | 105.715 | 1.5 | 7 |
| 20 | 0.706 | 0 | 0 | 0 | 149.656 | 119.043 | 1.5 | 7 |
| 28 | 0.574 | 0 | 0 | 0 | 164.024 | 131.257 | 1.5 | 7 |

`status=7` 是 `JUMP_VERTICAL_UNRESOLVED | RAIL_FIELDS_UNRESOLVED |
PLAYER_PATH_UNVERIFIED`。三组都只看到 1.5× 平面位移，没有起跳高度、飞行
时间或落地点变化。这个表是**当前缺口证据**，不是原版 oracle。

## 6. 需要 P3-A 补采的最小数据

Windows 前台继续由 P3-A 独占；本节是采集请求，不是本分支执行的操作。

优先场景：

1. `beach_R05 / mo_ltejump040/041`，`RoadObj01` 中心线附近，按
   native `+Y` 方向入弯/直线；
2. 若内部 ID 不可直接选图，`jurassic_R02 / mo_ltejump011/012`
   （中心线距离 0.150 m）；
3. 备选 `moonhill_R06 / mo_ltejump146/147`（中心线距离 0.196 m）。

每个场景至少两档入速（慢/快），外加一次不压 pad 的对照。每帧记录：

- kart 位置 `x,y,z`；
- 速度向量 `vx,vy,vz`，尤其竖直分量；
- `grounded/airborne` 标志；
- 朝向/四元数、水平速度、yaw rate；
- 同帧 item/对象指针、`this+0x20`、`trace/velFactor/forceClamp`；
- 事件 `0x8B/0xC` 的派发者、接收者，以及接收后是否写 kart 垂直速度；
- 触发前后各 2 s，包含起跳、腾空、首次接地、压缩回弹。

只要拿到同帧的“接触→竖直速度→空中积分→落地”链，就可以把纯数学子段
写成 `wasm-src/gf3044_jump_takeoff.c` 并用 Unicorn/trace 对照；在此之前
不应写死关卡高度或原生重力/冲量数值。

## 7. 本次验证

```sh
cd /Volumes/INTEL/Projects/kart-rider-remake/.worktrees/gf3044-jump-takeoff
python3 -I scripts/gf3044/audit_jump_takeoff.py \
  --out tests/fixtures/gf3044-jump-takeoff.json
npx playwright test tests/gf3044-jump-takeoff.spec.ts --reporter=line
```

本分支实测：7/7 通过；普通入口 smoke 使用隔离端口 `53150`，断言
`httpServer.address().port` 既不是 5173 也不是 4178。主 Vite `60801`
和预览 `48850` 未被操作。

## 8. 未验证项与剩余风险

- `ltejump` 是否就是主动弹射触发器，未证实；当前运行时类映射甚至更像
  道具接触对象。
- 原生触发形状/半径、接触后的垂直冲量、重力、落地判定和速度保持全部未定。
- 事件 `0x8B/0xC` 的消费者未定位。
- 三张图在 Web 未发布，无法从普通比赛入口实跑；本分支只验证普通入口
  不受影响，以及当前机制的回退/无垂直输出。
- P3-A 若使用不同 P3563 镜像，必须重新核对静态地址；本次地址只对
  `548d7024...` 负责。
