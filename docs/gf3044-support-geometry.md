# GF3044 逐车悬架支撑几何

状态：2026-12-10 · PHYS-B05 的逐车 `rootBounds` 支撑几何子项。

## 原版规则

GF3044 内存快照 SHA-256 为
`7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，
image base `0x400000`。`0xA2E533–0xA2E59A` 的原始指令为：

```text
0xA2E539  movss xmm0, [bounds + 0x0C]   ; max.x
0xA2E53E  subss xmm0, [bounds + 0x00]   ; - min.x
0xA2E542  mulss xmm0, [0xFEEA3C]        ; * 0.5f
0xA2E564  call  0x603520                ; min(value, 0.98f)
0xA2E571  mov   [kart + 0x650], eax     ; halfWidth

0xA2E57D  movss xmm0, [bounds + 0x10]   ; max.y
0xA2E582  subss xmm0, [bounds + 0x04]   ; - min.y
0xA2E587  mulss xmm0, [0xFEEA3C]        ; * 0.5f
0xA2E592  movss [kart + 0x654], xmm0    ; halfLength
```

`0x603520` 是原版 `min(float, float)`，`0x102FC44` 为
`0.9800000190734863`。模型局部轴向为 X=右、Y=前，单位是米；该设置没有额外的
轴交换或缩放。`0xA30AB0` / `0xA30C96` 把 `+0x650/+0x654` 复制进四轮探点向量，
`0xA30DE8` 用两者的平方和求支撑力臂。

因此：

```text
rawHalfWidth  = f32((max.x - min.x) * 0.5f)
halfWidth     = min(rawHalfWidth, 0.9800000190734863)
halfLength    = f32((max.y - min.y) * 0.5f)
```

## 数据路径

审计从 `DataPack2_00000..00021.rho5` 的 `kart_/<name>/model.1s` 生成。该镜像
包含 Web 目录全部 1,424 辆可选车。GF3044 原包实际使用
`kart_00000.rho5` / `kart_00001.rho5`（从 `KartRider_GF_3044.zip.001+.002`
提取），不是 `DataPack2_*`。生成器可同时读取这套参考包，逐车比较解析到的
`model.1s` payload SHA-256：

- `1,299` 辆可选车在 GF3044 原包中解析到模型，且与 `DataPack2` 镜像逐字节相同；
  这 1,299 辆进入运行查表。
- `125` 辆可选车只在 `DataPack2` 镜像中存在，GF3044 原包没有同名车目录；CSV 标为
  `p3563-only`，不能算 GF3044 同版证据，**不进入运行查表，保留共享回退**。
- GF3044 与镜像都解析到的可选车，模型哈希差异为 `0`。

不使用 glTF 视觉包围盒，也不做全局拟合。`addModelFolder` 只沿导出器已有的一层
继承规则解析。非可选的 32 辆 `assets_only` 仍写入 CSV/JSON 盘点，但不进入正常
菜单的可选车运行查表。

```text
GF3044 kart_00000/00001.rho5 + DataPack2_*.rho5 mirror
  -> scripts/gf3044/audit_support_geometry.py
  -> src/game/gf3044-support-geometry.ts
  -> resolveKartTuning().tuning.supportDimensions
  -> KartVehicle.computeSupport()
```

生成器输出：

- `src/game/gf3044-support-geometry.ts`：运行时查表，只含 1,299 辆 GF3044
  逐字节同版的可选车。
- `docs/gf3044-support-inventory.csv`：1,545 行逐车来源、根包围盒、f32 半宽/半长、
  是否钳制、GF3044 参考模型 SHA-256 和证据分类。
- `docs/gf3044-support-geometry.json`：规则、两套分卷 SHA-256、统计和四辆目标车
  明细。

复现命令：

```bash
# GF3044_DATA 为含 kart_00000.rho5、kart_00001.rho5 的 Data 目录。
python3 scripts/gf3044/audit_support_geometry.py \
  --data-dir /Volumes/INTEL/Projects/kart-rider-remake/work/client/Data \
  --reference-dir "$GF3044_DATA"
```

## 覆盖

| 分类 | 数量 |
| --- | ---: |
| 目录条目 | 1,545 |
| 可选（`exported`） | 1,424 |
| 可选且成功提取 | 1,424 |
| 共享模型（`addModelFolder`） | 146 |
| 非可选但可提取（`assets_only`） | 32 |
| 成功提取总数 | 1,456 |
| 缺源模型（`missing_model`） | 89 |
| 解析失败 | 0 |
| 无效包围盒 | 0 |
| 半宽触发 `0.98 m` 钳制 | 282 |
| 可选车 GF3044 原包逐字节一致 | 1,299 |
| 可选车仅 P3563 镜像（`p3563-only`） | 125 |
| 可选车进入运行查表 | 1,299 |
| 可选车保留共享回退 | 125 |
| GF3044 参考包模型哈希差异 | 0 |
| `missing_model` 中 GF3044 有参考模型 | 84 |
| `missing_model` 中两套包都无模型 | 5 |

125 辆 `p3563-only` 和 89 辆 `missing_model` 不在运行查表中，保留原有回退：
`halfWidth=0.7667911648750305`、`halfLength=0.8172281980514526`。其中 84 辆在
GF3044 原包能解析到模型，但当前 Web 资产导出没有对应可加载模型，仍不可选；
5 辆在两套包中都没有模型。`0.8` 探点内缩、弹簧和阻尼仍是 P3563 值；本次只替换
逐车半宽/半长。

## 目标车型

| 车型 | ID | GF3044 分卷 | 半宽 (m) | 半长 (m) |
| --- | --- | --- | ---: | ---: |
| 棉花糖 C1 | `cotton1` | `kart_00000.rho5` | 0.8075599670410156 | 0.8544110059738159 |
| 棉花糖 SR | `cotton6` | `kart_00000.rho5` | 0.8389550447463989 | 1.1673752069473267 |
| 熊猫车 PRO | `panda2` | `kart_00000.rho5` | 0.7774195075035095 | 0.9777606725692749 |
| 刀锋 V1 | `shefferV1` | `kart_00000.rho5` | 0.7625786066055298 | 1.0661582946777344 |

四辆车的 GF3044 原包与 `DataPack2` 镜像模型 SHA-256 均为
`sourceEvidence=gf3044-byte-identical`：

- `cotton1`: `e8348c8fdd3f92982e3242b0d89fe63e3e4f11c8bfc45d16cc04639dacfa5d8b`
- `cotton6`: `94ed5a8856b20be4aaf7508a26cf1ae3be4b7ca6dd19a1f73d841343a8d9b63e`
- `panda2`: `5b27e712273d0e459c7cf2bd11486bb2d72eaee96c2f0ff0748f0845bad327d3`
- `shefferV1`: `ca265ab5dbad4626eebe2c7d6998269ea3ac5155f79e10c7d2b87bbe2a355348`

## 原生 oracle

`experiments/gf3044-support/native-oracle/` 直接在 Unicorn 中执行
`0xA2E533–0xA2E59A`，包含真实的 `0x603520` clamp helper。408 组状态覆盖
普通值、阈值和钳制分支；原生 f32 输出的半宽和半长各 `408/408` 逐位一致。

```bash
node experiments/gf3044-support/native-oracle/gen-states.mjs
python3 experiments/gf3044-support/native-oracle/oracle.py \
  experiments/gf3044-support/native-oracle/states.json \
  experiments/gf3044-support/native-oracle/native.json
node experiments/gf3044-support/native-oracle/compare.mjs
```

## 正常菜单换车 / F5 证据

`experiments/gf3044-support/browser-samples.mjs` 从正常练习房菜单选择
`village_I02`（沿用桥面测试部的城镇运河线路入口），分别选 `cotton1` 和
`shefferV1`，按 F5 进入比赛，油门 0.5 s 后读取车辆当步的四轮支撑探针。
Vite 使用专用回环端口 `4372`、`strictPort: true` 和独立临时 `cacheDir`，
启动后从 `httpServer.address()` 核对实际端口；不占用 5173，也未修改或依赖桥面
分支代码。测试脚本使用 `4371`，同样核对实际监听地址。

结果在 `experiments/gf3044-support/browser-samples.json`。两车四个探针都
`active=true`，静止起跑压缩均为 `0.5 m`，但局部采样间距按各自半宽/半长变化：

| 车型 | `right` 探点 | `forward` 探点 |
| --- | ---: | ---: |
| `cotton1` | ±0.6460479736328125 | ±0.6835288047790528 |
| `shefferV1` | ±0.6100628852844239 | ±0.8529266357421875 |

这与 `0.8` 内缩后的 `±halfWidth×0.8`、`±halfLength×0.8` 逐位一致。

## 验证

- `npx tsc --noEmit`
- `npx playwright test tests/gf3044-support-geometry.spec.ts --reporter=line`
- `node experiments/gf3044-support/browser-samples.mjs`
- `npx playwright test tests/kart-runtime.spec.ts tests/kart-tuning.spec.ts tests/boosts.spec.ts --reporter=line`
- `npm run build`

具体通过数见交付回报和 `WASM-CORE-PORT.md` 进度日志。

## 未验证项与剩余风险

- 逐车值来自原版设置读取的同一 `ReKart.rootBounds` 规则；只有棉花糖 SR 此前有
  同场景实机零位对照。1,456 个模型都通过结构解析，但没有逐车 Windows 实机悬架
  trace。
- P3-A 已提交的 P3563 直线、角 11 和钟楼 trace 只记录 P3563 车辆字段，没有
  GF3044 `+0x650/+0x654` 或四轮支撑探点；它们不能作为本项的尺寸 oracle，未用于
  代替 Unicorn 原版函数对照。
- `+0x650/+0x654` 的四轮消费位置已由反汇编确认，但 `0.8` 内缩、弹簧强度和阻尼
  仍沿用 P3563 支撑公式，未在本任务中改为 GF3044 逐车参数。
- **125 辆可选车只有 P3563 镜像模型。** 它们没有 GF3044 同版模型，未写入运行
  查表，继续使用共享回退；CSV 中按同一 `rootBounds` 规则提取的候选值只用于盘点，
  不能声称是 GF3044 原版该车的支撑几何。需要同版模型或 GF3044 实机 trace 才能
  闭合。
- **89 辆 `missing_model` 继续使用共享回退。** 其中 84 辆虽有 GF3044 原包模型，
  但没有 Web 可加载资产；5 辆两套包都没有模型。它们不能从正常菜单选择，本任务
  不把参考包尺寸写入运行表。
- 模型静态 `rootBounds` 可能包含外观附件，原版同样会读取它；半宽超过 `0.98 m` 的
  282 辆车按原版钳制，半长没有钳制。
- 没有启动或干扰 Windows 实机，也没有占用 Windows 前台或 5173。
