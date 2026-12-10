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

## WASM 候选 `fd13d458`

赛道机制模块一份实例、一块内存。DJ 原始赋值从偏移 76 读回四个 f32（16 B），
输入走三个 f32 和一个 i32 参数。冷却扣减走两个 f32 参数和一个 f32 返回值。
TS 保留首轮接触、持久冷却、速度写回和后续积分。机制模块旧 76 字节 ABI 保持兼容，
18 个归档机制用例旧/新二进制输出一致。146 组赋值和 28 组冷却共 612 个原生
f32 oracle 值，TS 与 WASM 分别逐位通过。用已发布的 nemo 网格与固定车辆输入跑
1,450 个子步，WASM、关闭 WASM、缺模块三条路径的逐步车辆状态相同。

在独立 Vite 服务上复跑。从 `origin/test/course-autopilot-driver` 导出固定版本的脚本，
再用本目录的观测器启动。观测器接受 `812bf88f` 和 `34ed5b54` 的精确脚本哈希，
保留实际键盘事件。
实时对照在 WASM 调用完成后用同组输入调用 TS 纯函数，用 `Object.is` 比较，
返回并写回 WASM 的结果。

```sh
npx vite --host 127.0.0.1 --port 55373 --strictPort
```

```sh
git -C <driver-repo> show 34ed5b5495eeb9bd1aabf45703bd327471396af9:scripts/audit-course-finish.mjs > /tmp/gf3044-dj-driver.mjs
GF3044_DJ_COMPARE_LIVE=1 node experiments/gf3044-direction-jump/observe-race.mjs \
  /tmp/gf3044-dj-driver.mjs 44 \
  --url='http://127.0.0.1:55373/?gf3044DirectionJump=1&gf3044WasmTrackMechanics=1' \
  --ids=nemo_I01 --jobs=1 --attempts=1 --seconds=380 --reset-loop=4 \
  --out=<empty-output-dir> --revision=fd13d458c60c173c8d1b60aebde052303577051b
```

用 `GF3044_DJ_BLOCK_WASM=1` 替换实时对照环境变量可模拟缺包。省略
`gf3044WasmTrackMechanics=1` 可显式走 TS。更换 `--ids=beach_I01` 检查无 DJ 的
普通赛道。每种运行单独归档。`wasm-race-evidence.json` 记录原始轨迹的路径、SHA-256、
执行计数、赋值和积分速度、冷却、落地点、圈门和结束状态。

`812bf88f` 实跑首板时，mesh 60 first 93 的速度由 WASM 写回
`(0,82,-80)` m/s，该子步结束为 `(0,81.8824,-80)` m/s。落地 y85，
全程 1 次 WASM 赋值、150 次 WASM 冷却、0 次 TS 调用。另一局对照
154 个实时值，逐值 `Object.is` 相同。拦截实际 WASM 请求后，1 次 TS 赋值和
150 次 TS 冷却，仍以相同赋值起跳并落到 y85。独立浏览器场次的键盘时序有差异，
同输入结论采用实时和固定子步对照。`beach_I01` 正常 F5 三圈 308.136 s，
0 撞 0 复位，WASM/TS 四个计数皆为 0，显示成绩后回房。

次板 `DJ80/0/32` 的源三角面位于 x523–529.5、z−847..−833、y85.02。
同 XZ 定点对照，y85 的轮胎接触触发 WASM 赋值 `(80,32,-0)` m/s，y70
下层无事件。上游 x456/z−840 的已发布碰撞只查到 y70，源面
`Object274373082@s0` 的 y84.962 属于尚未接入的上层候选。
司机组回查旧正常 F5 轨迹。`gf3044-direction-jump-race-fast` 中，t56.83 s
在 x459.82/y84.079/z−840.23 已离地，t58.68 s 在 x509.30/y70 接地，
随后 x514.09 停滞。`gf3044-direction-jump-race-slow` 也从 x458.06/y84.037
降至 x511.22/y70。两次运行的司机哈希见各自 `run.json`。同版原生上层入口、
Web 自然压上层板，以及倍率标志在正常玩家流程的写入条件仍需取证。

`34ed5b54` 在同一候选、棉花糖 C1、`cn-s7` 的正常 F5 实跑中，绕过旧司机
停点，三圈门时刻为 76.830、152.210 和 228.140 s。全场 1 撞、0 复位、
0 路面诊断异常，显示成绩后回房。每圈分别自然命中 `DJ0/80/82` 和后段
`DJ0/-43/90`，共 6 次 WASM 赋值、900 次 WASM 冷却、0 次 TS 写回，
924 个同子步 TS 对照值全部 `Object.is` 相同。上层 `DJ80/0/32` 自然命中 0 次。

| 第一圈自然命中 | 时刻 / 首轮 / 网格索引 | 覆盖速度 → 子步结束 m/s | 落地 |
|---|---|---|---|
| `DJ0/80/82` | 41.810 s / 0 / mesh 60 first 93 | `(0,82,-80)` → `(0,81.8824,-80)` | 43.848 s、y85 |
| `DJ0/-43/90` | 66.688 s / 0 / mesh 60 first 84 | `(0,90,43)` → `(0,89.8824,43)` | 68.764 s、y130 |

两次覆盖都写入 `0.30000001192092896` 秒冷却。完整轨迹、六次起跳和落地截图、
成绩页截图在 `/Volumes/SNDK/private-tmp/gf3044-wasm-direction-jump-f5-supported-observed`。
P3563 行为采样和 GF3044 同版三维拾取、原生状态 6、声音及正常玩家倍率写入条件
仍待实机核对。
