# GF3044 移植工作流与经验

遇到相同的移植问题，先用下面的速查找到复现条件和原始证据。新证据推翻旧判断时，更新对应条目，并注明在哪个版本、哪个场景验证过。各模块的合入状态与默认开关查[内核移植进度](../WASM-CORE-PORT.md)。

配套阅读：

- [GF3044 资源包与二进制架构](kartrider-gf3044-resource-format.md)
- [素材溯源](asset-provenance.md)
- [漂移与物理证据边界](handling.md)
- [赛道导出清单](track-export/manifest.json)

## 现场排障速查

### 打不开原版，或抓到一张白图

需要马上录一段驾驶时，用 P3563 自带的启动脚本进计时赛。判断白屏前，对齐窗口、截图时间和本次登录日志，从菜单实际发车，留倒数和加速后两帧。需要 GF3044 精确数值时，用该版的程序和样本做对照。五版实测、RDP 白屏和 Mac 端 UAC 操作都收在[Windows 实机手册](windows-native-clients.md)。

### WASM 和原生函数数值对上了，车的手感仍有差距

1. **先对函数。** 固定客户端构建、单位、内存布局和输入，让同版原函数与 WASM 处理同一批状态。遇到差异，从第一个不同的字段查分支、浮点舍入和时间源。在完整检出中可直接重放仓库已录的横向力样本，只需 Node。输出写入临时目录。

   ```sh
   oracle_dir="$(git rev-parse --show-toplevel)/experiments/gf3044-core/native-oracle"
   replay_dir="$(mktemp -d)"
   (cd "$replay_dir" && node "$oracle_dir/compare.mjs" "$oracle_dir/states.json" "$oracle_dir/native.json")
   ```

   在 `0ebfe63c` 的 `[ALL]` 段应读到 166 组状态、3,320 次比较、0 个差异，临时目录的 `compare-rows.json` 应有 166 条记录。脚本会跳过缺失或出错的原生样本，所以同时看样本数和差异数。[离线比较脚本](../experiments/gf3044-core/native-oracle/compare.mjs)

2. **查游戏实际调用了哪段代码。** 在支持三核的构建上分别用无参数、`?gf3044Wasm=1` 和 `?gf3044Wasm=0` 从练习房 F5 发车、加速、按 Shift 入漂。查看 `window.kartGame.gf3044WasmStats()` 的 `lateral.executedByMode`、`drivetrain.executed`、`gauge.executed`、各核的 `unavailable` 及 `surfaceSamples.missingMode`。曾经两个模块共用重试计时，车辆正常加速，纵向核却迟迟没有执行。改成发车前并行加载、分模块重试后，一次生产冷启动的首个 16 ms 横纵向各执行了 8 次。单独让一个模块首次加载失败，还应看见它独立重试、恢复计数。[正常发车与单核失败用例](https://github.com/YicongCao/kart-rider-web/blob/a2e96059e5653720321815801954485d20604161/tests/gf3044-wasm-default.spec.ts)

3. **再对驾驶轨迹。** 尽量固定车、频道、赛道、起步状态和按键时序，逐帧比较。漂移看侧滑角、纵横速度和首碰时刻。集气分别记满槽和道具入账的帧。相机同帧采车身姿态、镜头位置、朝向和视场角。城镇高速角 11，P3563 光明骑士迅和 Web 棉花糖 SR 在相近输入下都撞了外墙，首碰里程仅差约 1.6 m。这条记录足以重新检查“此输入应当无碰撞”的预期，GF3044 的精确手感仍需同版同车对照。[角 11 实车记录](https://github.com/YicongCao/kart-rider-web/blob/2fd68f842feb76c42e9c775e5e1299caf3838913/experiments/gf3044-p3-telemetry/provenance.md) · [力核 A/B](gf3044-drift-wasm-ab.md) · [集气函数边界](https://github.com/YicongCao/kart-rider-web/blob/50183616759336c5c4107a3abeb165d4ab47d811/docs/gf3044-drift-wasm-gauge.md) · [相机函数对照](https://github.com/YicongCao/kart-rider-web/blob/325533829ca1a8d6f2adda928ae616bfa1aa4bdf/docs/gf3044-drift-wasm-camera.md)

### 桥面看得见，车却穿过去

从正常发车录像找到**首次失去支撑**的一帧，记世界坐标、路线里程、车高、地面查询高度和垂直速度。回查原包的 `<road/>`、节点和三角面索引。同一起点测两次，一次保留候选桥面，一次只移除它，确认地面查询随之改变。分别测桥前、桥顶、下桥、桥边和桥下，最后连续驾驶通过终点门。多层路面还要看世界坐标是否跳变，路线投影在自交处会换到另一段。

城镇手指 `village_I02` 的 #55 漏了 8 个桥面三角形（24 个索引）。补回后，测试部从练习房开棉花糖 SR 沿常规车道跑过首圈门，用时 1 分 41.37 秒，0 碰撞、0 复位。极右侧 +7.5 m 两次结果仍有差异。城镇钟楼 `village_I01` 则在 P3563 三次落到下层后回到同一坐标，应查分层接触与固定检查点。[手指桥面移除对照及首圈](https://github.com/YicongCao/kart-rider-web/blob/7baf0ce482abc6a4a36e4faa2bb623e07e2dd0a7/docs/playtests/town-bridge/README.md) · [钟楼原始记录](https://github.com/YicongCao/kart-rider-web/blob/2fd68f842feb76c42e9c775e5e1299caf3838913/experiments/gf3044-p3-telemetry/capture/bell_lap2.summary.json)

### 资源导出成功，画面还是不像原作

先锁定地区、年代、车型和参考帧，裁出游戏视口再找素材。韩服 L3 录像是 1280×720，游戏画面为 `x=160, y=0, w=960, h=720`。曾在左侧黑边上做差分，把有头像误判为无头像。11.5 秒能核对金色倒数、名次和头像、英文计时、银蓝指针表与底部气槽。67 秒看粉色 `FINAL LAP`，117.57 秒看蓝白 `FINISH`。从普通练习房选择早期风格，按这些场景截 Web 画面。国服资产导出成功和韩服参考画面复现分别登记。[参考帧与五版资源调查](research/gf3044-hud-era-survey.md)

从启用的配置追到归档条目、贴图或动画，再查实际画出的材质或字形。保留源路径、尺寸、字节数与哈希，用导出器的 `--check` 复核。城镇高速龙门和围栏的广告来自 `ppl.bml` 启用的活动，模型上有广告板也可能没有绑定贴图。练习房「早期」曾因 WOFF2 缺一个「早」混入系统字体。查 cmap 后，用 Chromium 的 `CSS.getPlatformFontsForNode` 核对屏幕上这两个字究竟由哪个字面绘制。[广告贴图来源](https://github.com/YicongCao/kart-rider-web/blob/5dcf50043bd9cd4f46c1c75f366246c0b75dd053/docs/track-ad-textures-investigation.md) · [字体覆盖](ui/gf3044-small-ui-font.md)

### 独立测试通过，试玩服 5173 却无法发车

1. 在 Mac 上用 `lsof -nP -iTCP:5173 -sTCP:LISTEN` 查监听，再用 `lsof -a -p <PID> -d cwd` 核对工作树。macOS 可以同时出现 `*:5173` 和 `127.0.0.1:5173`。从 localhost 和局域网地址分别 F5，核对实际 TCP 对端、赛车与车手是否可见、能否加速和失败的资源 URL。
2. 报「模型没有可渲染网格」时，比较浏览器收到的 `three.js` 和 `GLTFLoader` 引用的依赖 chunk。两者来自不同的 Three.js 实例时，包含网格的模型也会在 `instanceof Mesh` 处失败。主试玩服的 `cacheDir` 放在自己的工作树。测试先申请非零回环端口，以 `strictPort` 启动，断言 `httpServer.address().port`，缓存按工作树和套件隔离。这里的 Vite 7.2.2 曾把 `port: 0` 落到 5173。 [缓存配置](../vite.config.ts) · [隔离测试服务](https://github.com/YicongCao/kart-rider-web/blob/a4e5570c70b0e393d08bff0286cb93f28607768a/tests/support/isolated-vite.ts)
3. 恢复正在用的服务时，先确认新配置解析到独立缓存，再由运维在原进程重载并从两个地址复验。旧配置哈希不合时，Vite 重载可能清理共享缓存。验证隔离可用两个共享 `node_modules` 的检出并行发车，单独重优化 A 后让 B 再发车，查 B 的缓存时间戳。

另有两种只在并行时出现的失败。构建清理 `dist` 报 `ENOENT/ENOTEMPTY` 时，核对是否有两个 build 正在写同一工作树。Playwright 报 `Execution context was destroyed` 时，把服务端的 `page reload` 和浏览器导航时间对齐。其他用例重建被页面引用的 WASM 就曾触发整页刷新。复用隔离 helper 的 `hmr: false`、`watch: null` 后，以原并发度重跑失败组合，保留首次加载失败、第二次请求成功的断言。[并行重试修复](https://github.com/YicongCao/kart-rider-web/commit/d97a6af1c9fdc57febfa0d967844117b851a3719)

### 复用验收证据

交接时留下**客户端与提交 SHA、赛道／车／速度档、正常入口或注入、输入与场景时间、实测结果、证据位置、尚待复验的条件**。调试传送能验桥面局部，连续驾驶通过圈门能验一圈，冲线回房再刷新能验到全场和存档。复验本地影子用相同的协议、主机名、端口和浏览器存储。手机用 844×390 和 667×375 横屏触控。途中转竖屏检查提示、计时与驾驶输入冻结，回横屏检查同局继续、原有手动暂停保留。

测试部按精确 SHA 验收，写清哪些用例本次重跑，哪些沿用相同代码或资产哈希的结果。分别记录分支验证、是否已合主线、普通玩家发车时实际启用的开关。Paseo 会话中断时，先用原 agentId 查状态，核对工作树、远端提交和最后一份证据，再从第一个未完成步骤续派。录屏和日志可留在外层工作区的 `work/playtests/` 或 `测试证据/`，能随仓库重放的最小样本和结论则给出固定提交链接。例如 5173 双地址实测的本机回执在 `work/playtests/hud-audit/ops-5173-20261210-183437.eXKGSV/receipt.md`。[验收与派工约定](../AGENTS.md) · [移植进度](../WASM-CORE-PORT.md)

## 1. 推荐工作流

### 1.1 先定位入口和版本

开工前先确认：

```sh
git status --porcelain=v1 -b
git branch -vv
git worktree list
git log -1 --format='%H %s'
```

然后读：

1. 根 `AGENTS.md`；
2. 本目录的资源和架构报告；
3. `docs/asset-provenance.md`；
4. 与任务相关的 `docs/handling.md`、`docs/track-export/manifest.json`；
5. 现有导出器/测试，而不是从零写解析器。

不要在主工作树和共享预览服务器上直接做高风险实验。为新任务创建独立
worktree/branch，从当前接受的远端基线开始；共享 playtest 服务保持在已验收版本。

### 1.2 先拿证据，再改代码

本项目的经验是：**视觉上“看起来对”不算证据**。优先取得以下一种或多种证据：

- 原版二进制/对象的字节、类 stamp、字段和偏移；
- 原版资产（PNG/DDS/OGG/`.1s`/`.kap`）的原始来源；
- 可重复的实机轨迹、速度、航向、碰撞计数、grounded 状态；
- 生产代码路径上的单元/回归测试；
- 干净检出后的构建、静态审计和浏览器回放。

如果一个结论只能靠截图猜测，把它标为“待确认”，不要写成已修复。

### 1.3 实现根因，不做表面补丁

已有教训：

- 漂移问题不是调几个系数，而是 P3563 的固定子步、trigger/linger、四轮支撑、
  横向轮胎和自动滑移共同作用；
- 地图缺失不是补一个假闭环，而是 RHO/BML/`.1s` 链路和路线证据的问题；
- 装饰物穿模不是把所有视觉网格设成实体，而是作者 `<road/>` 标记、活动对象
  类型和实测例外的组合；
- 相机/空中问题不是只改镜头，而要先查支撑力、碰撞扫掠和坡面高度。

### 1.4 验证顺序

在独立检出中先装依赖，再跑构建和赛道资产审计。

```sh
npm ci
npm run build
node scripts/audit-tracks.mjs
```

物理与漂移改动可以先跑相关套件。

```sh
npx playwright test tests/grip-lap.spec.ts tests/drift-corners.spec.ts \
  tests/original-physics.spec.ts tests/contact-force.spec.ts --workers=1 --reporter=line
```

抽查赛道时在自己工作树的独占回环端口启动 Vite（例如 `npx vite --host 127.0.0.1 --port 5198 --strictPort`），在另一终端运行 `node scripts/verify-tracks.mjs --ids=village,ice --jobs=1 --url=http://127.0.0.1:5198`。合并候选用 `npm run verify` 跑完整套件与构建。结束后关闭自己启动的服务并保留日志。

### 1.5 独立验收

开发自验不能替代独立测试。测试部应按精确 SHA 在干净 worktree：

1. `git rev-parse HEAD` 与待验 SHA 一致；
2. `git status --porcelain` 无任务外改动；
3. `npm ci`、`npm run build`；
4. 静态审计/资源边界；
5. 官方浏览器抽样 + 重点图；
6. 记录失败项的最短复现、预期、实际、证据和未验证项。

开发收到失败回执后先复现基线，再修新版本；不要把“未验证”算通过。

### 1.6 Git 交付

- 只暂存任务相关文件；
- 不提交缓存、日志、截图、`node_modules`、`__pycache__`、测试报告；
- 不改 `package-lock.json`，除非确有必要并说明；
- 不 force push、不擅自 merge/master；
- 推送后回报分支、提交 SHA、验证命令、结果和未覆盖范围；
- 资产变更同时更新 `docs/asset-provenance.md` 和 `manifest.json`。

## 2. 提交历史给出的阶段

| 阶段 | 代表提交 | 经验 |
| --- | --- | --- |
| 首版可玩闭环 | `217fbc6` | 先把场景、车辆、路线、HUD、音效和四张地图跑通 |
| 原版 UI/起跑 | `daa66fb` | 大厅、比赛 HUD、倒计时从 P3563 参考重建，不靠自创布局 |
| 漂移/赛道接触 | `871b105` | 用 P3563 反编译和实机数据重建，不沿用旧自行车模型 |
| 漂移物理验收 | `77833ed` | 2 ms 子步、横向轮胎、trigger/linger、四轮支撑和 94 弯验收 |
| 悬挂/空中接触 | `380b45b` | 四轮弹簧、1 m 全压缩行程、坡顶离地和扫掠防穿透 |
| 棉花糖 C1 特效 | `d0fbe60` | 喷气/气浪/尾气从原资产接入，漂移连喷单独验收 |
| 原版 HUD/N2O | `8d4b944` | 码表、集气条、道具槽和时间数字使用原图 |
| 小地图/反馈 | `3a94419` | 小地图投影、碰撞/完赛反馈和本地授权资产分离 |
| 抓地整圈 | `c69c955` | 键盘驾驶器、预瞄和整圈容差测试 |
| 每弯漂移 | `9b8beaf` | 94 个真实弯逐弯验收 + KSV 分布对照 |
| 空中/穿透修复 | `98ece41` | 连续坡顶、桥层、断崖和复位都要独立回归 |
| 相机/骑手姿态 | `07f63ac` | 起跑镜头、骑手/车轮转向、遮挡测试 |
| GF3044 批量导出 | `412b29d` | 217 图、180 闭环、37 仅资产；不伪造闭环 |
| 依赖可复现 | `5dd0847` | 补齐可选平台锁项，保证干净 `npm ci` |
| 碰撞调研 | `87f4a55` | 从 `<road/>`、surface、movable 类型追溯碰撞候选 |
| 碰撞审计 | `492ef17` | 33 图实车，发现 10 个可复现问题，清单驱动修复 |
| 碰撞修复 | `08b0254` | 审计项按源三角面接入；MASK 树牌按发布 alpha 保守裁剪；180 图覆盖、节点移除隔离和起点 grid 回归通过 |

## 3. 分领域经验

### 3.1 漂移

核心证据在 `docs/handling.md`：

- 车辆内部固定步长 **2 ms**；
- Shift 入口、trigger 0.2 s、linger 0.4 s，松 Shift 不清 trigger/linger；
- trigger 期间前轴力为零，后轴触发力主导；
- active/linger 的前后轴力乘 `DriftSlipFactor`；
- 速度 `<= 5 m/s` 清空低抓地状态；
- 自动滑移门槛是 `> 15 m/s` 且 `|vLateral| > 1.2 * |vForward|`；
- 反打辅助只在松 Shift 后 400 ms 内生效，侧滑收回时逐步交还。

验收不是“能漂”，而是：

- 94 个真实弯逐弯通过；
- 弯内覆盖率、漂移 episode 时长、出弯航向、侧滑角、保速、无碰撞/无离路；
- KSV 原版分布的保速/横摆率/侧滑角中位数落在 IQR 内；
- 键盘输入只允许 `-1/0/1`，仍然通过整圈和逐弯测试。

不要用曲线拟合或视觉调参替代这些证据。

### 3.2 物理、悬挂和空中

- 世界重力 `58.8 m/s²`，质量 100，四轮支撑约 5880 N 对消；
- 支撑弹簧压缩/回弹阻尼来自 P3563，不能只写一个贴地约束；
- 支撑射线要覆盖全伸展到 bump stop 的 1 m 行程；
- 空中每个子步都做真实碰撞三角面扫掠，上升中也能落在上坡；
- 桥下经过要排除上层桥底，连续坡顶要判定离地，断崖要按路线/重力计算；
- 掉出赛道时复位到上一次有效路面之前，而不是瞬移到最近三维点；
- 森林水下河床等特殊网格不能当可驾驶面。

回归重点：`grip-lap`、`contact-force`、`landing-sweep`、`course-recovery`、
`original-physics`、`drift-corners`。

### 3.3 建模和场景

- `.1s` 是对象图，必须按 class stamp 严格解析到 EOF；
- TriStrip 要转三角形、按奇偶翻转绕序、剔除退化面；
- 负行列式变换要翻转绕序，退化变换用伪逆保留位置；
- 材质/纹理/背面/Alpha/颜色状态决定合批，不能把不同材质硬合；
- 纹理按内容 SHA-256 共享，缺失纹理记录在 `render.json`，不要生成假 URI；
- `Road*` 节点的索引区间写入 `mesh.extras.roadRanges`，旧四图外部表不改；
- 重新导出后必须逐字节核对 glTF/bin 和 `track_meta.json`。

关键教训：**视觉网格存在不等于碰撞存在**。节点名、材质名和 AABB 只能做候选
筛选，不能直接当物理体。

### 3.4 地图和路线

- 首批 GF3044 导出从 307 个赛道包中得到 217 张图，其中 180 张闭环、37 张仅资产。当前覆盖范围从 [manifest](track-export/manifest.json) 及 `node scripts/audit-tracks.mjs` 读取。
- `village_R07` 的逻辑 ID 与实际场景包 `village_A07` 不同，必须按
  `track@zz.bml` 的 `folder` 解析；
- `track.course.road` 是作者路线，`ToRoad` 是路段帧，KAP 是录像；
- KAP 可能多圈、包含备选线和终点后出口，不能直接当闭环中心线；
- 独立终点、夺旗、Boss、缺失 `RoadObj04`、接缝无据的地图不进入计时赛；
- `tracks.json`、`meta.json`、`route.json` 和 `manifest.json` 必须一致；
- 仅有资产的图保留在资源清单中，比赛菜单只列有可验证路线的图。

### 3.5 音效

- 优先使用原版 OGG：引擎、漂移、碰撞、完赛、倒计时、菜单和主题 BGM；
- `docs/asset-provenance.md` 记录每个音效/贴图的原始包和转换方式；
- 棉花糖 C1 的喷气、气浪、尾气贴图和模糊遮罩来自 P3563；
- 缺素材时才用 Web 缺省音效，不把合成音效冒充原版；
- 音量/循环/触发时机要通过实际比赛流程验证，不只看文件存在。

### 3.6 UI

- 大厅、比赛 HUD、码表、N2O、道具槽、倒计时和时间数字优先用原版资产；
- 菜单和比赛 HUD 分 CSS/组件，避免首版单文件样式继续膨胀；
- 184 张图块的缩略图使用 `loading="lazy"`/`decoding="async"`，按需加载；
- 中文名、编号大小写不敏感搜索，主题导航可滚动；
- 不加口号、副标题或装饰性说明；动作、错误和无障碍标签保留；
- 浏览器验证要覆盖正常菜单入口，不只 `startTrack` 调试入口。

### 3.7 赛车和车手

- 棉花糖 C1 的 `kart.gltf/bin` 来自原 `model.1s`，纹理独立；
- 排气口、车体坐标系和喷气挂点要按原模型/实机对齐；
- 车手 `dao` 的模型/纹理单独导出，骑手姿态和遮挡需要回归；
- 前进用正向骑姿；只有倒车才保持回头，不能把倒车姿态用在前向；
- 起跑前骑手/车轮可转向，网格 intro 镜头和遮挡测试单独覆盖；
- 车辆/车手资产变更要重新检查 bounding box、座位、相机和碰撞尺寸。

### 3.8 相机和反馈

- 追尾相机要处理坡面、悬挂和漂移构图；
- 深层漂移不能出现 yaw 抖动/镜头甩动；
- 网格起跑镜头、倒计时和比赛开始状态要分开；
- 坡顶/飞坡/落地反馈不能靠强行拉镜头掩盖物理问题；
- 相机和物理问题要分别定位，避免用一个参数同时“修”两种症状。

### 3.9 碰撞和穿模

- 原版没有统一 `ToCollision`/`.col`/`.kcl` 包；候选来自纹理
  `TexProperty.property` 的 `<road/>`/`surface` 和 movable `object type`；
- `<road/>` 会出现在普通 Box、Plane、透明边界、地毯和集装箱上，不能只按
  `Road*` 节点名筛选；空 `<road/>` 也要保留为“已声明但无参数”；
- `surface="리셋"` 是复位面，优先级高于旧 Road/材质回退，不能当地面；
- 无标记的树、箱、积木、桥塔、围栏必须在实车审计后用来源可追溯的
  node + texture + 原始三角面例外接入；AABB 只用于筛选，不能生成实体；
- 透明/`MASK` 树排和广告牌不能只按节点例外把整片陡面实体化；空白区域的
  不可见碰撞同样会挡车。必须按原始纹理 alpha 裁剪（或保守跳过并写明），
  测试同时要有“透明空白不挡”的负例和“可见实体挡车”的正例；
- 每个墙面正例都要做目标节点移除隔离：移除目标后仍命中，说明测试被邻近
  旧碰撞满足，不能证明修复了目标物体；
- 运行时旧四图继续用 `road-mesh-ranges.json`；新图用
  `collision-mesh-ranges.json` 的 `first/count/kind`，缺范围或越界必须
  fail-fast；
- 索引完整性测试从 manifest 列出的 exported 图出发，包含预期为零的地图。只遍历已生成索引会漏掉整图漏导。
- 复验要记录 `collisionCount`、是否进入物体 bbox、`grounded`、y 变化和是否
  异常重生；从正常菜单出生静置也是独立用例；
- COL-005 说明“原审计轨迹穿过树”可能是车身从树干旁通过，不能用扩大树冠
  AABB 或隐形盒制造命中；应同时验证原轨迹不误挡、树干真实三角面会挡；
- 180 图扫描不等于全装饰碰撞完成：当前只有 14 图新增 ground/wall 补充，
  其余靠原 `roadRanges`/reset 排除；14 个待确认候选和 12 个未验证主题仍需
  下一轮审计，不能把“能起跑”当成所有装饰物已实心。

## 4. 常见坑

1. **把视觉网格当碰撞**：原版很多装饰物只有渲染网格，没有 `<road/>` 或对象类型。
2. **把所有 `<road/>` 当墙**：它也可能表示地面、透明边界、复位面或特殊表面。
3. **把 AABB 当刚体**：整组 AABB 会挡住赛道或空气，必须按来源索引和实测点。
4. **忽略 reset surface**：`surface="리셋"` 不能当普通地面。
5. **活动物体双重变换**：有些实例和子根都保存位置，静态烘焙不能直接乘两层。
6. **把 KAP 当闭环**：它是录像，可能多圈、备选线或终点后仍有采样。
7. **伪造闭环**：没有足够路面/接缝证据的图只能 `assets_only`。
8. **忽略 R07/A07 别名**：ID、目录和场景源不一定相同。
9. **按视觉猜漂移**：先看 2 ms 子步和 P3563 公式，再做回归。
10. **浏览器并发抢资源**：用独立端口、串行/小并发，保留日志。
11. **把未验证算通过**：测试报告必须区分通过、失败、未验证。
12. **只改主工作树**：共享预览应保持在已验收版本，开发在独立 worktree。

## 5. Definition of Done

一项改动完成前至少检查：

- [ ] 正常入口可复现/可操作，不只是调试 API；
- [ ] 旧四图、旧路线、旧碰撞没有回归；
- [ ] 相关单元/回归测试通过；
- [ ] `npm run build` 通过；
- [ ] 资产变更更新 provenance/manifest；
- [ ] 浏览器验证使用独立端口，有截图/日志；
- [ ] 失败项有最短复现和证据，未验证项明确列出；
- [ ] 只提交任务相关文件；
- [ ] 分支已推送，回报 SHA/命令/结果；
- [ ] 没有伪造闭环、碰撞、纹理或测试通过。

## 6. 后续 Agent 的阅读顺序

1. [资源包与二进制架构](kartrider-gf3044-resource-format.md)
2. [素材溯源](asset-provenance.md)
3. [漂移与物理](handling.md)
4. [赛道导出清单](track-export/manifest.json)
5. 本文件
6. 根 `AGENTS.md`

如果任务涉及碰撞，再读 `feat/gf3044-collision-export` 分支的
`docs/track-export/collision-format.md` 和 `test/gf3044-collision-audit` 分支的
`docs/track-export/collision-audit.md`。不要重新从零扫描 309 个 RHO 包，除非
已有文档和脚本无法回答新的具体问题。
