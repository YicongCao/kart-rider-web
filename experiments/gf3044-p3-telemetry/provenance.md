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
横向偏移大 0.48 m；自各自起漂计，P3563 首碰 0.439 s、Web 0.48 s，
约早 0.041 s（同量级）。**P3563 原版同样碰墙**，
因此“Web 在角 11 碰墙”本身与 P3563 代理一致；GF3044 是否不同仍需 GF3044
运行时才能判定。

## DriveCameraman 相机实机 trace（CAM-D02/D05 证据）

P3563 的相机类名与 GF3044 不同。GF3044 的 `0xA74850` 注册的是
`ChaseCameraman`；P3563 比赛中实际每帧调用的是 **`DriveCameraman`**，
`ChaseCameraman`（vtable `0x125AC3C`）在 6 s 行驶窗口内调用数为 0。
因此本组数据只能作为行为代理，**不能把 P3563 的地址/字段直接当成
GF3044 相机 ABI**。

| 项 | 值 |
|---|---|
| 客户端 | 国服P3563_专版启动器，`KartRider.exe` SHA-256 `93f6b26f…c5a36`，size 8,718,304 B |
| 进程 / 模块 | pid 11904，32 位，非提权；base `0x400000`，module size 22,908,928 B |
| 会话 | RDP session 2，窗口 `PopKart Client` 1602×927，dxcam 可见真实 3D 画面 |
| 赛道/模式 | 城镇 高速公路 `village_R01`，计时赛（单人，无交通车），标准速度 S7 |
| 车辆 | 光明骑士 迅（P3563 车库；客户端没有 cotton6） |
| 相机类 | `DriveCameraman`：注册 wrapper `0xB90540`，factory `0xB901F0`，ctor `0xB85E20`（对象 `0xF0` B），vtable `0x125ABF8` |
| 每帧 update | `0xB85FB0`（RVA `0x785FB0`），vtable slot 10；签名 `55 8b ec 81 ec cc 03 00 00 56 57 89 4d fc c7 45` |
| update 调用约定 | `ECX=this`，栈参 `[esp+4]=now_ms`，`[esp+8]=out_pos*`，`[esp+0xC]=out_orientation*`，`[esp+0x10]=out_fov*` |
| update 频率 | 早期计数 245 次 / 6 s ≈ 40.8 Hz；本次入库窗口实测 32.1–32.7 Hz |
| vtable/实例 | `camera_vtable.json` 记录 32 个槽的地址/RVA/首 3 条指令；观测实例 vtable 与静态 vtable 一致 |
| 采集工具 | `camera_hook.js` + `capture_camera.py`（Frida 17.28 Python API，只读） |
| 对齐方式 | 相机行、`p3563` 车辆行、input/marker 行共用 Windows `Date.now()` 毫秒时钟；`window_trace.py` 按 `ms` 切片 |
| 入库时间 | 2026-12-10 19:18–19:27（Asia/Shanghai） |

相机输出字段（每行 `kind=camera`）：`now`（游戏毫秒）、`pos`（`out_pos` 3×f32）、
`orientation`（`out_orientation` 9×f32，行优先）、`fov`（`out_fov`）、
`inst`（`this+0x00..0xEF` 原始十六进制）、`tail`（`this+0x90..0xEC` 的 24 个 f32）、
`flags`（`+0xC8/+0xCC/+0xD0/+0xD1/+0xB8..+0xEC` 原始值）。
同窗口另有 `kind=p3563` 车辆行（位置/速度/朝向/漂移状态/surface 记录），
以及 `kind=driver` 或 `kind=input` 的输入/路线行。

实测字段语义：

| 偏移 | 含义 | 首帧实测 |
|---|---|---|
| `+0xAC/+0xB0/+0xB4` | 缓存的相机世界坐标 | `[143.627, 515.194, 29.850]`，与 `out_pos` 相同 |
| `+0xB8` | 缓存 FOV | `91.3085`，与 `out_fov` 相同 |
| `+0x9C/+0xA8` | 近似单位四元数的 x/w 分量（y,z=0） | `0.0004604 / 0.999657`，尚未定名 |
| `+0xC8/+0xCC` | update 时间戳/上一帧时间戳；仅在时间跳变时写入 | 起步时为 0 |
| `+0xE4/+0xE8` | ctor 常量 | `0.13 / 800.0` |

`out_orientation` 的 9 个 f32 是正交 3×3 矩阵。实测三行依次为
**left、back、up**（世界坐标 X 横向、Y 前进、Z 高度）：
起步时 row0≈`[-1,0,0]`、row1≈`[0,-0.968,0.247]`、row2≈`[0,0.247,0.969]`。
因此 `forward = -row1`，pitch=`asin(forward.z)`，yaw=`atan2(forward.x, forward.y)`，
roll=`atan2(-m02, m22)`。漂移段相机 yaw 从 −0.2° 摆到 −45.2°，
与同帧 kart `fwd` 的航向一致；下坡段 pitch 随坡面变化。

| 场景 | 文件 | 原始 JSONL / SHA-256 | gzip / SHA-256 | 摘要 |
|---|---|---|---|---|
| 直线加速 | `camera_straight.jsonl.gz` | 1,790,842 B / `fe945be5…fc1944` | 124,177 B / `8a897a2f…82a505` | 289 相机行 / 9.002 s；含 3.5 s 倒计时 + 5.5 s 全油门；峰值 55.27 m/s；FOV 恒 91.3085；yaw −0.05°；pitch −16.82…−14.30° |
| 漂移入弯 | `camera_drift-entry.jsonl.gz` | 1,004,270 B / `0450fc80…7ed261` | 117,081 B / `f71315c0…a79bc4` | 157 相机行 / 4.875 s；1.22 s Shift+Right，1.59 s 松 Shift；yaw 0→−45.16°，roll 0→−9.28°，pitch −12.11…−15.78° |
| 漂移松开 | `camera_drift-release.jsonl.gz` | 1,004,047 B / `a6ef376d…5ef422` | 135,445 B / `a4ee2696…c0adf4` | 154 相机行 / 4.782 s；覆盖松 Shift 与反打方向；yaw 仍到 −45.16°，随后回正 |
| 角 11 下坡 | `camera_downhill.jsonl.gz` | 1,885,700 B / `8147bb60…584646` | 271,317 B / `1cc447d3…d54ced` | 293 相机行 / 8.971 s；s≈3273→3517，高度 72.9→30.9 m，峰值 67.25 m/s；下坡 yaw≈88–96°、pitch +1.6…−0.7°；随后角 11 漂移使 yaw 摆到 −156.7°、pitch 15.1° |

四组场景 FOV 均恒为 `91.3085`（min/max 差 < 4e-5），本窗口未观察到
FOV 随速度/漂移/boost 变化。相机相对 kart 的偏移（投影到 kart 前向/横向/世界 Z）：
直线 behind 4.72–6.22 m、height 3.00–3.29 m；下坡 height 2.47–6.26 m，
漂移时横向偏移最大 6.48 m。该统计在 `camera_*.summary.json` 中。

未验证：

- GF3044 `ChaseCameraman` 的 `0xA74850`/`0x1194904` ABI 尚未取得 GF3044 实机数据；
  P3563 的 `DriveCameraman` 只能做行为代理。
- 摄像机 agent 要求的 kart vtable slot 26 wide-view 返回值本轮未挂到；
  已确认 P3563 相机 vtable slot 26（`0xB888A0`）是 `xor eax,eax; ret`，
  但这不是 kart 对象的 wide-view 槽。
- 本轮未录制视频；逐帧相机/车辆 JSONL 与 dxcam 静态截图（`race_hw.png`、
  `ready.png`）为证据。漂移场景 2.56 s 有一次速度 38.5→16.7 m/s 的
  路缘/墙接触，但未停车，随后恢复到 27.7 m/s；切片已在接触前覆盖入弯，
  松开窗口保留接触后的回正过程。

## 城镇钟楼 `village_I01` 整圈尝试（COL-C06 证据，未完成单圈）

| 项 | 值 |
|---|---|
| 场景 | 城镇 钟楼 `village_I01`，计时赛，标准速度 S7，练习/个人计时 |
| 车辆 | P3563 车库当前车（与 straight/corner11 同一会话；trace 不编码车名） |
| 进入路径 | 正常离线启动器 → 计时赛 → 城镇 钟楼 → 开始（F5） |
| 驱动 | `capture_p3563.py --mode lap` 纯追踪，`village_I01_ai1.path.json`（官方 KAP 首圈 800 m 切分），巡航 30 m/s，无漂移脚本、无内存写 |
| 采集时间 | 2026-12-10 17:22:33–17:23:49（Asia/Shanghai） |
| 原始文件 | `C:\Users\iDiot\gf3044-p3\bell_lap2.jsonl`，60,039,492 B |
| 原始 SHA-256 | `1207671692c8568944b2d572736b81984f75dbc76d86483adf48d069979019bb` |
| 入库 trace | `capture/bell_lap2.jsonl.gz`，6,928,331 B，SHA-256 `a656950ec1119641ee8a3d02050d4551a75cebe3ffe037ad9d91d6f9cb824224` |
| 驱动日志 | `capture/bell_lap2.drive.jsonl.gz`，40,373 B，SHA-256 `2247d1169e76565a7f9aa1cb3ac8fd8f66d5aea69b3aceb7c58a3b18f802522f` |
| 摘要 | `capture/bell_lap2.summary.json`（`summarize_lap.py` 生成） |
| 截图 | `capture/bell_lap2_start.jpg`（起跑前 UI）、`capture/bell_lap2_reset.jpg`（复位后 0 km/h，均为 1280px JPEG） |
| 行数 / 时长 | 6,623 帧 / 76.066 s；surface 0 全部 6,623 帧 |

关键事件（`summary.json` 的 `discontinuities`，时间相对 trace 起点）：

| 尝试 | 上层记录点 | 落至下层 | 定点复位 |
|---:|---|---|---|
| 1 | t=53.847 s，route s=1495.56，h=33.035 m，28.67 m/s | t=54.439 s，route s=648.30，h=27.029 m，38.63 m/s | t=55.532 s，route s=1283.31，h=17.124 m，0 m/s |
| 2 | t=63.347 s，route s=1495.56，h=33.034 m，31.78 m/s | t=63.969 s，route s=648.22，h=27.083 m，40.74 m/s | t=65.033 s，route s=1283.31，h=17.124 m，0 m/s |
| 3 | t=72.846 s，route s=1495.56，h=32.971 m，32.17 m/s | t=72.847 s 先切到 s=649.56、h=33.038 m、32.48 m/s；t=73.473 s 降至 s=648.14、h=26.352 m、41.31 m/s | t=74.534 s，route s=1283.31，h=17.124 m，0 m/s |

三次复位的世界坐标完全相同：`[283.658, 774.259, 17.124]`；
复位后 2 s 内最大速度 0.117 m/s、位置跨度 <0.011 m（`final_2s`）。
`completed_lap=false`。第一次起步在 F5 后约 4.4 s（t=4.409 速度 >1 m/s），
前 26 s 的两个 route s 跳变（t=26.188 / 26.813）发生在 h=13.29 m 的地面
重叠段，属于 route 投影在同一 XY 的自交段切换，不是游戏复位；只有上表
三次“h≈33 → h≈27 → 定点 h=17.1”是钟楼坡/桥面事件。

第二轮 `bell_lap3`（巡航 24 m/s）在同一坡面再次出现相同落层与复位，
原始 61 MB 未入库，SHA-256 前缀 `e564af2d86b5…`。结论：P3563 在城镇钟楼
坡/桥面不会把车辆抬升到上层路面，而是落至下层并触发固定检查点复位；
该行为在 3/3 次尝试中可重复。**这是 P3563 行为代理证据，不是 GF3044
bit-exact oracle；GF3044 同段仍需自身实机。** 本轮未采集 pick/碰撞法线，
需要碰撞 hook 才能把“未抬升”归因到 pick 结果还是地面高度采样。

同段 90 s 录屏与派生素材（工作区相对路径）：

- `work/playtests/gf3044-bell-canal-2026-12-10/raw/bell_video_20261210_210624.mp4`：
  90.00 s、1920×928、30 fps，SHA-256 `a46b700d3108337b682b11f9102b139033b944f406e1458df6678866cc4dbe26`。
- `work/playtests/gf3044-bell-canal-2026-12-10/clips/bell_tower_54-74s.mp4`：
  54–74 s 裁切，SHA-256 `8073f93eb08db8456bb4ce8cf16945f7254fa8ca0985bbd8415e59329e9a8486`；
  可见上层屋顶/钟楼侧面、落层与两次复位。
- `stills/bell_video_39.8s.png`、`40.2s.png`、`40.6s.png`：
  `bell_lap2` 的 39.6–40.8 s “木屋/木路”段抽帧。实际画面是土路直行、
  车速 100–110 km/h，未见漂移或胎痕，也未见木屋进出；不能作为“柏油路漂移
  到木屋通行”的有效证据。
- `stills/bell_58s.png`、`59s.png`、`60s.png`、`70s.png`：复位前后与第二次
  复位。红白坡段只记录失败路线，不是成功通过。

结论：现有视频足以说明钟楼坡面的失败/复位，不足以证明车辆能正常过坡；
胎痕、木屋进出与落地仍缺，需要另一次正常入口的漂移驾驶采集。

## 城镇手指 I02 / 城镇运河 I04 正常练习整圈（TRK/COL 证据）

两图均从正常练习计时赛入口进入，P3563 客户端、标准速度 S7、个人计时，
LapDriver 以 30 m/s 巡航纯追踪官方 KAP 赛车线，无漂移脚本、无内存写。
两圈都跑过起终点线并触发 route 投影回绕；`summarize_lap.py` 的
`completed_lap` 字段目前是固定 `false` 占位，不作为失败判据，以
driver `lap complete` marker + `lap_line_wraps` 为准。

| 项 | 城镇 手指 `village_I02` | 城镇 运河 `village_I04` |
|---|---|---|
| 进入路径 | 练习计时赛 → 城镇 → 城镇 手指 → F5 | 练习计时赛 → 城镇 → 城镇 运河 → F5 |
| 车辆 | P3563 当前车（房间该图无记录，未单独读车名） | P3563 当前车；I04 房间显示 **刀锋 V1** |
| 采集时间 | 2026-12-10 20:03:49–20:04:59 | 2026-12-10 20:08:31–20:09:34 |
| 原始 JSONL / SHA-256 | 63,106,949 B / `b6eebf99…2af0be` | 57,070,669 B / `63993a01…3d11f7` |
| 入库 trace / SHA-256 | `capture/i02_lap.jsonl.gz`，8,149,616 B / `258070eb…eecf5d` | `capture/i04_lap.jsonl.gz`，7,357,149 B / `cc0aa4f9…9cce0d` |
| 驱动日志 / SHA-256 | `capture/i02_lap.drive.jsonl.gz`，39,181 B / `4a4c072b…9614a1` | `capture/i04_lap.drive.jsonl.gz`，30,889 B / `0c650c7b…fd5ff8` |
| 摘要 | `capture/i02_lap.summary.json` | `capture/i04_lap.summary.json` |
| 时长 / 去重帧 | 70.474 s / 7,020 行 | 62.880 s / 6,157 行 |
| driver 完成 | `driver lap complete s=1696.1`；route 回绕 2030.33→0（t=68.504 s） | `driver lap complete s=1650.3`；route 回绕 1664.58→0（t=61.253 s） |
| 峰值速度 | 33.797 m/s（t=62.474 s） | 34.094 m/s（t=6.720 s，起步直线） |
| 最大高度 | 11.271 m（t=52.317 s） | 19.286 m（t=55.848 s，运河拱桥段） |
| 投影不连续 | 2 次 `stacked_route`（t=22.908 / 44.910，route s 跳 127.75 / 145.83 m，地面位移 0.43 / 0.23 m）——同 XY 叠层投影，不是游戏复位 | 0 次 |
| surface | 全 0 | 全 0 |

城镇运河这圈在 t=55.848 s 达到 19.286 m 桥面高度，随后正常回到 15.846 m
起终点高度，未出现 P3563 的自动复位；这为“拱桥应抬升车辆”提供了
同版本正例。I02 的两次 route 投影跳变只发生在重叠路线的 XY 自交段，
高度只变化 0.02/0.006 m，不能当作穿模或传送证据。

两圈均未触发 surface 1/2；本轮未做草地/冰面切出，surface 1/2 仍只有
“未触发”证据，不能用 0 值冒充。

## QA decbed26 小喷 / N2O P3563 代理

输入来自测试部 QA 候选
`origin/feat/gf3044-drift-release@decbed26a05d07b80e919fc66c7ca0b72a26426f`
的对齐包；P3563 只回放同一组键沿，不修改物理、不写进程内存。

| 项 | 值 |
|---|---|
| 客户端 | 国服P3563_专版启动器，非提权；`KartRider.exe` pid 11904 |
| 客户端 SHA-256 | `93f6b26f4b57cc8ad27c1794a959c7c242e0fdffd06e870438d488042e6c5a36` |
| 模块 | `KartRider.exe` base `0x400000`，size 22,908,928 B；Frida 17.28.0 |
| 会话 | RDP session 2；hook `0xB53F80` + `0xB48960`，两者签名匹配 |
| 场景 | 城镇高速公路 `village_R01`，S7 标准速度，单人计时练习 |
| 车型 | `Set_Kart=1636`（光明骑士 迅）；**不是 QA 的 cotton6** |
| 进入路径 | 正常离线启动器 → 城镇高速公路 → 开始；CUA 点击“开始 (F5)”确认赛时推进 |
| 对齐工具 | `capture_p3563.py --mode qa_decbed26_linked/single` + `QaProxyDriver` |
| 时钟 | hook/车辆行用 Windows `Date.now()`；驱动日志另存 `perf_ns`、计划与实际发送时间 |

### linked 三连漂

| 项 | 值 |
|---|---|
| 采集时间 | 2026-12-10 22:30:57–22:31:06（Asia/Shanghai） |
| 原始 JSONL / SHA-256 | `C:\Users\iDiot\gf3044-p3\qa_linked_20261210_2231.jsonl`，8,456,739 B / `630e2b2b37707794e48b5ed54883afeb783ce8284c06125aa5b92b5878465e83` |
| 入库 trace / SHA-256 | `capture/qa_decbed26_p3563_linked.jsonl.gz`，1,169,702 B / `42edef379f970149fc03724cfa40a121db57efcd6ec58566d06fe3fdf6a01b3a` |
| 驱动日志 / SHA-256 | `capture/qa_decbed26_p3563_linked.drive.jsonl.gz`，1,402 B / `6f3b0b3947f2882713d57cfb86fd092f2384f49ca9bb0a5bbf004a4f351fb020` |
| 摘要 | `capture/qa_decbed26_p3563_linked.summary.json` |
| 行数 / 时长 | 4,362 个 `p3563` 行 / 8.566 s；172 个 4 KiB 快照 |
| 输入 | 三循环，方向 `left/right/left`；每循环方向 100 ms、方向松开后 10 ms 松 Shift、再 20 ms 松油门、10 ms 补油、20 ms 采样 |
| 轨迹 | 速度门 36.22 m/s；三循环起点约 `t=1.936/2.593/3.249 s`（t0 为第一脚油门） |
| 可见点火 | 仅循环 1：约 `t=2.16–2.56 s` 有黄色尾部加速焰；循环 2/3 在 60 fps 视频中未见第二/第三束焰 |
| 速度不连续 | `t=4.410 s` 27.54→18.91 m/s（约 -8629 m/s²），位置 `[129.752, 662.029, 26.862]`；后段贴墙/撞墙，不能归因于 WASM |

首油后约 `t=0.6–1.0 s` 另见一束黄色焰，可能是起步/初段加速；它未计入
三循环小喷计数。

**结论：P3563 代理在本次同键沿只产生 1 次视频可见点火，没有复现 QA Web
WASM 的 3 次小喷。** P3563 未恢复原生 mini/N2O 标志，所以不能仅凭视频
断言“内部小喷次数=1”；这里记录的是可见焰计数。循环 2/3 之后的高速
不连续也限制了这条曲线的可比较性。

### 单漂 + Ctrl

| 项 | 值 |
|---|---|
| 采集时间 | 2026-12-10 23:07:20–23:07:32（Asia/Shanghai） |
| 原始 JSONL / SHA-256 | `C:\Users\iDiot\gf3044-p3\qa_single_clean_20261210_2300.jsonl`，10,996,094 B / `e5f101e74e7624d5344f376a2475ec847455de2ffe3326f158f6285a1f161089` |
| 入库 trace / SHA-256 | `capture/qa_decbed26_p3563_single.jsonl.gz`，1,400,251 B / `8d65bacf084719fafa21eae5f48bd37b4d33be9a9121a0d432d3f197b9cbf8d8` |
| 驱动日志 / SHA-256 | `capture/qa_decbed26_p3563_single.drive.jsonl.gz`，1,009 B / `1364efa1735cad564d474132a45ea625ce55f424f5c2e06bb5768f1b177887a0` |
| 摘要 | `capture/qa_decbed26_p3563_single.summary.json` |
| 行数 / 时长 | 5,672 个 `p3563` 行 / 12.191 s；227 个 4 KiB 快照 |
| 键沿 | 首油 `0.029 s`；Right `5.280 s`；Shift `5.313 s`；Shift 松 `5.655 s`；Right 松 `5.905 s`；Left `5.937 s`；Left 松 `6.625 s`；油门断/补 `6.655 s`；Ctrl `6.717–6.780 s`（实际 perf 时间，均相对 t0） |
| 漂移 | Shift 后 `drift_input=1`，松方向后仍保持 `linger≈0.259 s`；`t=5.689 s` 入口状态为 `drift_input=1`、速度 54.59 m/s |
| HUD 槽 | Ctrl 前槽条已满（黄色 EX 条）；Ctrl 后仍满，未看到氮气加速焰 |
| 碰撞/停车 | `t=6.941 s` 速度 2.094→1.018 m/s（-1076.5 m/s²）；`t=7.064 s` 速度 <0.5 m/s，HUD 撞击计数 1 |

**结论：P3563 本次单漂段槽条确实满，但 Ctrl 到达时车辆已在撞墙减速，
松开 Ctrl 后速度继续降到 0，未观察到 N2O。** 这不是“P3563 不支持 N2O”
的证据，只是本轮输入在 P3563 的该车型/该路段上先发生碰撞；GF3044 同版
实机仍未取得。该结果不能替代 Web QA 的 `singleDriftN2O` 满槽/消费验收。

证据图（仓库内，均 1280px JPEG）：

- `capture/qa_decbed26_p3563_linked_mini.jpg`：循环 1 的黄色点火焰。
- `capture/qa_decbed26_p3563_single_gauge.jpg`：碰撞后满槽、速度 0、撞击计数 1。

60 fps 全屏 MP4 留在采集机，不入库：

- `C:\Users\iDiot\gf3044-p3\qa_linked_20261210_2231.mp4`，59,622,166 B，
  SHA-256 `57e4a350453696e98193a8e40d0f783180baa6c35a0406eaeb3b46821120f135`。
- `C:\Users\iDiot\gf3044-p3\qa_single_clean_20261210_2300.mp4`，53,145,941 B，
  SHA-256 `ffc98f8d5653d72abbbd4d8331ccab4a55df8c53e612f38794e8d1509fe7ab7d`。

## GF3044 同版启动重试（2026-12-11 00:14–00:28）

| 项 | 值 |
|---|---|
| 客户端 | `C:\Users\iDiot\Documents\跑跑卡丁车单机版\国服GF3044_经典画面版\game\KartRider_GF_3044` |
| `Launcher.exe` | 3,908,096 B；SHA-256 `52d7e51e02d0982dff45e85239f9b87b4740c4669566669f22929d00d27ba401` |
| `KartRider.exe` | 7,713,368 B；SHA-256 `7414a3c884929217cb4662e682184c4109218505cfbd22a8cbfb2e03b38ecad1`（invoker；`KartRider_orig.exe` 为 `1d167babcd78d57ffc27fe3a2960de11d2c5453da9e86059a3a8fd970dfb6f45`） |
| 启动器面板 | 正常打开，显示 `Version 标准`、`速度 3044`、`添加道具`、`启动游戏` |
| 启动器 stderr | `Process: ...\KartRider.exe`；`Profile: ...\Profile\cn\launcher.xml`；`Load server IP : 127.0.0.1:39312` |
| 操作 | 用 Windows 本机 CUA Driver（0.73.7）对「启动游戏」执行正常点击 |
| 结果 | 弹出模态错误「跑跑卡丁车已经运行了，请重试！」 |
| 原因 | P3563 `KartRider.exe` pid 11904 正在运行；GF3044 与 P3563 单实例互斥，不能并行启动 |
| 判定 | 本轮未取得 GF3044 同版实机；不是验证码/服务器错误。需要先关闭 P3563，再在独立时段重试；不能据此否定 GF3044 可用性 |
| 证据 | `capture/gf3044_already_running_20261211.jpg`（360×260 裁切，SHA-256 `2551d530364a515552e8765fefc1339cf45dc7ad7333902fb7848e3123eca281`）；Windows 原图 `C:\Users\iDiot\gf3044-p3\gf3044_already_running_error.png`（1920×928，2026-12-11 00:28:42） |

启动器第一次（23:53）在无窗口状态退出；第二次起可稳定复现面板与上述错误。
P3563 随后已恢复前台，未留下 GF3044 进程或按键保持。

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

- GF3044 同版实机未取得：本轮启动器可正常打开，但「启动游戏」因 P3563 已运行触发单实例互斥；验证码阻塞是历史记录，本轮未复现。所有 trace 仍是 P3563 行为代理。
- P3563 无 cotton6；车辆参数与 Web cotton6 不同，A/B 只能作行为/趋势对照。
- `+0x728/+0x734/+0x740` 在 P3563 是属性句柄（由 `0x7136F0` 解析），
  不是可直接读的 float；漂移 trace 里需用 `trigger_timer/linger` 或
  getter 结果回填。
- `+0xAE0` 是 denormal，不是 P3563 横向速度；横向速度用
  `dot(vel, +0xAC4)`。
- `+0x660` 不是可用 mass；力公式用 `+0x9F0 = 980.0`（weight）。
