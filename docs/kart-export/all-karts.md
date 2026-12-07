# GF3044 车辆资产导出

`public/assets/karts/index.json` 含 1,545 条。`manifest.json` 按同一 ID 记录物品编号、来源、状态、原因及绑定统计。

| 状态 | 条目 | 来源核对 |
| --- | ---: | --- |
| `exported` | 1,424 | 物品表中有记录，目录中有可加载模型。其中 `lodi2` 有下述局部几何缺失。 |
| `assets_only` | 32 | 逐项比对 22 个 DataPack2 归档的直接 `kart_/<id>/model.1s` 与物品表。模型存在，物品表无同名条目，目录保留，索引 URL 为空。 |
| `missing_model` | 89 | 物品表有记录，22 个包中均无对应 `kart_/<id>/` 目录。忽略大小写复核得到相同结果。具体 ID 与原因见 manifest。 |
| `unsupported` | 0 | `lodi2` 已恢复为 `exported`。 |

物品表共 1,513 个车辆名。1,456 份成品中，1,310 份使用直接模型，146 份按源参数 `addModelFolder` 继承模型。

## 文件和动画

| 指标 | 实测 |
| --- | ---: |
| `public/assets/karts` 文件数（含索引） | 7,755 |
| 全目录实际大小 | 435,733,112 字节 |
| 按每车独立存放所需纹理折算的全目录大小 | 449,550,529 字节 |
| 逐车计算的纹理字节（同车 glTF 与 meta 的相同引用只计一次） | 100,170,433 |
| SHA-256 去重后共享 PNG | 2,203 张，86,353,016 字节 |
| 节省的纹理字节 | 13,817,417 |
| 全目录最大文件 | `index.json`，764,203 字节 |
| 最大单车文件 | `miluXUN_hell/kart.bin`，625,736 字节 |

1,177 辆车具有 glTF clip，共 4,351 个 clip、78,323 条 glTF 通道。可见性 JSON 有 35,364 条绑定轨道。1,536 个车与状态的组合只有可见性序列；其中 12 辆车整车只有可见性序列。355 个源 PRS 通道和 233 个源可见性通道未找到目标节点，逐车计数见 manifest。源 PRS 通道可同时贡献多个 glTF TRS 通道。

## 五辆代表车

五辆均核对了 `ReKart`、`Relement`、`handle`、`wheel0..3`、车身及阴影纹理。表中挂点按元数据顺序列出，均可在加载后的场景中定位。

| ID | ports | firePorts | glTF clip | 可见性序列 |
| --- | --- | --- | --- | --- |
| `cotton1` | port0 | 无 | 无 | 无 |
| `cotton19` | mod1d1、mod1d2 | mod1a2、mod1a1、mod1a3 | f01、f03 | f00–f03 |
| `megabox1` | port0、port1 | 无 | 无 | 无 |
| `bike1` | mod2d1、mod2d2 | mod2b1–mod2b4 | f00–f03 | f00–f03 |
| `GstormXUN` | mod2a1、mod2a2 | mod2a3、mod2a4、mod2b1–mod2b3 | f01、f03–f06 | f00–f06 |

Three.js `AnimationMixer` 实测 `cotton19` 的 f01 在 0.566 秒时展开 8 个节点，f03 从同一姿态开始，1.000 秒回收。f00、f02 各自驱动 5 个可见性挂点。`GstormXUN` 的七个状态各有 7 条可见性轨道，f04–f06 同时具有可播放的 glTF clip。全量加载检查在 Node 中读入网格、二进制和动画；PNG 独立校验并解码。逐车浏览器画面、客户端逐帧视觉一致性和全部状态切换仍需实机验收。

### cotton19 的回收末帧

`DataPack2_00007.rho5` 中的 `kart_/cotton19/f03.1s` 共 10,673 字节，SHA-256 为 `d564d5e6ceeda97af9f1846d0139b55c99f6c208df0f79884550440144aa5d53`。PRS 通道 8 (`mod1b1`) 和 9 (`mod1b2`) 各有 4 个定长缩放键。各自末键起点为 `0x5d6`、`0x822`，均以 `e8030000 48de833f 48de833f 48de833f` 开头，按 `<I3f` 读取就是 1,000 ms、三个轴均为 `1.0302209854125977`。初始模型缩放三个轴均为 `1.0`。

两条旋转曲线的末键绕本地 X 轴 `−0.06107080355` 弧度。直接读取 `kart.bin` 的 f03 sampler，两个节点在 1.000 秒的缩放与各自的源 float32 逐位一致；四元数约为 `(-0.03053066, 0, 0, 0.99953383)`。因此 f03 播放完进入只有可见性轨道的 f00 时，运行时保留末帧缩放和旋转是预期行为。`audit-karts.mjs` 用 `AnimationMixer` 对两个节点的实际末姿态做回归断言。

## lodi2 的转向把

从 `DataPack2_00010.rho5` 提取的 `kart_/lodi2/model.1s` 为 51,165 字节，SHA-256 为 `5c352c773902b49a91d67610f35b3387a72b12364ccd517a50d290765f814717`。提取时校验了归档 MD5，并与已解包输入逐字节比对。对象图严格解析至 EOF。

根节点的第 1 个子节点 `handle` 的第 0 个子节点是匿名 `ReToonRigid`（索引从 0 开始）。其刚性几何顶点数位于 `0xa050`，随后的 `[0xa054, 0xa0c0)` 为 9 个连续的 little-endian float32 三元组。27 个分量均为 IEEE-754 正负无穷。可用以下命令在解包目录中读取原始字节。

```sh
xxd -g 4 -s 0xa050 -l 112 "$KART_CACHE/lodi2/model.1s"
```

第一个位置的三个四字节组为 `0000807f 000080ff 0000807f`。该网格的面 0–7 依次引用 `(0,1,2)`、`(0,3,1)`、`(0,4,3)`、`(0,5,4)`、`(0,6,5)`、`(0,7,6)`、`(0,8,7)`、`(0,2,8)`。源位置已经损坏。导出器对上述源文件哈希仅省略该网格，保留 handle 层级与局部变换。其余 789 面来自车身 661 面与四个原轮网格各 32 面。两处 `geometryOmissions`（meta 与 manifest）均列出了丢失的 8 面。

## 干净检出的复现方法

审计已提交资产只需要安装锁文件中的 Node 依赖。在仓库根目录执行 `npm ci`，再执行 `node scripts/gf3044/audit-karts.mjs`。

重新导出需要自行提供对应版本 GF3044 数据。`scripts/gf3044` 中已包含 `.1s` 解析器 `kt_s1_parse.py` 与归档读取器 `rho5_unpack.py`。已验证的导出环境是 Python 3.15.2、NumPy 2.5.5 和 Pillow 13.0.0。输入如下。

- `KART_CACHE` 指向解包后的 `kart_`，包含各车目录和 `common`。来源为 `DataPack2_00000.rho5` 至 `DataPack2_00021.rho5`。
- `META_DIR` 包含 `DataPack1_00000.rho5` 的 `etc_/itemTable.kml`、`etc_/itemTable@cn.xml`。`DATA_DIR` 指向含 `DataPack4_00000.rho5` 的客户端数据目录，用于中文商店名。
- `RHO_INDEX` 是以包文件名为键、包内条目数组为值的 JSON。条目 `path` 为完整包内路径（如 `kart_/cotton19/model.1s`）。可用 `rho5_unpack.read_table(raw, pack_name, 'CN')` 读取条目，再用 `extract_payload(raw, entry, 'CN')` 取得解包输入。

以下命令走正常导出入口，输出到单独的新目录。全量复现时省略 `--only`，并为全量结果使用新的输出目录。

```sh
python3 -m venv "$VENV_DIR"
"$VENV_DIR/bin/python" -m pip install numpy==2.5.5 Pillow==13.0.0
"$VENV_DIR/bin/python" scripts/gf3044/export_karts.py \
  --kart-cache "$KART_CACHE" --meta-dir "$META_DIR" \
  --rho-index "$RHO_INDEX" --data-dir "$DATA_DIR" \
  --only cotton1,cotton19,megabox1,bike1,GstormXUN,lodi2 \
  --out-dir "$OUTPUT/public/assets/karts" --manifest "$OUTPUT/manifest.json"
node scripts/gf3044/audit-karts.mjs "$OUTPUT/public/assets/karts" "$OUTPUT/manifest.json"
```

本次在隔离环境中重导这六辆车，逐文件比对 glTF、bin、meta、可见性 JSON、纹理及索引条目，结果一致。其余车辆沿用已有导出，保留了原 manifest 中的导出签名。
