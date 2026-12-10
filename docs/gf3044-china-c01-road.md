# GF3044 龙之遗迹的水泥弯道与高架

在 `10963ec4` 的普通练习房选择 `china_C01`，棉花糖 C1 在首圈水泥弯道掉穿路面，s1700.05 首次复位。车轮下方的源几何已在 `track.bin` 中。发布的 glTF 缺少这些三角的 `mesh.extras.roadRanges`。本次从双图研究提交 `9ff48b7d` 单独取出龙之遗迹的 12 个源节点、54 个三角。

## 原包与上下层

国服 GF3044 `track_00001.rho5`（SHA-256 `344acb9f1d7946dd8e42ce7184be60256dcde240d3972c07bfec9916b827e0c7`）的 `track/china_C01/track.1s` 共 3,479,501 字节，SHA-256 为 `ca421f9690b4127c6813c975e372d75c95853575c140bce4eb786076c80754b8`。发布管线从 `Data/track_china_C01.rho`（SHA-256 `c1b15e5529c5f9df96ae942b9ce1e2f07ec91141f89ba4b9cd58dfe6d8c4a652`）读出的同名场景与该条目逐字节相同。

| 路段（路线米） | 原节点与发布 mesh | 接缝实证 |
|---|---|---|
| 1675–1782 | `Object35@s3/s2/s1/s0` → 33/32/153/16，`Plane01@s0` → 16 | 已发布 24 的 y31.675 接上 y31.673 铺面，再经转角接已发布 17 的 y31.652。父版实车 x712.80/z−885.23 已掉至 y31.170。下方 y25.085 是 reset 面。 |
| 1888–1948 | `Plane4039@s0` → 16 | 已发布 17 的弯道出口经 y31.665–31.675 的水泥面接 35。只补前段时，首复位移到 s1897.99。 |
| 2942–2956 | `Object55@s0` → 29 | 18 的 y31.67 经三块水平三角接 14 的上坡。上一段通过后，实车在 s2958.18 复位。 |
| 3119–3198 | `Object53@s0`、`goga07@s3/s4` → 29/14/29 | 高架在 y45.788 接相邻 29 与 30。缺上层时在 s3209 实际贴着 y33.07 的下路行驶。上下层可在同一 XZ 独立拾取。 |
| 3540–3578 | `goga04@s2`、`Object274358586@s0` → 14/29 | y45.80 左右的末段接回 30 的下坡。只保留高架入口时，司机在 s3552.10 首次复位。 |

54 个三角均有空属性 `<road/>`。上层 x1241.5896/z−343.6287 对应 y45.788，原下层仍在 y33.07。上层出口 x1323.7603/z−691.9356 对应 y45.823，下层在 y36.466。回归测试分别从两层上方扫掠。

## 复现发布

`export_tracks.publish_one` 在发布已转换的场景时读取原始 `track.1s`，核对完整场景、节点路径、各三角索引、纹理、静态属性和朝上法线。它将通过核验的索引写入发布副本。生成结果的 SHA-256 为 `bda6d4c371bd41e97d1d0bc996012f2acf2fb9800bbab3715dc85ae75bb2091e`。

完整发布使用含 NumPy 和 Pillow 的 Python、原始 `Data` 目录和独立缓存。输出目录使用父版 `public/assets` 的副本，或预置父版的 `tracks.json` 和 `tracks/{village,forest,desert,ice}/meta.json`。将父版 `docs/track-export/manifest.json` 放在输出根目录的同一相对位置即可保留其他地图的来源记录。

```sh
"$GF3044_PYTHON" -BI scripts/gf3044/export_tracks.py --ids china_C01 --jobs 1 \
  --data "$CLIENT_DATA" --cache "$PRIVATE_CACHE" --assets "$OUTPUT/public/assets"
```

已有转换缓存时，可用以下命令复核已发布场景。加 `--write` 可从父版副本重建。

```sh
"$GF3044_PYTHON" -BI scripts/gf3044/reviewed_road_sections.py --ids china_C01 \
  --data "$PRIVATE_CACHE/unpacked" --assets "$OUTPUT/public/assets"
```

## 普通房复验

从练习房选图并按 F5，双参数为 `?gf3044Wasm=1&gf3044WasmCamera=1`。使用司机 `a364ac4a12b1178db3bd699a02cfbf7b189dc1ca`、`cotton1`、`cn-s7`、巡航 44、一次尝试，无路线提示。父版同司机 0/2 圈、5 次复位。双图研究版此图 2/2 圈、297.270 秒、2 碰撞、0 复位并回房。单图候选的独立冻结清单、同场比赛 JSON 和成绩截图存于 `/Volumes/SNDK/private-tmp/gf3044-china-c01-source-road-evidence`。
