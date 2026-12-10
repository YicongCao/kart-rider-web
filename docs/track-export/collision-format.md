# GF3044 赛道碰撞数据

**可以自动导出作者标记的三角面、表面参数、活动障碍和事件声明。** 最有价值的静态数据在场景节点的纹理槽 `TexProperty.property` 里。工厂集装箱在普通 `Box` 节点下有 `<road/>`，城堡地毯甚至在同一张贴图内按三角面区分 `DF0.3` 和普通表面。按材质名或 `Road*` 节点名筛选都会丢失信息。活动物体另有对象表，`object type="obstacle"` 和 `type="event"` 可以直接区分。原型把证据绑定到两张已发布 glTF 的每个源网格区间。

**仍需原版实车对照的部分**是哪些三角面在何种模式下挡车、如何定位活动碰撞子树，以及未标记的装饰物是否可穿过。二进制可以证明一个面被声明为道路表面，不能单凭该字段判定顶面可行驶、侧面必挡车；带有复位参数的水平面就是反例。本次没有逐帧观察 GF3044 客户端。以下坐标、标签和引用为直接读取，驾驶机理单独标为推断。

## Web 运行时修复与实车复验

独立审计基线为 `test/gf3044-collision-audit@492ef171`。前述源格式调查之后，运行时采用单一索引 `src/game/collision-mesh-ranges.json`。原四图继续使用原表。新图仍要求 glTF 带有可用的 `roadRanges`，补充索引按 track / mesh / 首索引匹配同一个 primitive。每项保留 `first`、`count`（索引单位）、`kind`、Object47 `node` 和 `source`。`road:N` 表示有效纹理的 Typed27 属性树 ID，`COL-NNN` 可追溯到审计坐标与 `scripts/gf3044/collision-exceptions.json`。

**180 张可竞速新图的扫描结果。** 共有 26,147 个带 `<road>` 的网格片段，含 1,306,865 个三角面（含活动场景的静态烘焙姿态）。活动实例声明按类型计数为 obstacle 530、event 51、itemCube 31、waterMine 14、mine 12、dummy 7、banana 5、未声明 48。导出器从 material batch 的全部位置与索引回验源数据。仅放行经测试确认类别中的静态表面：带空 road 或仅音效属性的不透明 `fact_container1/2`；带 road 的 `house_oj_t_63` 起跑面（在路线起点 XZ 插值，在全图所有合格片段中选取高度误差小于 0.25 且最近的一个面，再仅沿获选源片段内共享完整 XYZ 边的可行驶面扩展；插值高度的绝对误差相同时，依次按 Object47 源节点 ID、发布 mesh ID、源面在该 mesh 中的首索引从小到大决胜。片段内外采用同一排序，退化面筛除后仍使用原首索引）；以及下表审计过的无标记几何。新实心面排除 movable 及其共享引用、带动画控制器的祖先、禁用或声明为机关的子树。事件暂不生成触发体。

补充索引共 **160,885 B**，SHA-256 为 `d3c997cf76159f5155df105e1e9b4e7cb5d6a91dbf1fb44c14679049c7e7a47d`。180 张竞速地图中 37 张无补充索引，126 张仅有 reset，17 张有补充 ground 或 wall。共 245 个 mesh 条目、1,023 条区间，引用 570 个 ground、1,140 个 wall 和 9,558 个 reset 源三角面。运行时按 `abs(normal.y) >= 0.65` 区分地面和墙，复位标记 `road.surface="리셋"` 优先于 Road 区间和材质回退。逐图检查索引对齐、边界及跨类别区间重叠。其他主题的障碍行为和独立审计的 14 个待确认候选仍待验证。

从 `e6880ba3` 的基线索引全量重建得到原 SHA-256 `e21215bb8815ea386c60dc255e3fc883dbaf10e464584a9b3d6114f991bab773`，确认既有表项可原样再生成。加入 COL-014 后重建只新增 `village_I02` mesh 6 的 8 条区间；其余赛道逐字节未变。

`brodi_I01` 提供了同高度相反声明的实物样本。`Plane2066@s0` #2390 的纹理对象 #2392、属性树 #1208 明确声明 `road.surface="리셋"`，对应 mesh 154 的 first 21。`Object90@s0` #1076 的纹理对象 #1077、属性树 #544 只有空 `<road/>`，对应 mesh 43 的 first 60。后者落在 `[0,60)` Road 区间之外，但 `nfac_road001` 材质足以把它加入地面。两三角面高度均为 64.9609985，只有两个顶点相同，平面交集面积约 404.46。Web 采用具体复位声明优先于普通地面的规则；二进制能证实声明与几何，原客户端的同帧优先级仍缺实车对照。

运行时在有地面的空间格内索引可行驶坡度的 reset 面。在地面查询点或扫掠的实际交点，若 XZ 落在复位三角形内（含边界），且其三顶点相对候选地面平面的垂直偏差均不超过 0.0001，则略过该候选并继续查找其他路层。重叠内 `(363.7443,64.9610,-551.7982)` 的两种查询都返回 `null`，移除 #2390 后都能命中。运行时保留重叠外的路面和异高桥面。该规则处理地面支撑，车辆落下后仍由既有救援逻辑处理。源 reset 与手工实心例外发生冲突时，导出器报告节点及审计项，并按纹理属性树记录全部有效 reset 面，透明度不参与筛选。

例外表的 XZ 界限只筛选三个顶点均落入审计范围的源面。`moonhill_I02` #656 和 `wkc_R01` #1850 的 MASK 树牌绑定同一张 256×256 PNG，阈值为 127/255。导出器校验内容哈希，读取发布 primitive 的 `TEXCOORD_0`，按纹素中心划分 4×4 个双线性插值单元。只有影响该块的 **5×5 个纹素**全部达到阈值时才保留，随后合并相邻区块并在 UV 空间裁剪。透明孔洞、窄于区块的细节、边缘不足一块或超出图像的部分会被舍去。这是依据渲染 alpha 构建的保守 Web 接触面，原版树体代理形状仍未知。

补充表按 mesh 编址。构造 `TrackCollision` 时，每个键必须匹配场景中恰含一个 primitive 的 mesh，行列表必须非空且逐行有效。加载器把多 primitive mesh 拆成多个子 Mesh，它们共享 glTF mesh ID；若该 ID 含补充行，构造即报出赛道和 mesh，避免一个 reset 区间作用于多块地面。仅当该 primitive 省略 `material` 字段时使用 glTF 默认不透明材质。显式 `material` 必须是非负安全整数，且能在 `materials` 数组内解析到材质对象，才能读取其 `alphaMode`；否则报错包含赛道、mesh 和材质索引。旧四图沿用原 Road 区间。

每条 MASK 实心记录只引用一个源面（`count=3`）。导出器将顶点的 B、C 重心权重四舍五入到 9 位小数，再清除相邻重复顶点（包括首尾），迭代去除两邻点之间的共线中间点。对保留的每条有向边，其余顶点须严格位于左侧，因而边界简单、逆时针且有正面积。导出器在十进制格点与实际 JSON 数值的精确二进制表示上分别检查该条件。9×9 全不透明样本在纹素中心边界重复产生的角点只保留一次，Python 导出和运行时构造共用该回归样本。

每个 MASK 源面在裁剪前检查三个 `TEXCOORD_0` 顶点的形状及有限性。NaN 或无穷值会终止导出，错误给出赛道、mesh、节点、源面首索引及 accessor；例如月光之城 mesh 2、节点 656、first 270、accessor 10。若三个 UV 都落在同一不透明矩形的闭区间内，导出器直接保留一次完整源三角形。三个 UV 可以重合在边界点上，此时 UV 面积为零，世界碰撞面仍可有正面积。有限 UV 与保留矩形没有交集时允许空输出。

普通路径和折返修复路径均对**最终九位小数顶点**做精确包含检查。以 `Fraction` 读取 JSON 解析后的 B、C 和发布 UV，计算 A=1−B−C，要求三个权重均非负、两个插值 UV 分量都在对应不透明矩形的闭区间。交集为凸集，因此全部顶点合格即可覆盖整片。舍入越界或边界折返时，依次尝试相邻九位小数格点和朝交集中心取点，只用通过同一检查的点构造严格凸有序子集。部分裁剪沿用原交集双倍重心面积 `> 1e-10` 的门槛。若角点无法组成合格子面，导出器沿重心坐标跨度较大的方向选取多组相邻格线，检查格线与交集边缘相交处的内部格点，再验证这些点的凸包。

若上述快速路径仍未恢复子面，导出器将源面和矩形约束写成整数格点 `(B×10⁹, C×10⁹)` 的半平面。候选范围包含转为 binary64 的最大舍入误差，实际接纳仍逐点使用精确包含检查。导出器从 UV 梯度及其有理逼近中选择一个互素整数法向 `(p,q)`，逐条检查有界范围内的整数线 `pX+qY=K`。每个格点都属于其中一条线。贝祖恒等式给出线内的全部整数解，代入半平面后用整数除法精确确定参数上下界。

每条线先代入解码后的固定坐标。若只有一个坐标变化，导出器用有理数反求各约束允许的整数区间，检查紧邻端点的舍入，再取交集。耗时与线长无关。审计样本的两条线各有 984,375,001 个格点，`X=5` 整线超过 U 上界 `25/512`，`X=4` 直接得到完整线段；只剩一条线，无法形成严格凸子面。若斜线上 B、C 独立舍入，合法参数可能分成多个区间。此时先计算肯定合法的内区间和包含所有候选的外区间，检查端点和内部候选。只要凸包在两种表示下均严格凸且精确双倍重心面积超过 `1e-10`，便可返回。证明面积上界时使用全部外区间的端点，以覆盖舍入边界上的可能解。

每个源面与不透明矩形的一次精确恢复最多访问 4,096 个整数线层级，累计探测 16,384 个格点。若面积上界仍允许合格解，仅在剩余线段合计不超过 4,096 个候选时逐点展开；凸子面搜索限 128 个点、50,000 次状态转移。预算耗尽时中止导出，报告 `search budget exhausted`、耗尽的资源以及赛道、mesh、节点、源面首索引和 UV accessor。几何无解须有共线、面积上界或穷尽搜索的证据。

将重建索引与 `895e32e` 按赛道、mesh、源面和 clip 顺序逐项比对，868 个 clip 中有 852 个的重心坐标发生变化。这些 clip 均在旧索引中越界，其中月光之城 mesh 2 占 732 个，WKC mesh 156 占 120 个。对每个变化的 clip，按 JSON 十进制值计算对应 B、C 分量的最大绝对差。788 个的最大差 `≤ 1e-9`，64 个的最大差 `> 1e-9`。全局最大差为 `2.9e-8`，例如 `moonhill_I02` mesh 2、`first=273`、零基 clip 21 的第 4 个顶点，B 从 `0.569562009` 变为 `0.569561980`。

上述历史对比中，两个索引的 980 条记录逐条具有相同的 `first`、`count`、`kind`、`node` 和 `source`，共引用 11,222 个源三角面。其中 28 个 MASK 源面分别来自月光之城（24 面）和 WKC（4 面），每个源面的 clip 数也相同。

大跨度 U=4,500,000 样本在 UV `(0.50399,0.49)` 的双线性 alpha 为 122.0328，低于阈值 127；地面和扫掠查询均为空，内部 `(0.495,0.49)` 两项均命中。裁剪地面在 XZ 边界判定时使用零外扩容差，避免普通道路的固定容差跨过细小透明间隙。

运行时先检查权重有限且满足重心范围，再将每个 binary64 坐标精确表示为 `2^-1074` 的整数倍，用 BigInt 计算边的叉积符号。正比例缩放保留方向，对次正规数也成立；相近乘积相减时的舍入不会掩盖微小正转或负转，真正共线仍返回零。该检查只在构造期执行，通过后才按扇形三角化。显式 clip 的每个世界三角面还须形成可用于相应地面或墙面查询的有限法线。世界面积或法线计算下溢时，构造立即报出赛道、mesh、源面首索引。普通网格的退化面继续跳过。月光之城 24 个源面保留 744 个多边形，WKC 4 个源面保留 124 个，共 868 个。回归测试逐个将多边形映射回源 UV，并检查包围该多边形的全部双线性采样纹素。

| 审计项 | 源节点 → glTF mesh | 实测与边界 |
|---|---|---|
| 001 工厂 R02 | `Box1340_Geom` #4 → 0，纹理有 road | 原轨迹从西侧撞到集装箱后停在 x≈171.73。 |
| 002 工厂 R03 | `Object180@s0` #1191 → 42，`Object45@s0` #2038 → 34 | 第二箱组 `(691.318,102.63,-928.1)`、yaw π 命中，单独移除 #2038 后为 `null`。实车撞击后沿箱体偏转。 |
| 003 工厂 I01 | `Box1062+@s0` #2142 → 96，纹理有 road | 左侧木箱正面产生接触，车辆停在 z≈−825.92。 |
| 004 玩具屋积木 | `Object50@s1` #209 → 29 | 选中 48 个三角面。原轨迹多次触碰前排积木。 |
| 005 森林树干 | `F_tree133@s0` #976 → 25 | 原审计轨迹从树干南侧约 3 m 经过，`(376.247,48.047,−171.531)` 穿过树冠包围盒内的空隙（canopy gap），应当通行。保持航向、起点 z 平移 −5 后，车辆撞到真实树干；定点 `(378.0,48.096,−174.7)`、yaw 1.5872 命中，移除 #976 后为 `null`。按树干三角面判定接触，扩大树冠 AABB 会在原轨迹上制造隐形墙。 |
| 006 月光之城树组 | `Plane3265@s0` #656 → 2 | yaw 0，透明处 `(509.428,50.306,-832.490)` 为 `null`。可见处 `(509.028,50.306,-831.49)`、`(509.033,50.306,-816.6)` 均命中，移除 #656 后均为 `null`。 |
| 007 WKC 桥塔、树组 | `Object02@s0` #1716 → 139，`Object274361503@s2` #1850 → 156 | yaw 0，透明处 `(278.258,25.281,-187.710)` 为 `null`，可见树体 `(276.058,25.281,-187.71)` 命中。桥塔 `(275.72,25.281,-191.3)`、yaw π/2 命中。分别移除 #1850、#1716 后对应正例均为 `null`。 |
| 008 城堡护栏 | `펜스@s0` #698 → 104 | 选中 6 个相接竖面。沿 +x 撞击停在 x≈727.71、高 69.47，持续加速未掉层。 |
| 009 黄金围栏 | `Object06@s0` #780 → 89 | 仅两个侧面，`first=78,count=6`。车辆停在 x≈429.11、高 411.77。 |
| 010 玩具屋出生 | `Object33@s2` #446 → 71，纹理属性树 #314 | 两片实际起跑区三角面覆盖路线出生点。菜单选图 → 确认 → 开始后，不按键 1.2 s，所有采样均接地，位置维持 `(833.8912,30.5569,−791.2505)`。无需移动起点或添加兜底平面。 |
| 011 运河拱桥 | `Object334_Geom` #148 → 11，`v_bridge01` | 接入 x≈194–273、z≈−497 至 −464 的 32 个上层桥面。桥冠、前后坡可查询，车沿 x 正向驶过。移除 #148 后弧面高度查询为空，从桥下扫掠不会命中桥底。 |
| 012 企鹅岛左侧 | `Cylinder01@s0` #514 → 10 | 4 个冰壁侧面覆盖左侧落点前的可见障碍。沿 (149.618,20,−286.852) 至 (167.731,20,−308.174) 的复现段，先命中冰壁，移除 #514 后该接触消失。 |
| 013 企鹅岛右侧 | `Cylinder03@s0` #518 → 11 | 2 个侧面覆盖另一处缺口。沿 (534.440,20,−663.070) 至 (551.583,20,−679.909) 的复现段，先命中冰壁，移除 #518 后该接触消失。 |
| 014 手指拱桥 | `Object01_Geom` #55 → 6，`v_bridge00`，纹理属性 `<road/>`（`sound=돌다리`） | 路线 s≈1963–1995、x≈119.26、z≈−266 至 −305 的 13 个采样点原 `groundHeight` 为空；桥面由非 `Road*` 节点合批，旧只按节点名的导出链未收。COL-014 只选中央 8 个桥面三角面后，846/846 路线中心采样有地面；真实入口默认车 22 m/s 从 z=−262 驶到 −303.69，峰值 y≈11.14，桥顶一个采样腾空后落地，0 次碰撞/复位。并列 #634 未接入。 |

运河和企鹅岛这三项都有 `road` 声明，导出时还要求声明没有额外的 surface 参数，并校验指定纹理、静态归属和几何范围。运河的发布材质标记为 MASK，但校验该纹理的哈希及全部 alpha 通道后，每个纹素均为 255，因此 32 个桥面需要各保留一个完整三角形。该规则仍要求有限 UV，取样越过纹理边缘时 alpha 也保持不变。企鹅岛两处冰壁以可见面的位置计算接触，路线的 13.5 米半宽仍只用于路线估计。整圈边缘待进一步确认。

从 Web 菜单进入后在故障路段复演。运河沿桥面从 x=185 驶至 x≈282.04，最高 y≈19.28，最低 y≈15.84，抵达对岸时有地面支撑且无撞击。两条企鹅岛轨迹各产生一次冰壁接触，车辆继续行驶 360 毫秒后仍接地，最低 y≈20。

以上八张图均经正常菜单进入。默认车身的 12 个墙面正例使用独立 `TrackCollision` 逐节点做移除对照，包含森林树干 `(378.0,48.096,-174.7)`、yaw 1.5872。旧四图也从菜单起跑、加速并复核接地。只有碰撞复演用定位接口复原审计起点，出生验证从起跑倒计时自然进入。可运行以下命令再生成索引、做点位回归和浏览器驾驶复验。最后一条使用正在运行的本地开发服务。

```sh
python3 -IB scripts/gf3044/export_collision.py "$GF3044_UNPACKED"
npm test -- tests/gf3044-collision.spec.ts
node scripts/audit-gf3044-collision.mjs http://127.0.0.1:5173/
```

`export_collision.py` 重建清单中旧 RHO 赛道的共用索引。有闭环的原生 RHO5 赛道由
`export_native_tracks.py` 使用同一构建器，将非空补充索引写入各自 `track.gltf` 的根
`extras.gf3044Collision`。运行时将这个可选对象作为补充索引的最后一级来源，并按相同规则校验网格、区间和裁剪。

原生 RHO5 可从有效纹理实例的空 `<road/>` 或 `road.surface=bcharge` 补充静态地面。
构建器按原三角面的法线选择地面区间，排除源 `AlphaProperty` 开启混合或 glTF 材质启用
透明的片段。`bcharge` 仅提供地面接触。复位面、起跑区网格和已审核的墙面沿用各自的规则。
`native-collision-exceptions.json` 单独记录城堡 `castle_R02` 的 `Object95@s0`（#894）与 `Object274361558@s0`（#901）。
两个节点共用纹理属性树 #71（空 `<road/>`、全透明 `transparency` MASK 纹理），分别对应沿路线布置的下层桥面代理与前后坡面代理。构建器通过材质、
纹理 alpha 和源属性校验后，以完整原三角形的权重写入两个节点的地面裁剪区间，其中 `#901` 显式标记 `overlay: true`，运行时仅对带该标记的地面代理在有限步高上限内启用上覆优先，不影响旧 184 图及未标记路面。

下文的原型实验和“现有 Web”记录均为接入前基线。

## 归档边界与负证据

直接枚举安装镜像全部 309 个 `track_*.rho` 的 RHO 目录。307 个赛道包中，306 个含主 `track.1s`，`track_village_R07.rho` 仅有四张图，目录配置指定读取 A07；另有 `track_common.rho` 和零条目的 `track_.rho`。共 4,734 个条目，含 719 个 `.1s`、2,219 个 `.kap`、1,537 个 `.png`、218 个 `.dds`、39 个 `.bml`、2 个 `.tga`。没有 `.col`、`.kcl`、`collision*.1s` 或 `track_meta` 文件。六个样本均直接从归档读过主文件；样本导出使用只读解包副本。

主文件全部严格解析至 EOF。另有 306 个 `skydome.1s`、106 个地区/反向/活动变体 TrackContainer 和一个特殊文件。**`track_china_R02_sn11.rho/장애물.1s`（韩语“障碍物”，1,751 B）是一个独立资产**：根是 `Relement`，完整解析出 7 个 Relement、1 个 ReTriList 和 3 个渲染属性。纹理 `city_anjun_t_c02` 带 `<road/>`。主 `track.1s` 中没有这个文件名的 UTF-16 字面值，实际实例化方式待查。这个例外不支持“每张图另附一套碰撞包”的假设。其他变体的对象表同样含 ToRoad、ToBlackPlane、ToMovableObject 等。调查边界为 GF3044 的赛道 RHO、样本主题纹理和 Web 导出链；全客户端通用行为代码与 DataPack `.rho5` 的资源引用尚未穷举。

六包完整目录如下。六个共用列的单位均为逻辑字节，首列大小为磁盘上的整个 RHO 字节数。

| 包（RHO 大小） | track.1s | skydome.1s | xt_bigmap.png | xt_minimap.png | xt_trackCard.png | xt_trackThumb.png | 其余条目与大小 |
|---|---:|---:|---:|---:|---:|---:|---|
| factory_R01 (742912) |1536006|8260|27293|15620|161057|74563|无|
| factory_R02 (635392) |1170188|8260|8962|8286|151584|70027|`fa_m_fence_c_1.png` 1792，`fac_cliff00.dds`、`fac_obj09.dds`、`fac_sign05.dds` 各 16512|
| factory_R03 (832768) |2176105|8260|12157|9099|146646|70088|无|
| castle_I02 (733440) |1666174|10108|9117|8321|119522|57184|无|
| village_I01 (5862912) |700696|33410|14190|6167|111050|53155|`track_{anycall,cn,coke,id,jp,ru,rvs,th,vn}.1s` 依次 3431440、1074988、789244、1953096、2463227、918424、790801、1731389、962492|
| forest_I01 (649728) |595891|8249|13448|5609|150476|69758|`track_rvs.1s` 649190|

`track_common.rho` 共 29326336 B。`aiPath/` 有 2,219 个 KAP，共 28656242 B。全部 14 个 BML 均按属性树解析至 EOF。`track@zz.bml`（89360 B）含 folder、变体、模式、难度等选图字段，`blocked` 位于 track 目录行，无三角面或场景对象 ID。`rail.bml`（728 B）的六个属性是 id、accelFactor、gravityFactor、max/minVelocity、resistFactor。其余为 `challenge.bml` 11690、`challengeLocale@{cn,kr,tw}` 5594/6920/5340、`randomTrack@{cn,kr,tw}` 41514/61450/44166、`timeAttackFilter@zz` 45676、`trackLocale@{cn,kr,tw}` 67276/63556/54190、`ti/guide.bml` 860 B。25 个赛道内 `track.bml` 另含 `warp`、`rainEffect`、`bonusItem` 等玩法配置，六个目标包均无此文件。

从仓库根执行以下命令可生成全部归档、文件名、逻辑长度清单；`GF3044_DATA` 指向本地 Data。

```sh
python3 -IB - "$GF3044_DATA" <<'PY'
from pathlib import Path
import sys
sys.path.insert(0, str(Path('scripts/gf3044').resolve()))
from rho_extract import RhoArchive
for path in sorted(Path(sys.argv[1]).glob('track_*.rho')):
    print(path.name, path.stat().st_size, sep='\t')
    for e in RhoArchive(path).entries():
        print(path.name, e['path'], e['size'], sep='\t')
PY
```

## 对象图与线格式

对 306 个主文件按 **Object47 新定义** 计数，共 739,758 个，引用不重复计数。解析以 class stamp 分派，不靠在二进制中搜索类名。下表列出全部实际类名。

| 作用 | 实际类和数量 |
|---|---|
| 容器、场景、几何 | TrackContainer 306，Relement 70162，ReTriStrip 115665，ReTriList 65200，ReToonRigid 27，ReBillboard 318，ReCamera 68 |
| 属性 | TexProperty 175276，BackFaceProperty 91020，AlphaProperty 67941，ZBufProperty 5708，MtlProperty 683，ToonProperty 23，FogProperty 1，WireProperty 1 |
| 控制器 | FloatController 87389，PrsController 41278，VisController 1658，MorphController 15 |
| 赛道对象 | TrackObject 314，ToRoad 2526，ToDummy 3439，ToMovableObject 1607，ToBlackPlane 1012，ToItemCube 6384，ToLucci 1432，ToMinimap 305 |

主文件中没有 ToCollision、ToCollisionObject、ToWall、ToBlock、ToObstacle、ToTrigger、ToHit、Physics、Shape、Box、Sphere、OBB、AABB 或 StaticCollision 类。解析器支持的 `ToMesh`、`ToEventMesh` 在这些主文件及 106 个变体的 `trackObjects` 中也没有实例。节点名中的 Box/Cylinder/Plane 仍然是 Relement/ReTri*。解析器把 class stamp 命名为上述名称，不代表原文件保存 ASCII 类名。

| 层级或字段 | 字节布局，小端 | 可验证的归属 |
|---|---|---|
| Object47 / Typed27 | 新对象 `aa 47 + u32 stamp + u16 id`，引用 `bb 47 + u16 id`；新 typed `aa 27 + u16 id` 或 `bb 27 + u16 id` | 两套 ID 独立。sidecar 的 `[id,offset,length]` 从定义头开始，包含嵌套定义，均相对解包后的 `track.1s` |
| TrackContainer `0x28f90598` | 字符串（u32 UTF-16 code-unit 数 + UTF-16LE），scene Object47，u32 数量 + trackObjects Object47 序列 | 容器的主场景和活动实例是两个入口；活动子树可通过 ID 引用 |
| Relement / ReTri* 共用头 | 名称、子对象数组，3×3 basis + position + scale（60 B），两套 min/max 各 24 B，之间有 u8/u32，随后 f32、u8 enabled、11 个可选 slot、可选 Typed27 属性树 | 六图所有场景节点 `serializedBoundsOverride=0`、`cullingTraversalMode=0`、`rawScalar=0`、`nodeEnabled=1`。六图有无道路声明的网格都具有这些字段 |
| 三角几何与纹理 | TriList/Strip 在共用头后有 f32 和 Typed27 顶点/索引；剔除条带退化三角形并保留绕序。样本纹理在 slot[7]，TexProperty stamp `0x1a790496`，末尾 u8 + 可选 Typed27 树 | `property/road` 的 `surface`、`sound` 是**纹理对象实例**上的数据。可有空 `<road/>`、带参数的 road 或无 road。六图所有 Tri* 的顶点数据 `property` 指针均为空 |
| 属性树 | name、text、u32 属性数 + 字符串键值、u32 子节点数 + 递归树 | 分清 `TrackObject("track")/course/road`（路段拓扑）、`ToRoad.records[].surface`（路径记录）与 `TexProperty.property/road`（具体几何） |
| ToRoad `0x07de0249` | 名称、可选树、u8 cyclic、records；每条含名、位置数组、门索引三元组、surface 字符串、表面索引三元组、帧（位置/前/上） | 工厂 R01 全部 105 条、城堡全部 30 条记录的 surface 为空、surfaceIndices 长度为 0；仍有纹理表面标记。村庄与森林另有非空 surfaceIndices |
| ToMovableObject `0x2e6105e0` | 名称、可选树、60 B 变换、child Object47、u32 ordinal | `property/object@type` 指定用途，child 的几何、属性及 PRS/Vis 控制器给出形状候选与动画来源；ordinal 为实例号 |
| ToBlackPlane `0x1cf80490` | 名称、可选树、4×vec3 顶点、vec3 法线、4×u8 边标记 | 确有独立四边形。城堡 `bp00` #779 @ `0x193f05` 长 85 B，四边均 1，法线约 `(-.459,-.889,0)`，源 Z 跨 -95.58 到 219.11。挡车、剔除或其他用途缺客户端行为证据 |
| 其他 | ToDummy 有变换；ToItemCube/ToLucci 另有 ordinal；ToMinimap 有中心、比例和尺寸；TrackObject 可只有名和属性 | 位置、拾取点、声音半径均不能直接补成物理体 |

1,607 个 movable 定义中读出 1,521 个直接 `object@type` 声明：obstacle 1091、ltejump 237、event 99、itemCube 31、dummy 29、waterMine 14、mine 12、banana 8。原型保存声明原文，不推导剩余实例的默认值。六图内未发现明确编码普通装饰“可穿过”或“可破坏”的开关。静态场景的 node.additionalProperty 也可声明 `object`（例如 factory_R03 的 `회전06`），和被 movable 持有的子树须分别识别。全库另有少数 `ROAD`、`roda` 拼写，能否等价由客户端比较规则决定；本原型只匹配样本中实际使用的小写 `road`。

## 六图对照

下表的网格单位是场景遍历得到的有效网格片段。`非Road名且带标记` 仅统计主场景、无 `Road*` 祖先且有效纹理含 `<road>` 的片段；它衡量名称规则遗漏的**源声明**，并非等量的新墙。实际运行时另会将含 `road` 的材质加入地面候选。对象表中每图另各有 1 个 TrackObject 和 1 个 ToMinimap。

| 地图 | 主场景片段 | 非Road名且带标记 | ToRoad / Dummy / BlackPlane / ItemCube / Movable | 具体几何和声明 |
|---|---:|---:|---|---|
| factory_R01 | 1107 | 138 | 21/29/8/0/2 | `Dummy01-톱니바퀴a02/톱니a02@s0` #50 @ `0xc0b3` 长 9350 B，齿轮纹理对象 #51 带 `<road/>`，172 面含 96 个陡面。`Box1374@s0` #1793 的 `fact_container2` 没有此声明，源 AABB `(645.93,840.48,88.86)…(768.31,856.82,117.09)` |
| factory_R02 | 463 | 183 | 5/10/6/0/0 | `Box1340/Box1340_Geom` #4 @ `0x76` 长 3736 B，`fact_container2` #5 @ `0x11c` 长 146 B，带 `<road/>`。网格 AABB `(172.63,334.85,102.71)…(261.88,368.58,109.31)`；74 个三角面中 18 个近水平、56 个陡面。首三角中心 Web `(180.26,104.93,-366.72)`。静态可接触候选，与 R01 的同名纹理形成对照 |
| factory_R03 | 689 | 253 | 6/15/4/0/18 | `mo_box01` #2657 @ `0x1ec910` 长 5195 B，`object type="obstacle"` + `<ob/>`，源位置 `(930.01,1057.64,111.56)`；child #2658 → `mo_box01_Geom` #2659，还是 `fact_container2`。另有 `#mo_oi+/press01+01` #2838 带 `<press/>`，子网格纹理 `transparency`。箱体、压机是活动障碍，压扁/破坏规则需实机确认 |
| castle_I02 | 270 | 49 | 5/7/4/41/5 | 红毯 #165、#169 有 DF0.3；透明几何 `Box03@s0` #204 @ `0x4bf2a` 长 3803 B，纹理带 `<road/>`，78 面全为陡面，首三角中心 Web `(545.03,78.05,-899.43)`。这类透明边界比围绕房间造 AABB 更值得验证 |
| village_I01 | 348 | 31 | 4/11/0/31/0 | `RoadObj01@s23` #552 @ `0x3b1ff` 长 8890 B，草面 `tilegrass_128_03` 显式 `surface="리셋"`（复位），首三角中心 Web `(313.50,14.24,-309.11)`。`Trees00 07@s0` #663 无 road 标记，源 AABB `(48.95,550.24,13.22)…(60.95,582.24,31.25)` |
| forest_I01 | 518 | 18 | 1/7/0/24/0 | `water@s0` #1169 @ `0x50cfa` 长 1106 B，`F_water01` 显式 `리셋`，16 个水平面，Web 高 7.38。`F_tree123/F_tree123_Geom` #98 只有叶片网格与纹理，源 AABB `(218.74,234.99,65.62)…(249.61,244.93,103.67)`，可穿过性未知 |

静态路径均省略前缀 `scene/rootRelement/Scene Root/`。源坐标 Z 朝上，Web 为 `(x,z,-y)`。AABB 从渲染顶点烘焙后计算，只作定位。这里沿用当前运行时的 `abs(normal.y) >= 0.65` 区分近水平/陡面。

### 玩具屋的地毯和事件盒

核对 `theme_castle/texture/road_01_j.dds`、`road_01s_j.dds`、`road_01sg_j.dds` 的红底金边纹样，关联到使用它们的全部六段。`Plane06@s0…s4` 在 Web 高 69.46；另一块 `Object33@s1` 高 30.56。源纹理与具体索引可以复核，仍需将玩家穿模点与这两个高度对应。

| 源节点 | 纹理 / 属性 | glTF mesh，首索引，索引数 |
|---|---|---|
| #163 Plane06@s0 | road_01_j，无 road 子节点 | 18, 0, 54 |
| #165 Plane06@s1 | road_01s_j，road.surface=DF0.3 | 19, 0, 6 |
| #167 Plane06@s2 | road_01sg_j，无 road 子节点 | 20, 0, 36 |
| #169 Plane06@s3 | road_01sg_j，road.surface=DF0.3 | 20, 36, 12 |
| #171 Plane06@s4 | road_01s_j，空 road 子节点 | 19, 6, 24 |
| #444 Object33@s1 | road_01_j，空 road 子节点 | 18, 54, 120 |

在 `0x41d77`（442 B）读到 `aa 47 f8 03 fc 14 a5 00`，即 ReTriStrip #165。纹理 #166 @ `0x41e19` 长 168 B，头 `aa 47 96 04 79 1a a6 00`。末端 `aa 27 80 00` 开始 Typed27 #128，树叶的值为 `05 00 00 00 44 00 46 00 30 00 2e 00 33 00`。第一个三角中心 Web `(630.16,69.46,-592.28)`；同材质下一段首三角中心 `(588.18,69.46,-604.24)`。两处在当前 `/road/i` 地面候选中。`DF0.3` 的数值确实存在，具体阻力/抓地和掉落原因未通过驾驶验证。

`trackObjects[34]` #774 `mo_object27` @ `0x1937d3` 长 1842 B，头 `aa 47 e0 05 61 2e 06 03`。其属性树含 `object type="event"`、`inv`、`effect model="kaza02" tick="1000"` 及 `scale value="100"`。child #775 共享属性树 #477，持有 #776 渲染几何；#810 `mo_box01`、#816 `mo_box03` 同属 event，效果为 kaza01。**事件/触发候选**有对象级依据；触发是否伴随实体响应、检测体的尺寸和朝向未知。列车 #798/#801 声明 obstacle，位置分别为 `(655.50,898.53,73.43)`、`(551.24,914.07,73.43)`。各自 child 只有 Relement 和属性，没有子网格。主场景 #30 的列车纹理网格覆盖第一个位置，但不存在从这两个实例到 #30 的网格引用，不能据空间重合分配车体碰撞。

### 工厂转机的代理几何和姿态

R01 `trackObjects[55]` #4573 `mo_액체 회전기 ` @ `0x16eb3e` 长 33482 B，有 `object type="obstacle"`。child #4574 下既有可见机械网格，也有带 `<ob/>` 的 `액체 회전기ob01` #4591 → #4592 `ReTriList` @ `0x17547e` 长 5833 B。#4592 的纹理 #4594 为 `transparency`，属性含 `<road/>`；64 个三角面位于已发布 mesh 52 的 `[24,192]`。这是**活动碰撞代理候选**，证据有父实例、子树标记和实际三角面三层。另一个实例 `mo_road01` #4513 与 child #4514 共享 `property` #1060，二者都带 `<ob/>`。不能把所有可见子网格无条件当作实心。

R01 #4513 的 instance.position 与 child.position 完全相同 `(392.4793,913.8177,94.9019)`。城堡 #774/#775 也都写 `(662.4538,500.2059,69.5403)`。`scene.py` 当前把两层矩阵相乘，再烘焙静态几何；城堡 #776 因此得到源 Z 约 -171 至 -169，远低于地毯。二进制不能证明客户端也用这套组合。在客户端取到同帧矩阵或物体姿态前，活动范围只供归属和调试，不能据烘焙坐标装墙。普通静态场景则与现有 glTF 逐顶点匹配。

## 原型与接入边界

`kt_s1_parse.py` 已解码 `TexProperty.property`、`node.additionalProperty`、对象树、控制器和几何；`TrackContainer.trackObjects` 返回 value，原代码没有保留该对象的字节区间。`scene.py` 继承纹理、背面剔除、透明和材质等状态，按这些状态合批。原有 extras 只记录 `roadRanges`，纹理属性树、每段所有者、活动类别和源 ID 没有写入 glTF。`track_data.metadata()` 保留 ToRoad、出生点、小地图、雾和 course 等；`track_meta.json` 是生成物。`TrackCollision` 以旧四图外部区间或 mesh.extras 为主，材质含 `road` 仅补地面，同时森林河床有特例。

评审原型在 `scripts/gf3044/collision_evidence.py`，两份输出在 [factory_R01](collision/factory_R01/collision.json) 和 [castle_I02](collision/castle_I02/collision.json)。它复用渲染合批顺序、有效纹理继承、TriStrip 转三角列表、负行列式绕序和网格筛选，读取已有 glTF/bin 并**逐个对比全部 float32 POSITION 与全部最终索引**。每一行给出 primitive 0 的 `[mesh, firstIndex, indexCount]`、源路径、Object47 ID/偏移/长度、几何 Typed27 ID、纹理对象、属性 ID、road 子树和 movable owner。shape 由该区间索引的三角形定义。坐标取现有 glTF 的节点变换；movables 另保留实例和各子节点的源局部变换、控制器 ID 与声明。没有几何的实例保留空子树。源文件、glTF 和 bin 均有 SHA-256。两图共 1,393 个区间，工厂 2 个 movable / 13 个活动片段，城堡 5 个 / 3 个活动片段。`road: []` 表示未声明；`road: [{...,attributes:[]}]` 表示空 `<road/>`。sidecar 记录的是源语义，不给未知的 pass-through、breakable 或 solid 填默认值。

| 结构 | 使用条件及代价 |
|---|---|
| `glTF mesh.extras` 中的索引区间 | 自带正确的几何版本，适合发布已证实的静态区间。须另建对象表容纳没有网格的活动实例，更新时要重发 glTF |
| 独立 `collision.json` 引用 glTF | 本次采用。对同材质中的不同物体可逐行审查，空实例、事件和原始标签都可表达。渲染重新合批后必须重新生成并核对 glTF/bin 指纹 |
| 独立运行时碰撞几何文件 | 适合将来有独立三角汤、关键帧或验证过的专用形状时单独加载。需要坐标系、单位、所有者、局部/世界矩阵、版本和生命周期约定；直接复制静态渲染网格会增加下载与版本同步成本 |

建议首先让调试工具读取 sidecar，按源三角面查询当前地面/墙、作者声明和 QA 坐标。可评审的最小运行时接口是可选的静态 `mesh, firstIndex, indexCount, response`，由消费端区分 `ground/wall` 与 `trigger/reset`。只有经实车核对的静态接触面进入墙/地面索引，复位与机关单独查询；无新表时保持现有入口。活动实例还需要原版姿态、模式和触发/压机时序。对无明确声明的货架、箱、网片，先按材质/源名分组，利用 AABB 和车体高度作候选筛选，再用原版双向撞击、贴边穿行或特效触发核实。不能把整组 AABB 当成物理体，也不能据未找到字段断言可穿过。旧四图资产、ID、`road-mesh-ranges` 未改；共享运行时改动已用旧四图起跑/加速回归验证。

### 现有 Web 查询的对照实验

通过测试支持库的 `loadTrack()` 加载已发布的 glTF、bin 和 route，调用真实 `TrackCollision.queryWall(x,y-0.52,z,0,0.55,0.9)`。再在临时资产副本中为指定 mesh 的 `extras.roadRanges` 按首索引顺序追加**一段**源区间，用同一查询重复测量。三处使用源三角形的面心，故 depth 表示探针在面上的重叠量。该实验验证了索引和坐标接入方式；原版实际响应仍待实车确认。

| 场景 / 源节点 | Web 面心 (x,y,z) | 临时添加 (mesh,first,count) | 发布版墙查询 | 副本墙查询 depth |
|---|---|---|---|---:|
| factory_R01 齿轮 #50 | 372.615, 99.507, -275.527 | 4, 0, 516 | null | 0.9013 |
| factory_R02 集装箱 #4 | 180.256, 104.934, -366.724 | 0, 0, 222 | null | 0.5500 |
| castle_I02 透明边界 #204 | 545.029, 78.045, -899.429 | 13, 18, 234 | null | 0.8998 |

两个红毯探针 `(630.16,69.46,-592.28)`、`(588.18,69.46,-604.24)` 在两组的 `groundHeight` 都返回 69.46323。对于“穿过地毯后掉落”的反馈，还需要撞击方向、边缘坐标或连续轨迹；这两个面心当前有地面支撑。上述探针均未改写发布物。

## 复现和独立验收

从仓库根执行，选择含 NumPy、Pillow 的 Python，`GF3044_UNPACKED` 指向解包目录（内含 `track_factory_R01` 等）。移除 `--check` 即可重新生成样本。

```sh
for id in factory_R01 castle_I02; do
  python3 -IB scripts/gf3044/collision_evidence.py --check \
    "$GF3044_UNPACKED/track_$id/track.1s" "public/assets/tracks/$id/track.gltf" \
    "docs/track-export/collision/$id/collision.json" || exit 1
done
python3 -IB -m unittest discover -s tests -p 'test_gf3044*.py'
npm test -- tests/landing-sweep.spec.ts tests/track-surface.spec.ts tests/track-materials.spec.ts tests/course-recovery.spec.ts
```

开启该环境变量时，单测还独立解包每个源节点、纹理和活动对象的 Object47 头，并按字节核验地毯 #166 的 Typed27 属性树。正常 `scene.convert` 重跑两图的 track 和 sky，四份 glTF/bin 及各自的 track_meta 与原产物逐字节一致。原版独立验收优先复核三处：工厂 R02 集装箱侧面是否挡车，玩具屋两处毯面及 `Box03@s0` 是否对应实测落点，以及活动事件 #774 的同帧世界姿态、触发效果和通行性。
