# GF3044 车手/车辆细黑轮廓

## 结论

GF3044 正常比赛和仓库 3D 预览中的车手、硬质车体确有约 1–2 CSS px 的近黑外沿。
它不跟随赛道路缘、树木、喷焰或整场景三角线框。Web 端此前只有纹理，
`6d63d6b5` 的正常发车实图没有这层外沿。

首版在正常 WebGL 渲染中补回可证部分。默认只启用下列已对照模型；其他模型保持
改前呈现，避免把未取证的“全车描边”开关发布出去。

| 类型 | ID | 原机证据 |
|---|---|---|
| 角色 | `bazzi` | `work/gf3044-ui/original/16-live-racing.png`、`25-combined-preview.png` |
| 角色 | `bongyeom`（凤炎） | `47-sr-drift.png`、`25-combined-preview.png` |
| 角色 | `dao` | `work/playtests/outline-evidence/02-original-front-vs-web-front-2x.png` 原机侧 |
| 车体 | `cotton6`（棉花糖 SR） | `16-live-racing.png`、`47-sr-drift.png` |
| 车体 | `cotton1`（棉花糖 C1） | 用户 960×720 附件 `ref_11.5s.png`、`ref_67.0s.png` 及 `ref_17.0s.png` |
| 车体 | `practiceR4` | `work/playtests/outline-evidence/04-gf3044-classic-v1-inventory-3x.png` 左图 |
| 车体 | `stingRayV1`（怪物 V1） | `25-combined-preview.png` |

Kill switch：`?gf3044ModelOutline=0`；默认开启，但只作用于上表。

## 实现

- `src/game/model-outline.ts`：屏幕空间 1.5 CSS px 外扩壳。只画可见正面，
  并给外壳一个固定的深度后推，避免单面发片被背面整片涂黑。透明材质、
  `userData.role` 特效/覆盖层、轨道与影子不参与。`raycast()` 为空，
  不改变既有车手遮挡测试。
- `src/game/kart-view.ts`：整车加载后按 `kart.id` 加壳，车手绑定后按角色 ID
  加壳；`KartRigDebugInfo.outlineCount` 记录数量。骨骼动画、转向和轮组由共享
  骨架/子节点自然继承。
- `src/ui/equipment-preview.ts`：车体壳在车手挂载前生成，车手壳单独按角色 ID
  生成，避免把两者混在同一作用域；`data-outline-count` 供预览验收。
- `src/game/world.ts`：视口尺寸变化时同步外壳分辨率。

没有改 WASM 物理、HUD、影子业务层。影子分支需要的接口已经由
`KartView.setGhostMode`/`refreshGhostAppearance` 的通用材质遍历覆盖：
本支的壳是普通子网格，其材质会随整车材质克隆为透明、`depthWrite:false`；
合并后需要影子穿过玩家时再做一次视觉确认。

## 证据

原机：

- `work/gf3044-ui/original/16-live-racing.png`
  SHA-256 `4dc350b81fae1ff3d69a8b9749e77a1913d77c634c4521ea52d8ddf26eddf593`
- `work/gf3044-ui/original/47-sr-drift.png`
  SHA-256 `fe13175d27fcc0a4b153756b42c0478e490b06a7ece40c1d3d7d2694a8a09115`
- `work/gf3044-ui/original/25-combined-preview.png`
  SHA-256 `427962078226389daa7b26d9748050f8c89cad047fdc9d10a7d93c4b31fa9ae6`
- 用户附件对应帧：
  `ref_11.5s.png` `b60a8f2d8c6cec46a627688cfefa1806a4f09c4e4e638ae243d5fe054449817a`，
  `ref_67.0s.png` `78bae4d5d10078e51bb95eb58cf559fe35620ba8212d3eb3c985840a05a8979f`，
  `ref_17.0s.png` `1da754d502c9ecf7f3a0d4ce91ef2b01f13b88865048a763ce77127139cd7187`，
  `ref_117.57s.png` `d6f159284acaa955e61cce78d4aee89596a32af5041ddf1e8932b8f33b9ad8c7`。

Web 端同机位对照（仓库内为副本；原始截图在
`work/playtests/native-model-outlines-20261210/`）：

- [960px 凤炎 + 棉花糖 SR：on/off](compare-race-cotton6-bongyeom-960-on-vs-off-3x.png)
  SHA-256 `6972a495260873a3ba3ce06f972a6e52a46b539d787d96932fea88dc07e19627`
- [960px 仓库预览 皮蛋 + 棉花糖 SR：同机位 on/off](compare-preview-cotton6-dao-960-on-vs-off-2x.png)
  SHA-256 `b6ee10623de07724d29d026456b742030ade6e213a5072f58987628b26d60362`
- [47-sr-drift 与 Web 1024px 凤炎对照](compare-47-original-vs-web-bongyeom-3x.png)
  SHA-256 `5f7cc1147a9f97b1860a5e6bfac48f017768fda2fdd65a74fa72e42b38f558ce`
- [16-live-racing 与 Web 1024px 宝宝对照](compare-16-original-vs-web-bazzi-3x.png)
  SHA-256 `64a7164ef4804c2de6bfe10451b56f2501b31e8085abae5c8d83bfc099a582aa`
- [25-combined-preview 与 Web 仓库预览对照](compare-25-preview-original-vs-web-3x.png)
  SHA-256 `e576d7d1924a56823e5cbd480c61d560f2488978fd271715881db9080db99b37`
- [完整 metrics](evidence-metrics.json)

原图 `47-sr-drift.png` 的发梢/紫地交界样本接近 `(1,1,2)`；Web on/off 差分在
960×720 和 1024×768 的剪影横向剖面为 2–3 设备像素（含抗锯齿），对应
1.5 CSS px，落在美工给出的 1–2 px 视觉范围。外层描边颜色为 `#000000`。

## 验证

```bash
cd /Volumes/INTEL/Projects/kart-rider-remake/.worktrees/native-model-outlines
npx tsc --noEmit
npx playwright test tests/model-outline.spec.ts --workers=1 --reporter=line
npm run build
```

本轮实际结果：

- 正常菜单点「开始」发车，960×720 凤炎 + 棉花糖 SR、宝宝 + 棉花糖 SR、
  皮蛋 + 棉花糖 C1、宝宝 + 练习车，以及 1024×768 凤炎/宝宝 + 棉花糖 SR；
- 仓库 3D 预览：960×720 棉花糖 SR + 皮蛋、1024×768 怪物 V1 + 凤炎，
  on/off 均有可辨差异；
- 横屏手机 844×390、DPR 2：凤炎 + 棉花糖 SR 发车，轮廓保持；
- 未实证角色 `rachi`：车体壳 20 个，车手壳 0 个，on/off 差异只落在车体，
  角色保持改前呈现；
- 重载同一装备：壳数量 `22 -> 22`，无累积；
- `evidence-metrics.json` 的 `errors` 为空，无 pageerror、console error 或 HTTP ≥400；
- 静态场景 `world.render()` 120 次均值（仅 CPU 提交，非 GPU 帧时间）：
  960 凤炎 SR `0.0942 / 0.0775 ms`（on/off），1024 凤炎 SR
  `0.1017 / 0.0758 ms`，844×390 DPR2 `0.0983 / 0.0917 ms`。

## 未验证与边界

- 其他角色/车辆未纳入默认作用域；要扩大范围，需要各自的原机近景或仓库预览对照，
  不能把本支当“全车开关”。
- 只补外沿和独立网格边缘，不合成贴花/金属纹理内部黑线；原版这些线条仍由纹理或
  原模型几何承担。
- 发光、半透明喷口、尾焰、影子和赛道均不描边；不做整场景后处理线框。
- 原始 `.1s` 的 `outlineOpenEdge`/相邻面字段不等于每面都画；本支以原机可见
  外沿和实测宽度为准，未直接使用该标记做逐边线框。
- 仓库预览镜头构图与原机 3D 预览仍有取景差异；本轮只核对轮廓与本体。
- 影子分支的透明度/穿透玩家尚未在本支做联合视觉验收；接口位置见上。
