# 计时赛车手资产接口

生产入口 `Game.init()` 加载 `/assets/characters/index.json`。国服物品表的 469 行按角色 ID 合并为 460 项，其中 395 人可选择，64 项缺模型，`invisible` 是隐身占位项。新手的默认人物为皮蛋 `dao`。显式传入 `CharacterCatalog` 或 `loadCharacterCatalog(url)` 返回的 Promise 可以使用另一份目录。

菜单用 `getSelectableCharacters(catalog)` 获取可选项。每个可选项有唯一 `id`、
`status: "exported"` 和 `modelUrl`。菜单通过 `game.getSelectedCharacterId()` 读取当前选择。
浏览选项时由菜单保留草稿，确认时调用 `game.selectCharacter(id)`，取消时丢弃草稿。
确认更新会话，并将 ID 写入 `kart-rider-remake.menu-character.v1`。刷新时优先恢复
目录中仍然可选的已保存 ID，再使用目录默认值。

`modelUrl` 接受带网格和蒙皮的 glTF。`metaUrl` 可指定 `rig.root`，车辆挂点使用
该节点父空间中的坐标，模型和骨架保留完整层级。`animationsUrl` 可指向供同骨架角色
共用的 glTF 动作文件。动作通过节点名绑定，同名动作优先使用模型内嵌版本。必需的
驾姿是 `f40`，`f41`、`f42`、`f45`、`f46` 分别用于左右转向和左右回头。

`loadCharacterModel(entry)` 返回准备挂载的 `scene` 和已校验目标节点的 `clips`。
预览独立持有场景时，退出预览可调用 `disposeObjectTree(scene)` 释放场景资源。
计时赛复用同一车辆与车手的已加载组合。车辆声明 `hideChar` 或 `rig.hideCharacter`
时跳过车手加载，保留已确认的选择。人物加载失败时，原有加载面板显示人物 ID 和
失败资源，玩家可重试或按 Esc 回到菜单。

`kartGame.snapshot()` 提供 `selectedCharacterId`、`characterId` 和
`characterModelUrl`。后两项由实际挂载结果给出，隐藏车手或加载失败时为空。

## 验证

`node scripts/gf3044/audit-characters.mjs` 用 Chromium 和生产加载器逐人加载材质、纹理、骨架和五套驾姿。检查包括蒙皮权重、动作绑定、采样后的骨骼与顶点以及内容哈希。395 人共含 1,178,628 个蒙皮顶点。个人和公用驾驶动作按导出内容共享为 221 份 GLB，身体和脸部贴图共享为 691 份 PNG。目录中的 `previewUrl` 指向脸部 UV；装备合成预览使用整车、整副骨架及 `f40` 驾姿。[逐角色来源与缺项原因](manifest.json)

重建使用国服安装中的三个归档。导出器先在临时目录完成解析、生成和校验，再发布模型与目录。独立样本可以在另一个输出目录中复现。

```sh
python3 scripts/gf3044/export_characters.py \
  --character-rho5 "$GF3044_RHO5_DIR/character_00000.rho5" \
  --etc-rho5 "$GF3044_RHO5_DIR/etc_00000.rho5" \
  --zeta-rho5 "$GF3044_RHO5_DIR/zeta_00000.rho5"
```

`tests/character-runtime.spec.ts` 在浏览器内生成两副原创蒙皮模型与贴图，用同一个外部
动作文件，通过正常房间入口进入计时赛。测试覆盖加载、动作、轮转、资源释放、重入、
刷新、隐藏与失败恢复。菜单的确认和取消交互随菜单分支独立验收。
