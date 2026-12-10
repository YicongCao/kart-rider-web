# 自动驾驶完赛与沿途异常巡检

巡检从浏览器的练习房选图，按 F5 发车。驾驶器读取车辆和路线的位置，用车道宽度、弯度、坡度和当前速度调整预瞄与油门，只通过比赛的键盘输入驾驶。每条赛道在完赛或提前失败时保存现场；长距离无进展时先尝试有界倒车脱困，再从正常起点以较低巡航速度重试。

## 运行

从要验收的检出启动独立的本机服务，并使用该工作树自己的缓存目录。不要占用共享的 5173/5188 端口。

~~~sh
npx vite --host 127.0.0.1 --port 54383 --strictPort
~~~

另开终端，以该检出的 SHA 标记结果。省略 --ids 就扫比赛菜单里的所有赛道。

~~~sh
node scripts/audit-course-finish.mjs \
  --url=http://127.0.0.1:54383 --jobs=3 \
  --revision="$(git rev-parse HEAD)" --out=/tmp/course-finish-main \
  --hints=/Volumes/SNDK/private-tmp/kart-bell-qa-film/route-layer-review.json \
  --reset-loop=5 --reset-window=45
~~~

可用 --ids=village,village_I01,village_I08,ice 抽查；已有进度目录可按原参数加 --resume。每条赛道结束即写入自己的 JSON 和截图，全部执行完才生成 summary.json。中断期间可看已落盘的单图 JSON。可通过 CHROME_CHANNEL 指定安装好的 Chromium 浏览器渠道，默认为 chrome。

--hints 只接受 route-layer-review.json 的候选段，用作选点提示，不是缺陷判定。签名会记录 driverVersion、driverSha256、hintsSha256、hintsRevision 和复位阈值；换驱动、候选文件或阈值后不能直接 --resume。

### 坡口与行车线

3.2 按有效水平切线的转角和水平前视距离计算弯道限速。路线中的近垂直点不参与弯角比较。遇到向下断面，先查前方是否有连续抬升的碰撞地面，再沿坡口切线调整方向、横偏和侧滑。普通急弯继续按水平转角减速。

直道前方的中心线如果缺少同层支撑或碰到墙体，司机会在路宽内探测候选车道。只有候选车道在受阻区间及前后采样上可通行，司机才转向该车道，并在驶过阻塞段后回到中心。探测用于选线，车辆仍使用比赛的碰撞和轮支撑。

`--jump-cruise=17` 可在识别出的坡口前设置目标速度上限，单位为 m/s，并写入运行签名。用同一服务、同一查询、同一司机分别运行默认值和指定上限，比较实际入坡速度。`trace` 记录弯角、横偏、速度目标、油门和刹车。`jumps` 记录坡口附近接地状态变化、位移及落点。一次离地也可能来自碰撞或坡面颠簸，应结合碰撞计数和截图确认是否越过坡口。

#### 固定构建实跑

固定产品 `65b6ee51711b84d87e65e72a444d62f6becc7f69`，地址为 `http://127.0.0.1:54382/?gf3044Wasm=1&gf3044WasmCamera=1`。棉花糖、皮蛋、`cn-s7`，从练习房选图后按 F5。

- 沙漠地狱沙丘 `desert_I01` 从旧司机在 s≈678 碰墙卡停、0/3 圈，变为 3/3 圈、零复位、6 次碰撞，正常出成绩并回房。首趟定向取证在 s≈639 开始向右选线，在 s≈655 横偏约 6 米，越过原卡点。
- 龙之遗迹 `china_C01` 在实际发夹仍降速，随后驶过旧司机掉层的 s≈648–661；实车保持在 y≈35.47 的高层。下一处 s≈1675 开始出现接地中断，车在中心线附近掉落并反复回到 s≈1623，仍为 0/2 圈、5 次复位。横向探测发现边缘另有较高表面，尚未验证与来路连续可达。
- 城镇运河 `village_I04` 的负对照仍正常通过，3/3 圈、零碰撞、零复位，出成绩并回房。
- 钟楼在单独冻结的 `lip065` 几何上做速度对照，碰撞源 SHA-256 为 `88251f4a14e0a80bfa4acbc3f8d24d2055217adc46beeb18120bb6e0df4b36ff`。坡顶导出三维弯角为 1.780 rad，有效水平弯角约 0.003 rad。默认档在 s≈1493 碰撞并弹回坡面。`--jump-cruise=17` 的一次跑法在 15.95 m/s、vy 3.25 m/s 时离地，前移至 s≈1533 的低层路面，平面飞行 23.53 米。约 s1538 碰墙后卡停，0/3 圈。两档自然入坡的横偏不同，速度和行车线都可能影响结果。

本轮逐图日志和截图位于 `/Volumes/SNDK/private-tmp/course-driver-v320-product`，钟楼两档位于同级 `course-driver-v320-lip065-fast` 和 `course-driver-v320-lip065-slow`。逐帧数值以 JSON 的比赛时间和帧号为准，截图由浏览器异步采集。

#### 落地收线

3.3 用地面水平速度、实际运动方向和路线切线收线。落地后短时按水平速度减速，并用横偏、弯向和车身转速修正方向。普通路段预计向外滑出时也进入收线，等横偏和横向速度都回落后恢复巡航。入坡时可提前选一条有连续支撑的行车线。若同场已沿该坡口起跳并前向落地，下一圈可复用该行车线和实测离坡速度，仍遵守水平急弯限速。日志同时保留车身前向速度、水平速度、坡口行车线偏移和收线状态。

钟楼使用独立固定构建 `0fa93a536bd649abd2b7f4ad3e9fe369bc91f206`，查询为 `?gf3044WasmKernel=1&gf3044WasmCamera=1`。此处使用 WASM 横向核、TS 传动和 WASM 相机。原 `takeoff-44` 键流落地偏左约 16 米，持续给方向后仍沿侧墙行驶，在 s≈1663.73 卡住。复跑原司机重现同一停点。3.3 自普通练习房 F5 跑完 3/3 圈，249.856 秒、7 次碰撞、零复位，正常出成绩并回房。第三圈在 s≈1073 以 −0.07 米横偏驶上木板，并在 s≈1664 以 +2.70 米横偏越过旧停点。完整轨迹、异主题对照与复现命令在 `/Volumes/SNDK/private-tmp/course-driver-final-geometry-evidence`。

## 判读

| 工具结果 | 证据 |
| --- | --- |
| pass | 游戏实际进入完赛状态，圈数达到该图规则，显示成绩并返回练习房，期间无复位、无确认的路段异常 |
| finished-with-reset | 游戏完成了该场，但触发过真实复位。复位坐标、来源和圈门进展保留在 JSON |
| finished-with-anomaly | 游戏完成了该场，但沿途保留了连续路段异常。异常详情和截图必须人工复查 |
| reset-loop | 同一圈、同一落点出现至少 5 次真实复位（默认 45 秒内），且圈门没有进展。提前保存证据并切下一图 |
| needs-review | 长时间无进展、超时、入口失败或未看到成绩和回房。用截图、trace 和路段证据复现 |

### 复位循环

只把真实游戏复位计入循环：优先记录 resetVehicle 的 manual/auto 调用，HUD 重置闪烁作为兜底；同一游戏时间的事件按时间消重。瞬移只作为诊断，不作为复位证据。聚簇要求同圈、落点 x/z 7 米及路线 s 18 米以内；达到 5 次后如果 lapsCompleted 没变，立即以 reset-loop 结束。这样路线自交不会被当成复位，卡在同一洞里的图也不会跑满 15 分钟。

### 失速倒车

赛车在路线走廊内连续约 2.4 秒没有前进、速度低于 1.4 m/s 且仍接地时，驾驶器松开油门，按 ArrowDown 倒车，方向根据车头恢复到行车线所需的转角选择。每次倒车最多约 1.45 秒，退够 4 米即可提早结束。每次失速最多试 3 次，每次结束至少冷却 1.6 秒。有实际前进后计数清零。

### 沿途路段异常

每帧比较实际 x/z、车身高度 y、轮支撑 surfaceHeight、碰撞地面 groundHeight、从上方探测的候选板面 deckY 和路线高度 routeY。判定要求：

- 接地、轮接触正常，车身在路线走廊内，车头与路线同向；
- 异常连续至少 3.5 米、0.55 秒，才确认并落证据；
- 有候选段时，把 deckDelta 或 routeDelta 与候选 maxGap 比较；差值在 0.35 米内标记 matchesHint；
- 桥、隧道、天桥、屋顶、house_inner 和护栏类候选只进入 layerCandidates，不进入 anomalies，避免把合法的桥下/屋顶/护栏旁路径判成缺陷；
- 没有候选段时阈值更高；候选存在只用于降低选点阈值和补充对照，不能单独判错。

支持两类已确认异常：

- overhead-deck-gap：车轮和碰撞面在较低面，头顶还有一块连续板面（例如车 y=17.124、支撑 17.124、deckY=18.226、候选 maxGap=1.102）；
- route-layer-gap：车轮支撑有效，但车身明显低于路线/板面，且上方探测面与路线高度一致。

轮支撑缺失或远高于车身则记为 support-gap。

## 证据目录

每次尝试的截图在 `<track>-<cruise>-evidence/`，文件名为 `NN-<kind>-<phase>-<frame>.jpg|json`。异常 JSON 包含：

- startFrame/startTime/startS、endFrame/endTime/endS、span、duration；
- preHistory（开始前约 24 个采样）、samples（整个连续区间，最多 240 个）、postHistory（结束后约 20 个采样）；
- 每个采样的 x/z/y、supportY、groundY、deckY、routeY、lateral、onRoad、headingDot、wheelTravel；
- 候选 hint 的 start/end/pair/maxGap、hintMaxGap、matchesHint。

证据截图在 confirmed、mid1（约 0.75 秒）、mid2（约 4 秒）和 end 阶段请求，帧号同时写进文件名和 JSON；截图请求不会暂停比赛。驱动 trace 保留最近约 100 秒（500 个 200ms 采样），因此异常发生在比赛前段时也不会只剩下最后 18 秒。

自动驾驶通过证明了该车型和线路在所测版本可以完赛。卡住的样本先按同一入口人工或同输入复跑，才能区分控制器转向失误、赛道失去支撑和圈门错误。短暂腾空也会出现在正常坡顶。38 张仅有展示资产的地图由赛道资产审计覆盖，没有比赛入口可供此工具驾驶。

加速带、弹射装置和高速轨道还需要触发点专项。路过某处并完赛只说明路线可通行，专项需核对触发坐标、速度变化、离地和落地。已知工作项见 [WASM-CORE-PORT.md](../../WASM-CORE-PORT.md)。

## 本轮验收

2026-12-11 在 `test/course-autopilot-efficiency` 上冻结 driver `3.1.0`，脚本 SHA-256 为 `5f442e04a3bd218d8aa54b86e170e02991a6a9244c105873091b77a18ce54351`；候选文件 revision `65b6ee51`，SHA-256 `aa5cf98c26a81cb60e07e9518581fd38e221ad6aa2af0400181756f6e87e554a`。APP revision 为 `f6b5610b3f127d5c5fa4dcc1391fa3e6c0b6fcb7`。

driver `3.1.1` 修正跨圈进度：按相邻采样的最短环绕差累计本圈里程，投影跳变（≥35 m）不计入，圈门重置后从零重新计。此前起点 `s=3707.23` 回绕到 `s=0.42` 会被当成路线终点，导致正常直道被误报为 `no-progress`。`lapDistance` 同时写入每个采样和复位事件。

- `beach_I01`：reset-loop，5 次真实 auto-reset / 45 秒以内，全部回到 `(1436.21, 356.906, -1092.82)`、`s=559.46`，圈门 0/3 无进展。
- `village_I01`：保留 1 个 `overhead-deck-gap`，`s=1071.11–1109.45`，车/轮支撑 `y=17.124`，头顶板面 `deckY=18.226`，候选 `F_road00 / windmill_inner_set` 的 `maxGap=1.102` 精确匹配；帧 `2045/2079/2091/2123`。该场在 `s≈1493` 的护栏处三次倒车后仍无进展，因此整体为 needs-review，但异常证据没有丢失。
- `village`：pass，2/2 圈，0 复位、0 碰撞，显示成绩并回房。
- `brodi_R02`：finished-with-reset，3/3 圈完赛；3 次自动复位按圈保留在 `resetClusters`。
- `village_I02`：reset-loop，第二张图再次验证同落点 5 次复位；`house_inner` 候选未误报为异常。

证据根目录：`/Volumes/SNDK/private-tmp/course-autopilot-efficiency-accept3-000502`。`finished-with-anomaly` 状态尚未在真实完赛样本中观察到；现有 `village_I01` 异常样本在后续护栏处停滞，需 QA 用能完赛的异常图或人工复跑确认该状态分支。
