# 城镇高速公路广告实跑

生产构建 `npm run build` 后，用独立 `vite preview`（127.0.0.1:5180）从
正常菜单进入：车辆 `cotton6` → 赛道 `village` → 开始。未使用 5173 dev
server。

## 画面

| 画面 | 文件 |
| --- | --- |
| 起跑/开始瞬间 | `ads-start.jpg` |
| 起跑龙门 `ad_start` | `ads-gantry.jpg` |
| 左侧围栏 `ad_fence_b` | `ads-left-fence.jpg` |
| 右侧围栏 `ad_fence_a` | `ads-right-fence.jpg` |
| 旧图森林回归抽查 | `ads-forest-regression.jpg` |

完整 1024×768 PNG 与材质/请求日志在
`测试证据/gf3044-track-ads-textures/screenshots/`（仓库外）。

## 请求

起跑加载时六个请求均为 200：

- `/assets/tracks/village/track_textures/ad_board_a.png`
- `/assets/tracks/village/track_textures/ad_board_b.png`
- `/assets/tracks/village/track_textures/ad_board_c.png`
- `/assets/tracks/village/track_textures/ad_start.png`
- `/assets/tracks/village/track_textures/ad_fence_a.png`
- `/assets/tracks/village/track_textures/ad_fence_b.png`

运行时六个材质均为 `map: true`、`color: ffffff`、`visible: true`，
贴图尺寸为 128×64（三块板）或 256×64（起跑门/围栏）。页面无
`pageerror` 或 console error。

## 来源

GF3044 `zeta_cn_ppl.rho` SHA-256
`7223c5981f950b62891f9698413d3627ddbcd273d056a4f78d5dc3faeff77793`，
`ppl.bml` 的 ingame 组唯一启用 `trackFestivalBanner` →
`ingame/trackFestival/village/`。逐材质来源和韩服同款待证状态见
`docs/track-ad-textures-investigation.md`。
