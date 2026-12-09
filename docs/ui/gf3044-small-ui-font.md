# GF3044 国服 12 px 小字

本分支基于 `0124311d334c05373c8256dca9a48a9453d7c718`。变化限定在 HUD 名称栏、小地图统计和练习房纪录数值与标签（现为 `.trial-records` 面板）。码表、圈数和比赛时钟仍使用各自的专用图集。源条目、尺寸、SHA-256 和实机前景像素核对记录见[来源清单](gf3044-small-ui-font-sources.json)。

## 已发布字体

`public/assets/ui/gf3044/fonts/` 保存从原包重建的两套 12 px 子集字面，浏览器默认加载它们；`public/local-assets/` 仍可作为本地授权覆盖。两个字面都包含本界面实际使用的 1,144 个字符，内部家族名为 `GF3044 CN Small`，常规面 400、粗体面 700。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `ui-bitmap-12.woff2` | 33,324 | `6fd519ff66fe508a7a802b5c4620b6c587db355dbf9da2e44b86533e2748005f` |
| `ui-bitmap-12-bold.woff2` | 29,760 | `23e3a680f39f1d5f60f946f9c2f565c63b5426049a99ea6e41dff427726284ab` |

重建命令在已授权的 GF3044 原始包目录上执行，`--check` 会逐字节核对发布文件和清单哈希：

```sh
/tmp/gf3044-font-venv/bin/python -IB scripts/gf3044/export_ui_font.py \
  --archives /path/to/gf3044-ui/archives --check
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

## 浏览器验收

```sh
UI_BITMAP_SCREENSHOT_DIR=/tmp/bitmap-ui-review \
  npx playwright test tests/bitmap-ui-font.spec.ts --workers=1 --reporter=line
npm run build
git diff --check
```

测试分两部分：一部分在浏览器路由里提供合成 WOFF2，验证构建链路和回退；另一部分不安装本地字体，直接加载仓库内真实字体，检查房卡纪录、通过 F5 实际发车后的名称和计数、触控开始与移动小地图，并用 Chromium 的平台字形查询确认实际绘制为 `GF3044 CN Small`。另覆盖字体未登记和字体请求收到 HTML 的情形。1024×768 和 390×844 的房卡及比赛屏截图写入仓外，文件名见来源清单。
