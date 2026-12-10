# 城镇高速公路广告贴图排查

基线 `origin/main = 5aea1c11`。本分支从该提交建立；未修改场景、几何、
碰撞、路线或产品资源。

## 结论

阻塞。可用原包中没有 `theme/village/texture/ad_board_a.png`、
`ad_board_b.png`、`ad_board_c.png`、`ad_start.png`、`ad_fence_a.png`、
`ad_fence_b.png` 这六张原图。

参考片是韩服 L3 城镇高速公路（`work/playtests/BV1aXfJBREz6/source.json`，
标题 `【跑跑卡丁车】韩服 L3 城镇高速公路 1:44:64 棉花糖SR`）。本机
`work/client/Data` 与 Windows 远程上的国服 GF3044、GF3229、P3415、
P3563、深海之城客户端均没有对应的韩服广告主题包。没有用喜羊羊、Coke、
Anycall、Hello Kitty、Transformers、森林 B01 角色广告或视频截图冒充。

## 材质与 UV 对应

源场景：`work/unpacked/track_village_R01/track.1s`（与 P3415/P3563
客户端 `track_village_R01.rho` 内的 `track.1s` 一致）。六个材质都是
`doubleSided: true`、`KHR_materials_unlit`，当前只有
`baseColorFactor: [0.7, 0.7, 0.7, 1]`。

| glTF material | 源节点 | UV（U / V） | addressU / V | 期望纹理名 |
| --- | --- | --- | --- | --- |
| `ad_board_a` | `Plane1802_Geom`, `Plane1588+@s0`, `Plane1607@s0`, `Plane1644@s0`, `Plane1816@s0`, `Plane1801@s0` | -0.0032..1.0019 / 0..1 | 3 / 3 | `ad_board_a.png` |
| `ad_board_b` | `Plane1610+@s0` | 0..1.0019 / 0..1 | 3 / 3 | `ad_board_b.png` |
| `ad_board_c` | `Plane1609+@s0`, `Plane1823+@s0` | 0..1.0019 / 0..1 | 3 / 3 | `ad_board_c.png` |
| `ad_start` | `Plane1799_Geom`, `start_obj+@s0` | -0.0047..1.0046 / -0.0072..0.9928 | 3 / 3 | `ad_start.png` |
| `ad_fence_a` | `Object174@s0`, `Object175@s1`, `Object176@s1`, `Object177@s1` | -6.5..1 / 0..1 | 1 / 3 | `ad_fence_a.png` |
| `ad_fence_b` | `Object175@s0`, `Object176@s0`, `Object177@s0` | 0..7.5 / 0..1 | 1 / 3 | `ad_fence_b.png` |

addressU/V 采用 D3D9 语义：1 = WRAP，3 = CLAMP。广告板与起跑门是整图
UV，不需要图集裁切或 `KHR_texture_transform`；围栏在 U 方向整图重复，
glTF 默认的 REPEAT 足够。V 始终在 0..1，clamp 与 repeat 无可见差异。
因此一旦取得原图，只需新增 `baseColorTexture`，保留现有
doubleSided/unlit/alpha 属性。

## 扫描证据

使用 `scripts/gf3044/scan_archive_entries.py` 与 `rho5_unpack.py` /
`rho_extract.py`。关键输入：

| 输入 | 大小 | SHA-256 | 结果 |
| --- | ---: | --- | --- |
| GF3044 `theme_00000.rho5` | 189,882,368 | `807f203ef0fc37be3ad668fdb916fc9767880d07bdb6e123ed77727e8ce2eef4` | 9628 条目；village 无 `ad_board*`/`ad_start`/`ad_fence*`；只有 xyy 主题有同名图，内容为喜羊羊 |
| GF3229 `theme_00000.rho5` | 189,807,616 | `68b99770037001a47671d1f8560f3bfc14ea172d4f42f57cc040035586428d0e` | 9627 条目；同样没有 village 广告原图 |
| P3415/P3563 `theme_village.rho` | 13,365,504 | `ce606932085eb0b8b4f17851ac4ac4019e299ede3d25d618370f6d22642a7ffe` | 只有 `W_board00.png`、`W_board01.png`、`W_fence00.png`（Coke）和 `스타트 광고.png`（CokePLAY）；没有 `ad_*` |
| 深海之城 `theme_village.rho` | 9,119,232 | `acd62bd3a4729065a20cd16f95a9074d828e2c22c84d0cf21ab9369c73f9f993` | 只有上述三张 Coke 图和起跑广告；没有 `ad_*` |
| GF3044 `track_00003.rho5` | 57,268,224 | `a87d42e5abc2687b63aaa847157d0bdea1cf59f058141955408d82c579ad9a61` | 逐赛道广告只有 fairy_I06（Hello Kitty）与 transformer_*（变形金刚）；没有 village |
| GF3044 `stuff.rho` | 256,560,896 | `e419a1ac4b9c94cc7ba213d0f6aba99fd79d86a611ff85b13b28d83300497f55` | 17,151 条目；只有气球上的 KARTRIDER logo，没有广告板 |
| 深海之城 `track_forest_B01.rho` | 812,032 | `3bc00ec119ff6759b52f74861a548afad6f97728cdeb59e825f389fb31aa3bcd` | 有 KART RIDER 角色广告七件套，但属于森林 B01 的另一套宣传图，并非参考片的 KART RIDER 字标广告，不能当作 village 原图硬贴 |

其他排除项：

- `theme_common/texture/ad_start00.png`、`ad_start01.png`、`ad_start02.png`
  分别是 `0 / 2`、`1 / 2`、`2 / 2` 圈数牌，不是起跑门。
- `theme_world/texture/ad_board_dh.png`、`ad_board_dh2.png` 是韩国家庭照片
  广告，不是 KART RIDER。
- `theme_xyy/texture/ad_*.png` 文件名与材质完全对应，但内容是喜羊羊。
- 旧 kartemu 导出 `tools/kartemu/web/track/track_textures/ad_*.png` 也是
  喜羊羊回退结果；旧 180 图 `work/export/village/track.gltf` 同样只有
  0.7 灰底。
- P3415 的两个完整客户端压缩包中，`Data/theme_village.rho` 和
  `Data/track_village_R01.rho` 与已安装副本 SHA-256 一致。

## 复现

```bash
python3 scripts/gf3044/scan_archive_entries.py \
  --data /path/to/Data \
  --pattern 'ad_board|ad_fence|ad_start'
```

也可用 `--archives theme_village.rho` 或 `--extract /tmp/ad-scan` 限定/导出。
`.rho` 与 `.rho5` 都支持；扫描大型包时建议用 `--archives`。

## 解除阻塞所需

需要参考片对应韩服版本的 `Data/theme_village.rho`（或
`theme_00000.rho5` 中的韩服 village 主题），或者六张原始
`ad_board_a/b/c.png`、`ad_start.png`、`ad_fence_a/b.png`。

拿到后应：

1. 在 `scene.py` 增加严格的 village 材质→主题纹理映射，禁止在没有
   village 原图时回退到 xyy 或灰度占位；
2. 导出可读 PNG 到 `public/assets/tracks/village/track_textures/`；
3. 为六个材质补 `baseColorTexture`，保留现有属性；
4. 从正常菜单进入城镇高速公路做起跑线前后截图，并抽查一条其它旧图。

## 当前验证状态

- 未修改 `track.gltf`、场景、碰撞或路线。
- 未运行 `npx tsc --noEmit`、`npm run build`、`node scripts/audit-tracks.mjs`
  或 Playwright：本分支没有产品改动，且不应用猜测图制造“通过”。
- 现有破图截图：`测试证据/gf3044-d2c0b24/screenshots/sample-25/village.png`。
- 参考画面帧：`/tmp/kr-ref/frame-13.jpg`（临时提取）；视频原文：
  `work/playtests/BV1aXfJBREz6/BV1aXfJBREz6.mp4`。
