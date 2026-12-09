# 国服练习计时房面板

GF3044 经典画面版从 `stage_00000.rho5` 的 `stage/timeAttackReady/mq_window@cn.bml` 读取计时房布局。外窗为 970 × 606，上方预览区为 940 × 349。车辆与车手、赛道缩略图、个人纪录和选中状态分别填入窗口。中文本地化按钮的图面已含文字，交互控件仍需提供对应的可访问名称。

下表坐标以实机 1024 × 768 客户区左上角为原点。取样来自个人练习、标准速度、城镇运河、已产生纪录的房间。

| 区域 | 源图尺寸 | 左上角像素 | Web 图件 |
|---|---:|---:|---|
| 车辆和车手的背景与 TIME ATTACK 角标 | 940 × 349、210 × 210 | (42, 126) | `room-bg`、`room-mark` |
| 赛道及个人纪录框 | 521 × 196 | (41, 480) | `record-panel` |
| 设置框 | 212 × 196 | (569, 480) | `options-panel` |
| 速度、加速模式、我的幻影 | 各 71 × 52 | (579, 512)、(579, 565)、(579, 618) | `speed-icon`、`booster-icon`、`ghost-icon` |
| 练习目标标题与第一行 | 346 × 32、330 × 66 | (628, 134)、(636, 176) | `mission-title`、`mission-row` |
| 开始（F5） | 196 × 64 | (787, 480) | `start-1…4` |
| 我的物品、选择赛道 | 各 196 × 58 | (787, 552)、(787, 618) | `inventory-1…4`、`tracks-1…4` |

三枚主按钮默认态的高不透明度像素（alpha > 250）均与实机截图吻合。在原始位置上逐像素比较 RGB 三通道平均绝对差，开始的 11,958 个像素、物品与选图的各 10,794 个像素全部小于 4/255，中位数均为零。标准速度和个人赛图标对应 `iconMode0`、`iconBooster0`，原机对照分别命中 1,452 和 1,205 个高不透明度像素。BML 中的 `iconMode1`、`iconBooster1` 是初始引用，显示时会受当前设置影响。

每个导出文件都是包内 PNG 原始字节。清单同时固定了四个布局/文本条目和 31 张 PNG 的完整 SHA-256。使用实际安装的 RHO5 文件即可复检。[资源清单](../../public/assets/ui/gf3044/practice-room/manifest.json)

```sh
python3 scripts/gf3044/export_ui.py --archives "$GF3044_RHO5_DIR" \
  --manifest public/assets/ui/gf3044/practice-room/manifest.json --check
```
