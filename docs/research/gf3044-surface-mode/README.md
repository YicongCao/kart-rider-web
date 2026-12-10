# GF3044 路面属性到车辆 0/1/2 模式

## 结论

原版静态链路已经证明：

```text
TexProperty.road@surface
  -> triangle+0x40
  -> spatialQueryResult+0x1c
  -> kart+0x18c
  -> 0xA34B40 的字符串分派
  -> this+0x1d0 = 0/1/2
  -> 0xA39040 的 mode*0x58 表行
```

可证明的直接映射只有：

| authored `surface` | 原生结果 | 证据 |
|---|---|---|
| 缺失 / 空 | `0xA43680(0)` | getter 返回 0；`0xA34B40` 的空分支写 0 |
| `dirt` | `+0x1d0 = 1` | `0xA34B40@0xA34DB4` 比较，`@0xA34DD7` 写 1 |
| `slip` | `+0x1d0 = 2` | `0xA34B40@0xA34E04` 比较，`@0xA34E28` 写 2 |
| `점프` / `pit` / `bcharge` | 事件分支，不直接写 mode | `@0xA34D34` / `@0xA34E56` / `@0xA34E9C` |

`BS1.0`、`BS2.0`、`rail`、`리셋`、`DF2.0` 不能从这组比较推出
mode 1/2。它们可能进入 rail、复位或其它系统；证据文件只传递已证实的
`dirt -> 1` 和 `slip -> 2`。

本次没有改 `src/`、默认物理、WASM ABI、公用力核或 P3-A 状态。运行时仍是
`src/game/track-surface.ts` 的整图乘数，`src/game/vehicle.ts` 仍固定传
`surfaceMode: 0`，所以真实 F5 的 2216 次采样缺少显式 mode 是当前数据/接线
缺口，不是原包没有面属性。

## 静态调用链

证据二进制：`/private/tmp/gf3044_dump.bin`，SHA-256
`7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`。
地址为 image base `0x400000` 的 VA。

1. `0x969C20` 编译带 `<road/>` 的材质。它读取
   `road@0x1022B8C`，再读取 `surface@0x102AFE8`，把驻留字符串写到
   surfaceDef `+4`：

   ```c
   uVar6 = lookup(property, 0x102afe8, ...);
   uVar6 = intern(uVar6);
   *(surfaceDef + 4) = uVar6;
   ```

2. `0x96A420` 把该 surfaceDef 指针写到三角形对象 `+0x40`。

3. `0x9682D0` 的命中路径把三角形 `+0x40/+0x44/+0x48/+0x4C` 复制到查询结果
   `+0x1C/+0x20/+0x24/+0x28`，并记录最近距离。

4. `0xA37420` 调 `0x969720` 做接地空间查询。查询结果基址是
   `EBP-0xB8`，结果 `+0x1C` 是 `EBP-0x9C`。机器码
   `0xA37758-0xA3775E` 把它写入 kart `+0x18C`。

5. GoPlayKart vtable 基址 `0x102F8F8` 的 `+0x68` 槽指向 `0x956410`：

   ```c
   return kart->surfaceDef ? surfaceDef->surfaceString : 0;
   ```

6. `0xA34B40` 在接地帧逐项比较该字符串：

   | kart 字段 | 字符串 VA | 字符串 | 处理 |
   |---|---|---|---|
   | `+0x38` | `0x102F9DC` | `점프` | jump 事件，不写 mode |
   | `+0x3C` | `0x102F9E4` | `dirt` | `0xA43680(1)` |
   | `+0x40` | `0x102F9F0` | `slip` | `0xA43680(2)` |
   | `+0x44` | `0x102F9FC` | `pit` | pit 事件，不写 mode |
   | `+0x48` | `0x102FA04` | `bcharge` | 充能事件，不写 mode |
   | 其它 | — | — | fallthrough `0xA43680(0)` |

7. `0xA43680` 只做 `this+0x1D0 = argument`。`0xA39040` 由
   `this+0x1D0` 选择模式表，表行基址是
   `this+0xC98 + mode*0x58`。旧文档所称“按 `+0xCB4` 选表”不正确：
   `+0xCB4` 是 `+0xC98` 行内 `+0x1C` 的一个字段。

## 面级来源

数字资产由 `scripts/gf3044/surface_mode_evidence.py` 生成；脚本先调用
`collision_evidence.export()` 全量验证 `.1s` 顶点、索引与已发布
glTF/bin 完全一致，再取指定三角。世界坐标应用 glTF 根节点
`rotation=[-√0.5,0,0,√0.5]`，即 `(x,y,z) -> (x,z,-y)`。

### 基础路面

| 项 | 值 |
|---|---|
| 源 | `gf3044-ui/native-course-cache/rho5/a837f.../unpacked/track_village_R14/track.1s` |
| 源 SHA-256 | `af69e382a4b595161e74eed4562c3f635fedf5761c5665a4517bebb0524160ca` |
| 发布物 | `public/assets/tracks/village_R14/track.gltf` / `track.bin` |
| mesh / 区间 | `41` / first `0`, count `300` |
| 节点 / 几何 | `Scene Root/RoadObj01@s0` / geometry `497` |
| 材质 / property | `cement02_01` / `496` |
| road 属性 | 只有 `<road/>`，没有 `surface` |
| 三角 | mesh triangle `4`, indices `[6,7,8]` |
| 局部质心 | `[460.6573893,246.7368978,148.4332072]` |
| 世界质心 | `[460.6573893,148.4332072,-246.7368978]` |
| 世界法线 | `[3.90e-8,0.99999999998,-6.88e-6]` |
| UV | `[0,2]`, `[0.88,2]`, `[0.88,-0.2174056]` |
| 直接效果 | 缺失 surface -> mode 0 |

### 原属性 `slip`

| 项 | 值 |
|---|---|
| 源 | `work/gf-tracks-cache/unpacked/track_factory_I02/track.1s` |
| 源 SHA-256 | `48c55810f234d18d4cd12104f514e2a4c34b1c004a9f13983266882bb1e4d01e` |
| 发布物 | `public/assets/tracks/factory_I02/track.gltf` / `track.bin` |
| mesh / 区间 | `28` / first `12`, count `63` |
| 节点 / 几何 | `Scene Root/미끄러운길@s0` / geometry `520` |
| 材质 / property | `fa_m_n_road` / `207` |
| road 属性 | `surface=slip`, `sound=미끄러운바닥` |
| 三角 | mesh triangle `4`, indices `[13,14,15]` |
| 局部质心 | `[834.4294230,451.7044271,56.4860916]` |
| 世界质心 | `[834.4294230,56.4860916,-451.7044271]` |
| 世界法线 | `[1.08e-18,1.0,-2.08e-16]` |
| UV | `[0,-1.5623598]`, `[1,1]`, `[1,-1.5623598]` |
| 直接效果 | `slip` -> mode 2 |

同一 `factory_I02` 源还有 3 个已证实 `slip` 区间：
`mesh 28 first 6/count 6`、`mesh 28 first 75/count 12`、
`mesh 91 first 0/count 12`。本任务只抽取其中一个三角做定位，
但 `evidence.json` 的 `modeRanges` 列出了这四个区间，供后续接线使用。

### 非 mode 控制项

| 项 | 值 |
|---|---|
| 源 | 同 `village_R14` |
| mesh / 区间 | `105` / first `0`, count `69` |
| 节点 | `Scene Root/tunnel_road001@s7` |
| 材质 / property | `cement_00_Tinner_bcharge` / `925` |
| road 属性 | `surface=bcharge` |
| 三角 | `[0,1,2]`，世界质心 `[697.2690226,39.8133685,-775.4900513]` |
| 世界法线 | `[0.0128222,0.9964194,-0.0835707]` |
| 结论 | 进入充能事件分支，不是 mode 1/2 |

## 仍缺的动态环节

1. `0x969720` 做两次空间查询。若第二候选更近，它会把结果字段改成第二候选，
   但把查询结果 `+0x1C` 清零。当前没有 GF3044 实机 trace 证明上述具体接触点
   在每一帧都由哪个候选胜出。因此“面属性到 mode 的静态因果”已证，
   “该路线该次接触实际读到了该面”仍需动态对照。
2. 面质心只在源坐标中标出，尚未与正常比赛 replay 的帧/车轮位置做同帧匹配。
3. 当前 217 个缓存赛道中，面级只找到 `slip` 样本；`dirt` 只有二进制映射，
   没有找到 authored `surface=dirt` 面。不能把别的材质名或整图 ID 猜成 mode 1。

## 最小可重建数据增量

脚本当前输出候选 sidecar：

```json
{
  "mesh": 28,
  "firstIndex": 12,
  "indexCount": 63,
  "surface": "slip",
  "mode": 2
}
```

只输出已证实的非零 `dirt`/`slip` 面；`bcharge`、`리셋`、`DF2.0` 等不会进入
`modeRanges`。它可以原样作为独立 sidecar，也可以后续放到
`glTF mesh.extras.gf3044SurfaceModes`，但本次没有改导出器或运行时。

接线前置：

1. Web 接地采样必须保留命中三角形的稳定标识或区间，而不是只返回整图乘数。
2. 复现 `0x969720` 的双查询优先级，或在运行时查询中只保留与原生一致的最近
   地面命中。
3. 用 `modeRanges` 做查找实验，必须先证明 186 条旧赛道没有默认物理回归；
   本任务明确未全量重烘。

## 复现

```sh
python3 scripts/gf3044/surface_mode_evidence.py --check
python3 -m unittest discover -s tests -p 'test_gf3044_surface_mode.py' -v
```

完整数据见 [evidence.json](evidence.json)。

## 边界与未验证

- `c28696ad`、`a073b4d1` 在当前仓库对象库中不存在，无法确认与在线工作的重合。
- `f7a560dd` 可解析，但提交内容只是 `WASM-CORE-PORT.md` 的状态文字，没有
  mechanics sidecar 实现；本次没有依赖或修改它。
- 没有运行 Windows 前台、5173 dev server 或改动广告分支。
- 没有新增 Playwright；本次是只读取证/数据导出，未接运行物理。
