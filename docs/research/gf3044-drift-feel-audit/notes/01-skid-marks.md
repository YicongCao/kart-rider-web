# 胎痕（漂移痕迹不保留）调研笔记 — 定案：TS 渲染 + 原版资源

GF3044 的 `SkidMarkManager` 和 `ReSkidMark` 类名与漂移录像提供了胎痕系统的证据。
Web 使用世界空间贴花，发射读取 WASM/TS 驱动层提供的物理状态。

2026-12-11 核对用户图 2 时，旧 shader 把 `theme/common/texture/tire.dds` 的亮度写入颜色，
而其 16,384 个 texel 的 alpha 均为 255。整块四边形因此都有覆盖率，表现为浅灰带和
方端。候选改用 GF3044 同包的 `kor_tireline.png`，以纹理 alpha 决定覆盖率。
停写原 `KartView` 旧飘带后，正常比赛只绘制一套地面胎痕。白烟由独立的尾气渲染处理。

## 1. 证据

### 1.1 原版胎痕系统存在（二进制类名 + 实拍）

- GF3044 dump `/tmp/gf3044_dump.bin`（SHA-256
  `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`）包含引擎类注册
  表（RTTI TypeDescriptor）：
- `.?AUReSkidMark@@` — 文件偏移 `0xd7f170`，dump VA `0x117f170`（指针引用处
  `0xd7f16c`）；
- `.?AUSkidMarkManager@@` — 文件偏移 `0xd7f18c`，dump VA `0x117f18c`（指针引用处
  `0xd7f188`）；
  - 相邻类 `.?AUReSmokeEffect@@`（`0xd7f1a8`），说明 SkidMark 与 Smoke 同属“Re* 渲染
    对象”家族，由 manager 在漂移时批量生成。
- 玩法层佐证：字符串 `CareerType_Count_IDSkidMark`（文件偏移 `0xbe501c`，VA
  `0xfe501c`）——职业系统把“胎痕计数”作为赛事统计项，说明胎痕是原版正式玩法事件。
- 实拍佐证：参考视频 `work/playtests/BV1aXfJBREz6/BV1aXfJBREz6.mp4` t=19.4 s（比赛
  TIME≈6.5 s，城镇高速首弯漂移中）路面出现胎痕，见
  `data/ref-video-drift-skidmark-t19.4.png` 与裁剪 `data/ref-video-skidmark-crop.png`。
  原全帧显示车后的地面线深于旁边沥青。白亮区域在车身与轮边，早期裁剪主要覆盖了
  该区域。韩服 `camera-study/ref_drift_020.png` 的 y=560，胎痕 x607–623 的亮度约 67–68，
  同行路面 x631–647 约 120–121。
- 国服 GF3044 `execution/gf-client/native-turn.png` 的 y=540，胎痕 x494–518 约
  47–58，旁边同一路面 x566–582 约 76–78。国服 `work/gf3044-ui/original/30-canal-corner.png`
  的 y=736，石板上的胎痕 x96–116 约 42–60，旁边石板 x124–148 约 91–96。
  坐标为上述原图像素，亮度按 8 位 RGB 加权。Web 候选沿用贴图的黑色 RGB，
  以同一个覆盖率混合到各自路面，保留底色与材质变化。

### 1.2 原版胎痕贴图/材质条目（GF3044 `theme_00000.rho5`）

归档与条目（已用 `scripts/gf3044/rho5_unpack.py` 从原包读取目录并解出 payload 验证）：

| 字段 | 值 |
| --- | --- |
| 客户端镜像 | `bin/国服GF3044_经典画面版/KartRider_GF_3044.zip.001` + `.002` |
| RHO 归档名 | `KartRider_GF_3044/Data/theme_00000.rho5`（189,882,368 B） |
| 内部 entry 路径 | `theme/korea/texture/kor_tireline.png` |
| 尺寸 | 256 × 64，RGBA PNG；RGB 全黑，alpha 为胎面 mask |
| 解压字节数 | 21,882 B |
| SHA-256（payload） | `fa5043253f34eb5d7322ae2a5d2fb00c586363984bb595384eb9770327cce1cc` |

- `theme/common/texture/tire.dds` 与 `theme/village/texture/tire.dds` 内容相同，但
  alpha 全 255、RGB 是黄/青/蓝渐变，属轮胎皮肤图集，不能直接当胎痕笔刷；
  已存档为 `data/theme_common_texture_tire.dds` 仅作对照。
- `kor_tireline.png` 的 alpha 通道包含胎面块与间隙（PIL 读取为 0–255，均值约 134）。
  Web 候选的 U 轴沿行进方向，V 轴跨胎宽。
- `theme/village/texture/wkc_tire_t00/t01.dds` 与 `theme/wkc/texture/wkc_tire_t02.dds`
  是 WKC 赛车轮毂/胎面贴图（已目检），不是胎痕。
- **注意（需 P3-A 确认）**：静态无法确认 `ReSkidMark` 运行时绑定哪个贴图索引（GF3044
  dump 的 .rdata 类指针区被壳加密/未重定位，见 2.2）；`kor_tireline.png` 由名称、
  尺寸与 alpha mask 选为 Web 候选（`inferred`）。待 P3-A 动态读取 D3D 纹理指针。

### 1.3 Web 旧版飘带

- `src/game/kart-view.ts:1099` `createTrail()` + `:1120` `updateTrail()`：漂移时在后轮
  两侧生成 3 角面条带（环形缓冲 `MAX_TRAIL_VERTICES = 4200`，`:54`），顶点循环覆盖，
  不落地、不持久，纯“跟随车的飘带”；贴图来自 `public/local-assets/skidmark.png`
  （`:424`，本地重绘资源，非 GF3044 原资源；未提供时用随包 `n.png`）。
- 生成条件（`:1140` 附近）：`state.drifting && grounded && planarSpeed >= 4`，与胎痕
  的物理触发不同源。
- `src/game/world.ts` 的 `trackRoot` 挂载世界空间胎痕，和 `KartView` 旧飘带分开绘制。

## 2. 触发条件（静态可证部分 + 待 P3-A 部分）

### 2.1 静态可证：物理层的滑移状态（胎痕的输入源）

- GF3044 横向力函数 `0xA39040`（帧函数 `0xA34B40` 的横向阶段）计算前/后轴滑移并做
  阈值比较，比较常量位于全局浮点表（dump VA）：`0xfe6db4=0.0`、`0xfe5744=1.0`、
  `0xff2d48=5.0`、`0xfe6a9c=10.0`、`0xff448c=15.0`、`0xfeea3c=0.5`——即滑移/速度门限
  是 5/10/15 m/s 档与 0.5/1.0 因子档（完整语义见 `docs/handling.md` 的滑移公式章节；
  `frontSlip/rearSlip = steer - vLat/speed ∓ yawTerm` 等）。
- 车参数结构（参数序列化函数 `0x7AA600` 一带，名指针引用点 `0x7aa81f`/`0x7aaea1`/
  `0x7ab34d`）：`slipBrake`（+0x44）、`driftSlipFactor`（+0x70）、`driftMaxGauge`
  （+0x08）——胎痕相关的“滑移强度”在物理侧由 `driftSlipFactor` 缩放。
- 原版没有“轮胎类型”作为胎痕条件：GF3044 车参数表里没有 tire-type 字段（轮胎外观
  是模型贴图，如 `wkc_tire_t*`），胎痕对四轮/两后轮一视同仁的可能性大（待 P3-A 确认
  是否只画后轮）。

### 2.2 待 P3-A：SkidMarkManager 自身阈值未能静态取出

- GF3044 dump 的类注册指针（COL/vftable 交叉引用）在 `.rdata` 加密区（dump 内
  `tefzurko` 段熵 7.95），静态扫描 `ReSkidMark`/`SkidMarkManager` 名称串无任何代码/
  数据引用；P3563 解包镜像里注册链完整（TD `0x13d8c54`/`0x13d8c70`，注册块
  `0x137cd00` 一带）但 vftable 槽位同样被壳藏匿。因此以下原版数值只能靠 P3-A 动态
  取证：滑移角阈值（rad）、最低速度、表面类型掩码、单段长度、寿命/淡出时长、上限
  条数。
- 实现默认值（提案，待 P3-A 校准）：`drifting && 侧滑角>~5° && 车速>~15 km/h &&
  沥青表面`。寿命与容量采用第 3 节的 Web 策略。

## 3. Web TS 实现规格（定案）

### 3.1 数据流与边界

- **物理状态驱动（现状不动）**：`src/game/vehicle.ts` 的漂移状态（`drifting`、
  `slipDetected`、前后速度分量）+ `src/game/track-surface.ts` 的表面表（`grip/drag/
  driftGauge` 三类表面，`:7-23`）+ WASM 内核 `Gf3044VehicleKernel`（`gf3044-wasm-
  kernel.ts`）输出 `slip_state`、`drift_intensity`、`lateral_force` 等。
- **视觉渲染层（新增）**：新建 `src/game/skid-marks.ts`，由 `world.ts` 在装载赛道时
  创建、挂在 `trackRoot` 下；每帧从 `KartView`/`VehicleState` 读两后轮触点（复用
  `kart-view.ts` 的 `REAR_TIRE_EDGES` 触点算法与 `groundHeight` 回调）与滑移量，向
  世界空间几何追加 quad 段。
- 边界结论：胎痕不改变物理，不需要 WASM 再移植任何逻辑；滑移“够不够打滑”的门限
  判断放 TS 层（一段 3 行比较），无需为胎痕单独移植原版代码。

### 3.2 渲染实现要点

- 生命周期：贴花挂在赛道场景，正常比赛持续老化，暂停冻结年龄，重开清空，换图时销毁。
- 几何：单 `BufferGeometry` 动态追加（`setDrawRange`），每段 2×2 顶点 + 2 三角形；
  Web 候选的 y 取 `groundHeight(x,z) + 0.08`，配合 `polygonOffset`（factor/units ≈ −1/−1）避免
  z-fighting；`renderOrder` 略高于路面。
- 贴图：`theme/korea/texture/kor_tireline.png` 原字节放入
  `public/assets/effects/skidmark-tireline.png`；`wrapS=Repeat` 沿段长映射，
  U 轴沿行进方向、V 轴跨胎宽，alpha 作 mask，覆盖率上限 0.55（`inferred`）。
- 旧实现保留几何，但 5.5 秒后所有顶点完全透明。仅查询 `hasSegmentNear` 会给出假阳性。
  现在由顶点着色器用出生时间计算衰减，5.5 秒后保留初始覆盖率的 78%，两端仍有渐变。
  每 0.5 m 最多生成两段，32,768 段循环覆盖最旧记录，至少容纳 8,192 m 双轮有效采样。
  固定索引，位置、UV 和年龄数据只上传新增或修改的范围。顶点和索引各端约占 4.25 MiB。
  这些参数为 `inferred`，原生寿命与淡出曲线待取证。
- 触发（提案默认值，见 2.2）：漂移中、贴地、侧滑角 > 5°、速度 > 15 km/h、表面为
  沥青（按 `track-surface.ts` 表排除沙/冰/草，待 P3-A 校准）。

### 3.3 与现有代码的接口

- `world.ts` 管理网格和材质，`game.ts` 在比赛中提交车况和后轮坐标。复位或传送会断开当段，保留已画痕迹。
- `kart-view.ts`：公开 `rearTreadWorldPositions()`（现 `updateTrail` 内部已算）供
  `SkidMarks` 复用。比赛初始化时有 `SkidMarks` 即关闭旧飘带。
- `vehicle.ts`：无需改动；侧滑角由已有 `lateralVelocity/forwardVelocity` 派生。
- `track-surface.ts`：复用现成表面查询，不改表。

## 4. 需要 P3-A 主链路配合的接口

1. **0xA39040 状态字段**：请在实机 trace 中加 `front_slip / rear_slip`（rad）、
   `slip_force_640`、`surface_mode`、`drift_intensity` 逐帧导出，用于校准 3.2 的
   阈值（滑移角/速度/表面）。
2. **SkidMarkManager 动态取证**：实机对 `SkidMarkManager` 实例 vftable 下读断/钩子，
   抓 `ReSkidMark` 创建时的入参（位置、法线、滑移、速度、表面）与 D3D 纹理指针，
   确认贴图条目与“寿命/上限/段长”三个常数。
3. **trace schema**：新增事件 `skid_emit{t_ms,x,y,z,slip_front,slip_rear,speed,
   surface,seg_len}`，便于与 Web 侧自验对拍。
4. **ABI 扩展点**：`wasm-src/gf3044_abi.h` 与 `experiments/gf3044-core/layout.mjs`
   的 FIELDS 只允许**末尾追加** `front_slip`/`rear_slip` 输出字段（保持现有 50 字段
   偏移不变）；P1 内核现把 `slip_force_640` 固定为 0，扩展时一并解绑。

## 5. 风险 / 工作量 / 待确认

- 待核对原生纹理绑定、寿命、上限与局部表面条件。坡面采用现有 `groundHeight` 采样，
  跨层桥面和陡坡的遮挡需要另行对拍。
- 超过环形上限时旧段仍会被替换。保存范围是一场比赛，重开和换图后不保留。

## 6. 复现脚本

- `npx playwright test tests/gf3044-skid-marks.spec.ts --workers=1` 覆盖 7,000 m 保留、8,500 m 环形覆盖、暂停、重开、表面和触屏。过线用例将年龄推进 180 s，在同一相机下开关胎痕网格并读 WebGL 像素，要求超过 200 个像素变暗。

- `scripts/skid_assets_and_xrefs.py`（本目录）：从 `theme_00000.rho5` 列出胎痕相关
  entry 并解出 payload 校验 SHA-256；扫描 dump 的类名/参数名交叉引用与浮点比较常数。
