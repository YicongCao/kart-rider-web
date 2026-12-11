# Kart Rider Web

An unofficial browser remake of the KartRider 1.0 driving loop, built with TypeScript, Vite, and Three.js.

## Run

Requirements: Node.js 20 or newer, plus a browser with WebGL 2.

```bash
npm install
npm run dev
```

For a production build:

```bash
npm run build
npm run preview
```

Develop fixes in a separate checkout while the shared playtest server stays on
the accepted revision. Run the full regression suite for each release candidate:

```bash
npm run verify
```

This includes the grip-only full-lap test in `tests/grip-lap.spec.ts`, the
every-corner drift acceptance in `tests/drift-corners.spec.ts`, and the
original-KSV drift comparison in `tests/drift-reference.spec.ts`. See
`docs/handling.md` for the comparison basis and evidence limits.

The testing team independently reviews the candidate revision in the browser.
Reproduce the reported issue on the baseline, then repeat the same steps on
the candidate using the normal game UI and keyboard or touch input. Record the
revision, steps, and result for each reported issue. For rendering and
performance fixes, capture the affected frames or compare timings and requests
with the same browser settings. Push the fix and update the shared playtest
server only after the testing team accepts that revision and the regression
suite passes.

With Chrome installed, capture a cache-disabled network and frame trace from
the normal menu-to-race flow with:

```bash
node scripts/audit-race-load.mjs http://127.0.0.1:5173 /tmp/kart-load
```

Add `landscape` to use the phone landscape acceptance setup, `844×390` with
touch/mobile emulation. The room is entered and throttle is held through touch
controls; keyboard input supplies the deterministic steering/drift part of the
timing trace. `portrait` is retained for `390×844` narrow desktop layout and
performance sampling without touch; a phone in portrait shows the landscape
gate instead. Rotation, blocked input and resume state are covered by
`tests/mobile-landscape.spec.ts`.

The game expects converted assets under `public/assets/`. They are not downloaded automatically.

## Architecture and porting notes

- [GF3044 resource and binary architecture](docs/kartrider-gf3044-resource-format.md)
- [Porting workflow and lessons](docs/kartrider-gf3044-porting-playbook.md)
- [GF3044 port scope and acceptance status](docs/product/gf3044-port-scope.md)

## Controls

- `W` / `↑`: accelerate
- `S` / `↓`: brake
- `A` / `D` or `←` / `→`: steer
- Hold a direction and tap `Shift` to drift. Countersteer to straighten, then release and press the accelerator to mini-boost. Start another short drift during the burst to chain the next one.
- `Ctrl` or `Space`: use nitro
- `R`: reset to the course
- `Esc`: pause

Touch controls are shown on narrow screens.

## 赛道

赛道选择按中文名、编号或主题筛选。城镇高速公路、森林发夹、沙漠旋转工地、冰山滑雪场保留原编号和成绩。GF3044 另外 217 张有中文名的地图均已导出场景、天空、卡图、缩略图、小地图和主题音乐。其中 180 张具备可验证的闭环路线及碰撞范围，可从菜单进入计时赛；其余 37 张仅交付资产。

`public/assets/tracks.json` 只列入可在当前计时赛中使用的闭环。独立终点、夺旗、Boss 模式以及尚不能从原始数据验证闭环的地图仅保留资产，不出现在选图菜单，也不生成虚假的 `route.json`。逐图状态、未入选原因和 86 个无中文名的包见[导出清单](docs/track-export/manifest.json)。

- 静态审计：`node scripts/audit-tracks.mjs`。
- [自动驾驶完赛巡检](docs/playtests/course-finish-audit.md)从练习房逐图发车，检查完赛并记录卡点。
- 导出命令、路线依据与贴图来源见[素材溯源](docs/asset-provenance.md#gf3044-赛道)。

## Asset Notice

This is a non-commercial, local-use prototype. KartRider, its characters, karts, tracks, music, artwork, and related marks are the property of Nexon and their respective rights holders, including Tiancity in relevant markets. This project is not affiliated with or endorsed by either company.

The repository does not grant any right to redistribute those assets. See `docs/asset-provenance.md` for the source of each asset group and keep any local copies within the terms that apply to your original game installation.
