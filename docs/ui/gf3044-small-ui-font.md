# GF3044 国服 12 px 小字

本分支基于 `0124311d334c05373c8256dca9a48a9453d7c718`。变化限定在 HUD 名称栏、小地图统计和练习房纪录数值与标签（现为 `.trial-records` 面板）。码表、圈数和比赛时钟仍使用各自的专用图集。源条目、尺寸、SHA-256 和实机前景像素核对记录见[来源清单](gf3044-small-ui-font-sources.json)。

## 已发布字体

`public/assets/ui/gf3044/fonts/` 保存从原包重建的两套 12 px 子集字面，浏览器默认加载它们。`public/local-assets/` 仍可作为本地授权覆盖。两个字面都包含本界面实际使用的 1,220 个字符，内部家族名为 `GF3044 CN Small`，常规面 400、粗体面 700。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `ui-bitmap-12.woff2` | 35,448 | `80a1614ac1883fb926be66abf176ca01b07bda3d4c2703271a2663b8110709ae` |
| `ui-bitmap-12-bold.woff2` | 31,640 | `2269c97f5e1b5bbb7617e1bc40bd459837866bd5604f66259767c7e1dc9e12e7` |

子集在 1,144 字基础上补充暂停窗和加载按钮文案所需字形（`菜单`、`重新开始`、`退出`、`继续`、`确定`、`取消`），以及房卡纪录分隔号和练习房返回按钮所需的 `·`、`×`；同时扫描 `hud.ts`、`menu.ts`、`gf-combobox.ts` 中全部 12 px 位图小字文案，确保暂停窗、房卡纪录、HUD 名称/统计/时钟与加载面板的文字都出自这两个字面。补充的 50 个字符全部来自原包 `nsimsun_9.bmh/.bmx` 点阵记录；练习房「项目简介」面板上线后，又按 `menu.ts` 的标题与正文全量扫描补齐 `与二介制字导差感控染测渲溯画解资还键项驾齐` 21 个汉字（含 `项`、`介`）和全角顿号 `、`；练习房 HUD 风格组新增 `早`，使「早期」不再混用系统字体。以上字形均取自原包同一份点阵记录；原包确实没有的字形仅有韩文占位标签 `더미`，中文界面不会绘制。

练习房新增「物理内核」后，常规和粗体从同一份 `nsimsun_9` 补入「核」，同时补齐「返回入口」的「入」「口」。三个选项 TS、WASM、KartSim 和「调试配置」都使用字库中已有的字符。

重建命令在已授权的 GF3044 原始包目录上执行，`--check` 会逐字节核对发布文件和清单哈希：

```sh
/tmp/gf3044-font-venv/bin/python -IB scripts/gf3044/export_ui_font.py \
  --archives /path/to/gf3044-ui/archives --check
```

覆盖校验由 `scripts/gf3044/check_ui_font_coverage.py` 完成：核对清单字节数与 SHA-256，并用 FontTools 读取两份 WOFF2 的 cmap，断言清单字符集、暂停/加载文案、HUD 风格直接标签（`HUD 风格早期后期`）以及三个 UI 源文件里的全部汉字都在 cmap 中。

```sh
/tmp/gf3044-font-venv/bin/python -IB scripts/gf3044/check_ui_font_coverage.py
```

## 原包核验

`gui_00000.rho5/gui/font/font@cn.bml` 将 `default` 指向 `nsimsun_9.bmh` 和 `nsimsun_9.bmx`，`bold` 是该字面的 `BoldFilterFont`，`outline` 是其 `OutlineFilterFont`。

BMH 以小端 `<HIII>` 开头，实测值为 `191, 12, 12, 1`。偏移 14 开始，每组先读 `<HH>` Unicode 闭区间，再紧跟该区间的逐字 `<BI>` 记录。22153 条记录中，222 条宽 6 px，21931 条宽 12 px。每条偏移相对 BMX 起点，12 行按行主序紧排，跨行不补齐字节，位采用 LSB-first。最后一条记录之后偏移 111543 的 `<I>` 为 396756，与 BMX 长度一致。原包和会话共享的两份 raw 字节一致。

| 实机采样 | BML 证据 | 在现有截图中匹配的前景 |
| --- | --- | --- |
| `16-live-racing` 名称栏 | `ranklist_mySpot.bml` 的 `rid` 使用 `outline` | 12 行位图位置 `(103,236)`，字距为原宽加 2 px。白色字芯 58 像素全部一致，黑色描边未拟合。 |
| `16-live-racing` 小地图 `撞击0次` | `timeAttack/mq_window@cn.bml` 的 `miniInfo/summary` 使用 `bold` | `(625,408)` 处 249 个前景像素全部一致，字距为原宽加 1 px，每个实心像素向右补 1 px。 |
| `32-canal-end-live`、`36-clean-finished-room` 房卡纪录 | `timeAttackReady/mq_window@cn.bml` 的 `recordInfoPanel` 标题和数值使用 `bold` | `(423,555)` 处两个时间的 168、167 个前景像素分别全部一致。`36` 的中文标签在 `(346,555)` 匹配 296 像素。字距和粗体增量与小地图样本相同。 |

比较取截图中的准确前景 RGB，在对应局部区域验证位图前景集合。名称栏黑边、客户端整体文字合成方式、其他字形及缺字规则仍需单独验收。

## Web 发布契约

字体按以下顺序加载，每个文件独立判定：（1）`public/local-assets/` 中经同目录 `race-assets.json` 登记的本地授权覆盖；（2）仓库内置的 `public/assets/ui/gf3044/fonts/<文件名>`（从原包重建的 WOFF2）；（3）HTML/CSS 系统字体栈。某一来源请求失败、返回 HTML 或无法解码时自动回退到下一来源。可独立提供两个文件。

| 文件 | 使用表面 |
| --- | --- |
| `ui-bitmap-12.woff2` | HUD 名称栏。粗体文件未安装时，统计和房卡也可使用这个字面。 |
| `ui-bitmap-12-bold.woff2` | 小地图统计和房卡纪录，粗体轮廓直接存在字体中。 |

`main.ts` 从正常启动入口安装字体。单个文件加载成功后才启用对应字面，失败或缺字由现有 HTML/CSS 字体栈回退。名称仍来自基线的「车手」，房卡仍保留基线的计时格式。1024×768 下三个表面的字号为 12 CSS px。390×844 下 HUD 随既有布局使用 10 CSS px，房卡使用 12 CSS px。渲染字面随菜单和 HUD 的正常 DOM 生命周期生效。

[`scripts/build_bitmap_ui_font.py`](../../scripts/build_bitmap_ui_font.py) 接受通用、已授权的单色字形 JSON。`height` 为每字行数，`ascent` 为基线以上的行数。`glyphs` 以单个 Unicode 字符作键，值是等宽的 `.`、`#` 字符行数组。首列对应左边界，尾部空列参与前进宽度。发布字面使用 12 行，如需记录原机样本的不同进位，把相应空列和粗体掩码预先写入交接 JSON。文件可按实际界面用字制作子集。浏览器按 Unicode cmap 选择字形。

以下命令使用独立 Python 环境生成合成测试字面。FontTools 和 Brotli 仅在离线构建时使用。

```sh
python3 -m venv /tmp/bitmap-ui-venv
/tmp/bitmap-ui-venv/bin/pip install 'fonttools[woff]'
/tmp/bitmap-ui-venv/bin/python scripts/build_bitmap_ui_font.py \
  tests/fixtures/ui-bitmap-sample.json /tmp/ui-bitmap-sample.woff2
```

合成样本只用于测试位图到 WOFF2 的构建链路。真实 `nsimsun_9` 子集已在 Chrome 158.0.8127.108、DPR 1、12 CSS px、`geometricPrecision` 下通过平台字形查询，房卡纪录、HUD 名称和地图计数都实际绘制为 `GF3044 CN Small`。非整数设备像素比和触控尺寸的字形暂按浏览器缩放验收。

暂停窗字面验收由 `tests/gf3044-ui-polish-font.spec.ts` 执行：对 `npm run build` 产出的生产构建做静态伺服，在 1024×768、既有 390×844 与独立横屏触控 844×390 实际打开练习房、发车、Esc/触控暂停，通过 CDP `CSS.getPlatformFontsForNode` 逐节点断言暂停窗标题与按钮、房卡纪录与练习目标、HUD 名称/统计/时钟以及 HUD 风格组直接标签只绘制 `GF3044 CN Small`，任何 PingFang/宋体/黑体等系统字体回退都会使测试失败。截图写入 `/tmp/gf3044-ui-polish-font-shots/`（可经 `GF3044_PAUSE_FONT_SHOT_DIR` 覆盖），不入库。

## 浏览器验收

```sh
UI_BITMAP_SCREENSHOT_DIR=/tmp/bitmap-ui-review \
  npx playwright test tests/bitmap-ui-font.spec.ts --workers=1 --reporter=line
npm run build
git diff --check
```

测试分两部分：一部分在浏览器路由里提供合成 WOFF2，验证构建链路和回退；另一部分不安装本地字体，直接加载仓库内真实字体，检查房卡纪录、通过 F5 实际发车后的名称和计数、触控开始与移动小地图，并用 Chromium 的平台字形查询确认实际绘制为 `GF3044 CN Small`。另覆盖字体未登记和字体请求收到 HTML 的情形。1024×768、390×844 和横屏触控 844×390 的练习房及比赛屏截图写入仓外，文件名见来源清单。
