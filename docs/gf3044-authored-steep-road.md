# GF3044 作者陡坡接地

`fairy_I02` 的原包 `Object49@s0`（mesh 29，首索引 267、273）覆盖 s850–875
的下行主路。两个三角面均继承空 `<road/>`，`|normal.y|` 为
`0.564284`、`0.564271`，对应 55.647°、55.648°。源节点、顶点与坡前坡后采样
见 `experiments/gf3044-theme-ground/residual-diagnosis.json`。可用
`scripts/gf3044/diagnose_theme_ground_residual.py --data <解包目录>` 重算。

原包 `track.1s` SHA-256 为 `05aabb233801ef134bf7389f61d725f37f64911132d9addb67a172121b1fd455`。
对应发布的 `track.bin` SHA-256 为 `f3e7ff7afdd9f9c951358e6dab78ef7dc2b51a7ee440789840490941f9620e8f`。
运行时从 `src/game/gf3044-steep-road-faces.json` 读取这些已核实的索引，
让这些三角形参加现有地面查询和顶面扫掠。显式碰撞补充条目的优先级更高。
普通面的 `FLOOR_NORMAL_Y=0.65` 和选层规则继续沿用。

## 正常练习房

同 `test/course-autopilot-efficiency@812bf88f`、同棉花糖 C1 / `cn-s7`，
普通菜单选 `fairy_I02` 按 F5。两次均关闭 DJ。

| 对照 | 首次复位 | 原坡经过 | 结果 |
|---|---|---|---|
| `234b2eec` 地面分类 | s881.30，y87.272 | 坠过陡坡 | 45.328 s，0/3 圈，4 复位 |
| 两面启用 | s1742.83，y95.816 | s855.80 至 878.19 均接地、0 碰撞 | 78.042 s，0/3 圈，4 复位 |

候选车辆沿作者面降到 s874.72 / y103.009，s878.19 回到全接触，之后驾过原卡点。
新首复位在 `(690.02,95.816,-542.86)`，邻近 `Plane3768@s0`（mesh 0，
first 0/count 24）的 `DJ0/-50/43`。该源面在 y112.445–114.348，这次车在
DJ 面前已低于其高度。飞抵装置的上游轨迹和全圈仍需单独验证。
原始归档位于 `/Volumes/SNDK/private-tmp/gf3044-authored-steep-road-fairy`
及同名 `-control` 目录。

41 项 Playwright 验证包含两个作者坡面的接地/顶面扫掠、从坡下向上扫掠的反例、
nemo x515 真墙、x523 上下层、旧桥下净空、原包护栏和 forest/ice 的上坡落地。
另跑 `npx tsc --noEmit`、`npm run build` 和 `git diff --check`。
