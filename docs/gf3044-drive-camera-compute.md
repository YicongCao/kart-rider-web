# GF3044 DriveCameraman 纯函数核

基线 `6a6986e474902c3a4001ce1520d068a306e19cb3`。本核按同版 `0xA6A400` 的已定位计算段实现。实验 WASM 位于 `experiments/gf3044-drive-camera/`。浏览器只在独立开旗时通过 [宿主适配](gf3044-drive-camera-writer.md) 加载。原生分派边界见 [Drive 与 Chase 的实录取证](gf3044-drive-camera-dispatch.md)。

## 调用边界

宿主先确定当前控制器、reset 及实际 target，再提供目标查询和场景分支解析出的输入。`0xA6A441` 的对象转换、`0xA6AE8D` 以前的姿态和场景分支、`0xA6B983..0xA6B9C5` 的可选场景操作由宿主负责。`+0xBC/+0xC0/+0xC4` 与 height latch 是这些分支完成后供数学段读取的值。使用时需配对同一次原生调用的各边界，上一帧出口的部分字段不足以直接驱动整步。

模块无 import，导出 `memory`、`gf3044DriveCameraAbiVersion()`、`gf3044DriveCameraSize()`、`gf3044DriveCameraOffset()`、`gf3044DriveCameraStep()`、`gf3044DriveCameraFilterLens()`。宿主在导出的固定地址写 ABI v1 的 364 B 小端槽，单实例串行调用。成功返回 `0`，未知 ABI、未知旗标、初始化值超出 `0/1`、无效数值或局部俯仰超出 `±1.5 rad` 返回 `−1`，并保持槽原样。上层决定如何回退。

| 偏移 | 类型 | 核的字段契约 |
|---|---|---|
| `+0x00..+0x77`、`+0x84..+0x8F` | 原始字节 | 保留。目标列表和指针由宿主拥有 |
| `+0x78/+0x7C/+0x80` | `u32×3` | 首次、前次和间隔毫秒。`0` 为未设，减法按无符号回绕 |
| `+0x90/+0x94` | `u32×2` | 初始化标志与原生模式参数。宿主完成 reset 后传入 `+0x90=0`；本核成功后置 `1`，`+0x94` 的零与非零参与偏移常量选择 |
| `+0x98` | `f32` | 滤波速度，原生单位 |
| `+0x9C..+0xA8` | `f32×4` | 持久四元数 `[w,x,y,z]` |
| `+0xAC..+0xB4` | `f32×3` | 持久位置，原生世界坐标 |
| `+0xB8/+0xBC/+0xC0/+0xC4` | `f32×4` | 基础 FOV、俯仰偏移参数、FOV 加项、相机高度参数。基础 FOV 由本核更新，后三项来自当帧宿主分支 |
| `+0xC8..+0xEF` | 原始字节 | 原生计时与场景字段，供宿主保留 |
| `+0xF0/+0xF4/+0xF8` | `u32×3` | ABI `1`、当帧 `now_ms`、已解析旗标 |
| `+0xFC` | `f32` | 非快速路径的朝向响应时间，单位 ms，来自 `[ebp-0x3C]` |
| `+0x100/+0x10C/+0x11C/+0x128` | `f32×3/4/3/3` | 场景解析后的锚点 `[ebp-0xD4]`、目标四元数 `[ebp-0xC8]`、target `+0xC0` 世界速度、`A74FE0` 读取的 target `+0x388` 三分量。计算消费后者 y/z |
| `+0x134..+0x167` | `f32×13` | 位置 xyz、行主序 basis `[right, back, up]` 三列、原生 FOV 度 |
| `+0x168` | `u32` | `0x119493C` 所代表的高度锁存出口。宿主在需要时消费 |

旗标位 0 为 `0xA6AF47` 的快速分支（`5DBFF0` 返回 2 或 3）；位 1 为谓词 `67DFE0 || A29F90`；位 2 为 `67E070`；位 3 为 `A74FC0` 返回的 target `+0xDB0` 高度模式；位 4 为 `0x119493C` 高度锁存输入。场景或控制器逻辑应提供真实值。`FilterLens()` 单独消费当前 `+0x80/+0x90/+0xB8`、ABI 和旗标，仅更新 `+0xB8`，供缺少完整输入时定位单字段。

## 逐字对照

- `asm` `A66E40`、`A6A484..A6A493` 负责时钟及速度模长。`A6AE8D..A6B786` 负责初始化或状态平滑。减速／加速响应为 `100 / 10,000 ms`，朝向经过同半球修正与 `A2D890/EB9340` 多项式插值。FOV 按分支在 `75/110/125/130°` 目标之间用各自的响应时间更新。
- `asm` `A6B786..A6B983` 负责内部四元数转 basis、附加局部 pitch、距离和高度常量。`A6B9C5..A6BCF7` 负责将已解析锚点与位置偏移组合、更新高度、写出原生输出。在普通运行态，X/Y 直接采用新位置，Z 按 `100 ms` 平滑。已锁存的高度模式走直接赋值。最终 FOV 为基础值加 `+0xC0`，再扣除由 scale.y 决定的修正。
- SSE 对应的 C 中间量为 f32，禁用 FMA。原生以 f64 算局部俯仰的正弦余弦后转回 f32，WASM 用局部域的 f64 级数。同版 Unicorn 直接执行这几个原生区段和原生 CRT，被注入的是目标局部量、对象谓词和锁存输入。合成 1,541 组，输出 **20,033/20,033** 字逐位一致，其余状态及槽字段 **120,198/120,198** 字一致，max ULP 为 0。覆盖两条响应路径、启动与运行、所有 FOV 目标、回绕、限幅和高度锁存。六组无效输入保持槽原样。
- `trace` air7 公开的 695 个 Drive 出口中，完整帧 **0/695 已验证**，**695/695 缺完整输入**。首缺 `A66E4A` 的 `this+0x78`，另缺场景和模式输入。基础 FOV 的前一帧 `fb8` 是独立出口观测，连续调用给出时间差。以运行中普通分支和无宽 FOV 谓词作假设，`+0xB8` 的 **694/694** 个可对照点完全一致，首帧缺上一帧 `fb8`。其余四种镜头分支均为 **0/694**。此结果验证已知条件下的基础 FOV 算术；本实录的实际谓词、最终 FOV 校正、位置与 basis 仍为 UNVERIFIED。

## 复跑

使用带 wasm32 链接器的 clang。对照脚本需要 Unicorn，读取固定镜像和 trace 并验证 SHA-256。产物、逐帧误差、运行日志见 `/Volumes/SNDK/private-tmp/gf3044-drive-compute-7mS0vK/REPORT.md`。

```sh
CLANG=/path/to/wasi-sdk/bin/clang node wasm-src/build-drive-camera.mjs
out=/Volumes/SNDK/private-tmp/gf3044-drive-compute-7mS0vK
raw=/Volumes/SNDK/private-tmp/gf3044-win-native-air-20261211-1610/native/village_air7/village_air7.jsonl
python3 experiments/gf3044-drive-camera/oracle.py --air7 "$raw" "$out/vectors.json"
node experiments/gf3044-drive-camera/verify.mjs "$out/vectors.json" "$out/verify.json"
```

省略 `--air7` 可只跑合成对照。完整 `0xA6A400` 的模式选择、场景段和原生实录输出仍需续采、配对及独立验收。CAM-D05 保持开放。

## P3-A run10 实录诊断

基线 `c737fa8710ec3c40a6abd39407787197195a5cc4`。独立安装每一帧的 `camBefore`，以第一个栈参作为 `now_ms`，后三个栈参的目标缓冲分别用实录的三个十六进制字段比较。每帧从原生前态起算，误差不向后传。窗口是 seq 4559–4784，落地 seq 4608，覆盖起跳前 1.031 s 至落地后 5.500 s。比较出的 **2,850/2,938 字**、**200/226 整帧**逐位一致。

| 输出字段 | 一致字数 / 226 | 最大 ULP |
|---|---:|---:|
| position x、y、z（各自） | 226 | 0 |
| basis[0] | 220 | 8,192 |
| basis[1] | 219 | 2 |
| basis[2] | 221 | 2 |
| basis[3] | 220 | 2 |
| basis[4] | 214 | 994 |
| basis[5] | 203 | 127 |
| basis[6] | 204 | 96 |
| basis[7] | 221 | 1 |
| basis[8] | 224 | 1 |
| FOV | 226 | 0 |

`trace` `+0x78/+0x7C/+0x80`、滤后速度 `+0x98` 和基础 FOV `+0xB8` 各 226 字一致。首个朝向差异在 seq 4559，滤后四元数 `this+0xA0` 为 `bc6d321e`，原生为 `bc6d321d`。第一个输出差异是同帧的 `basis[5]`，WASM `3dd179c9`、原生 `3dd179c8`。basis 最大绝对差为 `1.78814e-7`，较大的 ULP 距离出现在近零分量。以原生出口速度和四元数隔离 basis 计算，**2,034/2,034 字**一致。这把差异范围缩到送入滤波器的目标四元数及其滤波。直接比较滤波器入口四元数前，无法归因到矩阵转换的舍入或滤波本身。

| ABI 输入 | 实录与诊断输入 |
|---|---|
| time、mode、持久前态 | `trace` `camBefore` 与前三个时间字、入口栈参。226 帧均为 initialized `1`、mode `0`。 |
| `+0x100` / `+0x10C` | `inferred` 以 `tgt.pos` 代已解析锚点，`tgt.basis` 经 Three.js 行主序矩阵转换为 WXYZ，代已解析四元数。run10 的位置误差为零。 |
| `+0x11C` | `inferred` 使用相同对象最近一次 `A3E2B0` 出口的 `integLast.vel`。run10 相隔 0–2 ms，首字与相机 `tgt.speed` 226/226 一致。run11 在 seq 5054 开始复位，`tgt.speed=0`，积分出口仍是 31 ms 以前的非零向量。此帧滤后速度差 `6.246 m/s`，位置最大分量差 `0.252 m`，证明复位附近需要直接采相机调用时的完整 `target+0xC0..+0xC8`。 |
| `+0x128` / `+0xBC..+0xC4` | `trace` run10 和 run11 的原始 `target+0x388` 三分量为 `(1,1,1)`，`camAfter` 三效果均为 `0`。回放将出口效果代入计算入口，属于 `inferred`。 |
| `+0xFC` / `+0xF8` | `inferred` 以 `view.f888=400` 代 `[ebp-0x3C]`，按普通模式传 `flags=0`。run10 两个已记录 FOV 谓词均返回 0，`tgt.bdb0=0`。快速路径、`67E070` 和全局高度锁存尚无同帧直接读数。 |

P3-A 下一份 trace 需要在 `0xA6AE8D` 同步记录 `[ebp-0xD4]` 三字、`[ebp-0xC8]` 四字、`[ebp-0x3C]` 一字、所选模式及相机 `+0xBC/+0xC0/+0xC4`，并在 `0xA6A484` 对已解析 target 记录 `+0xC0..+0xC8` 三字。记录 `0xA6AF47` 的快速路径选择、`67E070` 返回与 `0x119493C` 读写。非中性场景覆盖需要 `0xA6A9B9`、`0xA6AA1F`、`0xA6AA2D` 三处返回对象的实际读取内容及命中 `A6BD30` 的调用前后态。

使用原始 JSONL 与已检入 WASM 复跑。逐帧输出含每个字的原始值、ULP、绝对差及各自的第一次分叉。

```sh
trace=/Volumes/SNDK/private-tmp/gf3044-drive-cam-trace-20261212-0345
out=/Volumes/SNDK/private-tmp/gf3044-drive-landing-audit-20261212
node experiments/gf3044-drive-camera/audit-trace.mjs \
  "$trace/run10_primary_continuous/cam.jsonl" "$out/run10-oracle.json" 4559 4784 4608
node experiments/gf3044-drive-camera/audit-trace.mjs \
  "$trace/run11_fieldcomplete/jump_clip.jsonl" "$out/run11-oracle.json" 4997 5210 5042
```
