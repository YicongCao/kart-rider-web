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

赛车在路线走廊内连续约 2.4 秒没有前进、速度低于 1.4 m/s 且仍接地时，驾驶器松开油门，按正常键盘 ArrowDown 倒车 0.9 秒，并按横向偏差左右打轮。每次失速最多 3 次，每次结束至少冷却 1.6 秒；有实际前进后计数清零。倒车只使用玩家等价输入，不改物理、不注入轨迹。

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
