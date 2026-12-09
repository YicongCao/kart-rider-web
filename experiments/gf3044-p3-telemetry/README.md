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
