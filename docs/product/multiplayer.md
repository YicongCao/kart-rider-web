# 双人邀请赛与静态计时赛

2026-12-15 · 双人邀请赛与静态计时赛分别构建。此处记录仓库代码，线上版本以各站实际发布为准。

| 入口 | 构建和运行方式 | 数据归属 |
| --- | --- | --- |
| [GitHub Pages](https://yicongcao.github.io/kart/) | `npm run build:time-trial` 生成 `dist-time-trial/`。保留单人练习和下载包，不依赖房间服务 | 计时赛纪录只存当前浏览器 |
| 本机 `http://127.0.0.1:14080/`，目标域名 `kart.yicong.me` | `npm run build:online` 生成 `dist-online/site/` 和 `dist-online/server.cjs`。`npm run start:online` 同时提供页面、房间 API 和 WebSocket | 单人纪录按站点隔离。对战只保存服务器确认的比赛数据 |

## 邀请与比赛

1. 从练习房点「双人对战」，或打开 `/?duel`。创建房间后复制邀请链接。另一人点开 `/?duel=六位房号` 或手动输入房号。房主离开时转交房主权限。等待和结算各有 15 分钟期限，空房回收。
2. 城镇运河 `village_I04`，棉花糖 SR `cotton6`，标准速度 `cn-s7`，三圈。两车位分别为皮蛋和宝宝。两车可以穿过对方，仍与赛道碰撞。双方的车、赛道和内核均加载完毕并准备后，服务器锁定起跑时刻，留 3.2 秒倒数。
3. 操作沿用[单人键位](../../README.md#键盘操作)和横屏触控。`R` 按当前路段复位。`Esc` 打开菜单、页面进入后台、手机转竖屏都会释放输入，联机计时继续。单人练习仍可暂停。刷新后从同一标签页恢复车位，浏览器限制自动播放时，下一次触控或按键恢复音乐。
4. 先完赛者切到对手视角。首车完赛后最多再等 30 秒，整局最多 10 分钟。按过线的 2 ms 子步排序，同一步并列。超时或中途退出记 DNF，结算展示成绩、差距、最佳圈。房主点「再来一局」回房，再次准备会分配新的比赛 ID。
5. 断线后保留本人车位 20 秒。发现断线时服务端清掉按键和排队输入。持续输入 500 ms 未续传也会释放。超过重连期限按退出处理。服务端模拟故障时本局无效，不发成绩。

## 时钟与信任边界

- [浏览器入口](../../src/online/client.ts)只在 `online` 模式按需加载。`POST /api/ticket` 校验同源、规则版本、WASM、场景和模拟代码摘要。票据有效期 10 秒，在 `/race` 的第一条消息使用一次。重连凭据按房号放在 `sessionStorage`。分享链接只有房号。
- [服务端](../../server/main.ts)按连接绑定车位。应用消息上限 1 KiB，每个连接每秒最多 120 条。输入只含类型、比赛 ID、递增序号、目标步和按键位。拒绝旧局、重复、超过 125 步窗口或格式不符的输入。无法由客户端指定车位、坐标、圈数或成绩。
- [共享模拟](../../src/online/simulation.ts)每车一个 RaceCore 实例，分别保有 24 MiB 线性地址空间。赛道、车参、起点和复位点由[场景打包器](../../scripts/duel-scene.ts)生成。服务端按单调时钟推进，用 `state.step × 2` 计算毫秒，`race.lap` 从 0 记录已完成圈数。倒数只保留最后一次输入状态，第一步持油门会触发当前内核的起步喷。尚未对齐原版倒数按键历史。
- 每 25 步发一份快照，正常为 20 Hz。每车 540 字节恢复数据，含本圈起始步号、复位按键和碰墙冷却。客户端恢复本车、[重放未确认输入](../../src/online/timeline.ts)，对另一辆车插值。比赛名次、提示音、圈时和结算依据确认帧。联机不使用单人调试参数替换物理。
- 恢复数据的版本为 2。RaceCore 会话内偏移 660 的四字节保存 `lap_start_step`，落在快照复制的 `[140, 668)` 内。旧版快照缺少起始步号，加载时拒绝。部署时客户端、服务端和 `duel.json` 使用同一次构建，历史回放使用对应旧版构建。
- [房间服务](../../server/rooms.ts)按比赛 ID 独占创建一份 JSON，记录双车实际采纳的输入变化、圈时、最终状态 SHA-256、赛果与构建版本。无票据、重连凭据或 IP。启动及每小时清理超过 7 天的赛果。写入失败时停止接收新房。房间保存在内存，进程重启无法续跑。

## 复验

Node.js 22.12 以上，安装 Chrome 或 Playwright Chromium。每次 `DUEL_OUTPUT` 使用新目录。`test:online` 启动独占回环端口，结束后关闭进程。`--full` 使用自动驾驶经浏览器键盘事件完成三圈。加 `--touch` 后第二辆车只走模拟触控。`--jitter` 在双向消息上加入 30–60 ms 延时，丢弃约五分之一的比赛快照并重复部分输入。

```bash
npm ci
npm run build:online
npx playwright test tests/duel-server.spec.ts tests/duel-simulation.spec.ts --workers=1
npm run test:online -- --jitter
DUEL_OUTPUT=test-results/canal npm run test:online -- --full --touch
node scripts/replay-online.mjs test-results/canal/races/<首局比赛ID>.json
node scripts/bench-online.mjs
```

保留相同提交的 `dist-online` 和依赖运行回放。回放比较 Node 与 Chromium 的逐步快照串哈希和圈门变化，并对照服务端落盘的每圈、成绩和最终状态。无效局不参与回放。

| 本地证据 | 结果 |
| --- | --- |
| `touch-final.log`、`replay-final.log` | 键盘 152,104 ms，667×375 模拟触控 157,402 ms。两端观赛、结算、再赛和重连通过，共 154,753 步，未写单人纪录 |
| `jitter-fix.log` | 模拟丢弃 27 份快照、重复 30 次输入。重连后对端观察到油门按下与松开，手势后音乐恢复 |
| `static-three.log` | 独立静态站 `/kart/` 无联机服务，运河三圈 150,326 ms。存档一次，自动回房后再次 F5 |
| `bench-initial.log` | macOS 回环、Node 26.13.1，每组 12 秒，1 / 2 / 4 个双人房分别占单核约 1.74% / 2.95% / 4.52%。最大积压 8 / 9 / 9 步。双端快照合计每房约 51.6 KB/s，未计协议开销 |

证据根目录为外层 `work/playtests/multiplayer-20261214/`。实体手机、香港端到端网络和实机同版轨迹仍待验证。首版不包含车车碰撞、自由选图、道具、公开匹配或跨场排行。

## 发布与回退

香港目标是已登记的 Lighthouse。首发拟开放一个双人房。部署前复核套餐流量、空闲端口、镜像、域名、隧道和候选版本。先取得生产变更确认。不要根据本机回环结果提高容量。

| 环境变量 | 默认值 | 部署约束 |
| --- | --- | --- |
| `HOST`、`PORT` | `127.0.0.1`、`14080` | 容器内监听 `0.0.0.0`，宿主只绑定回环 `14082` 或 `14083` |
| `PUBLIC_ORIGIN` | `http://127.0.0.1:<PORT>` | 线上为 `https://kart.yicong.me`，不带尾斜杠 |
| `ROOM_LIMIT` | `4` | 首发容器设为 `1` |
| `RACE_DATA` | `race-data/` | 位于站点目录外，宿主 `/srv/kart/races` 独立挂载 |

在干净的候选检出中依次构建两个站点。Python 3.11 以上可导出包含独立练习回退站、联机前后端、代理模板和校验清单的包。相同内容用硬链接去重，解压后只读使用。

```bash
npm ci
npm run build:online
npm run build:time-trial
node scripts/verify-time-trial.mjs
python3 scripts/pack-online.py "../kart-duel-$(git rev-parse HEAD).tar.gz"
```

1. 在香港校验整个包的 SHA-256，解到空的 `/srv/kart/releases/<40位提交号>/`。核对 `REVISION`，执行 `sha256sum --check --quiet SHA256SUMS`。公开站点文件须可读，目录可遍历。赛果目录权限为 `0700`。
2. 在发行目录执行 `sh stage.sh 14082`。脚本使用已有镜像 ID 和非特权容器，检查 `/api/health`，生成联机和单人代理配置。服务端包、赛果、配置均在公开目录之外。失败后先核对同名容器、标签和端口，保留原实例。
3. 首次部署确认目标路径不存在，再将 `nginx.conf` 放到 `/srv/kart/nginx.conf`，将 `kart-proxy.service` 放到 `/etc/systemd/system/`。执行 `systemctl daemon-reload`，`sh select.sh practice`，`systemctl enable kart-proxy.service`。独立 Nginx 只监听 `127.0.0.1:14080`。检查练习版发车、存档和回房，再执行 `sh select.sh 14082`。检查 `/api/health`、WASM、音频、建房、双端发车和重连。`.glb.gz` 由客户端解压。
4. 独立 Tunnel 仅映射 `kart.yicong.me` 到该回环站点。确认同名记录不存在后再用 `cloudflared tunnel route dns <专用隧道> kart.yicong.me` 添加路由。检查证书、HTTP 转 HTTPS、WSS 101、非法来源拒绝和两端整场。保持共享隧道、其他站点和 GitHub Pages 原状。
5. 升级前用 `docker kill --signal=USR2 kart-duel-14082` 停止新建、加入和再赛，允许在途局重连。等健康检查 `running` 为零，再选已验收的新端口。`sh select.sh practice` 可在联机后端不可用时直接恢复练习。切换脚本校验代理配置和页面，若失败则恢复先前指针。旧实例开始排空后须重新启动并核对 `accepting` 才能再次接入。保留历史发行目录与赛果，避免原地覆盖共享硬链接。
