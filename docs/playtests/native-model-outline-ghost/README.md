# 细黑轮廓 × 计时赛影子集成

## 集成分支

- 基线：`origin/main` `0ebfe63c`
- 描边：`feat/native-model-outlines` `4053e948`
- 影子：`feat/time-trial-ghost` `09a668e2`
- 合并提交：`474a8766`（`merge: integrate time-trial ghost with model outlines`）
- 集成分支：`integration/native-model-outlines-ghost`

两个原始分支未改写、未 force。合并只在 `src/game/kart-view.ts` 的
import 处发生内容冲突，已同时保留 `model-outline` 与
`time-trial-ghost` 的依赖；其余 ghost/outline 生命周期由 Git 自动合并。

## 本轮修复

`EquipmentPreview.show()` 在 kart/rider key 未变但宿主元素被替换时早退，
只恢复 `data-preview-state`，没有恢复 `data-outline-count`。关闭选装再打开
时新宿主因此丢失壳计数。修复后：

- 早退分支遍历当前 preview 模型，按 `userData.outline` 实际壳数回写；
- 模型加载完成也走同一 `syncOutlineCount()`，不再依赖局部累加变量；
- 回归测试打开仓库预览、打开选装、关闭、再打开，断言计数始终大于 0
  且等于首次加载的实际壳数。

## 影子材质与碰撞

- `refreshGhostAppearance()` 会克隆所有 renderable 的材质；本支的 outline
  壳是普通子网格，因此同样被克隆为 `transparent=true`、`opacity <= 0.42`、
  `depthWrite=false`，且保留 `userData.ghost=true`。不会出现实心黑色影子。
- outline 网格的 `raycast()` 为空，不参与既有车手遮挡/碰撞查询；影子本身
  仍走独立回放轨迹，没有新增物理碰撞体。
- 影子正式用例把玩家放到影子同位置 600 ms，断言 `collisionCount` 不变、
  速度低于 2 km/h、没有 collide/crash/finish 音效。
- 角色从 `bongyeom` 换到 `bazzi` 重载后，新 outline 壳仍全部进入 ghost
  材质状态；`unloadKart()` 后 outline 网格为 0，`rigInfo` 为空。

## 验证

```bash
cd /Volumes/INTEL/Projects/kart-rider-remake/kart-rider-web/.worktrees/native-model-outlines-ghost
npx tsc --noEmit
npx playwright test tests/model-outline.spec.ts --workers=1 --reporter=line
npx playwright test tests/time-trial-ghost.spec.ts --workers=1 --reporter=line
npm run build
```

实际结果：

- `tests/model-outline.spec.ts`：9/9，58.3s；含选装重开计数回归。
- `tests/time-trial-ghost.spec.ts`：10/10；与描边合计 19/19，5.2m。
- 增加玩家隐藏截图后，影子正式用例单独复跑 1/1，1.1m。
- `npm run build` 通过，仅既有 >500 kB chunk warning。
- 测试端口：描边固定 `127.0.0.1` + `strictPort` 45174/45175/45177/45179，
  并断言 `httpServer.address()` 的地址与端口；影子 helper 先真实保留端口，
  排除 5173/4178/4180，再以 `strictPort` 启动并核对实绑地址。
- 本支未占用 5173；主 Vite 60801、预览 4178/4180 均未触碰。运行期间
  5173 上的其他 listener 来自 `reference-early-race-hud` 等独立 worktree，
  未操作。

## 证据

- [玩家与影子同位置，碰撞计数不变](ghost-overlap-no-collision.png)
  SHA-256 `4db638f156fddc7a47d9bcd8e2b551c08357f131f9bcadffdfb0ead37dc56af9`
- [同一帧隐藏玩家，只留半透明影子](ghost-overlap-player-hidden.png)
  SHA-256 `2d151673c5e7e6b7c9a7f1be159937094542217f1c7e150ac8afe1fa92c0be44`
- [影子局部 3×：外沿为半透明，不是实心黑轮廓](crop-ghost-overlap-player-hidden-3x.png)
  SHA-256 `70123efda3ba41d17b1a9c8b5665749aeb25131b485d5b4f9bc8a258b73c8d6b`
- [844×390 横屏影子](mobile-landscape-ghost.png)
  SHA-256 `668a3ce31623793e68c99d2f16fb04904db03f2a13ad6b118be047dfb2f956b9`

## 未验证与边界

- 原生逐部件“哪些面一定画”的细节仍未完全解开；描边作用域仍按已验证
  车型/角色，未扩成全车开关。
- 本目录不包含 Windows 实机复核；本轮测试全部在 WebGL/Playwright 完成。
- GPU 帧时间未测量，现有数据只有 CPU 提交耗时。
- 影子与玩家完全同位置时，玩家不透明模型会遮住大部分影子；因此另存
  隐藏玩家的同帧图验证影子外沿透明度。测试部仍应在真实穿车动画中目检。
