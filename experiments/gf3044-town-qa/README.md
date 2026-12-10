# 城镇手指桥碰撞定位工具

只读检查已发布 glTF，不修改赛道或运行时数据。

```sh
# 目标点附近的所有网格 AABB
node experiments/gf3044-town-qa/scan-scene.mjs village_I02 119.26 8.58 -270 30

# 目标 XZ 处实际穿过的所有三角形及高度
node experiments/gf3044-town-qa/triangle-probe.mjs village_I02 119.26 -270 0 30

# 单个 mesh 的近水平面；用于核对桥面/路面是否落在碰撞索引里
node experiments/gf3044-town-qa/mesh-faces.mjs village_I02 6

# 纯车辆物理自 z=-262 跨桥到 z<-305，逐速度输出峰值和接地状态
npx tsx experiments/gf3044-town-qa/crossing-probe.ts village_I02 -262
```

`village_I02` 的 `v_bridge00` 由源节点 `Object01` #55 和 `bridge` #634
合批到 mesh 6。两个节点的纹理属性都带 `<road/>`（`sound=돌다리`），但节点名不在
`Road*` 下，旧导出链只按节点名标记地面。COL-014 只把路线经过的 #55 中央桥面
8 个三角面加入 ground；并列的 #634 尚未接入，也没有路线采样经过它。
