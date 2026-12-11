# GF3044 P3-A Telemetry Provenance

本文件记录 P3-A 实机采集所用客户端、启动链和证据边界。地址/偏移只对已注明版本的二进制有效；不同客户端之间不得复用 VA、vtable 布局或结构体偏移。

## 2026-12-12 · GF3229 宽屏版客户横测

- 主机：`nvidia-yes`，RDP `rdp-tcp#0`，Session ID 2，用户 `iDiot`。
- 选定版本：**国服GF3229_宽屏版**（按 GF3229 → P3415 → 深海之城 → P3563 顺序，首个满足无人值守条件即停止横测）。
- 安装目录：`C:\Users\iDiot\Documents\跑跑卡丁车单机版\国服GF3229_宽屏版\game\KartRider_GF_3229`
- 运行路径：`C:\p3a_clients\gf3229\game\KartRider_GF_3229`（指向上述目录的 junction）。

### 二进制身份

| 文件 | Bytes | SHA-256 | FileVersion |
|---|---:|---|---|
| `KartRider.exe` | 8,225,872 | `503D37F25396C09BC58FA270B5E2EA37E1CAC9485DB9021944A645B16F70B62B` | `1, 3763, 0, 0` |
| `Launcher.exe` | 3,951,104 | `A2767B142A8EE2F1DB421C760506E7D6942B1D7E62C412FF6C09DB6C2E359B08` | `0.0.0.0` |

完整枚举见证据目录 `p3a_clients.json`。

### 启动与权限

- 计划任务 `p3a_c3229` 以 `Highest`、交互式运行 `run_3229.vbs`，启动 `Launcher.exe`。
- Launcher PID `4912`；游戏 PID `15944`。
- 游戏命令行：`"C:\p3a_clients\gf3229\game\KartRider_GF_3229\KartRider.exe" TGC -region:3 -passport:556O5Yeg5oqK55yL5ZWl`
- 游戏进程 token elevation = `1`；未观察到 UAC 提示。
- 窗口：`PopKart Client`，HWND `1837000`，bounds `1602×927`。

### 实测结果

- 大厅：正常进入，无验证码、无登录弹窗。
- 练习入口：底部「单人游戏」→「计时赛」→「练习计时赛」。
- 练习房：赛道 **城镇高速公路**（`village`）、车辆 **棉花糖 SR-R**、**标准速度**、**个人赛**。
- F5：可发车并启动计时；赛道、相机、计时器均有正常帧。
- RDP：实际桌面画面正常，不白屏。`get_window_state` 偶发返回 D3D 窗口纯白帧，但 `get_desktop_state` 同时正常；这是窗口捕获伪白屏，不是 RDP 显示白屏。
- 键盘链路：现有 `input_drive.py` 发送 `up` 后车辆从起点移动、计时继续，说明输入链路可驱动车辆；但该次 Python 在 key-up 前卡住，车辆持续加速撞墙 45 次。已停止任务、终止进程并释放按键。**该样本不是可控驾驶样本，不能当作漂移/完整圈证据。**

### 证据

- Mac：`/Volumes/SNDK/private-tmp/gf3044-native-corner11-20261212/harness/clients/gf3229/`
  - `RECEIPT.md`
  - `gf3229_lobby.png`
  - `gf3229_single_game.png`
  - `gf3229_speed_select.png`
  - `gf3229_practice_room.png`
  - `gf3229_race_start.png`
  - `gf3229_race_running.png`
  - `gf3229_after_stuck_key_released.png`
  - `gf3229_desktop_view.png`
  - `keys.log`, `keys_up.markers.jsonl`, `tl_up.json`
  - `SHA256SUMS.txt`
- Windows 精确副本：`C:\Users\iDiot\gf3044-corner11\gf3229-evidence\`；与本目录同名文件 SHA-256 一致。Windows 暂存源文件仍在 `C:\Users\iDiot\gf3044-corner11\`。

### 未验证与清理

- 未测试 P3415、深海之城、P3563：GF3229 已满足首个可用条件，按任务规则停止。
- 未验证 cotton6；未跑完整圈；未启动 Frida 相机采集、run14 或 corner11。
- 不得用 GF3044 的 VA/偏移解释 GF3229；本文件只记录客户端入口，不构成 GF3044 行为 oracle。
- `p3a_*` 计划任务已删除；键控 Python PID 7428 已终止；按键已释放；当前无采集进程。
