# GF3044 X 世代仪表

GF3044 国服分卷的 `kart_00000.rho5/kart_/cottonX/param@cn.xml` 声明 `XGenTacho`、`dual` 和 `UseTransformBooster=true`。当前 Web 目录中 117 辆声明 `dual` 的可选车均能在国服分卷找到同名车辆目录。源条目、字节数和哈希见[包表核对结果](gf3044-xun-instrument-sources.json)。

## 底盘与计时赛输入

`gui_00000.rho5/gui/tachometer/dual/tacho.bml` 的三个 `Play1SPanel` 共用 `leftTopWH="-28 -118 256 256"`、`zoom="1.0"` 和相机 `(0, -2.59, 0)`。导出器复用现有 Object47 解析器读到每份 `.1s` 文件末尾，把与相机平行的整图 UV 四边形转换成 Canvas 图层，保留位置、深度、缩放键和透明度键。视口以静态底盘的 4 个场景单位作为 256 px 的标定宽度，并按 BML 相机距离投影。原机的默认视角参数和画面逐帧时序仍待实机验证。

| BML 控件 | 源场景 | Web 驱动 |
| --- | --- | --- |
| `xgen_bg1` | `타코_기본.1s` | BML 默认可见。底盘绘于源数字槽下方。 |
| `xgen_bg2` | `타코_1단변신.1s` | N₂O 开始时播放 0–433 ms 的原缩放和透明度曲线，随后停在末键。 |
| `xgen_bg3` | `타코_1단변신해제.1s` | N₂O 结束时播放 0–433 ms 的解除曲线，随后恢复默认底盘。 |

宿主将实时 km/h 传给 `setSpeed`，将 `boostKind === "nitro"` 传给 `setBoost`。基线 `Game` 用于通用 HUD 提示的布尔值也包含起步喷。仪表需要单独的 N₂O 信号。`cottonX` CN 车参还声明 `dualBoosterTickMin=40` 和 `dualBoosterTickMax=60`，BML 另设 `dualBoostReady`、`dualboostUse` 和 `dualBoostManualAlarm`。这批控件的触发条件、集气遮罩和跟车指示器属于暂未接入的状态。

画布为 343×194，BML 仪表内坐标原点在画布内 `(70,118)`。底盘视口在画布内 `(42,0)`。Web 将画布置于驾驶视口底部，在上方留出独立集气条的位置。载入图集、绘制数字、切车 `dispose()` 仍经 `mountKartInstrument`。

## XUN 的版本边界

| 来源 | 核对结果 |
| --- | --- |
| P3563 `DataPack2_00002.rho5/kart_/protoXUN_speed/param@cn.xml` | `TachometerType=XunGenTacho`，`TachometerName=xun`。基础 `param.xml` 缺少这两个字段。 |
| P3563 `DataPack2_00001.rho5/kart_/bluesnakeXUN/param@cn.xml` | 同一类型，拼写为 `Xun`。基础 `param.xml` 缺少这两个字段。 |
| P3563 `gui_tachometer.rho/xun/tacho.bml` | 小写 `xun` 目录内有 76 条资源。控制条目为 20,410 B，SHA-256 为 `d0eadcea8e1377f6ea270fa58cf055ef0d7381926bf5494c39c1258298e3b1c2`。 |
| GF3044 国服 `kart_00000/00001.rho5`、GUI、赛段及 CN 覆盖包 | Web 目录的 119 台 `xun`、6 台 `Xun` 均无同名原车目录。在复查的 23 个 GF3044 包表中也无同名仪表条目。GF3044 分卷使用 `kart_*.rho5`，DataPack2 是 Web 车辆目录所用的对照来源。 |

国服 `gui/tachometer/tachometerSkin@cn.bml` 仅登记出租车皮肤。国服 `gui/tachometer/default/tacho.bml` 与 `stage/speedIndiGame/tachometer1024.bml` 的默认档分别为通用 GUI 仪表和赛段仪表。没有车型仪表声明的棉花糖 SR 已在国服计时赛实拍证实使用经典三位速度数字，可作为现有经典入口的依据。`xun` 和 `Xun` 在 Web 适配器返回 `null`，由宿主沿用现有回退。国服遇到未知仪表名的原生调度无法从这些包表判定。[国服计时赛 HUD 实拍证据](gf3044-race-hud.md)

## 重导与核对

使用指定 GF3044 分卷的 `gui_00000.rho5`。导出器生成三种底盘的场景描述及四张 PNG。其他 `dual` 2D 图层继续使用仪表清单中既有的条目。[仪表资源清单](../../public/assets/ui/gf3044/skins/manifest.json)

```sh
python3 -B scripts/gf3044/export_dual_instrument.py --archive /path/to/GF3044/Data/gui_00000.rho5
python3 -B scripts/gf3044/export_dual_instrument.py --archive /path/to/GF3044/Data/gui_00000.rho5 --check
npm test -- tests/kart-instrument-dual.spec.ts --reporter=line
```

可在仓库根目录重做 XUN 来源核对。`--kart-cache` 指向其下含 `kart_` 的本地解包根目录，加入该参数会逐字节比对两个代表车的参数。

```sh
python3 -B scripts/gf3044/audit_xun_instrument.py \
  --native-data /path/to/GF3044/Data \
  --catalog-data /path/to/P3563/Data \
  --pack-index /path/to/kart-rho-index.json \
  --kart-cache /path/to/kart-cache/full > /tmp/gf3044-xun-instrument-sources.json
cmp docs/ui/gf3044-xun-instrument-sources.json /tmp/gf3044-xun-instrument-sources.json
```
