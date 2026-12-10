# Codex 项目约定

## 开工前先读

涉及 GF3044、赛道、碰撞、漂移、物理、资产或大范围排查时，先读：

1. `docs/kartrider-gf3044-resource-format.md`：RHO、BML、`.1s`、`trackObjects`、
   路线、KAP 和碰撞语义的框架性结论。
2. `docs/kartrider-gf3044-porting-playbook.md`：工作流、提交历史经验和常见坑。
3. `docs/asset-provenance.md` 与 `docs/track-export/manifest.json`：资产来源、
   217 图状态和 37 张仅资产图的原因。
4. `docs/handling.md`：漂移/物理证据边界。
5. [GF3044 移植范围与验收清单](docs/product/gf3044-port-scope.md)。
6. `WASM-CORE-PORT.md`：计时赛内核整体 WASM 移植的目标架构、工作分解和进度勾选表。
   涉及物理/碰撞/赛道机制/相机/比赛逻辑的长线任务，先读它；完成一项要勾选并写进度日志。

不要重新从零扫描 309 个 RHO 包或重写解析器；先查现有脚本、文档和测试。

## 框架速记

- 资源链：RHO 归档 -> BML 目录/配置 -> `.1s` 对象图 -> `trackObjects` ->
  glTF/`track_meta.json` -> `route.json`。
- `.1s` 是 class-stamp 对象图；未知 stamp 必须 fail-fast，严格解析到 EOF。
- `ToRoad` 是路线数据，KAP 是驾驶录像，不是闭环中心线。
- 原版没有独立 `ToCollision`/`.col`/`.kcl` 包；碰撞候选主要来自
  `TexProperty.property` 的 `<road/>`/`surface` 和 movable `object type`。
- 视觉网格存在不等于碰撞存在；节点名、材质名和 AABB 只能做候选筛选。
- 透明/`MASK` 树排或广告牌不能整片当实体，必须按纹理 alpha 裁剪或保守
  跳过；墙面正例要做目标节点移除隔离，避免被邻近旧碰撞伪装通过。
- 没有足够路面/接缝证据的地图只能交付资产，不得伪造闭环、路线或碰撞。
- 旧四图 `village`、`forest`、`desert`、`ice` 的 ID、资产和碰撞表保持兼容。

## 工作流

远端默认分支是 `main`。任务分支从 `main` 或当前已验收基线创建。

先定位正常入口和精确 SHA，检查分支/worktree/已有改动；开发使用独立
worktree，共享 playtest 服务保持在已验收版本。先拿二进制/资产/实机证据，再做
根因修复；按窄到宽运行相关测试、构建和浏览器回放。独立测试部按精确 SHA
在干净检出验收，失败项给最短复现、预期、实际和证据；未验证不能算通过。

提交前只暂存任务相关文件，排除缓存、日志、截图、`node_modules`、`__pycache__`
和测试报告。资产变更同步更新 provenance/manifest。完成后提交到任务分支并推送，
回报提交 SHA、验证命令、结果和未覆盖范围。

## Windows 实机与 UAC

`nvidia-yes` 是用户专用实验机；用户已授权 Agent 代为确认 UAC（2026-12-10）。
遇到 UAC/consent 窗口不要停下来等用户，直接点「是/Yes」并继续。

- 桌面操作默认用 CUA Driver；`windows-mcp`、`windows-use` 已 deprecated，不要再新用。
- 启动前检查 `consent.exe` 和前台窗口；UAC 未清掉前不要向游戏发送输入。
- GF3044 的 `KartRider.exe` 和 `Launcher.exe` 清单都是 `asInvoker`；UAC 来自
  `Launcher.exe` 内部对游戏使用 `runas`。Launcher 已在提供本地登录服务时，优先直接启动
  `KartRider.exe "TGC -region:3 -passport:..."`，避免弹 UAC。
- GF3229 / P3415 / P3563 / 深海之城的 `KartRider.exe` 清单为 `requireAdministrator`；
  需要提权时使用已建好的 Highest 计划任务或已提权会话，不要反复触发 UAC。
- UAC 的 secure desktop 对 Windows 内的 CUA 不可见、不可点；但 Windows 实际运行在 Mac 的
  Windows App RDP 会话里，Mac 端 Computer Use 可以看到并点击 RDP 窗口中的 UAC 提示。
  遇到 Windows 侧 CUA 点不到 UAC 时，改用 Mac 端 CUA 在 Windows App 窗口内点「是/Yes」，
  不要因此判定阻塞或等待用户。仍优先选择不触发 UAC 的启动路径。
- 机器上同时装有 GF3044、GF3229、P3415、P3563 和深海之城多个单机版。不要只试一个版本；
  按 `docs/windows-native-clients.md` 的 5 分钟横向选择流程，哪个能无验证码进入练习模式
  就用哪个，并在该任务的 provenance 中记录版本、路径与 SHA。GF3044 的验证码登录不可自动化，
  只作为资源与反编译来源。

## UI 文案

除非明确要求，不要给 UI 加口号、标语或不必要的副标题/说明。动作、错误和无障碍
标签保留；让布局和原版资产本身表达信息。

每次完成一项改动并通过对应验证后，将该改动提交到当前工作分支并推送到它跟踪的远端。提交只纳入本次任务的文件，保留工作区中已有的无关改动。
