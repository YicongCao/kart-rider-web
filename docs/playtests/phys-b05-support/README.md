# GF3044 逐车支撑几何（PHYS-B05）分支级验收

日期：2026-12-10 · 级别：分支级定向验收

## 被测版本

- 分支：`origin/feat/gf3044-phys-b05-support`
- 精确 SHA：`7102315a8f13aa799c2fdd836c5de22b00ca13af`
- parent：`e734de36367869562184c461afd0b0d650d2aa72`
- 本次测试分支：`test/gf3044-phys-b05-support-qa`，只新增本报告，产品树仍为
  `7102315a`。

本项只验收 GF3044 `rootBounds -> 支撑半宽/半长` 的逐车数据、原生 f32 规则、
运行表隔离和正常菜单换车取样。CMS、完整悬架、整圈性能和逐车 Windows 实机
trace 不在本次通过范围内。

## 环境

- macOS，Chromium/Playwright 1.56.1，Vite 7.2.2。
- 定向测试 Vite：`127.0.0.1:4371`，`strictPort: true`，独立临时 cache。
- 浏览器取样 Vite：`127.0.0.1:4372`，`strictPort: true`，独立临时 cache。
- 未连接、未重启、未占用 `5173`；未使用 Windows 前台。
- 测试期间 `browser-samples.mjs` 会重写
  `experiments/gf3044-support/browser-samples.json` 的非确定性位置/速度字段；
  跑后已恢复该已跟踪文件，本报告不包含该生成变更。

## 通过项

### 数据覆盖

`docs/gf3044-support-geometry.json` 与测试断言一致：

| 项目 | 数量 |
| --- | ---: |
| 目录条目 | 1545 |
| 可选（exported） | 1424 |
| 可选且成功提取 | 1424 |
| 共享模型（addModelFolder） | 146 |
| 非可选但可提取（assets_only） | 32 |
| 成功提取总数 | 1456 |
| 缺源模型（missing_model） | 89 |
| 解析失败 / 无效包围盒 | 0 / 0 |
| 半宽触发 0.98 m 钳制 | 282 |
| GF3044 原包逐字节一致的可选车 | 1299 |
| 仅 P3563 镜像、保留共享回退 | 125 |
| 运行查表条目 | 1299 |

125 辆 `p3563-only` 和 89 辆 `missing_model` 不进入运行查表。共享回退仍为
`halfWidth=0.7667911648750305`、`halfLength=0.8172281980514526`；`redFoot_R`、
`sledgeXUN` 以及 P3563 频道下的 `cotton6` 均无 `supportDimensions`。

### 原生 f32 oracle

- dump：`/private/tmp/gf3044_dump.bin`，
  SHA-256 `7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f`。
- 在 Unicorn 中重新执行 `0xA2E533–0xA2E59A`（含原 `0x603520` clamp helper），
  输出到独立临时文件。
- 408 组状态：宽度 `408/408` 位一致，长度 `408/408` 位一致，失败 0。
- 重跑的原生结果与仓库内 `native.json` 逐状态、逐 f32 位比较：408 组、0 个
  位不一致。

### 正常运行入口换车取样

从正常练习房菜单选择 `village_I02`，分别换 `cotton1`（棉花糖 C1）与
`shefferV1`（刀锋 V1），F5 发车，油门 0.5 s 后取样；`snapshot.kart` 与所选
车型一致，`phase=racing`，取样速度约 37.8 / 40.4 km/h。

| 车型 | 半宽 | 半长 | 横向探点 | 纵向探点 | 四探点 |
| --- | ---: | ---: | ---: | ---: | --- |
| `cotton1` | 0.8075599670410156 | 0.8544110059738159 | ±0.6460479736328125 | ±0.6835288047790528 | active，压缩 0.5 m |
| `shefferV1` | 0.7625786066055298 | 1.0661582946777344 | ±0.6100628852844239 | ±0.8529266357421875 | active，压缩 0.5 m |

快速直道取样只用于证明换车后的支撑探点尺寸变化；不评价整圈操控或悬架动态。

### 定向测试

- `npx tsc --noEmit`：通过。
- `npx playwright test tests/gf3044-support-geometry.spec.ts --workers=1 --reporter=line`：
  6/6 通过，包含 5 个静态/原生断言和 1 个正常菜单换车浏览器用例。
- `node experiments/gf3044-support/browser-samples.mjs`：通过，0 页面错误，
  四探点均 active，静止起跑压缩均为 0.5 m。

## 未验证与剩余风险

- 只替换了逐车半宽/半长。弹簧 `2940`、压缩阻尼 `0`、回弹 `588`、静止压缩
  `0.5`、探点内缩 `0.8`、torque scale `0.1` 仍是 P3563 值；CMS/完整悬架未验。
- 408 组是合成 `rootBounds` 状态，不是逐车 Windows GF3044 实机悬架 trace；
  只有棉花糖 SR 早前同场景零位参照。
- 125 辆 `p3563-only` 与 89 辆 `missing_model` 继续共享回退，不能声称拥有
  GF3044 同版逐车支撑尺寸。
- 1299 辆没有逐车驾驶/整圈性能覆盖；本次只抽 `cotton1` 与 `shefferV1` 做正常
  换车发车取样。
- 未跑 `npm run build`、全量 Playwright、全量审计或 186 图矩阵；本次是分支级
  定向验收，不是合并候选全量门槛。
- 未测第二款速度频道、漂移/碰撞中的悬架动态或桥面/坡面投影。

## 证据索引

原始证据在工作区
`work/playtests/phys-b05-support-2026-12-10/`，不提交到 Git：

- `logs/tsc.log`
- `logs/playwright-support.log`
- `logs/browser-samples.log`
- `logs/compare.log`
- `logs/oracle.log`
- `artifacts/browser-samples-rerun.json`
- `artifacts/native-rerun.json`
- `SHA256SUMS.txt`

被测版本与本报告结论分开记录；本项不阻塞 I02 桥面修复的单项验收。
