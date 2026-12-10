# GF3044 P3-A 实机全状态取证

在 nvidia-yes 上用 Frida Python API 对 KartRider.exe 的横向核
（VA `0xA39040`）与纵向核（VA `0xA387C0`）做只读 hook，采集车辆对象
字段快照与输入时序，作为 surface 1/2、`rec_*`、限速双表等 ABI 初值的
实机 oracle。

## 关键地址（镜像 `/private/tmp/gf3044_dump.bin`，SHA-256
`7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`，
平铺布局：文件偏移 = VA − 0x400000）

| 用途 | VA | RVA（运行时 = 模块基址 +） | 前 8 字节 |
|---|---|---|---|
| 任务指定身份签名 | 0xE39040 | 0xA39040 | `55fc81c2c0010000` |
| 横向力核 hook | 0xA39040 | 0x639040 | `558bec81ec44020000` |
| 纵向力核 hook | 0xA387C0 | 0x6387C0 | `558bec81ec10010000` |

运行程序后必须在日志里看到 `sigMatch/sigLatMatch/sigLongMatch` 三项；
任一不匹配即停止，按字节签名在模块内定位真实地址并在报告中说明。

## 文件

- `hook.js`：Frida hook，每调用一行 JSON（字段名按 state-map 约定）。
- `capture_runner.py`：attach/spawn 驱动，落盘 JSONL。
- `input_drive.py`：SendInput 键序回放（指针保护：每次动作前校验光标
  位移 ≤25 px、前台窗口仍是游戏，否则中断并释放所有按键）。
- `corner11_timeline.json` / `straight_timeline.json` / `grass_timeline.json`：
  预生成键序。

## 场景与验收口径

1. **直线加速**：发车后持续 W 8 s。`--snap-every 10`（离线定位位置字段）。
2. **角 11 提前起漂**：城镇高速最后一个大下坡右手直角弯（s 3551–3573）。
   全油门冲下坡，在入弯前（Web 参照 s≈3546，230 km/h）提前 Shift+右打。
   Web 参照键序（`scripts/camera-probe.mjs` downhill-early）：turnin 松油
   （<0.1 s）右打，drift：Shift<1.1 s、右<0.95 s、反打左 0.95–1.5 s、
   油门 dt<1.0 或 >1.05。实机无 s 读数，用截图对弯道参照帧校准触发点，
   允许多次尝试；撞墙的尝试也要保留 trace。
3. **surface 1/2**：城镇高速下坡后有草地路肩，切入草地并漂移；若场景可达
   冰面（雪原类地图）则加采。surface mode 由捕获的 `u1d0` 确认。

每次操作 Windows 前检查光标未移动、用户未在操作；发现即停手并报告。
仅用 CUA 与 PowerShell（`mcp__powershell_nv_yes__run_powershell`），
不用 windows-mcp/windows-use。

## 产物规范

- 原始 JSONL 放在 `C:\Users\iDiot\gf3044-p3\<scenario>.jsonl`，用
  PowerShell 按 256 KiB base64 分块传回 Mac，写入
  `experiments/gf3044-p3-telemetry/capture/<scenario>.jsonl`，gzip 后
  记录 SHA-256 与采集条件到 `capture/provenance.md`。
- 截图、视频不进仓库（放 `work/` 或丢弃）。

## P3563 行为代理（当前实机端）

GF3044 客户端卡登录验证码，P3-A 目前用国服 P3563 采集。P3563 的
`KartRider.exe` 是打包镜像，文件 SHA-256
`93f6b26f4b57cc8ad27c1794a959c7c242e0fdffd06e870438d488042e6c5a36`；
运行时 base `0x400000`、size 22,908,928 B。**不能把 P3563 的 RVA/偏移
当作 GF3044 的 oracle**，只能做行为/趋势对照。

QA `decbed26` 的 P3563 代理结果见 `provenance.md` 的
“QA decbed26 小喷 / N2O P3563 代理”。仓库只保留压缩 trace、摘要和两张
1280px JPEG；60 fps 全屏 MP4 留在采集机，不提交。

### 车辆核

- `hook_p3563.js`：hook VA `0xB53F80`（横向力/trigger/surface 核）与
  `0xB48960`（漂移入口）。签名校验失败时拒绝 hook。
- `capture_p3563.py`：attach + JSONL；`--drive` 用官方 KAP 赛车线
  纯追踪，`--mode drift` 跑角 11 脚本，`--mode lap` 跑整圈。
  `--mode qa_decbed26_linked` / `qa_decbed26_single` 直接回放 QA
  `decbed26` 的两组键序；前者按速度门触发三连漂，后者在首油后
  5.2579 s 下右+Shift 并保留 Ctrl 边沿。
- `input_drive.py`：SendInput 键序；时间基准与 hook 相同（`Date.now()`）。
  marker 同时记录 `planned_ns`、`actual_perf_ns`、`actual_wall_ms` 和
  `delta_ms`；不要用计划时间代替已发送时间。

P3563 车辆对象实测基向量：`+0xAD0` 是前进（fwd），`+0xAB8` 是左
（left），`+0xAC4` 是上（up）。世界坐标 X/Y 水平、Z 高度；此前
`hook_p3563.js` 的 `up/right` 字段名是历史误标，分析横向速度应使用
`dot(vel, +0xAB8)` 并注意符号（左为正）。

### DriveCameraman

- `camera_hook.js`：hook `0xB85FB0`（vtable slot 10），记录 `out_pos`、
  `out_orientation`（9×f32）、`out_fov`、`now_ms`，以及实例
  `this+0x00..0xEF` 原始字节与 `+0x90..+0xEC` f32。
- `capture_camera.py`：同一 JSONL 写相机行、车辆行（默认每 5 个
  `p3563` 行保留 1 个）和 input 行；`--no-vehicle` 只留相机行。
- `camera_vtable.json`：DriveCameraman/ChaseCameraman 的注册链、
  vtable 32 槽、update 签名和实例字段实测值。
- `summarize_camera.py` / `window_trace.py`：生成摘要、按 `ms` 切片合并。

实测 `out_orientation` 三行依次是 **left、back、up**（不是常见的
right/up/forward）：`forward = -row1`，pitch=`asin(forward.z)`，
yaw=`atan2(forward.x, forward.y)`，roll=`atan2(-m02, m22)`。
`+0xAC..+0xB4` 缓存相机位置，`+0xB8` 缓存 FOV。

P3563 的 `ChaseCameraman`（vtable `0x125AC3C`）在行驶中不被调用；
实际相机是 `DriveCameraman`（vtable `0x125ABF8`）。GF3044 的
`ChaseCameraman`/`0x1194904` 与它不是同一类，需 GF3044 实机才能定 ABI。
