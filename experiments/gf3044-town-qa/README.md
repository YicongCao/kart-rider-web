# 城镇图碰撞定位工具

只读检查已发布 glTF，不修改赛道或运行时数据。

```sh
# 目标点附近的所有网格 AABB
node experiments/gf3044-town-qa/scan-scene.mjs village_I02 119.26 8.58 -270 30

# 目标 XZ 处实际穿过的所有三角形及高度
node experiments/gf3044-town-qa/triangle-probe.mjs village_I02 119.26 -270 0 30

# 单个 mesh 的近水平面；用于核对桥面/路面是否落在碰撞索引里
node experiments/gf3044-town-qa/mesh-faces.mjs village_I02 6

# 纯物理扫速：桥面/地面是否支撑车辆通过
npx tsx experiments/gf3044-town-qa/crossing-probe.ts village_I02 -262

# 钟楼：P3563 落层点附近的 ground/墙查询
npx tsx experiments/gf3044-town-qa/i01-ground-probe.ts

# 钟楼：按 P3563 偏线初速复算 Web 轨迹（不修改游戏状态）
npx tsx experiments/gf3044-town-qa/i01-trajectory-probe.ts

# 物理整圈路线跟随（route wrap，不是正常入口/终点门完赛）
npx tsx experiments/gf3044-town-qa/full-lap.ts village_I02 /tmp/I02-full.json 45
```

`village_I02` 的 `v_bridge00` 由源节点 `Object01` #55 和 `bridge` #634
合批到 mesh 6。两个节点的纹理属性都带 `<road/>`（`sound=돌다리`），但节点名不在
`Road*` 下，旧导出链只按节点名标记地面。COL-014 只把路线经过的 #55 中央桥面
8 个三角面加入 ground；并列的 #634 尚未接入，也没有路线采样经过它。

`village_I01` 的上层 `F_road00`（node 38/mesh 37）与 `fence11`
（node 37/mesh 36）见 `WASM-CORE-PORT.md` 4.2 的 P3563 对照。钟楼复位点
route s≈1283.31 来自 `feat/gf3044-p3-telemetry@ffbea732` 的
`capture/bell_lap2.summary.json`；这是 P3563 行为代理，不是 GF3044 oracle。
