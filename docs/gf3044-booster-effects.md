# GF3044 高世代推进喷焰

状态：运行时已接入。喷焰只做资产选择与播映，不改 WASM 物理核。

## 资产与导出

GF3044 的推进效果来自 `effect.rho`。`scripts/gf3044/export_effects.py` 将
`.1s` 场景的静态网格、PRS 轨道、UV 控制器、透明度控制器和混合状态转换为
glTF 2.0；贴图内嵌，逐项 SHA-256 写入
[`public/assets/effects/gf3044/manifest.json`](../public/assets/effects/gf3044/manifest.json)。
透明度控制器位于纹理槽的 `alphaController`，导出为材质的
`extras.opacityFrames`；同一材质的不同纹理可以拥有独立透明度时间轴。

```sh
python3 scripts/gf3044/export_effects.py \
  --data /path/to/GF3044/Data \
  --out-dir public/assets/effects/gf3044 \
  --manifest public/assets/effects/gf3044/manifest.json
```

需要 Python 3.10+ 和 NumPy；使用普通 `python3`，不要加 `-I`，否则 NumPy 不可见。
导出脚本会临时写入 `.source/` 读取贴图，完成后只保留 GLB 和清单。

本次使用的 `effect.rho` SHA-256 为
`7a7f562a74e66676f3ea6d7dc0bd2e420fb1ae42a74d8a28839b4fef9f5767c2`。
共导出 19 个个人推进样式：

`8soon`、`8main`、`8sub`、`85main`、`85sub`、`9soon`、`9main`、`9sub`、
`10soon1`、`10main1`、`10main`、`10sub1`、`11soon`、`11main1`、
`11main2`、`11sub`、`12soon`、`12main1`、`12main2`；
以及 2 个气浪样式：`boost8`、`driftBoost9`。

`effect.rho` 内没有 `booster/12sub/booster.1s`。使用 `12sub` 的车型按缺失处理，
整组回退现有经典火焰，并在 `KartView.rigInfo.warnings` 中记录。

## 路由

- `BoosterType0` / `BoosterType1` 应用到普通排气口 `Port0` / `Port1`。
- 第 N 个 `FirePortN` 使用 `BoosterType{N+2}`；没有编号参数时沿用全局
  `BoosterType`。
- `BoosterWaveType` 选择氮气车身气浪；`driftBoostEffectType` 选择漂移小喷气浪。
- `cotton6` 保持原有 SR 分支：普通口用 `default`，变形后的五个 FirePort 用
  `booster/cotton6` 光焰与 `boosterFlare/cotton6` 光晕。
- 无 `UseTransformBooster` 的车型不触发变形动画；`cotton6` 全局参数在非变形车上
  不覆盖普通口火焰。
- 任一所需 boost/boosterWave 资产缺失时整组回退 `default-booster.glb` +
  `default-wave.glb`，不混用部分高世代资产。

### 熊猫车 PRO

`panda2` 的 `kart_meta.json` 没有 `firePorts`，但 `kart.gltf` 有
`port0`、`port1`、`fire0`、`fire2` 四个发射点。grade 4/5 且 `firePorts` 为空的
兼容分支会从车辆场景自动发现 `fire\d+` 节点，按编号稳定排序并按编号去重；
祖先节点名以 `mod` 开头的装饰节点会被排除。兼容分支只在上述条件下运行。

## WASM

喷焰的时间、尺寸、UV 和透明度来自 `.1s` 控制器，运行时只按
`boostKind`/`boostElapsed` 选择并采样资产。没有发现需要搬到 WASM 的物理状态；
当前不新增物理核，也不改变 A39040 等驾驶核。若后续实机证据表明原版喷焰强度或
长度由内核状态直接驱动，应另开任务记录输入字段和验收 oracle。

## 验证

- 单元/运行时：`resolveKartBoosterProfile` 覆盖 `panda9`、`pandaXUN`、`bike50`、
  `bike57`、`whiteCowX`、`longlifeV1`、`cotton6`、`cotton1`、`megabox1` 的路由与
  整组回退；`panda2` 的真实 `kart.gltf` 节点树断言发现结果恰为
  `port0,port1,fire0,fire2`。
- 生产构建浏览器验证记录 panda9（`8soon` + `85main` + `boost8`）、pandaXUN
  （`12soon` + `12main1/12main2` + `boost8` + `driftBoost9`）、bike50（9soon 系）、
  bike57（10soon1 系）、longlifeV1（11soon 系）的请求和材质来源。
- `cotton6` 仍请求 SR 资产；`cotton1`、`megabox1` 只请求默认资产。
- `whiteCowX` 的 `kart.gltf` 只有 `mod2a`/`mod2b` 等父节点，缺少元数据声明的
  `mod2a1..4`/`mod1a1..4` 发射点；这是既有模型导出缺口，本次视觉验证不能覆盖。
