# GF3044 追车镜头构图校准（试玩校准）

- 日期：2026-12-10
- 分支：`feat/gf3044-camera-framing`
- 基线：`65b6ee51711b84d87e65e72a444d62f6becc7f69`（`fix/gf3044-options-panel-rows`，含已上线 WASM 追车相机）

## 1. 结论

玩家试玩反馈“追车镜头看起来有点远，除此之外还不错”。本次只改**呈现层
FOV 映射**，不改 `wasm-src/gf3044_camera.c`、不改 ABI、不改相机位置/朝向
公式，也不改 TS 默认路径：

- `0xA6CC20` 原生输出仍以 `nativeFov` 保留（普通 75°、宽视野 110°）。
- Three 的 `PerspectiveCamera.fov` 是**纵向 FOV**。当前宿主把 75 直接当纵向
  FOV，在 4:3 与手机横屏上都会让车体偏小。
- 本次按 **4:3 参考画面**把原生值解释为横向 FOV，转换为纵向
  `2·atan(tan(hfov/2)/(4/3))`：75° → **59.8404°**，110° → **93.9329°**。
  宽屏保持该纵向 FOV（hor+），只增加左右可见范围。
- 默认关闭时 TS 路径与改动前 golden **逐位不变**；打开
  `?gf3044Wasm=1&gf3044WasmCamera=1` 时只替换呈现 FOV，WASM 的
  position/orientation、运动跟随、漂移/暂停/回放调用链均保持原样。

**证据等级**：`inferred`（试玩校准）。目前没有从 dump 的投影调用直接证明
75 是横向 FOV，也没有 P3-A 的 GF3044 vftable/逐帧数据。采用 4:3 横向解释
的依据是 GF3044 4:3 实拍构图与同帧 A/B 的量化匹配；不得把本调整称为
“原版精确投影”。

## 2. 轴与 FOV 定义

原生世界：X 右、Y 后、Z 上；相机基按列 `[right, back, up]` 输出。WASM
输出到 Three 的映射沿用已验证实现：

```text
web position = (x, z, -y)
web right    = -map(original right)
web up       =  map(original up)
web back     =  map(original back)
forward      = -back
```

原生 `out_fov` 的单位是度，普通值 75、宽视野值 110。宿主不再把该值直接
写入 `camera.fov`，而是：

```text
presentationVfov = 2 * atan(tan(nativeFov / 2) / (4 / 3))
camera.fov       = presentationVfov
```

这样在 4:3 上等价于原生横向 75°；在 16:9、844×390、667×375 上保持同一
纵向 FOV，横向视野变宽，车体屏高与地平线高度基本不随设备比例变化。

## 3. 同帧 A/B

测试从正常练习房入口进入 `village` + `cotton6`，按 F5 发车，等待
`wasmCameraPath="wasm"`，冻结渲染循环后把车辆放在直道 `s=120 m`、
`120 km/h`（33.33 m/s）、平悬架姿态，相机收敛 180 帧。随后在**同一帧**
用原生 75° 与生产呈现 59.8404° 各渲染一次，并用“隐藏车体后的 clean plate”
像素差测出车手+车体轮廓高度。

| 视口 | 原生 FOV | 呈现 FOV | 车身屏高（原生→呈现） | 地平线行 | 镜车水平距离 |
|---|---:|---:|---:|---:|---:|
| 1024×768（4:3） | 75.000° | 59.840° | 21.09% → 28.13% | 19.94% | 6.99 m |
| 844×390（手机横屏） | 75.000° | 59.840° | 21.03% → 28.21% | 19.94% | 6.99 m |
| 667×375（小屏横屏） | 75.000° | 59.840° | 21.07% → 28.00% | 19.94% | 6.99 m |

镜车距离只由原生位置公式决定，A/B 前后不变；本次没有 dolly/拉近/改高度。
车体屏高增加约 **1.34×**，地平线保持在画面上部且不贴顶。

补充的 844×390 静态速度扫描（同一车、同一位置、同一姿态）：

| 速度 | 原生车身/地平线 | 呈现车身/地平线 |
|---:|---:|---:|
| 72 km/h | 23.3% / 116 px | 31.0% / 90 px |
| 120 km/h | 21.3% / 107 px | 28.2% / 78 px |
| 147 km/h | 20.0% / 102 px | 26.4% / 71 px |

同帧截图（本机 evidence，不入 git）：

```text
/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/1024x768/theoretical-native.png
/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/1024x768/production-presentation.png
/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/844x390/theoretical-native.png
/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/844x390/production-presentation.png
/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/667x375/theoretical-native.png
/Volumes/SNDK/private-tmp/gf3044-camera-framing-shots/667x375/production-presentation.png
```

每个目录的 `metrics.json` 记录相机 `position/quaternion`、原生/呈现 FOV、
车体包围框、地平线和距离。

## 4. 与 GF3044 实拍的关系

现有 GF3044 4:3 参考：

- 视频：`work/playtests/BV1aXfJBREz6/BV1aXfJBREz6.mp4`（1280×720，左右
  各 160 px 黑边，有效 960×720）。
- 原版帧：`work/gf3044-ui/original/47-sr-drift.png`。
- QA 并排目视：`/private/tmp/gf3044-camera-qa-firstlook.jpg`，左侧原版
  车手+车体约占画面高 30%，右侧当前 Web 约 16%。

该并排图的车型、速度、分辨率和弯道阶段并不完全一致，只能作为差异方向。
本次在同一 Web 帧测得的呈现值 28.0–28.2% 已落在“约 30%”附近；原版
47-sr-drift 的 30% 不是逐像素 oracle，不能据此宣称投影已原生对齐。

## 5. 验证

已运行：

```bash
npx playwright test tests/gf3044-camera-framing.spec.ts --workers=1 --reporter=line
npx playwright test tests/gf3044-wasm-camera.spec.ts --workers=1 --reporter=line
npx playwright test tests/gf3044-frame-clock-camera-landscape.spec.ts \
  tests/camera-and-ride.spec.ts tests/race-hud.spec.ts \
  tests/gf3044-options-panel-layout.spec.ts --workers=1 --reporter=line
npx tsc --noEmit
npm run build
```

结果：

- 新增构图套件 6/6：映射函数、同姿态 A/B、三种视口真实 F5、缺包回退。
- 原相机套件 7/7：ABI/无 import、默认 off golden 逐位、Unicorn 四组
  750 帧原生对照、缺包回退、boost/no-NaN、844×390 构图、浏览器双路径。
- 回归 24/24：帧时钟+相机/横屏挂起 6、`camera-and-ride` 9、`race-hud` 6、
  设置面板 3。
- `tsc` 通过；生产构建通过（仅有既有 chunk >500 kB 警告）。
- 所有 Playwright Vite 均走 `tests/support/isolated-vite.ts` 的随机
  loopback 端口并断言 `httpServer.address()`；未占用 5173/4178，未改运行服务。

缺包回退在真实 F5 入口验证：拦截 `gf3044-camera.wasm` 请求后，
`wasmCameraPath="ts-fallback"`、`wasmCameraActive=false`，相机 FOV 回到
TS 的 60–62.6° 区间，位置有限且比赛继续。

设置修复回归：`tests/gf3044-options-panel-layout.spec.ts` 在 1024×768、
844×390、667×375 三档 3/3 通过，练习房四行设置仍对齐。

## 6. 未验证项与剩余风险

1. **投影轴向仍是 inferred**。没有从 dump 中定位并证明 D3D 投影矩阵使用
   横向 FOV；需要 P3-A 的运行时投影/相机 trace 或渲染调用证据。
2. **`target+0x218.z` 仍固定为 1.0**。本次没有改原生位置公式，镜车距离
   保持 5.5–7.3 m。若 P3-A 同帧字段证明实际 scale 不等于 1，构图还会变化。
3. **宽视野 110° 的 B/C 谓词未定**。本次只映射 `A=boosting`，B/C 仍为
   false；把 110 按横向解释后呈现纵向为 93.93°，尚未实机对照。
4. **漂移横滚/俯仰未新增**。本次只改 FOV；原版漂移横滚/俯仰仍由已有
   `fix/gf3044-camera-dynamics` 的 TS 动态或后续实机 trace 负责，不能把
   本次校准当作 CAM-D05 的实机逐帧验收。
5. **真实入口只验证了直道定速构图**。弯道/漂移在单元/同姿态探针中验证，
   完整圈、撞墙、完赛镜头未在本分支重新验收；相机所有权研究保留在原
   `feat/gf3044-camera-ownership` 断点，不混入本次提交。
6. 没有操作 Windows/P3563；实机数据仍以 P3-A 为准。

## 7. 变更文件

- `src/game/chase-camera.ts`：新增 `gf3044PresentationFov()` 与
  `nativeFov` 诊断字段；WASM 分支的呈现 FOV 走 4:3 横向换算。
- `tests/gf3044-wasm-camera.spec.ts`：区分原生 FOV 与呈现 FOV。
- `tests/gf3044-camera-framing.spec.ts`：新增同帧 A/B、三视口真实 F5、
  缺包回退。
- `docs/gf3044-camera-framing.md`：本文。

未改 `wasm-src/gf3044_camera.c`、ABI、默认开关、原生 position/orientation
数学或已部署 dist。
