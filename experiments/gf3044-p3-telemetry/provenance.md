# P3563 实机 trace provenance

状态：P3-A 实机取证进行中。GF3044 客户端仍卡登录验证码，P3563 作为
行为代理；**P3563 的 RVA/字段偏移不能当作 GF3044 的 oracle**。

## 选定客户端

| 项 | 值 |
|---|---|
| 客户端 | 国服P3563_专版启动器 |
| 可执行文件 | `C:\Users\iDiot\Documents\跑跑卡丁车单机版\国服P3563_专版启动器\game\KartRider.exe` |
| 文件大小 | 8,718,304 B |
| SHA-256 | `93f6b26f4b57cc8ad27c1794a959c7c242e0fdffd06e870438d488042e6c5a36` |
| 启动方式 | `game\启动P3563.cmd`（设置 dotnet8 + `__COMPAT_LAYER=RunAsInvoker`）或 `Launcher.exe` |
| 启动器版本 | 261109 |
| 客户端版本 | 3563 |
| 登录证据 | `game\testLog.txt` 连续出现 `login1` / `login5` |
| 进程 | `KartRider.exe` pid 23252（32 位，非提权） |
| 模块 | `KartRider.exe` base `0x400000`，size `22,908,928` |
| 会话 | RDP session 2（Microsoft Remote Display Adapter），游戏窗口 1602×927 @ (2,0) |

## 多版本实测对照

| 版本 | 启动方式 | 结果/卡点 | 结论 |
|---|---|---|---|
| 国服GF3044_经典画面版 | `Launcher.exe` | 登录卡“验证码输入错误/服务器错误”，`testLog` 不出现新 login | 放弃；GF3044 实机 oracle 仍缺 |
| 国服GF3229_宽屏版 | WMI 启动 `game\KartRider_GF_3229\Launcher.exe`，`RunAsInvoker` | 自动登录成功（`testLog` 13:42:58 新增 login1/login5），画面正常；但进程提权，非管理员 Frida 无法 attach；直启 `KartRider.exe` 只到 Login | 可人工玩，当前不可注入 |
| 国服P3415_Launcher_V2 | 复用 P3563 的 dotnet8 运行时 | 先弹“发现新版本”；拒绝更新后弹“游戏文件校验失败，是否修复游戏文件?” | 卡更新/修复 |
| 国服P3563_专版启动器 | `game\启动P3563.cmd` | 自动登录成功，RDP 不白屏，进程非提权、Frida 17.28 可 attach | **选定为 P3-A 取证端** |
| 深海之城 | 直启 `game\PPKartRider_2020_Client\KartRider.exe`，`RunAsInvoker` | `testLog` 出现 login1/3/4/5，窗口 1024×768；dxcam 全白 mean=255（D3D9） | RDP 白屏，阻塞 |

## 直线加速 trace（已入库）

| 项 | 值 |
|---|---|
| 场景 | 城镇 高速公路，计时赛/个人赛，标准速度 S7 |
| 车辆 | 光明骑士 迅（P3563 车库；该客户端没有 cotton6） |
| 输入 | F5 起步；3.0–28.0 s 全油门 Up；实际 trace 覆盖起步后 15.15 s |
| 采集工具 | `capture_p3563.py` + `hook_p3563.js`（Frida 17.28 Python API） |
| 采集时间 | 2026-12-10 14:26:04–14:26:24（Asia/Shanghai） |
| 原始文件 | `C:\Users\iDiot\gf3044-p3\straight_town_snap2.jsonl`，12,957,878 B |
| 原始 SHA-256 | `3df3bd09b4ce86b31bfda0a5e459622def9bdf1bc168b9417b8a344cf8685ea5` |
| 入库压缩文件 | `experiments/gf3044-p3-telemetry/capture/straight_town.jsonl.gz`，949,034 B |
| 压缩 SHA-256 | `ef62c712cd62197a131143fc01399862e28ce605a925793aa5cb237d883f7056` |
| 行数 / 快照 | 7,738 行 / 154 个 4 KiB 快照（每 50 个 2 ms 子步） |
| markers | `capture/straight_town.markers.jsonl` |
| 峰值速度 | 56.213 m/s = 202.37 km/h（F5 后 14.875 s） |
| 首碰 | 峰值后立即 56.21→24.11 m/s，位置 `[143.902, 810.156, 26.850]`；第一处左弯撞墙 |

字段自校验（直线段）：`v_fwd` 对 `dot(vel,fwd)` 最大误差 3.7e-6；
`speed` 对 `|vel|` 最大误差 3.5e-6；位置积分平均误差 0.00144 m，
最大 0.056 m（碰撞瞬间）。

## 城镇高速角 11 提前起漂 trace（已入库）

| 项 | 值 |
|---|---|
| 场景 | 城镇 高速公路，计时赛/个人赛，标准速度 S7 |
| 车辆 | 光明骑士 迅（P3563 `Set_Kart 1636`；无 cotton6） |
| 驱动 | `capture_p3563.py --drive village_R01_ai1.path.json`：官方 `village_R01_1.kap` 赛车线，34 m/s 巡航；s>=3350 全油门下坡，route s>=3546 时按 Web `downhill-early` 时序 Right+Shift |
| 采集时间 | 2026-12-10 15:15:42–15:17:30（Asia/Shanghai） |
| 原始文件 | `C:\Users\iDiot\gf3044-p3\corner11_run3.jsonl`，12,138,480 B |
| 原始 SHA-256 | `1a55d1140f47ceb8bf5e0ae469e92832005969ce47511ba8115f562a53b8525c` |
| 入库文件 | `capture/corner11.jsonl.gz`，1,528,105 B，SHA-256 `ebe2cd59…64b2e2` |
| 驱动日志 | `capture/corner11.drive.jsonl.gz`，SHA-256 `53905abb…fe54e2` |
| 摘要/窗口 | `capture/corner11.summary.json`、`capture/corner11.window.jsonl`（20 Hz 切片） |
| 起漂点 | route s=3549.28，离中线 +0.09 m，速度 65.445 m/s = 235.6 km/h，侧滑 −8.5° |
| 首碰 | 起漂后 +0.439 s，route s=3565.44，外侧 13.98 m，世界速度 59.34 m/s，纵/横速度 26.98/−52.85 m/s，地面侧滑 −63.0°，yaw_rate −3.89 rad/s，速度单帧损失 30.30 m/s |
| 碰后 | 反弹回 route s≈3533.8，15.2 m/s；未无限坠落 |

与 Web `web-downhill-early` 对照（`work/playtests/BV1aXfJBREz6/...`）：
Web 起漂 route s=3546.0、66.1 m/s；首碰 s=3563.8、外侧 13.5 m、
纵/横速度 37.3/46.9 m/s、hits=1。P3563 首碰比 Web 晚 1.6 m（0.04%）、
横向偏移大 0.48 m、时间晚 0.44 s vs 0.48 s（同量级）。**P3563 原版同样碰墙**，
因此“Web 在角 11 碰墙”本身与 P3563 代理一致；GF3044 是否不同仍需 GF3044
运行时才能判定。

## 采集接口

- `hook_p3563.js`：hook VA `0xB53F80`（横向力/trigger/surface 核）与
  VA `0xB48960`（漂移按下/松开入口）；入口签名
  `55 8b ec 83 ec 0c 89 4d fc ...`。
- `capture_p3563.py`：`--pid` attach，输出 JSONL；每个 `p3563` 行含
  `ms/this_/dt`、位置/速度/朝向、漂移状态、spec 标量、三行 surface 记录；
  每 `--snap-every` 个调用附带 `this+0x0..--snap-size` 的十六进制快照。
- `input_drive.py`：`SendInput` 键序回放，输出 `markers.jsonl`；markers
  与 hook 使用同一个 Windows `Date.now()` 毫秒时钟。

## 未验证项 / 阻塞

- GF3044 实机未取得：登录验证码阻塞；本 trace 是 P3563 代理。
- P3563 无 cotton6；车辆参数与 Web cotton6 不同，A/B 只能作行为/趋势对照。
- `+0x728/+0x734/+0x740` 在 P3563 是属性句柄（由 `0x7136F0` 解析），
  不是可直接读的 float；漂移 trace 里需用 `trigger_timer/linger` 或
  getter 结果回填。
- `+0xAE0` 是 denormal，不是 P3563 横向速度；横向速度用
  `dot(vel, +0xAC4)`。
- `+0x660` 不是可用 mass；力公式用 `+0x9F0 = 980.0`（weight）。
