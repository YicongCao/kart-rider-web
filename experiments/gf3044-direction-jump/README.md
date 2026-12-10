# GF3044 方向弹射验证

产品提交 `150bd0aebefa8a27d4a63da7db2989c6b8959da9`，父提交 `234b2eec`。
验证数据与产品分别提交。方向弹射正常入口为练习房选 `nemo_I01`、棉花糖 C1、
`cn-s7`，按 F5，候选地址加 `?gf3044DirectionJump=1`。

## 原生对照

```sh
python3 experiments/gf3044-direction-jump/oracle.py \
  /private/tmp/gf3044_dump.bin tests/fixtures/gf3044-direction-jump-oracle.json
npx playwright test tests/gf3044-direction-jump.spec.ts tests/landing-sweep.spec.ts \
  tests/kart-runtime.spec.ts --workers=2 --reporter=line
```

146 组（73 个实测静态标签各取两个 `+0x630` 值）写入 x/y/z 和冷却，以及 28 组
冷却分支，合计 612 个 f32 逐位相同。Unicorn 从解析之后的原生写回入口运行，
stub 音效分支，原生继续写到状态 6 / `+0xBE0=0.1f`。冷却入口独立运行至属性
查询前或提前退出。属性解析、首轮拾取和轨迹仍分别依赖原包导出、Web 测试和原生
实机的后续对照。Playwright 19 项通过，另跑 TypeScript、Vite 构建和 diff 检查。

## 真实键控

`observe-race.mjs` 复用 `test/course-autopilot-efficiency@812bf88f` 的纯键控司机。
参数 `23`/`44` 为巡航目标，实测入板速度取事件 `before`，二者可因逼近制动和
中途复位而逆序。切换候选地址时维持相同司机和 normal practice 流程。

```sh
node experiments/gf3044-direction-jump/observe-race.mjs \
  <driver-worktree>/scripts/audit-course-finish.mjs 44 \
  --url='http://127.0.0.1:55371/?gf3044DirectionJump=1' \
  --ids=nemo_I01 --jobs=1 --attempts=1 --seconds=170 \
  --reset-loop=4 --out=<empty-output-dir> --revision=150bd0ae
```

原始轨迹和截图在 `/Volumes/SNDK/private-tmp/gf3044-direction-jump-race-{fast,slow,off}`。
这三次使用提交前同一实现，正式提交把场景数据导入改为打开开关后惰性加载。

| 普通 F5 | 入板 m/s | 首轮 / 索引 | 原始赋值 → 子步末速度 m/s | 落地 | 结果 |
|---|---:|---|---|---|---|
| 开关缺省 | — | — | — | — | 57.294 s，s1200.84 四次复位，0/3 |
| 开启，巡航目标 44 | 20.12 | 0 / mesh 60 first 93 | `(0,82,-80)` → `(0,81.8824,-80)` | 46.048 s，s1355.639，y85 | 74.396 s，s1738.11，0 复位，0/3 |
| 开启，巡航目标 23 | 51.99 | 2 / mesh 60 first 93 | `(0,82,-80)` → `(0,81.8824,-80)` | 50.748 s，s1370.660，y85 | 82.246 s，s1738.12，1 次入板前复位，0/3 |

两个 on 样本初始冷却均为 `0.30000001192092896` 秒，腾空时保持，截图对应首个
落地帧或首个可观察的帧末。巡航 44 的样本落地后在 s1363.94 的四轮接触比例为
1、碰撞数为 0，继续至 s1738。圈门及成绩尚未发生。`forest` 是普通坡负对照，
候选开关开启进入仍无 DJ 数据，270 s 内完成 1 圈，0 撞 0 复位。带真桥下
穿越的落地扫掠测试、普通坡接地测试同批通过。

提交 `150bd0ae` 的 `beach_I01` 负对照开着 DJ，三圈 307.986 秒，0 撞、
0 复位、0 DJ 事件，成绩显示后回房。原始轨迹、三圈门和成绩截图归档于
`/Volumes/SNDK/private-tmp/gf3044-direction-jump-beach-control-retry`。

下一共同阻点是 `x≈514.1, y=70, z≈-840`。中线下层在 x515 遇到已发布的
mesh 133 first 87/90 竖壁，其上下界为 y70/85，板 `DJ80/0/32` 在右侧
x523..529.5 的 y85.02。到墙前先从 y85 落到 y70，原因可复查为 x456..510
原包 `Object274373082@s0`（mesh 57 first 120..474）有约 y85 的静态
`<road/>` 面，例如 x456/z-840 命中 first 228 的 y84.962。它未入已发布地面，
而导出路线在此逐渐降到 y70。原版究竟走上层，还是下层存在机关开路，需同版
正常 F5 时核实。按当前证据保留 x515 两层分隔。
