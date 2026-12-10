# AGENTS.md · 跑跑卡丁车 Web 移植

> 本文件是所有进入本项目的 Agent 的第一入口。先读完本文件，再按“开工前先读”的
> 顺序读专项文档。长期主线以 `WASM-CORE-PORT.md` 为准；本文件负责讲清楚
> **我们为什么做、怎么做、什么算做完，以及哪些坑已经踩过**。

## 0. 北极星

把原版计时赛的**帧循环、车辆物理、碰撞、赛道机制、相机、比赛逻辑**按原版内存布局
和执行顺序搬进 WASM；TypeScript/WebGL 只负责输入、渲染、HUD、音频和资源加载。

目标不是做一个“像跑跑卡丁车”的游戏，而是做一个**可追溯的 100% 原汁原味 Web 移植**：
同一输入、同一辆车、同一条赛道，在 Web 与原版得到同一轨迹、同一碰撞、同一圈时、
同一相机和同一 HUD 反馈。每辆车、每条赛道的表现和手感都要能对上原作，最终让玩家
重新坐回那个被跑跑卡丁车环绕的快乐夏天。

验收标准不是“看起来像”，而是：

- 纯数学函数对原生 x86 **bit-exact**；
- 带场景/对象依赖的函数有**逐帧 trace 对照**；
- 真实入口（菜单选图、选车、F5 发车）能完成整圈/整场；
- HUD、音效、字体、特效使用**原版资产或原版逻辑**，不是 TS 拟合；
- 未验证的项不勾选、不宣称完成。

## 1. 项目事实

- 主仓库：`/Volumes/INTEL/Projects/kart-rider-remake/kart-rider-web`
- 外层工作区：`/Volumes/INTEL/Projects/kart-rider-remake`
  - `.worktrees/`：开发分支
  - `work/`：原包缓存、证据、录屏、反编译材料
  - `kart-rider-web-gauge/` 等：历史/专项工作树，不要误当主线
- 默认分支：`main`；远端：`origin`。
- 基线客户端：**GF3044 国服经典画面版**用于资源、UI、二进制基线；
  **P3563** 用于可 attach 的实机 trace；GF3229/P3415/深海之城按
  `docs/windows-native-clients.md` 的矩阵选用。
- 计时赛范围：以 `docs/product/gf3044-port-scope.md` 和
  `docs/track-export/manifest.json` 为准；当前为 **186 条可比赛 + 38 条仅资产**。
  没有路面/接缝证据的图只能交付资产，禁止伪造闭环、路线或碰撞。
- 旧四图 `village`、`forest`、`desert`、`ice` 的 ID、资产和碰撞表必须保持兼容。
- 资源链：
  `RHO 归档 -> BML 目录/配置 -> .1s 对象图 -> trackObjects -> glTF/track_meta.json -> route.json`。
- `.1s` 是 class-stamp 对象图；未知 stamp 必须 fail-fast，严格解析到 EOF。
- `ToRoad` 是路线数据，KAP 是驾驶录像，不是闭环中心线。
- 原版没有独立 `ToCollision`/`.col`/`.kcl` 包；碰撞候选主要来自
  `TexProperty.property` 的 `<road/>`/`surface` 和 movable `object type`。
- 视觉网格存在不等于碰撞存在；节点名、材质名和 AABB 只能做候选筛选。
- 透明/`MASK` 树排或广告牌不能整片当实体，必须按纹理 alpha 裁剪或保守跳过；
  墙面正例要做目标节点移除隔离，避免被邻近旧碰撞伪装通过。

## 2. 技术路线：WASM 内核 + WebGL 呈现

### 2.1 内核职责

- 输入锁存、2 ms 固定子步、时间累计与钳制（原版 `0xA34B40` 帧链，累计钳到 500 ms）。
- 车辆对象全部状态：位置/朝向/速度/侧滑/漂移相位/集气/氮气/悬架/接地/碰撞。
- 场景查询与碰撞响应：三角形 pick、墙面响应、贴墙滑动、自动复位。
- 赛道机制：跳板、加速带、rail 高速段、移动/机关对象。
- 相机：ChaseCameraman 更新与完赛/回放相机。
- 比赛逻辑：圈门、路线进度、逆行、冲线、滑行停车、练习目标/纪录事件。

### 2.2 宿主职责

- 读取键盘/触控/手柄，写入输入位掩码。
- 上传赛道数据（route、ToRoad 门、碰撞三角形、表面/对象类型/stroke 属性）。
- 读取内核状态，驱动 Three.js 车辆/场景/相机。
- DOM HUD、音频事件、菜单、设置、存档。
- 资源加载、WASM 装载/回退、性能监控。

### 2.3 什么时候必须用 WASM / 原版逻辑

凡是**影响轨迹、碰撞、圈时、相机、比赛结果**的逻辑，优先从二进制转写：

- 物理力/扭矩/阻力/漂移状态机/集气/N₂O；
- pick、墙面响应、贴墙、自动复位；
- 跳板、加速带、rail/隧道、移动机关；
- ChaseCameraman 与完赛相机；
- 圈门、路线进度、逆行、冲线、滑行停车、纪录事件。

能在二进制里找到的实现，不在 TS 里拟合。找不到时先取证（反汇编、trace、
内存 dump），不要猜；猜出来的值只能标 `inferred`，不得勾选完成。

### 2.4 什么时候用 TS + 原版资源

纯表现层默认不用 WASM：

- 菜单、练习房、HUD 布局、字体、图标、按钮、下拉框；
- 音效播放、音量、静音；
- 特效资产选择与播放（喷焰、尾气、胎痕、氮气动画）；
- 赛道广告牌、贴图、材质；
- 资源加载、回退、缓存、性能监控。

但表现层必须消费内核状态，不能自己补物理、补碰撞、补轨迹。若发现特效强度/
时长/触发时机由原版内核状态驱动，应把状态从 core 暴露出来，而不是在 TS 里
重新拟合一套。

### 2.5 默认开关与回退

- 每个 WASM 子系统先以 `?gf3044WasmXxx=1` 合入，默认关闭。
- 统一 kill switch：`?gf3044WasmPhysics=0` 优先于旧开关。
- 任何新内核都必须保留 TS 回退路径；回退路径要逐位/逐行为可验证。
- A/B、全赛道回归、独立验收通过后，才允许改默认值。

### 2.6 统一 core

长期目标不是一堆零散 WASM，而是一个可独立运行的 `gf3044-core.wasm`：

```text
键盘/触控 -> TS Input -> core_set_input
                              |
                              v
                       gf3044-core.wasm
                       2 ms step / 帧循环
                       game/race/kart/camera/scene 状态
                              |
                              v
                 Three.js/WebGL 渲染 + DOM HUD + 音频
```

`CORE-A05` 负责统一 ABI、内存布局和指针翻译表；在它完成前，各子系统可以独立
WASM 化，但命名、单位和状态块要朝统一 core 收敛。

## 3. 证据与验收

### 3.1 证据分级

每个结论必须标注来源等级：

- `asm`：反汇编逐条确认；
- `ghidra`：反编译伪代码 + 交叉引用；
- `trace`：原版运行时逐帧/逐状态采集；
- `inferred`：由上下文推断，未直接验证。

`inferred` 不能作为“完成”的依据；只能作为下一步取证计划。

### 3.2 验收口径

- 纯函数：原生 oracle 逐位对照（f32/bit-exact，记录状态数、比较数、maxUlp）。
- 轨迹：同输入、同起点、同车、同图，逐时刻速度/位置/碰撞点对照。
- 真实比赛：正常菜单入口、真实键盘、完整圈/场、回房纪录。
- 手机玩法在横屏触控下验收（844×390，另查 667×375 小屏）。竖屏只验「请横屏游玩」提示、输入拦截和转回横屏后的同局恢复。转屏期间计时暂停，手动暂停状态保留。桌面窄窗口按桌面验收。
- HUD/资产：原包条目、SHA-256、尺寸、BML/`.1s` 坐标；必要时逐像素对照。
- 未验证项必须写进回执，不能省略。

### 3.3 独立验收

开发自报不等于验收。合并 main 前由测试部按**精确 SHA**在干净检出验收；
失败项要给最短复现、预期、实际和证据。主 Agent 负责最终合并，子 Agent
不得自行合 main。

## 4. 工作流

1. **读文档**：本文件 → `WASM-CORE-PORT.md` → `docs/kartrider-gf3044-resource-format.md`
   → `docs/kartrider-gf3044-porting-playbook.md` → `docs/asset-provenance.md`
   → `docs/handling.md` → 相关专项文档。
2. **定位入口**：找到正常使用入口（菜单/练习房/发车），不要只改内部函数。
3. **核对版本**：`git status`、当前分支、`git ls-remote`、精确 SHA；确认没有别人的
   未提交改动。
4. **建 worktree**：从 `main` 或已验收基线创建独立 worktree/分支，命名见
   `feat/...`、`fix/...`、`docs/...`。
5. **先取证再实现**：二进制/原包/实机/视频，先拿到证据；不要从零扫描 309 个 RHO
   包或重写解析器，先查现有脚本、文档和测试。
6. **最小改动**：只改任务相关文件；不顺手重构无关代码；不改物理参数来“拟合”。
7. **窄到宽验证**：`tsc` → `build` → 定向 Playwright → 相关全量 → 真实入口自验。
8. **资产与文档**：资产变更同步 `docs/asset-provenance.md`/manifest；WASM 项更新
   `WASM-CORE-PORT.md` 勾选和进度日志。
9. **提交推送**：只暂存任务文件；排除缓存、日志、截图、`node_modules`、`__pycache__`、
   `test-results`、`playwright-report`、原包 `.rho/.rho5`。普通 push，不 force-push。
10. **回报**：分支、精确 SHA、改动文件、验证命令/结果、证据路径、未验证项。
11. **合并**：主 Agent 核对 diff、测试、证据后合 main；合并后跑定向回归。

## 5. 经验与坑（已验证）

### 5.1 物理/内核

- 横向力核 `0xA39040`、纵向 `0xA387C0` 已用 Unicorn 原生 oracle 做到 f32
  bit-exact；这说明“反编译 C 转写 + 原生 oracle”是可行的主线，不要退回参数拟合。
- P3563 只是**行为代理**，不是 GF3044 oracle。P3563 的 `+0x614/+0x640/+0x80c/
  +0x818/rec_*` 与 GF3044 布局语义不同，不能直接回填 GF3044。
- x87 双精度/CRT `exp` 与 f32 有差异；oracle 要逐位比较，必要时保留 double 中间量。
- `0xA35D60`、`0xA2FCC0` 等会跳进 `0x1400000+` 虚拟化区；纯静态不可读，必须
  保留残留正文 + 逐帧 trace + Frida 动态取证。
- 壳化 `.rdata` 使 vftable/类指针静态不可读；用运行时注册断点 + dump。
- 范围过大时禁止 big-bang 重写；按里程碑逐子系统替换，始终保留 TS 回退。

### 5.2 赛道/碰撞

- 视觉网格存在不等于碰撞存在；透明/MASK 装饰物不能整片当实体。
- 没有足够路面/接缝证据的图只能交付资产；禁止伪造闭环、路线、碰撞或“临时地面”。
- `TRK-C13` 的 `road/surface/objectType/stroke` 字段缺失会导致拱桥/钟楼/手指类
  问题；先补导出，再加碰撞代理。
- 旧 184/186 图的行为不能被新图导出顺手改变；改导出管线要做旧图逐字段回归。
- 广告牌/贴图等表现层问题不要用 WASM 解决；先找原包 UV/材质绑定，再修导出管线。

### 5.3 HUD/表现层

- 验「早期」HUD 时，从普通练习房选择该风格并发车，对照 BV1aXfJBREz6 去掉两侧黑边后的
  960×720 游戏画面。11.5 秒与 67 秒两帧可核对左上名次和头像、右上英文计时、右下指针表、
  底部气槽、金色倒数与粉色 `FINAL LAP`。GF3044 和 GF3229 各自的资产哈希只用于核验导出来源。
- 逆行原版是 `stage/common/action/wrongway.1s` + `restricted area.png` 的 1 秒
  透明度脉冲，另有 `wrongway.flac`；不要用 CSS 黄字“逆行”。
- 重置原版播放 `reset.flac` 并闪烁；不要只弹一个“重置”文字。
- 原版没有的资源，先找齐五个客户端；找不到再让美工按原作风格补，但必须标注
  非原版，不能把自绘当原版。
- 字体/按钮/下拉/滚动条优先用原包资源；原包缺字要补字形，不要静默回退系统字体。
- 资产失败时整组回退，不能让 HUD 半套 late 半套 early。
- 特效（喷焰/尾气/胎痕/氮气）是资产选择 + 状态消费，不是物理核；但触发时机/
  强度若来自内核，必须从 core 读状态。

### 5.4 测试/工程

- 测试里不要硬编码会变化的赛道/车型数量；从 `kartGame.tracks().length` 等运行时
  数据推导（186 图曾把 `184/184` 断言打挂）。
- 5173 留给主工作树的试玩服务。项目中的 Vite 7.2.2 曾把 `port: 0` 解析成 5173，macOS 上 `127.0.0.1:5173` 和 `*:5173` 可以同时监听。测试使用专用回环端口，传入 `strictPort: true`，发请求前从 `httpServer.address()` 核对实际端口。需要动态端口时先让系统分配一个非零端口。
- 共用 `node_modules` 的工作树须为并行 Vite 服务设置独立的 `cacheDir`，可放在各自的临时目录。共享预构建缓存曾导致同一页面的游戏和 glTF 加载器各自载入一份 Three.js，皮蛋模型含两个网格仍在 F5 发车时报「模型没有可渲染网格」。
- 同一 worktree 不要并发跑 `vite build`；会留下孤儿进程导致 `dist` 清理
  ENOENT/ENOTEMPTY。发现孤儿进程先停，再重跑。
- 系统 Chrome 偶发挂起时，可用 Playwright headless shell 复跑；日志要保留。
- Playwright 全量、`npm run build`、`git diff --check` 是合并前最低门槛；
  只跑定向测试不能代表合并候选通过。
- Vite chunk >500 kB 是已知警告，不是失败；但新增超大依赖要说明。

## 6. 项目规划

长期里程碑以 `WASM-CORE-PORT.md` 为准，摘要如下：

| 里程碑 | 内容 | 退出标准 |
|---|---|---|
| M0 | 工具链与证据 | dump/反汇编/Unicorn/实机客户端可用（已达成） |
| M1 | 物理内核 | 力核 + 集气 + 状态映射 bit-exact/trace 达标，默认可开 |
| M2 | 碰撞内核 | pick/响应/贴墙/复位 WASM 化，角 11 与拱桥通过 |
| M3 | 赛道机制 | 跳板/加速带/rail/移动对象接入，至少 3 图验证 |
| M4 | 相机内核 | ChaseCameraman 逐帧对照通过，默认可开 |
| M5 | 比赛逻辑 | 圈门/冲线/滑行/纪录由内核驱动 |
| M6 | 统一 core | 单一 `gf3044-core.wasm` 跑完整计时赛，WebGL 只读呈现 |
| M7 | 全覆盖 | 186 图单圈完赛矩阵 + 多车抽检 + 独立验收 |

当前优先级（2026-12-10，动态以进度日志为准）：

1. **P0 取证**：P3-A 完成角 11、surface 1/2、相机 vftable、跳板、撞墙 trace。
2. **P0 合流**：surface 1/2 合 main；集气/相机/碰撞三个 WASM 分支出可运行增量。
3. **P0 统一**：`CORE-A05` ABI/内存布局，把 P1/P2/集气收敛到 core 状态块。
4. **P1 专项**：拱桥/钟楼/城镇手指；先修导出与 pick，再补响应。
5. **P1 比赛逻辑**：圈门、逆行、冲线、滑行停车、纪录事件内核化。
6. **P1 表现层**：逆行/重置 HUD 原版化；早期/后期倒数与比赛艺术字；广告牌原图；
   HT+/迅光流喷焰；熊猫车 PRO 四喷口。
7. **P2 覆盖**：186 图单圈矩阵、多车抽检、默认上线、性能与移动端。

## 7. 协作与派工（Paseo）

主 Agent 负责协调、验收、合 main；开发部实现，测试部独立验收，美工部做视觉资产，
产品部做范围/验收口径。派工必须走 Paseo，不要静默用主模型或 harness 原生子任务。

派工流程：

1. `list_profiles`：按部门和 notes 选当前 profile。
2. 读该部门角色正文（如 `PersonalAgent/roles/developer.md`），把**完整正文**写进
   `initialPrompt`。
3. `create_agent`：provider/model 用 profile 的完整模型 ID，应用 `modeId`、
   `thinkingOptionId`、`settings.features`（profile 有 options 时）。
4. `get_agent_status`：核对 provider、model、mode、thinking 与 profile 一致。
5. 续派用 `send_agent_prompt`，不要重复造新 agent。

任务书写清：背景、已核实事实、目标/非目标、授权范围、分支/worktree、验收命令、
证据要求、失败回报格式。子 Agent 不得合 main、不得 force-push、不得改主工作区。

模型 429/5xx/不兼容 400：主 Agent 主动换用已配置且适配的模型，优先原会话
`update_agent`；必要时停旧 agent 后在原工作区 `create_agent` 交接；报告换模结果。
请求格式 400 先修请求，不要误换模。候选耗尽才报告阻塞。

## 8. Windows 实机与 UAC

`nvidia-yes` 是用户专用实验机；用户已授权 Agent 代为确认 UAC（2026-12-10）。
遇到 UAC/consent 窗口不要停下来等用户，直接点「是/Yes」并继续。

- 桌面操作默认用 **CUA**；`windows-mcp`、`windows-use` 已 deprecated，不要新用。
- 普通窗口的读取、点击和按键，统一走专用脚本通道
  `powershell-nv-yes/run_powershell` 调用 Windows 本机 `cua-driver` CLI：
  `%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`。先用 `list-tools`
  确认工具，再用 `describe` 查参数，用 `call` / `run_steps` 执行。
  `windows-nv-yes.PowerShell` 是 Windows-MCP 的脚本入口，不是 cua-driver；
  普通窗口读/点/按键不要走它。
- UAC secure desktop 仍按下面的 Mac RDP CUA 处理；需要毫秒级按键时序、窗口级精确
  输入或录屏时，继续使用现有专用输入/录制夹具，不要用通用 GUI 点击替代。
- 派工/换棒写明驱动（`cua-driver` via `powershell-nv-yes/run_powershell`）和目标
  窗口（标题/PID/`window_id`）；换方案前保留该步失败证据（错误码、截图或窗口状态），
  不要无记录重试。
- 启动前检查 `consent.exe` 和前台窗口；UAC 未清掉前不要向游戏发送输入。
- GF3044 的 `KartRider.exe`/`Launcher.exe` 清单是 `asInvoker`；UAC 来自 Launcher
  内部对游戏 `runas`。Launcher 已提供本地登录服务时，优先直接启动
  `KartRider.exe "TGC -region:3 -passport:..."`，避免弹 UAC。
- GF3229/P3415/P3563/深海之城的 `KartRider.exe` 是 `requireAdministrator`；用已建好的
  Highest 计划任务或已提权会话，不要反复触发 UAC。
- UAC secure desktop 对 Windows 内 CUA 不可见、不可点；Windows 实际跑在 Mac 的
  Windows App RDP 会话里，Mac 端 Computer Use 可以看到并点击 RDP 窗口中的 UAC
  提示。遇到 Windows 侧点不到 UAC，改用 Mac 端 CUA 在 Windows App 窗口点「是/Yes」。
- 机器上有 GF3044、GF3229、P3415、P3563、深海之城五个单机版；不要只试一个。
  按 `docs/windows-native-clients.md` 的 5 分钟横向选择流程，哪个能无验证码进练习
  模式就用哪个，并在 provenance 记录版本、路径、SHA。
- **不要让 Windows 机器长期空闲**：可以排实机 trace、内存布局取证、Frida、
  录屏、视频抽帧、资产核对。但同一时间只允许一个 Agent 占用前台键鼠；P3-A 等
  实机任务优先。其他 Agent 先做只读 PowerShell/文件分析，等前台空闲 ≥3 分钟
  再接管。
- 录屏是正式证据：倒计时、逆行、重置、最后一圈、冲线、完赛、暂停、HUD 异常都
  值得录；视频/关键帧放 `work/playtests/`，报告写路径和 SHA。

## 9. Git、分支与文档

- 远端默认分支 `main`。任务分支从 `main` 或已验收基线创建。
- 不在 main 上直接改产品代码；文档小修也走分支，主 Agent 可快进合并。
- 提交前 `git status`、`git diff`、`git diff --check`；只暂存任务相关文件。
- 禁止 force-push；禁止未经授权的 merge/rebase 他人分支。
- 资产变更必须同步 provenance/manifest；WASM 变更必须同步 `WASM-CORE-PORT.md`。
- 文档是新 Agent 的“外部记忆”：把根因、证据、失败尝试、未验证项写进仓库，
  不要只留在聊天记录里。

## 10. Definition of Done

代码：

- [ ] 分支基于最新 `main`/已验收基线，工作树干净。
- [ ] `npx tsc --noEmit`、`npm run build` 通过。
- [ ] 定向 Playwright 通过；合并候选跑相关全量。
- [ ] 真实入口自验（菜单→选图→选车→发车→完赛/回房）。
- [ ] 无 console error/pageerror；无 4xx/5xx 资源请求（预期回退除外）。
- [ ] 默认开关/回退路径验证；无物理参数拟合。

资产：

- [ ] 原包 archive/entry、bytes、尺寸、SHA-256 记录在 provenance/manifest。
- [ ] 原版资源优先；自绘/替代品明确标注。
- [ ] 失败整组回退；不出现半套皮肤。

文档：

- [ ] 更新 `WASM-CORE-PORT.md` 勾选 + 进度日志（WASM/内核项）。
- [ ] 更新相关专项文档与验收证据路径。
- [ ] 回执写清未验证项和残余风险。

## 11. 常用命令与路径

```bash
cd /Volumes/INTEL/Projects/kart-rider-remake/kart-rider-web
git status --porcelain
git log --oneline -5
npx tsc --noEmit
npm run build
npx playwright test tests/<spec>.spec.ts --workers=1 --reporter=line
node scripts/audit-tracks.mjs
git diff --check
```

关键文件：

- `WASM-CORE-PORT.md`：WASM 整体路线、里程碑、勾选与进度日志。
- `DRIFT-CURVE-PORT.md`：漂移曲线 A–K 方案与方案 C。
- `docs/kartrider-gf3044-resource-format.md`：RHO/BML/`.1s`/trackObjects/路线/碰撞。
- `docs/kartrider-gf3044-porting-playbook.md`：工作流、提交历史经验、常见坑。
- `docs/asset-provenance.md`、`docs/track-export/manifest.json`：资产来源与状态。
- `docs/handling.md`：漂移/物理证据边界。
- `docs/product/gf3044-port-scope.md`：移植范围与验收清单。
- `docs/windows-native-clients.md`：五个 Windows 单机版启动矩阵。
- `src/game/`：物理、赛道、比赛、相机运行时。
- `src/ui/`：HUD、菜单、字体、仪表。
- `wasm-src/`：C 转写、ABI、构建脚本。
- `experiments/`：oracle、A/B、PoC、原生对照。
- `work/`：原包缓存、证据、录屏、反编译材料（不入 git）。

## 12. UI 文案

除非明确要求，不要给 UI 加口号、标语或不必要的副标题/说明。动作、错误和无障碍
标签保留；让布局和原版资产本身表达信息。

## 13. 最后一条

先证据，后实现；先原版，后拟合；先小步，后合并。
任何“看起来完成了”的说法，都不如一个可复现的 SHA、一条真实入口的完赛记录、
和一组逐位对照的 oracle 数字。
