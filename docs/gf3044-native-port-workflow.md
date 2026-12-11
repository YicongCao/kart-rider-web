# GF3044 原生移植工作流

以 [P1 姿态切片](gf3044-native-attitude-oracle.md) 为例。代码、schema、可重复生成的合成测试进 `experiments/<slice>/`，可审计的结论进 `docs/`。原版程序和解壳后的映射快照、Ghidra 工程、反编译全文、实机原始 trace、录像和报告原始日志放 `work/rea/` 或 `/Volumes/SNDK/private-tmp/`，避免提交私有客户端和大文件。每次记录基线和测试 SHA、镜像哈希、基址、工具版本、车型与赛道。

## 1. 从本地运行实例取得 PE32 映射快照

使用已获授权的本地单机客户端。先按 [客户端矩阵](windows-native-clients.md) 启动精确版本并进入练习场景，使待查代码页加载。打包后的文件版 PE 和运行时映射版是两个不同产物。先尝试分析合法会话中已展开的代码页，再决定是否需要单独的 REA 任务。

现有 Windows 采集工具在 P3-A 分支。Mac 从仓库导出固定版本脚本，在获授权的 Windows 采集机器上运行，`KartPid` 用本次进程的 PID。脚本只读 `KartRider.exe` 模块，保留 RVA 间距，不更改客户端文件。

```sh
export EVIDENCE=/Volumes/SNDK/private-tmp/gf3044-attitude-local
mkdir -p "$EVIDENCE"
p3=66d0f02b0a3fb6be46769def359c639121531b75
git show "$p3:experiments/gf3044-p3-telemetry/dump_module.py" > "$EVIDENCE/dump_module.py"
```

```powershell
python .\dump_module.py --pid $KartPid --out .\gf3044-mapped.bin --chunk 65536
Get-FileHash .\gf3044-mapped.bin -Algorithm SHA256
```

若某些页面不可读，记录地址和未读范围，尤其是受影响的代码、常量、vtable 和对象段。不要静默把缺页当零或改变偏移。该脚本读失败就退出。先选取已可读的代码范围，或者由采集任务重做完整快照。实际模块基址从脚本输出获取。分析地址用 `RVA = referenceVA - 0x400000`，Frida 实际地址用 `module.base + RVA`，原版绝对指针需要按该次捕获解释。P1 oracle 固定匹配仓库已有 `7aa1c9d9…e895f` 镜像；新采集的**完整运行时映像**哈希可因数据页不同而变化，需逐个核对相关代码、表和入口签名，不能只换 expected hash。

## 2. 定位调用和数据边界

从真实入口向下追 `call` 和 `ECX`/栈参数。先在 Capstone 中看字节、目标和 `ret n`，再让 Ghidra 恢复函数内控制流。若直接用打包 PE 的 section raw 指针导入内存镜像，解壳的 RVA 可能根本不在代码段里。下面用 raw loader 保留 `文件偏移 = RVA`，六个入口由脚本显式定义，已在 Ghidra 12.2 上执行。`GHIDRA_HOME` 指向含 `support/analyzeHeadless` 的安装目录，Homebrew 可将 `JAVA_HOME` 设为 `$(brew --prefix openjdk@25)/libexec/openjdk.jdk/Contents/Home`。

```sh
mkdir -p "$EVIDENCE/ghidra-project"
python3 -m venv "$EVIDENCE/venv"
py="$EVIDENCE/venv/bin/python"
exp=experiments/gf3044-native-attitude
"$py" -m pip install -r "$exp/requirements.txt"
dump=/private/tmp/gf3044_dump.bin
shasum -a 256 "$dump"
"$py" "$exp/disassemble.py" "$dump" A34B40 A35D60 > "$EVIDENCE/frame.asm"
"$py" "$exp/disassemble.py" "$dump" A3E2B0 A3E680 > "$EVIDENCE/attitude.asm"
"$GHIDRA_HOME/support/analyzeHeadless" "$EVIDENCE/ghidra-project" gf3044-attitude \
  -import "$dump" -loader BinaryLoader -loader-baseAddr 0x400000 \
  -processor x86:LE:32:default -noanalysis -scriptPath "$PWD/$exp" \
  -postScript DecompileAttitude.java "$EVIDENCE/decompile" \
  A34B40 A37420 A38550 A3BF10 A3E2B0 A6CC20 > "$EVIDENCE/ghidra.log" 2>&1
```

对于普通姿态，`0xA35558` 调 `A3E2B0`，入口 `ECX=kart`，`[ESP+4]` 是 f32 秒，`ret 4` 由 callee 清参数。`A2D230` 是另一种签名，调用处 `add esp,12`。Ghidra 没有原始 C++ 类型，虚表调用、寄存器返回 AL、栈清理、内部临时 wxyz 均应回到原指令复核。遇到尾跳进虚拟化段（如帧内 `A35D60` 的部分路径）或地址不在快照，先停在已知边界，记录候选和缺失数据。

## 3. 用 Unicorn 闭合一个窄切片

先构造能手算的状态。最小例以原版 `A3E2B0` 验证一个非零 yaw 子步和倒置限倾，然后用固定的原版相机合成结果检验长序列和状态传递。`oracle.py` 把输入写入固定对象页，按 `__thiscall` 调用并检查返回地址。它在 `0x969720` 注入四个显式命中，在 `0x6684C0` 注入保存的解码 scalar。相机模型仍使用 [原 oracle 的 hook 映射](../experiments/gf3044-camera/oracle.py)。每个替身都写进报告，比较记录可定位到第一处差异和相应输入行。退出码 0 表示所有主字段精确，2 表示存在差异，1 表示输入、镜像、执行错误，或没有可回放边界。

```sh
"$py" "$exp/fixtures.py" "$EVIDENCE/fixtures"
"$py" -m unittest discover -s "$exp" -v
"$py" "$exp/trace.py" "$EVIDENCE/fixtures/physics.jsonl"
"$py" "$exp/oracle.py" "$EVIDENCE/fixtures/physics.jsonl" --dump "$dump" \
  --output "$EVIDENCE/physics-results.jsonl" --summary "$EVIDENCE/physics-summary.json"
"$py" "$exp/oracle.py" "$EVIDENCE/fixtures/camera-straight.jsonl" --dump "$dump" \
  --output "$EVIDENCE/camera-results.jsonl" --summary "$EVIDENCE/camera-summary.json"
```

P3563 代理可通过 `git show "$p3:experiments/gf3044-p3-telemetry/capture/camera_drift-entry.jsonl.gz" > "$EVIDENCE/p3563.jsonl.gz"` 读取。重新运行 fixtures（`--p3563-camera "$EVIDENCE/p3563.jsonl.gz"`），再喂 `fixtures/p3563-camera.jsonl`。该 fixture 用代理的 `DriveCameraman` 输出对照 GF3044 `ChaseCameraman`，按 P3563 实际采样时间推进，目标近似输入有明确标签。保留 exit 2、第一处分歧和全量报告，不能把缺测的支撑/四轮力或角速度全填为零。

原始 GF3044 basis 按九个 f32 位比较。严格比较时保留零的符号，JSON 输出 `-0.0` 或从旁存的原始字重建；JS `JSON.stringify` 默认抹去符号。不要提前 round 到少量小数，不混用 native Z-up 和 Web Y-up。四元数乘积的顺序、SSE `f32` 的舍入点、x87 返回与 double 中间量、CRT 调用都可能造成 ULP 分歧。两个同向四元数允许相反符号，展示走规范化派生值，主 oracle 直接比较 basis。

## 4. 实机 trace 和 watchpoint

先用只读入口/出口 hook。下面是可在同版 GF3044 实例挂载的最小边界观察器，输出原始姿态段前后。正式采集还应记录 [schema 的四轮、帧时钟、相机与原始入参](gf3044-native-attitude-oracle.md#判别实验与采集缺口)。P1 已验证 dump 上签名、Unicorn 与校验器，下面的 Windows 命令由独立采集任务执行。

```js
// capture-attitude.js
const mod = Process.getModuleByName("KartRider.exe");
const entry = mod.base.add(0xA3E2B0 - 0x400000);
const signature = "55 8b ec 81 ec 18 01 00 00 56 57";
const hex = (buffer) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join(" ");
if (hex(entry.readByteArray(11)) !== signature) throw new Error("GF3044 signature mismatch");
let sequence = 0;
Interceptor.attach(entry, {
  onEnter() {
    this.kart = this.context.ecx;
    this.step = sequence++;
    this.dt = this.context.esp.add(4).readFloat();
    this.before = hex(this.kart.add(0x90).readByteArray(0x48));
  },
  onLeave() {
    console.log(JSON.stringify({step: this.step, dt: this.dt, kart: this.kart.toString(),
      before: this.before, after: hex(this.kart.add(0x90).readByteArray(0x48))}));
  },
});
```

```powershell
frida -p $KartPid -l .\capture-attitude.js -o .\attitude-hook.raw.log
```

收齐各阶段前后快照后，按 `kart 对象 + 帧序号 + 子步序号` 关联，独立关联 camera 的 `this` 与目标车辆。将原始文件哈希写入 header 后导出 `trace.schema.json` 所定义的 JSONL。实机相机是帧更新，采样稀疏时标记持有，缺首次输出时写 `null`。暂停期间不伪造子步；复位或重开另起会话。GF3044 原生 1 ms 尾步保留，禁止重采样成 2 ms。

若字段有多个写入者，在确定唯一车辆对象后，只在短窗口对该线程的一个 4 B 字设写 watchpoint。例如 `Process.enumerateThreads()` 取匹配的线程对象，用 `thread.setHardwareWatchpoint(0, kart.add(0x9c), 4, "w")` 查第一个 basis 写入，再对 `+0x188` 查接地写入。先安装 `Process.setExceptionHandler` 并核对事件线程和 PC，保存触发点，解除本次设置的槽 `thread.unsetHardwareWatchpoint(0)`，其他异常交回调试器或应用。监视器会干扰时序，定位后改用已确认指令或函数边界的只读 hook 采连续 2 ms 序列。不要从单次 watchpoint 推断每次实跑的状态顺序。

缺以下任一项时，可以做更窄的离线证据，暂停接管结论：入口签名不匹配、同场景实际相机 writer 或边沿无法关联、场景命中或受保护量必须靠猜、候选姿态 writer 同时存在、目标车型和 GF3044 构建不一致。对采集到的填充值、代理值和不可读区域逐项标注。对原始 `native.jsonl` 运行第 3 节的同一验收命令，优先核对首触地附近的 `basis`、ω、接触和 camera。

## 5. 转写 C，构建 WASM，接单 writer

选择通过同版输入验证的函数范围，在 C 中保留实际 f32 舍入位置和乘积顺序。先复用已有 ABI 骨架，按地址保存来历，落实明确的错误码和指针验证。已有相机可用以下命令验证 clang → WAT → `.wasm` 的工具链。它会生成仓库中的构建产物，在隔离工作树运行，再检查 diff。姿态 P1 的 C 转写及所有权切换须等上述原生输入闭合后进行。

```sh
CLANG=clang node wasm-src/build-camera.mjs
node experiments/gf3044-camera/verify.mjs
npx tsc --noEmit
npm run build
npx playwright test tests/gf3044-camera-ownership.spec.ts tests/gf3044-core-slice2.spec.ts \
  tests/gf3044-debug-menu.spec.ts --workers=1 --reporter=line --output="$EVIDENCE/playwright"
git diff --check
```

两个模式从普通练习房 F5 核对。默认用全新上下文，确认请求、实例化、执行均为 0。可选路径核对唯一 writer、每车槽独立 reset、暂停、回房、缺包回退、相机和角色读同一个已提交 `epoch/step`。接管之前，轨迹/捕获 ABI、场景和功能开关应能独立 A/B。复位在双方都可初始化的边界切换，避免 TS/WASM 同时写车辆结果。完整合并门槛见 `AGENTS.md`。

## 6. 记录证据等级

| 等级 | 记录要求 |
|---|---|
| `asm` | 镜像 SHA-256、VA 与指令、读写偏移、栈约定；附复跑命令。用 `asm + Unicorn` 描述实际运行的已知原版代码，并逐项列出 hook 和覆盖范围。 |
| `ghidra` | 同镜像的伪代码和交叉引用，标出已由指令核实的语义。 |
| `trace` | 同版本真实入口中的时间、输入、对象、前后值与调用顺序。P3563 明示为代理，其画面或字段行为不能关闭 GF3044 验收项。 |
| `inferred` | 推测的字段含义、TS 方程镜像或缺测补值。保留候选和判别实验，相关验收维持开放。 |

提交代码和结果摘要，报告固定 SHA 与完整外部证据路径。全帧、场景和产品可选接管分别验收。
