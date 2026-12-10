# GF3044 赛道机制导出字段

`route.json` 的公开格式只有 `points`、`length` 和 `halfWidth`，不能表达原版
`TexProperty.property/road` 上的 `surface`、`rail`、`objectType` 或 course stroke
属性。直接按名称或材质猜测会改变碰撞/加速语义，因此 Web 运行时不从路线几何推导
这些字段。

只读取证清单见 [mechanics-manifest.json](mechanics-manifest.json)。它由
`tests/fixtures/gf3044-{rail-village_I15,rail-nemo_I03,boost-village_R14,jump-village_L03_03}.json`
生成：

```sh
node experiments/gf3044-track-mechanics/write-manifest.mjs
node experiments/gf3044-track-mechanics/write-manifest.mjs --check
```

清单记录源 `track.1s` SHA-256、发布 glTF/bin 指纹（有发布物时）、源 mesh/首索引/
索引数、源节点路径及完整属性。当前样本：

- `village_R14`：3 个 `surface=bcharge` 区间；
- `village_I15`：3 个 `rail=highSpeed`、1 个 `rail=kazamaspeed01` 区间；
- `nemo_I03`：2 个 `rail=highSpeed` 区间，以及 1 条 `surface=rail` 的 ToRoad；
- `village_L03_03`：归档 `track.1s` 与 `track_id.1s` 均完整解析，但未含 J/B/D
  stroke 属性。

未定项不填默认值：J 跳板 stroke 属 course-stage 资源；`bcharge` 到 native
stroke `B` 的同帧关系、玩家 `GoPlayKart` 状态机及 rail 五个参数消费点均需
P3-A 实机 trace。WASM 用状态位报告这些缺口，不能据此宣称 TRK-C09..C11 已全量移植。
