# GF3044 漂移集气 `0xA35D60` WASM 移植（PHYS-B07）

状态：实现 + native oracle + A/B 完成，默认关闭；PHYS-B09 默认上线未勾选。
日期：2026-12-10。
分支：原 `feat/gf3044-drift-wasm-gauge`；集成于 `feat/gf3044-wasm-integration`。

## 1. 结论

- `0xA35D60` 的三段集气公式已按运行时恢复的原生正文逐条转写为 C → WASM，
  ABI 在 v1 末尾追加，v1 的 200 B 前缀不变。
- Unicorn 直接执行 GF3044 原生 x86 函数，157 个合成状态 **157/157 位级一致**
  （gauge、elapsed、charge 全 0 ulp），三分支、全 gate 组合、`maxGauge <= 1`
  短路均覆盖。
- TS 侧 `?gf3044WasmGauge=1` 默认关闭；统一入口 `?gf3044Wasm=1` 会在同一场
  同时启用横向/纵向/集气，`?gf3044Wasm=0` 为总 kill switch。off 与原 TS 逐位相同，on 只替换
  `fillDriftGauge`，牵引/横向力不变（A/B 整车动力学 20010/20010 项完全相等）。
- 旧调研中的 `+0xaa0 = 容量` 说法不成立：`+0xaa0` 是**本次漂移已历时间**；
  `+0x6bc` 是漂移入口的 6000 快照，`0xA35D60` 不读取它。详见 §4。

## 2. C ↔ asm 映射

### 2.1 调用与正文

| 范围 | 内容 |
|---|---|
| `0xA35D60..0xA35DC8` | 静态入口、参数读取、gate 字节准备 |
| `0x14EB772..0x14EC080` | VM 恢复的原生正文（gauge 主体） |
| `0xA35EA2..0xA35FF0` | 返回路径 / 帧尾 |
| `0x9627A0` | `gauge += arg` 原生 helper；实际执行，不 stub |
| `0x6684C0` | 组件 getter；实际执行，不 stub |

关键指令点：

| 地址 | 指令/行为 |
|---|---|
| `0x14EB7F2` | 取 `+0x734`（DriftMaxGauge） |
| `0x14EB7FF` | `ucomiss maxGauge, 1.0`；`<= 1` 走 `gauge = 1.0` 短路 |
| `0x14EC079` | `+0xaa0 += dt`（先加 dt，再选分支） |
| `0x14EBBB5` / `0x14EBD05` | `temp = (vLat * dt) * vLat`，两次 f32 `mulss` |
| `0x14EBDC6..0x14EBDDE` | 调用方 mode 字节非 0 时 `temp *= 2.0` |
| `0xA35F14` / `0xA35F62` | `elapsed < 0.2` / `< 0.5` 比较 |
| `0xA35F3D` / `0xA35F8C` / `0xA35FCB` | 三个分支的 `0x9627A0` 累加点 |
| `0xA35FAB..0xA35FB8` | `temp / (elapsed * 2.0)` |

### 2.2 公式

```text
gate = (mode_flag != 0 || this+0x188 != 0)
       && getter(this+0xe00) == 0
       && this+0xa9c != 0
       && !(vForward < 0 || vForward NaN)

if maxGauge(+0x734) <= 1.0:
    gauge(+0xaac) = 1.0; return        // +0xaa0 不递增

T = f32(elapsed(+0xaa0) + dt); +0xaa0 = T
temp = f32(f32(vLat(+0xa60) * dt) * vLat)
if mode_flag != 0: temp = f32(temp * 2.0)

charge = T < 0.2 ? f32(3.0 * temp)
       : T < 0.5 ? f32(1.5 * temp)
       :            f32(temp / f32(T * 2.0))

gauge = f32(gauge + charge)            // 无 6000 钳制
```

常量已从 dump 核对：`0xfe5744 = 1.0`、`0xff2138 = 3.0`、
`0xffdf4c = 1.5`、`0xff0fc0 = 2.0`、`0xfeea3c = 0.5`、
`0x102acc0 = 0.2`、`0xff01d0 = 20.0`。

注意：阈值比较用的是**加上 dt 之后**的 `T`，不是输入 `+0xaa0`。例如
`dt=0.002, vLat=10, mode=1` 时，输入 elapsed `0.198` 已进入第二分支。

## 3. ABI v3（共享 surface + gauge）

`wasm-src/gf3044_abi.h`：`GF3044_ABI_VERSION = 3`，
`GF3044_ABI_V1_BYTES = 200`，`GF3044_ABI_SURFACE_V2_BYTES = 372`，
总大小 `104 * 4 = 416 B`。v1/v2 字段偏移不变，v3 在 surface 字段之后
追加 gauge 字段。

| 偏移 | 字段 | 类型 | 语义 |
|---:|---|---|---|
| 372 | `gauge_mode_1cc` | f32 | `0xA34B40` 的 `cStack_9`；`+0x1cc == 2/3` 时为 1，非 0 时 charge ×2 |
| 376 | `gauge_flag_188` | f32 | `this+0x188` gate 字节；`inferred` 为漂移会话 latch |
| 380 | `gauge_state_e00` | f32 | `getter(+0xe00) == 0` gate；web 无对应物，传 0 |
| 384 | `drift_max_gauge` | f32 | `+0x734`，`<= 1.0` 短路 |
| 388 | `gauge_elapsed` | f32 | `+0xaa0`，**本次漂移已历时间（秒）** |
| 392 | `gauge` | f32 | `+0xaac`，当前未入账 gauge |
| 396 | `per_drift_cap_6bc` | f32 | `+0x6bc`，证据字段；本函数不读 |
| 400 | `drift_cap_b44` | f32 | `+0xb44`，证据字段；本函数不读 |
| 404 | `gauge_charge` | f32 | 本步 charge（输出） |
| 408 | `gauge_branch` | i32 | 0 gated / 1 3× / 2 1.5× / 3 reciprocal / 4 maxGauge 短路 |
| 412 | `gauge_status` | i32 | 0 ran / 1 gated |

导出：`gf3044GaugeStateSize()`、`gf3044A35D60Gauge(ptr)`、`memory`；
零 imports。

## 4. 证据修正

本次 Unicorn 指令跟踪与实际 getter 执行确认：

- `+0xaa0` 是**时间**，不是容量。旧 `03-gauge.md` 的“`+0xaa0` 初值=6000 快照”
  是候选推断，已证伪。
- `+0x6bc` 是漂移入口写入的 6000 快照，`+0xb44` 是它的牵引倍率；
  `0xA35D60` 不读取二者。`+0x734` 才是本函数的 `DriftMaxGauge`。
- `0xA35D60` 内部**没有** gauge 上限钳制；累加是裸 f32 `addss`。
- 满槽入账不在本函数：`0xA41C50` 一带把 `+0xa90 + +0xaac` 钳到 `+0x734`
  后写回，并清 `+0xa9c/+0xaa0/+0xaac`；A39040 的漂移结束/低速分支也执行同类
  入账。TS 侧保留现有的“满即入账”事件，并在 on 路径入账时清
  `driftGaugeElapsed`，对应原生清 `+0xaa0`。
- `0xA35D60` 的 gate 字节来自调用方：`0xA351CC` 判断 `+0x1cc == 2 || 3`，
  结果存入 `0xA34B40` 的 `cStack_9`，再作为第二个栈参传入。

## 5. Oracle

复现：

```sh
node experiments/gf3044-gauge/gen-states.mjs \
  experiments/gf3044-gauge/states.json
python3 experiments/gf3044-gauge/oracle.py \
  experiments/gf3044-gauge/states.json \
  experiments/gf3044-gauge/native.json
node experiments/gf3044-gauge/compare.mjs
```

Oracle 直接映射 `/private/tmp/gf3044_dump.bin`
（SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，
image base `0x400000`，flat file offset = VA − 0x400000），
`ECX = object`、栈传 `&dt, &mode`。只 stub VM 的两个 seam：

- `0xEB0FA0` 分配器 → 映射的 scratch 指针；
- `0xEB12D0` VM 终止 → 返回。

`+0xe00` getter、`+0x734/+0xa60/+0xaa0/+0xaac` 组件、`0x9627A0`
均执行真实原生代码。

结果：

- 生成 157 状态，原生执行 0 errors；
- `compare.mjs`：157/157 行 zero-ulp，mismatches 0；
- 分支覆盖：gated 15、3× 32、1.5× 46、reciprocal 60、maxGauge 短路 4；
- 逐位比较 `gauge`、`elapsed`、`charge`（原生 `0x9627A0` 的 `addss` 参数）。

锚点（`dt=0.002, vLat=10, mode=1, gauge=0`）：

| 输入 elapsed | 分支 | 原生 / WASM gauge |
|---:|---|---:|
| 0 | 3× | 1.2000000476837158 |
| 0.198 | 1.5× | 0.6000000238418579 |
| 0.498 | reciprocal | 0.40000003576278687 |
| 0.5 | reciprocal | 0.39840641617774963 |
| 1.0 | reciprocal | 0.19960081577301025 |

`mode=0, +0x188=1` 时同状态为 `0.30000001192092896`（不翻倍）；
`+0x734 <= 1` 时 `gauge = 1.0`、elapsed 不变。

产物：`states.json`、`native.json`、`native-results.csv`、
`compare-rows.json`、`compare-results.csv`、`compare-summary.json`。

## 6. TS 接线

- `src/game/gf3044-wasm-gauge.ts`：ABI 打包/读回，无 DOM、无 Vite `?url`。
- `src/game/gf3044-wasm-gauge-browser.ts`：`?url` 惰性装载，失败后下次重试。
- `src/game/vehicle.ts`：
  - 新增 `VehicleTuning.gf3044WasmGauge?: boolean`，默认 off；
  - off 走原 `fillDriftGaugeTs`，公式、f32/double 运算顺序不变；
  - on 只替换 `fillDriftGauge`，缺失 WASM 时本子步回退 TS 并触发重试；
  - on 不使用 surface multiplier（原生 gauge 函数无 surface 输入）；
  - `updateGaugeInventory` 的“满即入账”保留在 TS；on 路径入账时清
    `driftGaugeElapsed`。
- `src/game/game.ts`：`?gf3044WasmGauge=1`；与 kernel/drivetrain 查询用
  spread 合并，不再互相覆盖。
- `src/ui/hud.ts`：`showNitroAcquired` 保留；满闪 300 ms，图标 delay 70 ms +
  230 ms，总时长约 0.3 s（按视频实测时序校准）。

### 6.1 on 路径的接线取舍（`inferred`）

| 字段 | 传值 | 依据 |
|---|---|---|
| `gauge_mode_1cc` | 0 | web 没有 `+0x1cc` 状态机；`0xA3657E` / `0xA3818C` 显示 2/3 是原生漂移/boost 相位，但无法证明 web 时间赛漂移应映射到 2/3。取中性 0，不启用 2× |
| `gauge_flag_188` | 1 | `0xA36D46` / `0xA37720` 在漂移更新中置 1，`0xA37441` 清零；按“漂移会话 latch”推断 |
| `gauge_state_e00` | 0 | web 无 `+0xe00` 相位查询对应物；0 保持 gate 打开 |
| `drift_event(+0xa9c)` | 1 | `fillDriftGauge` 只在 `driftPhase != none` 时调用 |
| `per_drift_cap_6bc` | 6000 | 原生漂移入口常量快照；仅证据，不参与本函数 |
| `drift_cap_b44` | 1 | 中性牵引倍率；仅证据，不参与本函数 |

## 7. A/B 数字

`node experiments/gf3044-gauge/ab.mjs`，S7 cotton6（`driftMaxGauge=4300`，
旧 TS `driftGaugeScale=3.7`），speed 42、throttle 1、steer 1、drift 4 s：

| t (ms) | off gauge | on gauge |
|---:|---:|---:|
| 200 | 0.008570 | 0.002316 |
| 500 | 0.224921 | 0.060790 |
| 1000 | 0.589067 | 0.159207 |
| 2000 | 0.808157 | 0.218422 |
| 3000 | 0.858408 | 0.232003 |
| 4000 | 0.866886 | 0.234294 |

该脚本中 kart 在 1 s 后逐渐横滑到低速，因此两组都未满槽；它的价值是动力学
对照：`x/y/z/yaw/speed/lateralSpeed/planarSpeed/worldSpeed/yawRate/rollRate`
共 20010 项，**20010/20010 逐位相等，maxAbsDiff = 0**。这证明 on 只改
gauge/inventory，不改牵引/横向力。

固定侧滑速度的速率对照（首次满槽，mode0 / 旧 TS 公式）：

| vLat (m/s) | WASM mode0 | 旧 TS |
|---:|---:|---:|
| 10 | > 20 s | > 20 s |
| 20 | > 20 s | > 20 s |
| 30 | > 20 s | 818 ms |
| 40 | 13354 ms | 288 ms |
| 47 | **3034 ms** | 176 ms |
| 50 | 1928 ms | 156 ms |

47 m/s 是 GF3044 角 11 遥测组的最大侧滑（46.9 m/s）。原版 mode0 在该侧滑下
满 4300 需 3.03 s，与视频实测 3.2–3.8 s 同量级；旧 TS 的 3.7 增益只需
0.18 s，明显过快。低侧滑时原版 reciprocal 分支按 `1/(2T)` 衰减，因此 30 m/s
以下满槽非常慢；这是原版公式本身的行为，不是实现偏差。

## 8. 验证命令

```sh
node experiments/gf3044-gauge/gen-states.mjs experiments/gf3044-gauge/states.json
python3 experiments/gf3044-gauge/oracle.py experiments/gf3044-gauge/states.json experiments/gf3044-gauge/native.json
node experiments/gf3044-gauge/compare.mjs
node experiments/gf3044-gauge/ab.mjs
npx playwright test \
  tests/gf3044-wasm-gauge.spec.ts tests/gf3044-wasm-core.spec.ts \
  tests/gf3044-wasm-drivetrain.spec.ts tests/kart-runtime.spec.ts \
  tests/kart-tuning.spec.ts tests/boosts.spec.ts \
  --workers=1 --reporter=line
npx tsc --noEmit
npm run build
```

本轮结果：oracle 157/157 零 ulp；Playwright 51 passed；`tsc`/`build` 通过。

## 9. 未验证项 / 剩余风险

- **P3-A 实机 trace 仍不能用于 gauge 对照**：`origin/feat/gf3044-p3-telemetry`
  已有 `corner11.summary.json`（`96840860`），但那是 P3563 trace，
  `gf3044SigMatch=false`，摘要与原始行都没有 GF3044 的
  `+0xaa0/+0xaac/+0xa9c` gauge 字段；`steer_raw` 不是 `+0xaa0` 的有效读数。
  因此当前只有合成状态 + GF3044 原生 oracle，没有真实逐帧 gauge 状态对照；
  P3-A 补采 GF3044 gauge 字段后再加一组。
- **`+0x1cc` / `mode_flag`**：2/3 的漂移/boost 相位语义是静态推断；若实机
  证明漂移主段处于 2/3，当前中性 0 会少 2×。这是 PHYS-B09 前必须用 trace
  确认的第一项。
- **满槽入账调用频率**：`0xA41C50` 的 sum/clamp 路径已定位，但它与
  “满槽瞬间”还是“漂移结束”的精确调用关系仍未被实机逐帧验证；TS 侧按
  “满即入账”实现，并在 on 路径清 elapsed。
- **HUD 0.3 s**：来自视频抽帧（25 fps），不是二进制常量；槽体满闪和图标
  点亮的具体曲线仍是 TS 近似。
- **`+0x188` / `+0xe00`**：业务语义 `inferred`；接线取 1 / 0。
- **`+0x6bc` / `+0xb44`**：只作证据字段，`0xA35D60` 不读取；不要把它们
  当成容量或钳制输入。
- **单位**：ABI 沿用 v1 的 m/s 约定；47 m/s 锚点与视频满槽时间吻合，
  但真实 trace 仍应确认 `+0xa60` 的实际量纲。
