# 计时赛车手资产接口

应用可以把自有车手目录作为 `CharacterCatalog` 传给 `Game.init`。
`loadCharacterCatalog(url)` 返回的 Promise 也可以直接传入。未配置目录时，
`Game.init()` 沿用基线车手和 `/assets/characters/dao/dao.gltf`。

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

`tests/character-runtime.spec.ts` 在浏览器内生成两副原创蒙皮模型与贴图，用同一个外部
动作文件，通过正常房间入口进入计时赛。测试覆盖加载、动作、轮转、资源释放、重入、
刷新、隐藏与失败恢复。菜单的确认和取消交互随菜单分支独立验收。
