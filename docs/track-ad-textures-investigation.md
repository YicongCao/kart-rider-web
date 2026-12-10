# 城镇高速公路广告贴图排查

基线 `origin/main = 5aea1c11`。城镇高速公路沿用旧 kartemu 导出的
`public/assets/tracks/village/track.gltf`，本次只修复六块广告材质，不改
几何、碰撞、路线、天空或其它旧图。

## 结论

GF3044 国服的 `zeta_cn_ppl.rho/ppl.bml` 把 `ingame` 组唯一启用到
`trackFestivalBanner`，活动目录为 `trackFestival`（weight 100）。该目录
`ingame/trackFestival/village/` 下正好有六个同名 PNG：

- `ad_board_a.png`
- `ad_board_b.png`
- `ad_board_c.png`
- `ad_start.png`
- `ad_fence_a.png`
- `ad_fence_b.png`

这六张图是国服 GF3044 实跑同版素材，不是韩服同名文件、其它主题广告或
占位图。原机 `16-live-racing.png`、`17-map-toggle.png` 和
`47-sr-drift.png` 的起跑龙门、左右围栏与该活动套图的拼贴、黄/橙 Logo
和夜景画面一致。已按同名材质写入 `track_textures/` 并补
`baseColorTexture`；灰度 `baseColorFactor` 改为白色，避免把原图压暗。

韩服参考视频的六个同名 `ad_*` 素材仍未取得，继续作为独立待证项保留；
国服修复不依赖韩服文件。喜羊羊、Hello Kitty、变形金刚、森林 B01 角色
广告、Coke/Anycall 等其它主题均未使用。

## 国服来源

GF3044 远端 `Data/zeta_cn_ppl.rho`（HTTP 18083，13,443,328 字节）：

| 项 | 值 |
| --- | --- |
| SHA-256 | `7223c5981f950b62891f9698413d3627ddbcd273d056a4f78d5dc3faeff77793` |
| `ppl.bml` ingame 组 | `trackFestivalBanner` |
| `folderName` | `trackFestival` |
| weight | 100 |

本地 P3563 `work/client/Data/zeta_cn_ppl.rho` 为 17,599,488 字节，
SHA-256 `42ec2d19c221942ed815faa728e4fbd06c96f2af1367a8b405b260f6dd19280f`。
它的 `ppl.bml` 当前启用的是 `tomb`，说明 PPL 选择确实随客户端配置变化；
但其 `ingame/trackFestival/village/` 六个成员与 GF3044 远端逐字节相同，
可作为活动套图未变化的旁证。实际 GF3044 绑定以远端 `ppl.bml` 为准。

## 材质映射

| glTF material | PPL 成员 | 尺寸 | PNG SHA-256 | 原机画面 |
| --- | --- | ---: | --- | --- |
| `ad_board_a` | `ingame/trackFestival/village/ad_board_a.png` | 128×64 | `38a521994908984cbecbce34784e6171028896e35312c95a199acf348ecb57d2` | 同活动同名，原机帧未单独定位该大牌 |
| `ad_board_b` | `ingame/trackFestival/village/ad_board_b.png` | 128×64 | `a385169fd81971c356b8121deea3097acc1eed88ec1de68cc561fe1bace49b20` | 同活动同名，原机帧未单独定位该大牌 |
| `ad_board_c` | `ingame/trackFestival/village/ad_board_c.png` | 128×64 | `587a541493661357f79874f698004d526cc893fab41220b2e84ba1e1ecbabfbf` | 同活动同名，原机帧未单独定位该大牌 |
| `ad_start` | `ingame/trackFestival/village/ad_start.png` | 256×64 | `2208aed4e4ee2fc61df89f395b5d6609864146759bed6a5869aab61633ee485` | `16-live-racing.png` / `17-map-toggle.png` 起跑龙门 |
| `ad_fence_a` | `ingame/trackFestival/village/ad_fence_a.png` | 256×64 | `b673e93a12f793b8450effb69b26a06d7373e08731ecc73cdbb53812661f245a` | `16-live-racing.png` 右侧围栏；`47-sr-drift.png` 右侧长广告 |
| `ad_fence_b` | `ingame/trackFestival/village/ad_fence_b.png` | 256×64 | `e54a793f93a11d1a872ceb655f566e8e241e5bb71521629e261e7d255f52b0fd` | `16-live-racing.png` 左侧围栏 |

`ad_fence_c.png` 也存在于活动目录，但旧场景没有
`ad_fence_c` 材质，未写入仓库。

画面对照：

- `16-live-racing.png` 龙门是 `ad_start` 的四段拼贴；左侧黄底 Logo 与
  蓝楼夜景是 `ad_fence_b` 的两半；右侧橙底 Logo 与青蓝水桥夜景是
  `ad_fence_a` 的两半。
- `47-sr-drift.png` 右侧长围栏显示 `ad_fence_a` 的青蓝水桥半幅；近处
  橙框 Logo 半幅也来自同一张围栏图。
- `ad_board_a/b/c` 的活动来源与材质名一一对应，但没有找到单独框住
  这三块大牌的原机照片；本次按同版活动同名绑定修复，逐板视觉位置
  仍列为待独立复核。

## 材质与 UV

源场景：`work/unpacked/track_village_R01/track.1s`（与 P3415/P3563
客户端 `track_village_R01.rho` 内的 `track.1s` 一致）。

| glTF material | 源节点 | UV（U / V） | addressU / V |
| --- | --- | --- | --- |
| `ad_board_a` | `Plane1802_Geom`, `Plane1588+@s0`, `Plane1607@s0`, `Plane1644@s0`, `Plane1816@s0`, `Plane1801@s0` | -0.0032..1.0019 / 0..1 | 3 / 3 |
| `ad_board_b` | `Plane1610+@s0` | 0..1.0019 / 0..1 | 3 / 3 |
| `ad_board_c` | `Plane1609+@s0`, `Plane1823+@s0` | 0..1.0019 / 0..1 | 3 / 3 |
| `ad_start` | `Plane1799_Geom`, `start_obj+@s0` | -0.0047..1.0046 / -0.0072..0.9928 | 3 / 3 |
| `ad_fence_a` | `Object174@s0`, `Object175@s1`, `Object176@s1`, `Object177@s1` | -6.5..1 / 0..1 | 1 / 3 |
| `ad_fence_b` | `Object175@s0`, `Object176@s0`, `Object177@s0` | 0..7.5 / 0..1 | 1 / 3 |

addressU/V 采用 D3D9 语义：1 = WRAP，3 = CLAMP。广告板与起跑门是整图
UV，不需要图集裁切或 `KHR_texture_transform`；围栏在 U 方向整图重复，
glTF sampler 显式设为 U REPEAT / V CLAMP；板和起跑门为 U/V
CLAMP_TO_EDGE，避免轻微越界 UV 回绕。V 始终在 0..1，clamp 与 repeat
无可见差异。
六个材质保留 `doubleSided: true`、`KHR_materials_unlit`、alpha 设置和
原几何，只增加 `baseColorTexture` 并把 `baseColorFactor` 置为
`[1, 1, 1, 1]`。

## 生成与复现

新增 `scripts/gf3044/track_ads.py`：

1. 读取 `zeta_cn_ppl.rho` 的 `ppl.bml`，选择 `ingame` 组中启用的最高
   weight 活动；GF3044 唯一活动为 `trackFestival`。
2. 从 `ingame/<campaign>/village/` 按材质名提取六张 PNG，保留原始字节。
3. 幂等写入 glTF：新增 image/texture，补六个材质的
   `baseColorTexture`，白色 `baseColorFactor`。

```sh
PYTHONPATH=scripts/gf3044 python3 scripts/gf3044/track_ads.py \
  --archive /path/to/GF3044/Data/zeta_cn_ppl.rho \
  --gltf public/assets/tracks/village/track.gltf \
  --texture-dir public/assets/tracks/village/track_textures
```

归档文件名需保持 `zeta_cn_ppl.rho`（RHO 解密 key 依赖文件名）。不提交
`.rho`/`.rho5`。旧 kartemu 重新导出 village 后，再运行一次上述命令即可
恢复广告贴图；脚本不使用其它赛道或主题的兜底图。追加 `--check` 可只
校验输出而不写入。

## 韩服同款检索（保留）

旧 180 图导出管线在缺图时会写 `baseColorFactor [0.7, 0.7, 0.7, 1]`。
韩服参考片：
`work/playtests/BV1aXfJBREz6/BV1aXfJBREz6.mp4`。

已扫描的韩服/旧客户端包没有与六个材质同名的韩服 PNG：

| 输入 | 大小 | SHA-256 | 结果 |
| --- | ---: | --- | --- |
| GF3044 `theme_00000.rho5` | 189,882,368 | `807f203ef0fc37be3ad668fdb916fc9767880d07bdb6e123ed77727e8ce2eef4` | village 无 `ad_board*`/`ad_start`/`ad_fence*`；只有 xyy 主题同名图 |
| GF3229 `theme_00000.rho5` | 189,807,616 | `68b99770037001a47671d1f8560f3bfc14ea172d4f42f57cc040035586428d0e` | 同样没有 village 广告原图 |
| P3415/P3563 `theme_village.rho` | 13,365,504 | `ce606932085eb0b8b4f17851ac4ac4019e299ede3d25d618370f6d22642a7ffe` | 只有 Coke 的 `W_board*`、`W_fence*` 和 CokePLAY 起跑图 |
| 深海之城 `theme_village.rho` | 9,119,232 | `acd62bd3a4729065a20cd16f95a9074d828e2c22c84d0cf21ab9369c73f9f993` | 同样只有 Coke 图 |
| GF3044 `track_00003.rho5` | 57,268,224 | `a87d42e5abc2687b63aaa847157d0bdea1cf59f058141955408d82c579ad9a61` | 逐赛道广告只有 fairy_I06 与 transformer_* |
| GF3044 `stuff.rho` | 256,560,896 | `e419a1ac4b9c94cc7ba213d0f6aba99fd79d86a611ff85b13b28d83300497f55` | 只有气球上的 KARTRIDER logo |

排除项：`theme_common/ad_start00..02.png` 是圈数牌，不是起跑门；
`theme_world/ad_board_dh*.png` 是家庭照片广告；`theme_xyy`、`fairy_I06`、
`transFormer_*`、`track_forest_B01` 的角色广告均属于其它活动/赛道。

因此韩服同款仍待韩服对应 `theme_village.rho` 或六张同名原图；本轮国服
修复使用 GF3044 实际启用的 `trackFestival` 套图，不把两者混为一谈。

## 验证

- `npx tsc --noEmit`：通过。
- `npm run build`：通过，仅有既有的大 chunk 警告。
- `node scripts/audit-tracks.mjs`：`Race 186/186, visual-only 38/38,
  missing manifest assets 0`。
- `npx playwright test tests/track-materials.spec.ts tests/track-surface.spec.ts`：
  3 passed。
- `npx playwright test tests/race-hud.spec.ts -g "1024×768 with cotton6"`：
  1 passed。
- `python3 -m unittest tests.test_gf3044_track_ads`：3 passed。

生产构建 `vite preview` 正常菜单进入城镇高速公路后，六个材质均为
`map: true`、白色 `color`、`visible: true`，六张 PNG 请求均 200；
起跑前后截图显示原版龙门与围栏，无黑块/白块/拉伸。另从正常菜单进入
森林旧图，起跑画面正常且无控制台错误。
