# 跑跑卡丁车 Web · 练习计时赛

[**在线开始计时赛**](https://yicongcao.github.io/kart/) · [下载 v0.1.0 静态版](https://github.com/YicongCao/kart-rider-web/releases/tag/v0.1.0) · [双人邀请赛](docs/product/multiplayer.md)

打开网页就能进练习房。点「我的物品」换车和车手，点「选择赛道」选图，按 `F5` 或点「开始」发车。想先跑一场短赛，可以搜「运河」。完赛后自动回房，成绩保存在当前浏览器里。

[![城镇高速公路首弯，棉花糖 SR 漂移集气，早期指针仪表和胎痕](docs/screenshots/v0.1.0/highway.jpg)](https://yicongcao.github.io/kart/)

## 游戏截图

| 练习房 · 城镇运河 | 选择赛道 · 按主题浏览 |
| --- | --- |
| ![练习房、车手预览、速度和 HUD 设置](docs/screenshots/v0.1.0/room.jpg) | ![城镇主题赛道和路线缩略图](docs/screenshots/v0.1.0/tracks.jpg) |
| **我的物品 · 车辆预览** | **东方明珠之夜 · 后期 HUD** |
| ![车库中的车辆列表和车手预览](docs/screenshots/v0.1.0/inventory.jpg) | ![宝宝驾驶棉花糖 SR 进入夜间赛道](docs/screenshots/v0.1.0/shanghai.jpg) |
| **城镇运河 · 最后一圈** | **完赛 · 计时结果** |
| ![进入第三圈，右上角显示单圈最佳](docs/screenshots/v0.1.0/final-lap.jpg) | ![运河三圈完赛结算和个人纪录](docs/screenshots/v0.1.0/result.jpg) |

手机请横屏游玩。当前源码的计时赛和双人对战共用触控布局。左拇指可在两个方向键之间滑动换向，滑出方向区回正。右侧按住双上箭头加速，下箭头刹车，`DRIFT` 漂移，`N₂O` 使用氮气。左侧的环形箭头可复位车辆。

![v0.1.0 发布时的触控布局，森林发夹，667×375 横屏](docs/screenshots/v0.1.0/touch.jpg)

## v0.1.0 静态版

网页版和下载包均为单人计时赛。首次进入使用 `?gf3044Wasm=1` 对应的横向力、纵向驱动和漂移集气模块，其他实验项保持关闭。可以用[关闭三核的链接](https://yicongcao.github.io/kart/?gf3044Wasm=0)做对照。已保存的调试设置和显式链接仍然有效。单实例竞赛内核还在研发中。

在线游玩按需加载。Chrome 无缓存实测，桌面和模拟手机横屏首次进练习房约 **1.19 MB**，默认赛道发车到第 3 秒累计约 **4.8–4.9 MB**。实际流量随赛道、车辆、音乐预读和缓存而变化。

完整 ZIP 约 545 MB，包含本版全部可比赛赛道。下载 [静态站点包](https://github.com/YicongCao/kart-rider-web/releases/download/v0.1.0/kart-rider-web-v0.1.0-time-trial.zip) 后，在下载目录运行以下命令。部分旧版 `unzip` 会误读韩文贴图名，建议用 Python 3 解压。

```bash
python3 -m zipfile -e kart-rider-web-v0.1.0-time-trial.zip kart
cd kart
python3 -m http.server 8080 --bind 127.0.0.1
```

访问 `http://127.0.0.1:8080/`。浏览器需支持 WebGL 2、WebAssembly 和 `DecompressionStream`。直接双击 HTML 会受到浏览器本地文件访问限制。不同站点的本地纪录彼此独立。

## 键盘操作

| 按键 | 动作 |
| --- | --- |
| `↑` / `W`，`↓` / `S` | 加速、刹车 |
| `←` / `A`，`→` / `D` | 左右转向 |
| 方向键 + `Shift` | 漂移。反打拉正车头，松开再按油门完成小喷 |
| `Ctrl` / `Space` | 使用氮气 |
| `R`，`Esc` | 复位、暂停 |

## 从源码运行

开发使用 TypeScript、Vite 和 Three.js。建议使用 Node.js 22.12 或更高版本。

首次安装需要 Git 和 GitHub 访问权限。`npm ci` 会检出固定版本的 KartSim 并构建本地依赖 `@kartsim/physics`。

```bash
npm ci
npm run dev
```

从源码启动的单人计时赛默认使用 KartSim。发车后可在控制台用 `kartGame.snapshot().physicsEngine` 确认。要对照 GF3044 实验，可用 `?gf3044Wasm=1` 启用三核，或用 `?gf3044Wasm=0` 选择原 TypeScript 车辆。[依赖版本与驾驶验证](docs/handling.md)

```bash
npm run build
npm run preview
```

要生成用于 Pages 的静态站点，使用下列命令。`dist-time-trial/` 支持站点根目录和 `/kart/` 等子目录，部署时保留 `.nojekyll`。第二个命令会逐个解压核对模型、赛道和目录引用。传入带尾斜杠的站点地址后还会用 Playwright 验证发车、漂移和开关。

```bash
npm run build:time-trial
node scripts/verify-time-trial.mjs
```

## 双人邀请赛

独立联机构建保留单人练习，并在练习房增加「双人对战」。GitHub Pages 和 v0.1.0 下载包仍是独立的单人计时赛。

```bash
npm ci
npm run build:online
npm run start:online
```

在本机打开 `http://127.0.0.1:14080/`，选「双人对战」→「创建房间」。复制邀请链接，在另一个独立窗口或浏览器中打开。两人点「准备」后自动倒数发车。回环地址只供本机使用，跨设备邀请需要部署到同源 HTTPS 站点。

首版固定城镇运河、棉花糖 SR、标准速度、三圈。两车可以互相穿过。`Esc` 打开菜单，联机计时继续。断线后 20 秒内可用原标签页重连。先完赛者可观赛，结算后房主点「再来一局」回房。联机赛果由服务器记录，单人最佳成绩单独保存在浏览器。

`npm run test:online -- --full --touch` 会启动独立回环服务，用键盘和模拟触控跑完整场。网络扰动、回放校验和部署步骤见[双人邀请赛说明](docs/product/multiplayer.md)。

## 开发验证

在独立工作树里验证候选版本，保留当前试玩服务。字体等用例直接读取 `dist/`，首次运行和修改源码后需要先构建。

```bash
npm run build
npm run verify
```

全量回归包含[抓地整圈](tests/grip-lap.spec.ts)、[逐弯漂移](tests/drift-corners.spec.ts)和[原始 KSV 对照](tests/drift-reference.spec.ts)。比较方法和证据边界见[驾驶手感](docs/handling.md)。

测试部在浏览器里独立验收指定提交。通过正常菜单和键盘或触控输入，在基线重现问题后用同一操作验证修复。记录版本、步骤与结果。画面和性能问题需要在相同环境里留存截图或比较帧耗时、请求。独立验收与回归通过后再更新共享试玩服务。

安装 Chrome 后，可以从练习房到发车采集禁用缓存时的网络和帧耗时记录。

```bash
node scripts/audit-race-load.mjs http://127.0.0.1:5173 /tmp/kart-load
```

命令末尾加 `landscape` 可模拟 844×390 手机横屏，以触控操作发车和油门，键盘控制转向和漂移。`portrait` 使用 390×844 的桌面窄窗口。手机竖屏会提示横屏游玩，转屏、输入拦截和恢复见[移动端测试](tests/mobile-landscape.spec.ts)。

源码依赖 `public/assets/` 中已转换的素材，不会自动下载。

## Architecture and porting notes

- [GF3044 resource and binary architecture](docs/kartrider-gf3044-resource-format.md)
- [Porting workflow and lessons](docs/kartrider-gf3044-porting-playbook.md)
- [GF3044 port scope and acceptance status](docs/product/gf3044-port-scope.md)

## 赛道

v0.1.0 的练习房有 **186 张可选赛道**，支持按中文名、编号或主题筛选。城镇高速公路、森林发夹、沙漠旋转工地、冰山滑雪场保留原编号和成绩。另有 38 张仅完成资产导出的地图，未打入静态计时赛包。

`public/assets/tracks.json` 只列入可在当前计时赛中使用的闭环。独立终点、夺旗、Boss 模式以及尚不能从原始数据验证闭环的地图仅保留资产，不出现在选图菜单，也不生成虚假的 `route.json`。逐图状态、未入选原因和 86 个无中文名的包见[导出清单](docs/track-export/manifest.json)。

- 静态审计：`node scripts/audit-tracks.mjs`。
- [自动驾驶完赛巡检](docs/playtests/course-finish-audit.md)从练习房逐图发车，检查完赛并记录卡点。
- 导出命令、路线依据与贴图来源见[素材溯源](docs/asset-provenance.md#gf3044-赛道)。

## Asset Notice

This is an unofficial, non-commercial browser prototype. KartRider, its characters, karts, tracks, music, artwork, and related marks are the property of Nexon and their respective rights holders, including Tiancity in relevant markets. This project is not affiliated with or endorsed by either company.

The repository does not grant any right to redistribute those assets. See `docs/asset-provenance.md` for the source of each asset group and keep any local copies within the terms that apply to your original game installation.
