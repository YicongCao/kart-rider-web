# 城镇高速公路 · 漂移镜头动态修正（相机层）

分支 `fix/gf3044-camera-dynamics`（从 `main @ b4446951` 创建）。只改相机层：`src/game/chase-camera.ts`
与相机位姿应用处 `src/game/game.ts`（`updateChaseCamera` 里把 `pose.roll` 用 `camera.rotateZ` 施加到
渲染相机，lookAt 自身无法表达横滚），不触碰 `vehicle.ts`、`kart-tuning.ts`、任何物理参数、HUD 或菜单。
本提交不解决大角度弯的物理/漂移曲线问题（那是方案 C 的范围）。

## 改动

- **漂移横滚**：`ChaseCamera` 增加 `driftRoll`（临界阻尼弹簧，ω=9）。目标值 =
  `0.058 × 有效侧滑角(rad) × slipBlend`，限幅 ±5.6°，普通抓地恒 0。深漂移（侧滑 59°）≈3.5°，
  89° 侧滑 ≈5°；松漂后约 0.13 s 时间常数回零（0.5 s 内 <1°，单测断言 0.21°）。
- **漂移俯仰**：`driftPitch` 弹簧（ω=7），目标 = `−0.026 × |有效侧滑| × slipBlend`，限幅 −2.6°，
  以 `tan(pitch)×水平距离` 叠加到预瞄点高度。幅度小于横滚，临界阻尼无过冲。
- **陡坡抬头**：预瞄点的坡度贡献按 `1 − 0.9·smoothstep(|grade|, 0.05, 0.25)` 衰减（负坡度方向，
  最低保留 10%）；相机自身仍贴路面平面。平路与上坡完全不变。

调校常量在 `chase-camera.ts` 顶部：`DRIFT_ROLL_GAIN`、`MAX_DRIFT_ROLL`、`DRIFT_PITCH_GAIN`、
`MAX_DRIFT_PITCH`、`DESCENT_FOLLOW`、`DESCENT_RAMP_MIN/MAX`。

## before / after（cotton6，cn-s7，960×720，`scripts/camera-probe.mjs`）

| 指标 | before (main@b4446951) | after |
|---|---:|---:|
| 直道稳态 ≥197 km/h：距离 / 高度 / FOV / 预瞄 | 6.05 m / 3.14 m / 62.2° / 4.8 m | 6.05 m / 3.14 m / 62.2° / 4.8 m（差 ≤0.2%） |
| 直道 0 km/h / 90 km/h 地平线 | 233 / 215 px | 233 / 215 px（不变） |
| 首弯深漂移 roll 峰值 | 0° | 4.98°（3–6° 区间） |
| 首弯漂移俯仰摆动 | 0（钉在 −15.4°） | 深滑 −16.0°→松漂 −14.5°，约 ±1° |
| 松漂后 roll 回零 | — | 3.47°→1.40°（0.2 s），单测 0.5 s 后 0.21° |
| 相邻帧 roll 步长峰值 | 0 | 0.19°/帧 |
| 大下坡 s≈3540 俯角 / 地平线 | −26.9° / 51 px | −22.8° / 97 px（90–160 px 区间） |
| 碰墙帧俯仰跳变（物理撞墙导致） | 3.58°/帧 | 3.56°/帧（未引入） |

遥测目录：`work/playtests/BV1aXfJBREz6/camera-fix/before-*` 与 `after-*`。
390×844 移动端：`after-mobile-straight/`、`after-mobile-downhill/`，无 NaN/Inf、相机高度不低于车、
最大 roll 2.69°，截图帧正常（路面与天空均可见）。

## 验证

```sh
npx tsc --noEmit
npm run build
npx playwright test tests/camera-and-ride.spec.ts --workers=1   # 9 passed
```

新增用例：漂移横滚/俯仰限幅、松漂回零、左右镜像、抓地零横滚；陡坡地平线 90–160 px 且平路构图不变。
未验证：其余 Playwright 套件未全量跑；暂停/重开、N2O 拉镜与多图下坡未逐项实机回放；
与原版录像的观感级对比未重做（沿用诊断报告口径）。
