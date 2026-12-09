# GF3044 我的物品候选卡

国服 `gui_00000.rho5/gui/windowTemplate/garageCard@cn.bml` 的 `shopItemContainer` 位于 `(8,24)–(144,124)`。`dialog_00000.rho5/dialog/garageDialog/myGarageDialog@cn.bml` 的 `charKartPreview` 是独立的组合预览。原机 05、24、40 帧的刀锋 V1 单车图像素相同，组合预览内的车和车手不同。42 帧棉花糖 SR 单车图为绿白色。21、22、25 帧的凤炎独立卡有随时间变化的姿势及高度。原机证据编号和物品来源见 `docs/gf3044-port-scope @ b5846bdc` 的 F04–F05。

| 原物品键 | 页面卡片 |
| --- | --- |
| `3/82` 棉花糖 SR `cotton6` | 现有 `kart.gltf`、正常 `f00` 状态及原始贴图合成的绿白色车身纹理 |
| `3/1512` 刀锋 V1 `shefferV1` | 现有 `kart.gltf`、正常状态和黑金车身纹理 |
| `1/469` 四方神－凤炎 `bongyeom` | 蒙皮人物模型、目录内 `f00.1s` 站姿。选中时播放目录内 `f02.1s` 的起跳动作，其根骨比初始帧升高约 0.77 源单位 |
| `1/2` 皮蛋 `dao` | 蒙皮人物模型、默认蓝色合成纹理和 `character/common/f00.1s`；同一安装的普通皮蛋资源目录缺少基础 `f00.1s` |

车型以发布目录的 CN 覆写 ID、模型路径和静态纹理为准。人物的 `f00` 按 `parameter.bml` 的 `addModelFolder` 继承链查找，最后使用 `common/f00.1s`。本次导出中 351 人用各自目录，7 人经继承链，37 人用共用动作。228 个共享 GLB 共 6,455,216 字节，沿用人物导出器的 24 骨骼和源关键帧解码。[动作索引](../../public/assets/characters/inventory/index.json) 记录逐角色动作路径、归档和源动作 SHA-256。

Web 卡面镜头根据原机小图的方向、尺寸与 `shopItemContainer` 宽高比选择，按实际可见网格取景。车手窗口只对当前已选的可见车手按源骨骼关键帧重绘。凤炎的 `f02` 是已确认的源起跳动作，`etc_/emotionPatterns@cn.xml` 把编号 2 用作「惊吓」。原机装备窗触发哪个动作、何时播放、精确投影与描边仍待取证。皮蛋的原机独立候选卡暂无匹配截图，其原机颜色、镜头及其他车手的逐项动作须另核。

`button[data-kart-id]` 和 `button[data-character-id]` 内的 `.inventory-card-portrait[aria-hidden=true]` 只呈现透明画面。现有按钮继续负责操作，现有草案预览继续处理装备组合。进入一页后，九张卡共用一个离屏 WebGL 上下文，图像复制到 2D 画布。最多两项同时加载，换页、搜索和关闭时清掉队列并释放已加载模型，已发出的旧请求完成后弃置。姿势或图像资源失败时，按钮仍呈现物品名并可交互。关闭会释放候选卡 WebGL 上下文。

```sh
python3 scripts/gf3044/export_inventory_poses.py \
  --character-rho5 /path/to/character_00000.rho5
npx playwright test tests/inventory-portraits.spec.ts --reporter=line
```
