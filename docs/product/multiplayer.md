# 多人对战 V2

2026-12-16 · 本文描述默认使用 KartSim 的联机构建。香港站实际可用的目录和版本分别见该站的 `/api/catalog` 和 `/api/health`。

| 入口 | 功能 | 数据保存位置 |
| --- | --- | --- |
| [GitHub Pages](https://yicongcao.github.io/kart/) 和 [v0.1.0 静态包](../../README.md#v010-静态版) | 单人计时赛留在静态站，无账号、房间 API 或 WebSocket。当前 Pages 点击多人竞速或打开 `?duel` 时转到香港站 | 当前浏览器，按站点隔离 |
| [香港站](https://kart.yicong.me/) 和[多人大厅](https://kart.yicong.me/?duel) | 进入多人大厅或邀请房间时确认身份，单人练习无需账号 | 单人纪录仍在浏览器。服务器 SQLite 保存账号、战绩和 XP，另存私有回放 |

## 从邀请到结算

1. 在模式页点「多人竞速赛」，或直接打开好友的邀请链接。**首次进入多人模式**时设置昵称。大厅可查看等级、经验和「对战记录」。
2. **建房与加入**。房主点「创建房间」后点「复制邀请」。好友打开 `/?duel=六位房号`，也可在大厅输入 6 位房号并点「加入房间」。同一账号同时只能控制一个房间的一个车位，同一浏览器配置文件的标签页共享账号。
3. **选图与选车**。默认城镇运河、棉花糖 SR。房主点「选择赛道」，可按主题、名称或 ID 查找。每位车手点「我的物品」选自己的车，允许同款。速度为标准档 `cn-s7`，圈数随赛道确定。改图、换车或增减车手后，全员重新加载确认并准备。
4. **发车**。房内有 2–8 人、全员在线并加载完成后，客人点「准备」，房主点「开始比赛」同时确认自己准备。所有人看到起跑画面后，服务端再等至少 **1 秒**，统一开始 **3.2 秒**的倒数音画。入场或倒数时有人离开、断线或加载失败，全员回房重新准备。实际发车才记入数据库。
5. **驾驶与重连**。沿用[键盘操作](../../README.md#键盘操作)和横屏触控。车车接触会改变行驶轨迹。按 `R` 或点环形箭头复位。打开菜单、切到后台或手机转竖屏会释放输入，服务器继续计时。断线即清除按键和排队输入，车辆停住并保位 **20 秒**。原标签页自动重连，刷新也可凭账号 Cookie 和按房号保存在 `sessionStorage` 的重连凭据恢复原席。主动退房会释放车位。
6. **冲线与观赛**。按服务器确认的过线步排名，同一步并列，例如 1、1、3。冲线后锁定成绩，可退出或跟随仍在线且排名最前的在赛车手观赛。首车冲线后最多再跑 **30 秒**，整局上限 **10 分钟**，取较早的截止时刻。截止步过线有效。未完赛时退赛、断线超期或到时仍未冲线均记 DNF，无名次和差距。
7. **结算与再赛**。成绩表显示名次、成绩、差距和最佳圈。房主点「再来一局」回到同一房间，下一场使用新比赛 ID。房主离开或保位超时，房主权限交给席号最小的在线车手。等待和结算阶段各有 15 分钟期限。

默认最多同时开 **5 间房，每房 8 人**。第 6 次并发建房提示「在线人数达到上限」，此时仍可加入有空位的等待房。第 9 人加入已满的等待房提示「房间已满，最多 8 人」。入场、倒数、比赛、观赛和结算期间保留原房，等房主回到等待页再接纳新车手。[房间状态与容量](../../server/rooms.ts) · [边界测试](../../tests/duel-server.spec.ts)

### 入场与倒数

房间的 `loaded` 确认赛道、全车模型、车手和 HUD 预加载完成。房主开赛后，服务端锁定席位，分配新 `raceId`，广播 `phase: "grid"`、`startsAt: 0` 及每席第 0 步快照。浏览器显示本局 HUD，等待小地图和倒数图片解码，渲染出可见的赛道和车辆，在下一次可见渲染后发送一次 `gridReady`。后台、手机竖屏、菜单遮挡和不可见画布期间暂停确认。[入场控制](../../src/online/client.ts) · [画面与倒数](../../src/online/race-view.ts)

服务端按连接识别车位，严格核对回执中的 `revision`、`specId`、`build`、`raceId`。每席只计一次。收到最后一席回执满 1000 ms 后，服务端在首次时钟更新时广播 `countdown`，统一指定 `startsAt = now + 3200`。客户端依次显示「3、2、1、开始」并播放对应提示音。入场期间只在本地保留当前按键，进入倒数时同步仍按住的油门，车辆从发车后的第一步开始响应。[房间状态机](../../server/rooms.ts) · [发车时钟](../../server/race.ts)

从进入 `grid` 起 **30 秒**内仍缺少回执时取消本次发车。发车前收到同局 `gridFailed`、离房或掉线也会取消。房间递增版本，清空准备状态和旧回执，保位重连后可重新准备。发车后重连按原比赛时钟和最新快照继续。联机构建将入场协议常量纳入模拟摘要，已注册的旧包在申请票据时收到 HTTP 409 和 `version` 提示。[协议](../../src/online/protocol.ts) · [构建](../../scripts/build-online.mjs) · [票据入口](../../server/http.ts)

## 同房聊天

等待、加载、准备后和正式结算时，已入座的在线车手可用 Enter、发送按钮或八条快捷消息发言。快捷消息保留草稿，准备状态由准备按钮控制。横屏高度 ≤720 或宽度 ≤950 时点标题栏「聊天」打开抽屉，Esc 可收起。入场起至结算写入结束暂停聊天，正式结算与再赛默认收起。

客户端通过当前连接发送 `{type:"chat", code, text}`。服务端把换行转为空格、去首尾空白，拒绝空白、控制字符和超过 80 个 Unicode 码点的文本。同房同账号每次成功发送至少间隔 1 秒，滚动 10 秒最多 5 条。错误只回给发送者，携带 `scope:"chat"`。广播增加房内递增 `id`、发送时的 `seat`（0–7）、`nickname` 和 `system:false`。本人也等广播确认后显示。加入、刷新和成功重连时，服务端发送 `{type:"chat:history", code, messages}`。房间内存保留最近 50 条，换图、换车和再赛共用，房间销毁即释放。SQLite、回放和 比赛快照均排除聊天内容。

验收用例见 [会话与房间边界](../../tests/duel-server.spec.ts) 和 [双房浏览器测试](../../tests/room-chat.spec.ts)。本地取证目录为外层 `work/playtests/experience-wave-20261215/developer-chat/`。

## 身份、隐私和经验

昵称去除首尾空白并做 NFKC 规范化，按 Unicode 码点计 2–12 个字符。可用统一汉字、ASCII 英文字母、数字和下划线，至少包含一个汉字、字母或数字。全站唯一，英文字母忽略大小写，重名提示「昵称已被使用，请换一个」。同场车手可以看到彼此的昵称、车型和比赛结果。

浏览器先访问 `GET /api/account`，新用户再用 `POST /api/account` 提交昵称。香港站通过 `HttpOnly`、`SameSite=Lax`、`Secure` 的 `kart_account` Cookie 识别用户，数据库只保存会话令牌的 SHA-256 摘要。清除 Cookie 或更换浏览器后须另取新昵称，原名仍被占用。邀请链接只带房号。历史列表按当前账号查询，详情限本人参加的比赛，可查个人圈时和 XP 分项。[身份入口](../../src/main.ts) · [会话与访问控制](../../server/http.ts) · [对战记录](../../src/online/account-history.ts)

| 本人结果 | 经验值（XP） |
| --- | --- |
| 完赛 | 参与 2 分、完赛 8 分。每超过一名用时严格更长的完赛车手再加 1 分，最多加 3 分。并列和 DNF 不计入加分人数 |
| 到时未完赛，已完成至少一圈 | 参与 2 分 |
| 其余超时、主动退赛、断线超期或本局无效 | 0 分 |

等级从 1 开始，累计每 100 XP 升一级。数据库以比赛 ID 和账号 ID 唯一标识参赛记录，重试结算只发一次奖励。[计分与结算事务](../../server/accounts.ts) · [数据表](../../server/database.ts)

## 架构与数据流

```mermaid
flowchart TB
    User["玩家"] --> Browser["浏览器 · 键盘与触控、本车预测、WebGL 渲染"]
    Browser <-->|HTTPS 单人计时赛| Pages["GitHub Pages / CDN"]
    Browser <-->|HTTPS / WSS| Tunnel["kart.yicong.me · Cloudflare Tunnel"]
    subgraph HK["香港宿主机"]
        Tunnel <--> Proxy["Nginx · 联机站静态文件与反向代理"]
        Proxy <-->|"/api/ 与 /race"| Node["Node.js · 账号与权威房间服务"]
        Node <-->|"2 ms 步进与 20 Hz 快照"| Sim["KartSim 车辆物理 · WASM 车车碰撞与计圈"]
        Node <--> DB[("SQLite · 账号、战绩、XP")]
        Node <--> Replay["私有 JSON 回放"]
    end
    Git["GitHub · 合入 main"] -.-> Auto["自动发布器 · 安装时固定的模板"]
    Auto -.->|静态计时赛构建| Pages
    Auto -.->|联机构建，旧实例排空后切换| Proxy
```

1. **接入**。香港站由 [Nginx](../../deploy/kart.conf) 提供页面和资源，同源转发 HTTPS API 与 WSS。浏览器读取 `/api/catalog`，携账号 Cookie、房号、重连凭据和构建 ID 请求 `POST /api/ticket`。在 `/race` 的首条 `hello` 消息交付绑定会话的单次票据，有效期 10 秒。[浏览器入口](../../src/online/client.ts) · [服务端入口](../../server/main.ts)
2. **锁定配置**。房间按 `revision` 与 `specId` 核对加载回执。赛道、圈数、席位、起跑位和车型来自服务端配置。浏览器和服务器校验同一构建的清单、TRK2 场景、车参和 WASM 摘要。每次开赛分配独立的 `raceId`。[资源加载](../../src/online/resources.ts) · [服务端运行时](../../server/runtime.ts)
3. **权威模拟**。浏览器发送比赛 ID、递增序号、目标步和按键位掩码，由连接决定车位。服务器丢弃旧局、重复或超出当前步前后 125 步的输入，500 ms 无续报自动松键。每房运行一个模拟世界，每 **2 ms** 由 KartSim 推进每辆车的驾驶、漂移、集气及赛道碰撞。RaceCore WASM 集中求解车车接触，修正位置和速度后提交圈门、复位和完赛结果。复位和恢复连接后有 500 步保护，仍重叠时可延长至分离。[比赛时钟](../../server/race.ts) · [世界步进与碰撞](../../src/online/simulation/world.ts)
4. **预测与校正**。服务器每 25 步按席发送一次 wire4 快照，即 **20 Hz**。客户端收到新快照后用 CP4 检查点恢复本车的赛事和 KartSim 状态，移除已确认输入，以相同的车辆内核重放其余输入。普通预测器最多领先快照 125 步。联机浏览器显式启用客户端模式，按半程 RTT、100 ms 输入提前量上限和两个快照间隔计算重放预算，限制在 125–200 步（250–400 ms）内。实际目标仍受比赛截止步和输入提前量约束。服务端继续按前后 125 步校验输入。其他车辆按快照插值，短期碰撞预测最多外推 25 步。名次、圈时和结算由服务器确认。[客户端时间线](../../src/online/timeline.ts) · [快照协议](../../src/online/simulation/wire.ts)
5. **持久化**。发车写入待结算名单，结束时先原子写入含比赛配置、实际生效输入、事件和结果的私有回放，再用 SQLite 事务结算全员。写入失败时暂停新房和新加入，重试结算。单实例启动时用完整匹配的回放补结算，其余中断局标为无效。房间运行状态只驻内存。启动及每小时清理超过 7 天的回放 JSON，历史战绩另存 SQLite。[回放与恢复](../../server/settlement.ts)

CP4 共 1576 字节，由 552 字节赛事状态和 1024 字节 [KartSim 检查点](../../src/game/kartsim-checkpoint.ts) 组成。wire4 在 80 字节头部之后写入 2 字节长度，只省略检查点尾部连续的零。接收端先恢复固定长度，再校验和解码。每个对手占 48 字节，跟随观赛另加 64 字节。兼容测试保留 RaceCore 驾驶和 wire3 / CP3，不能把两种检查点混用于同一局。服务端和客户端按构建 ID 匹配，个人的调试选项无法改变房间物理。

## 联机目录

本次构建开放 **20/186 张地图、1424/1424 辆可选车**。两圈赛道为 `village`、`mine_S03`、`village_R08`、`wkc_R03` 和 `wkc_R09`，其余 15 张跑三圈。放行要求覆盖八车起跑、复位与规定圈数试车。打包时核对赛道 ID、场景 SHA-256 和试车圈数。`lapSteps` 记录默认 KartSim 的过线步，`raceCoreLapSteps` 保留原 RaceCore 对照。[打包器](../../scripts/multiplayer-pack.ts) · [逐图摘要与圈门步号](../../scripts/multiplayer-verified.json)

按 `catalog-expansion/tracks.tsv` 与构建生成的 `dist-online/excluded.json` 核对，余下 **166 张**暂未开放。复位失败项按地图去重，一张图可同时涉及支撑、墙面和内核检查。

| 关闭原因 | 图数 | 构建记录 |
| --- | ---: | --- |
| 复位点缺少地面支撑、贴墙或未通过 WASM 检查 | 121 | `reset-support`、`reset-wall`、`reset-core` |
| 空间网格容量不足 | 23 | `grid-saturated` |
| 缺少对应场景的整场试车记录 | 9 | `race-unverified` |
| 起跑位姿检查失败 | 8 | `grid-pose-support` 5 张、`grid-pose-core` 2 张、`grid-pose-wall` 1 张 |
| 高速轨道 | 2 | `rail`，涉及 `jurassic_R03`、`nemo_I03` |
| 传送 | 1 | `warp`，涉及 `ice` |
| 机关导出不完整 | 2 | `mechanic-incomplete`，涉及 `beach_I03`、`desert_I01` |

原 RaceCore 的试车记录覆盖 1424 辆车在 20 张图上的发车。其中 1422 辆采用频道和车型参数，`rudolf8`、`wolverine` 缺少 KartSpec，动力回退至默认 S7 参数，碰撞尺寸各自取自车型数据。`wolverine` 的源模型仅 21 个顶点，外观完整性仍待原客户端核验。[车辆来源与模型检查](../asset-provenance.md#多人-v2-选图与选车)

KartSim 按单人规则读取车型等级和原始参数，缺项走上游默认值。车表保留每车 112 字节的接触参数与单车摘要，后接 gzip 压缩的 KartSim 参数。整表摘要覆盖两部分，构建 ID 还包含模拟程序、WASM、场景与规则的摘要。车轮和车身使用按场景共享的静态路面索引。当前未开放动态轨道。

## 本地构建与复验

在仓库根目录运行。复验环境为 macOS、Node.js 26.13.1（含 `node:sqlite`）和 Chrome。可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定浏览器。先生成两站产物，避免浏览器用例因缺少文件而跳过。[项目命令](../../package.json) · [前端测试](../../tests/mp-client.spec.ts)

```bash
npm ci
npx tsc --noEmit
npm run build
npm run build:time-trial
node scripts/verify-time-trial.mjs
npm run build:online
npx playwright test tests/mp-client.spec.ts tests/room-chat.spec.ts tests/duel-accounts.spec.ts \
  tests/duel-server.spec.ts tests/duel-simulation.spec.ts \
  tests/mp-wire.spec.ts tests/mp-simulation.spec.ts \
  tests/mp-kartsim-pack.spec.ts tests/kartsim-checkpoint.spec.ts --workers=1 --reporter=line
npm run start:online
```

- 普通构建输出 `dist/`，Pages 使用 `dist-time-trial/`。联机构建同时生成 `dist-online/site/` 和 `dist-online/server.cjs`。核对 `site/duel.json` 的 `buildId` 与运行中的 `/api/health` 返回的 `build`，再比对 `site/online-catalog.json` 和 `/api/catalog`。
- 用两个隔离 Cookie 的浏览器配置文件打开 `http://127.0.0.1:14080/`。分别设置昵称，从练习房建房、用邀请链接加入。换图、换车、准备并发车。赛中刷新一个标签页，核对原席和比赛 ID，结算后查「对战记录」与 XP。
- 有旧版 WASM 时，在 Playwright 命令前设置 `MP_BASELINE_WASM` 指向留存的 `simulation/baseline.wasm`。省略该变量时，[无接触逐步对照](../../tests/mp-simulation.spec.ts)使用当前模块作基线。

**弱网脚本的已知失败**。运行 `npm run test:online -- --jitter` 可复现。[旧脚本](../../scripts/test-online.mjs)在注册前用旧构建 ID 请求票据，预期 409，V2 先检查账号并返回 401。脚本在注入网络扰动前退出，`--full` 和 `--touch` 也共用这段前置检查。V2 端到端弱网验证仍待补齐。

### 本地证据与待验范围

2026-12-16 入场回归的证据在外层 `work/playtests/race-polish-20261216/grid/`。双端系统 Chrome 使用本地权威服务，客人模拟 844×390 横屏、早期 HUD、缺少 `Element.checkVisibility`。倒数图片解码失败后双方回房，再赛时额外隐藏客人画布 1800 ms。`final-playwright.log` 记录最后一席发送回执后，房主和客人分别在 1021.3 和 1022.5 ms 显示「3」，在 1019.2 和 1017.1 ms 调用首声播放。两端均完整触发四次提示。音频取证记录浏览器播放调用，扬声器输出延迟和公网设备差异待验。[双端用例](../../tests/room-chat.spec.ts)

2026-12-16 的本地验证保存在外层工作区 `work/playtests/mp-kartsim-20261216/integration/`。结果只覆盖所列输入和环境。

| 证据 | 已核对的结果 |
| --- | --- |
| `gate.log` | 计时赛与多人 140 ms、700 ms 漂移逐步对照，松油后恢复再触发小喷。两种内核各自复跑 20 张图的圈门记录 |
| `catalog-runtime.log` | 1424 辆车按八席分组轮换赛道，每车跑 1200 步、恢复五份快照。7120 份快照中位长度 1291 字节，P95 为 1339 字节 |
| `mixed-routes.log` | 20 张图各跑八辆不同的车，160 辆次完赛。`mine_S03` 的棉花糖 C1 曾复位四次，原因是联机旧内核对正常路面下方的复位面做了第二次判定 |
| `mine-hits.log`、`mine-fixed.log`、`mine-all.log` | 分离两种内核的复位面判定后，20 图混合八车共 160 辆次全部完赛、零复位。单人、权威端和本车预测在矿山正常路面与实际复位面两处均一致 |
| `final-race.log` | 两个独立 Chrome 客户端走本地服务完成城镇运河三圈，成绩 149936 和 151986 ms，双方结算一致，再赛和新建房间通过 |

2026-12-15 的证据保存在外层工作区 `work/playtests/multiplayer-v2-20261215/`。以下路径相对该目录，实装画面取自 `client/`。

| 证据 | 已核对的结果 |
| --- | --- |
| `client/tests-expanded.log`、`client/expanded.json`、`catalog-expansion/duel.json` | 六组定向测试 48/48 通过。构建 ID 为 `9911e228cf2b717933702ef8378a5e90e3871717d833178ab09ae83bdc5b9805` |
| `catalog-expansion/tracks.tsv`、`catalog-expansion/vehicles.tsv` | 逐图放行和排除原因、模型顶点数、车参来源、发车覆盖 |
| `client/capture-expanded.log`、`client/real-room-667.png`、`client/real-race.png` | 一个 Chrome 触控模拟端加七个脚本 WS 客户端，矿山八席发车、转屏、刷新和退赛 |
| `client/pair-expanded.log`、`client/pair-contact.png`、`client/sqlite-expanded.json` | 两个 Chrome 进程在运河确认碰撞和重连，房主三圈 152408 ms、10 XP，客人超时、0 XP。脚本记录结果后在关闭阶段退出码为 143 |

仍需独立核验实体手机、香港公网八名真人连续长赛、五房四十人并发实跑、全部 186 图和全车型组合完赛。车车碰撞是本项目的联机规则，与 GF3044 原生碰撞的逐步 oracle 对照仍待完成。

## 部署与切换

合入 GitHub `main` 后，自动发布器按安装时固定的模板分别构建并发布两站。Pages 只接收静态计时赛。香港站使用同一版联机前端、服务端和清单，候选版本在旧实例排空后切换。两站可能暂时处于不同版本。发布操作以部署器分支的 `deploy/auto/README.md` 为准。

香港宿主机由单个 Node 服务实例使用本地 SQLite 和回放目录。切换时须由旧实例释放数据库后再由新实例执行启动恢复。[服务配置](../../server/main.ts) · [数据库路径检查](../../server/database.ts)

| 配置 | 本机默认值 | 用途 |
| --- | --- | --- |
| `HOST`、`PORT` | `127.0.0.1`、`14080` | 本机同时提供站点、API 和 WebSocket |
| `PUBLIC_ORIGIN` | `http://127.0.0.1:<PORT>` | 香港站为 `https://kart.yicong.me`，用于同源校验 |
| `ROOM_LIMIT` | `5` | 允许设置为 1–5，单房上限 8 人 |
| `RACE_DATA`、`ACCOUNT_DB` | `race-data/`、`RACE_DATA/accounts.sqlite` | 私有回放目录和 SQLite 文件，均放在公开站点目录之外 |
