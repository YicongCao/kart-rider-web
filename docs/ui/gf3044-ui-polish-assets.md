# GF3044 练习房控件与起步车灯资产

本包 `public/assets/ui/gf3044/polish/` 为原包静态导出，供
`fix/gf3044-ui-polish`（`8b9d994d`）自绘 ARIA combobox/button 的
`--gf-control-*` 覆盖位换肤，并按清单逐文件校验。工作分支
`feat/gf3044-ui-polish-assets`，基线 `48c7087d6c0fc03845b5e9d172938d27363dc667`。

## 回执类型

- 本包全部文件为**原包静态导出**：控件为 `frame01.png` 按原版 UV 的无损裁切
  （RGBA 像素逐位保留，PNG 重新编码），车灯为包内 PNG 原始字节直出。
- 本包**不包含**概念图、实机截图或用户已确认版本。上一轮留存的两张 CUA
  截图（`work/gf3044-ui/polish-assets/`）属 scratch，未纳入仓库。
- 本轮**未做实机采帧**：实机灯与喷火时序仍由开发与测试在 Web 运行时验证，
  本包只提供用于对齐的贴图。

## 原包直出清单

控件来源：`gui_00000.rho5` → `gui/monocoque/frame01.png`（256×256 RGBA，
SHA-256 `8617846920…`）；UV 定义取自
`work/gf3044-ui/controls/gui/monocoque/frame.xml` 的 FrameList。车灯来源：
`effect.rho`，整图字节直出。逐项字段见
[资源清单](../../public/assets/ui/gf3044/polish/manifest.json)（每项含
`archive`、`entry`、`output`、`bytes`、`width`、`height`、`sha256`、
`purpose`，九宫格控件另含 `crop` 与 `slice`）。

| 输出 | 源 UV（frame01 像素） | 尺寸 | 用途 |
|---|---:|---:|---|
| `button-{normal,hover,active,disabled}.png` | 79,161 / 93,161 / 107,161 / 121,161，各 14×29 | 14×29 | TextButton/DefaultStaticButton 四态九宫格 |
| `combobox.png` | 151,50–162,61 | 11×11 | ComboBox 面板（Normal 与 Disabled 同 UV） |
| `combo-list.png` | 37,102–54,120 | 17×18 | ComboList 下拉面板（Normal 与 Disabled 同 UV） |
| `combo-inner-dropdown-{normal,hover,active,disabled}.png` | 61,0 起每态右移 20px | 20×20 | ComboInnerDropDownButton 四态，含下拉箭头 |
| `combo-select-button-hover.png` | 26,52–37,63 | 11×11 | ComboSelectButton/SelectBtn 的 MouseOn+Clicked |
| `combo-select-button2-{normal,active}.png` | 168,232 / 179,232 | 11×23 | ComboSelectButton2（Disabled 复用 active UV） |
| `scroll-up-{normal,hover,active,disabled}.png` | 9,21 起每态右移 13px | 13×13 | UpButton 四态 |
| `scroll-down-{normal,hover,active,disabled}.png` | 9,8 起每态右移 13px | 13×13 | DownButton 四态 |
| `lamp/front.png` | `effect.rho` `lampFlare/default/front.png` | 64×64 | 起步车灯光晕正面，原始字节 |
| `lamp/back.png` | `effect.rho` `lampFlare/default/back.png` | 64×64 | 起步车灯光晕背面，原始字节 |
| `lamp/tail-lamp-0.png` | `effect.rho` `tailLamp/tailLamp0.png` | 64×64 | 起步车尾灯，原始字节 |

关键颜色（不透明像素主色）：按钮灰 `#7f8488` + 顶部高光 `#f7f8f9`；
combobox 面板浅色 `#fafafa` + 边框 `#959faa`；下拉面板蓝框 `#0184e0`；
内嵌箭头钢蓝 `#55739e`；ComboSelectButton 高亮蓝 `#138bff`；
ComboSelectButton2 青蓝 `#24c5fc`；UpButton 含绿色指示条 `#00d800`；
尾灯粉红 `#ffb8b8`。

## 复用与引用

- `reused` 为空：与 `menu/`、`hud/`、`practice-room/`、`race-dialogs/`
  现有全部 PNG 做逐像素比对，无重合，本包不重复打包。
- 对话框外框继续引用已存在的 `public/assets/ui/gf3044/menu/caption.png`
  （同为 frame01 的 crop，来源已在 menu 清单登记），本包不再导出。

## 原包不存在或未导出（不要伪造）

- ComboBox 与 ComboList 的 Disabled 态与原包 Normal 同一 UV，无独立禁用图。
- ComboSelectButton 的 Normal 态为 `transFill 0 0 1 1`，原包不绘制任何像素，
  故未导出透明占位 PNG。UI 分支已用 CSS 渐变自绘
  （`fix/gf3044-ui-polish` 的 `src/ui/gf-combobox.ts`、`src/ui/menu.css`）。
- `DefaultScrollUpButton`/`DefaultScrollDownButton` 的 `clientUV="0 0 0 0"`
  为零面积空定义；`MiniScroll*` 系列为 `0 0 1 1` 透明占位。均无可用像素，
  未导出，滚动条继续走 CSS。
- 原包没有组合框「悬停高亮行」的独立贴图，选项悬停由 `--gf-option-active-bg`
  渐变表达。
- `UpButton`/`DownButton` 的 XML 状态名原文拼作 `Diabled`，本包按第四段 UV
  导出为 disabled，语义不变。
- 未找到的原包条目一律不补系统图标或自绘素材冒充；需要时回到原包取证。

## 给开发的建议

- 最值得保留：`combo-inner-dropdown-*.png` 的 20×20 内嵌下拉箭头是原厂
  combobox 触发键的唯一形态；建议替换 `gf-combobox-caret` 的自绘 SVG，
  保留 20px 内衬区，避免缩放箭头像素。
- `button-*.png`（14×29）与 `combobox.png`（11×11）都是九宫格，`slice`
  已在 manifest 给出局部矩形，可直接喂给 `border-image`。
- 面板底色不必上贴图：`combo-list.png` 的中心区是单色，`--gf-listbox-bg`
  渐变即可对齐；边框蓝 `#0184e0` 与箭头钢蓝 `#55739e` 建议固化为
  `--gf-control-*` 的默认值。

## 给测试的验收条件

在 1280×720 与 1024×768 视口打开练习房（练习计时房设置面板）：

- 速度频道与车辆等级/类型两个自绘 combobox 的触发按钮保持 26px 高、圆角
  一致，键盘 Tab/方向键/Enter 与触摸打开行为不回归。
- 若开发替换 `gf-combobox-caret` 为 `combo-inner-dropdown-*.png`：下拉箭头
  20×20 原样显示，四态（普通/悬停/按下/禁用）分别对应
  normal/hover/active/disabled，禁用态不发亮。
- 列表面板打开后边框为原包蓝 `#0184e0`，滚动箭头 `scroll-up/down` 13×13
  像素清晰、无拉伸毛边；`scroll-up` 的绿色指示条 `#00d800` 可见。
- 本包不改变灯与喷火的运行时：起步灯 `lamp/front|back` 与尾灯
  `lamp/tail-lamp-0` 的贴图对齐、亮灭时序，仍以 Web 运行时实测为准。

## 导出与复验

```sh
python3 scripts/gf3044/export_ui.py \
  --archives "$GF3044_WORK/gf3044-ui/archives" \
  --effects "$GF3044_DATA" \
  --polish public/assets/ui/gf3044/polish

python3 scripts/gf3044/export_ui.py \
  --archives "$GF3044_WORK/gf3044-ui/archives" \
  --effects "$GF3044_DATA" \
  --polish public/assets/ui/gf3044/polish --polish-check
```

`--polish-check` 会重读 `frame01.png` 与原包车灯条目，逐项比对输出文件的
字节数、SHA-256、尺寸与 RGBA 像素。本包 24 个 PNG 合计 81,140 字节，已按
清单独立解码并通过 `git diff --check`。

## 集成记录（`integration/gf3044-ui-assets-polish`）

`src/ui/menu.css` 在探测到本包关键贴图全部可用后切换皮肤
（`src/ui/gf-combobox.ts` 给菜单根节点加 `has-gf-polish-assets`）；任一贴图
缺失时类不添加，界面保留既有 CSS 自绘回退（内联 SVG 箭头、2px 边框），
不会出现坏图或双箭头。

- 已接入 `combo-inner-dropdown-{normal,hover,active,disabled}.png`：替换
  `gf-combobox-caret` 的内联 SVG，箭头 20×20 原尺寸显示、不缩放；为保持与
  蓝色 trigger 的对比保留现有深色圆角小底作衬底，禁用态不发亮。
- 已接入 `combo-list.png`：按 `slice` 8/8/9/8 做九宫格 `border-image` 作为
  下拉面板边框；面板底色继续用 `--gf-listbox-bg` 渐变，不铺中心贴图。
- 未接入 `button-*.png`：14×29 原包灰框（主色 `#7f8488`）压在 26px 高的蓝色
  工具栏按钮上会形成粗灰边框，与蓝色工具栏不协调、降低可读性，故只接
  箭头与面板框，按钮外框继续用现有 `--gf-control-*` 渐变。
- 未接入 `scroll-up/down-*.png`：不接滚动贴图即不隐藏原生滚动条。速度下拉
  3 项无溢出；物品选择器「分级」下拉 14 项在 260px 上限下溢出，继续由
  原生滚动条承载，键盘方向键、滚轮与触摸滚动行为不变。
- 未接入 `combobox.png`、`combo-select-button-*.png`、`lamp/*`：面板底色与
  选择按钮已由 `--gf-*` 渐变自绘；起步灯属于运行时灯光，不在本轮控件
  集成范围内，贴图留待灯光接入时使用。
