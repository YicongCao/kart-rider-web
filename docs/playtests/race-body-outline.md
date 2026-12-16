# 计时赛与多人竞速车身描边

2026-12-16，基线 `f9d726c5dde7c046f702a980dc61e46ffc8cc1ab`。以下为 Web 端 trace 和资产检查，描边方法属于 Web 表现层实现。

## 复现与证据

单人从「单人计时赛 → 我的物品」选择棉花糖 SR，按 F5 发车。多人在 `village_I04` 使用两辆 `cotton6`，从 0 号位看车尾。保持同一帧的模型、相机与光照，先渲染完整场景，再逐组隐藏描边重新渲染。基线能看见角色头部和车身上沿的黑线，车身下沿几乎消失。

外层工作区 `work/playtests/race-polish-20261216/` 内，`main/before-body/` 是主 Agent 的双浏览器基线，`outline/pair/` 用同一差分脚本和多人模拟器的实际双车帧复测。两次都使用 1024×768，按同帧 RGB 三通道绝对差之和至少 36 计数。每个样本只比较自身开关前后，角色动画相位可变。

| 样本 | 车身 | 其中 y > 476 | 轮胎 | 角色 |
| --- | ---: | ---: | ---: | ---: |
| 基线 | 597 | 3 | 0 | 1,678 |
| 修复后 | 2,537 | 1,462 | 0 | 1,630 |

修复后本车和对手下沿各 831、631 像素。本车车尾中央区域（468 ≤ x ≤ 556，480 ≤ y ≤ 513）变化为 0。检查 `pair/full.png`、`pair/without-body.png`、`pair/body-difference.png` 和 `pair/body.json`。单人及五车追车的修复前后画面见 `outline/baseline/` 与 `outline/candidate/` 中的 `solo-*.png`、`online-*.png`。

## 原因与处理

- `KartView.prepareModel` 使用双面车身。棉花糖 SR 的 `seat` 在实测中世界矩阵行列式约 1，2,307 个顶点只有 529 个不同位置。逐三角形导出保留了分裂法线，769 个三角形中有 54 个面法线和顶点法线之和方向相反。
- 原描边只绘制正面，沿法线外扩，还将归一化深度推后 0.005。透视相机近面 0.08、车距约 6.27 时，这个偏移对应约 1.53 个世界单位。贴地的车身和远车更容易被路面挡住。
- 车身沿用原网格的位置、索引和父节点变换，每个网格一次实例绘制，在屏幕四个方向各偏移 1.5 CSS 像素。车身维持原深度，模板测试排除已由不透明车辆覆盖的区域。单人与加速模糊渲染目标也启用模板缓冲。角色仍走原骨骼和法线着色器。用 `?gf3044ModelOutline=0` 或 `false` 关闭。
- 排除元数据声明的轮胎及其子树，并覆盖额外挂点 `extwheel0/1`。可选车目录中 10 辆车有 14 个额外挂点，`hover3` 有两个。混合材质按分组及绘制范围提取车身索引，跳过轮胎和透明材质。若同一材质的合并面缺乏任何节点或分组标识，无法从这些信息区分轮胎。切车沿用 `disposeObjectTree` 回收实例几何及共享描边材质。

## 自验

macOS 系统 Chrome 159.0.8154.59。独立树执行 `npx tsc --noEmit`、`npm run build`、`npm run build:online`、`git diff --check`。日志在 `outline/tsc.log`、`build.log`、`build-online.log`、`verified.log`。

```sh
npx playwright test tests/model-outline.spec.ts tests/scene-resolution.spec.ts tests/rider-occlusion.spec.ts --workers=1 --reporter=line
```

10 项通过。覆盖 F5、开关、棉花糖 C1/SR、尖锋 SR、hover3、触控横屏及旋转、合并材质、双车与切车释放。多人专项直接调用模拟器和 RaceView，双浏览器联网整场及全套回归由集成和独立验收另测。
