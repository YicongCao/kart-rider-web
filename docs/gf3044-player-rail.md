# GF3044 玩家高速轨道

本分支验证了玩家轨道状态机的四个可独立执行阶段，以及单独的 AI 倍率分支。
基线为已验方向弹射 `17e7bc5cf445488db89378db999a2a2734f4cf51`。
入口事件与原生路线游标尚待建立可回放关联，比较器只在 `experiments` 运行。

## 原生玩家路径

证据为镜像基址 `0x400000`、SHA-256
`7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`
的 GF3044 dump。

| 阶段 | 指令证据 | 输入和结果 |
|---|---|---|
| 请求进入 | `0xACEAC8–0xACEB5B` → `0xA30810` | 分发器查 `rail` 和 `in:next`，且目标车指针匹配。进入待吸附状态 `+0x1CC=1`，状态 2/3 忽略重复进入。初始化 `+0xBD0=1.618 s`、`+0xBD4=0.01 s`、`+0xBE4=0`，并重置中间状态。`+0xA70 * 3.6` 换算成 km/h，小于 100 时给 `+0xBD0` 增加 `(100−速度)^2/1000` 秒。 |
| 取得轨道 | `0xA362E0` / `0xA364A1–0xA3657E` | 待吸附时使用缓存或重新场景查询的 rail ID。`0x958EF0` 对课程游标查 offset 0 的点。当前位置到点的三维距离严格小于车字段 `+0x628`，且原生 `projected.z < kart.z + 1 m`。通过后查 ID、复制 rail 参数至 `+0xB50`、进入状态 2。`+0x628` 在这里是距离门槛，数值来源仍待核对。 |
| 导向与超时 | `0xA34B40@0xA35245` → `0xA37A30@0xA37A4A` → `0xA3E680` | 主子步只在状态 2/3 调用。`0x95AF10` 刷新游标，`0x958EF0` 从课程分段/路由取 offset 1 m 的位置、前向、上向与属性。`D=projected−position` 的长度须至少 `0.3f m`，`dot(D, tangent) >= 0`，零点积通过。成功清 `+0xBE4`，在 `+0xB78` 以列写入 `(-T)×N`、`-T`、`((-T)×N)×(-T)`。失败且仍有 rail 标签时按实际子步秒数累加，严格大于 `0.5 s` 才置 `+0x5F8`。成功分支不清该标志。 |
| 离轨 | `0xA3E711` 或 `0xACEB38` → `0xA30930(1,6)` | 课程查询失去 rail 标签，或分发器匹配 `out:next`，进入状态 6，`+0xBE0=0.1f s`。离轨分支还调用 `0xA436C0` 及表现层，两者的效果未纳入计算器。 |
| 在轨速度 | `0xA37B22–0xA37C4F` | 速度模长夹到 `+0xB58/+0xB5C`，向量沿调用者已选的方向重写。即使当前速度为 0，已进入本段后也会应用下限。方向来自投影与车辆位置，零距离分支取 `+0xA50`。 |

`0x8C5BD3/0x8C5C00` 将 `rail.bml` 的 min/max 各除以二进制的 `3.6f`。
源 `track_common/rail.bml` SHA-256 为
`a558742ed13760c63cd55ed7c7b9446559b26d824d74e678fb252cc88e51a157`。
`highSpeed` 原始 min/max `300/350 km/h` 转为 `83.3333359/97.2222214 m/s`。
`accelFactor/resistFactor/gravityFactor` 原始 `2/1/0.5` 依次进入
`+0xB60/+0xB64/+0xB68`。`+0xB60` 在 `0xA37D61` 等处随力参数传入，
`+0xB68` 在 `0xA384F3` 后缩放向量。三项完整消费顺序、阻力调用及实跑值待证。

AI `GoBasicAiKart@0x952040` 的 `0x9525C3–0x952623` 根据标签写 `+0x628=2.0f`，
失去标签且毫秒计时清掉后才回 1。此分支无方向判定。既有实验把
`railDirectionOk` 作为宿主门，不能作为这一段的原生输入。玩家待吸附距离门
和 AI 倍率同为偏移 `+0x628`，两者各自属于不同路径。

## 逐位比较

Python oracle 执行原生指令和向量辅助函数，固定镜像摘要。投影阶段用 fixture
替代课程查询和属性容器，校验其 ABI、offset 和调用顺序。退出保留原生状态写回，
隔离 `0xA436C0` 和表现副作用。入轨距离段停在查 ID 之前，速度段接收已选方向，
分别限定比较范围。输入使用原生 Z 向上坐标，Web 对应 `(x,z,-y)`。

- 玩家 35 组，由 6 组待吸附、7 组距离/高度、15 组导向/超时/离轨与 7 组速度夹值组成。
  TS 与独立实验 WASM 分别 35/35，含有符号零比较。AI 与原生单独比较 6/6。
- 合成向量包括低速、点积为零、反向、短位移、投影点在车上方恰好 1 m、
  严格 0.5 s 计时边界、无标签离轨。低速由已触发待吸附和已吸附夹速两个阶段分开观察。

```sh
python3 experiments/gf3044-player-rail/oracle.py /private/tmp/gf3044_dump.bin /tmp/rail-vectors.json
cmp /tmp/rail-vectors.json experiments/gf3044-player-rail/vectors.json
node wasm-src/build-track-mechanics.mjs --player-rail
node experiments/gf3044-player-rail/compare.mjs /tmp/rail-vectors.json
node experiments/gf3044-player-rail/compare.mjs /tmp/rail-vectors.json ts
python3 experiments/gf3044-player-rail/source_audit.py <GF3044-unpacked-Data>
```

## 普通房入口阻断

原包 `jurassic_R03`、`nemo_I03`、`village_I15` 分别有 6、1、3 条
`ToRoad.surface="rail"` 记录。侏罗纪 `RoadObj02` 的轨道记录有位置、前向、
上向和门矩形，源纹理属性 #3515/#4773 则给出独立的 `highSpeed` ID。
`beach_I01` 无这两类轨道声明。四份 `track.1s` 均未直接序列化 `in:next` 或
`out:next` 字面量。Web `route.json` 仅发布重采样路线位置、前向、上向、曲率和
距离，现有轮胎探点也不能恢复 `0x958EF0` 的原生分段/事件游标。

复用 c286 在 `cd0aeaca` 的普通 F5 归档
`/Volumes/SNDK/private-tmp/gf3044-jurassic-r03-qa/rail-deck-{all,retry}.json`。
两次在 s3530.48 附近掉出支撑，未到 s3595 轨道入口。`terminal-replay.json`
含八条原包 KAP 的轨顶轨迹和冻结四轮样本，可用于姿势对照。KAP 不含车辆模式、
进入事件或课程属性容器。轨顶、轨下和非轨道的实跑机制计数仍无可比输入。
另一可选图 `nemo_I03` 的 `liftup` 在 s≈2916、y≈332.77，已归档的 `9a1f3002`
普通 F5 样本在 s9.06 首次复位，结束时为 0 圈、5 复位，无法提供轨道触发输入。
归档为
`/Volumes/SNDK/private-tmp/gf3044-cross-theme-r2-9a1f3002-20261211/continuation/batch-05/nemo_I03/nemo_I03.json`。

下一次原生取样需要在同一车依次记录 `0xACEB5B`（触发段 ID 与事件属性）、
`0xA3649C`（offset 0 的游标、位置、场景 rail ID 与 `+0x628`）、
`0xA3E6F1`（offset 1 的游标、位置、前向、上向与课程属性）以及
`0xA37C4F` 和 `0xA30930`（速度写回及退出）。优先使用
`jurassic_R03` 的 RoadObj02 入口、再取低速及轨下通过。取得绑定后才可沿
普通 F5 做玩家 WASM/TS 写回。TRK-C11 保持进行中。
