# 主线自动发布

香港主机的 `kart-deploy.timer` 在开机后及每轮检查结束约 90 秒后检查 `YicongCao/kart-rider-web` 的远端 `refs/heads/main`。发布不依赖开发机开机。连续合入时追随最新提交，构建中途发现更新会跳过已经过时的候选。只更新线上站点，版本标签、下载包、DNS 和 Tunnel 保持原状。

| 目标 | 成品和核验 |
| --- | --- |
| [GitHub Pages](https://yicongcao.github.io/kart/) | `dist-time-trial` 对应 `YicongCao/kart` 的 `gh-pages` 根目录。普通快进推送后核对公网 `revision.txt`、`version.json` 和 `index.html`。 |
| [香港站](https://kart.yicong.me/) | `dist-online` 的页面、内核、场景和房间服务配套切换。核对公网 `revision.txt`、`version.json`、`duel.json` 和 `/api/health`。同版计时赛保留作练习回退。 |

`revision.txt` 是完整的游戏源码提交号。两个站点共用它，Pages 产物提交号单独保存。`version.json` 中的产品版本随 `package.json` 变化。

## 发布过程

1. 任务使用独占锁。若已成功发布当前提交，本轮只检查版本。Git 缓存和 Pages 专用密钥由无登录权限的 `kart-release` 管理。源仓经公开 HTTPS 读取，只有 `YicongCao/kart` 登记了写入公钥。
2. 从 Git 导出独立源码目录。容器只挂载该目录，以非特权用户安装锁定依赖，跳过安装脚本。随后断网执行赛道审计、两种构建、静态模型检查以及房间、模拟和通道测试。合并前的完整回归仍按项目流程执行。
3. 主机使用安装时固定的脚本和代理模板。检查两站模式、目录项和联机哈希后写入全新的发行目录，校验 `SHA256SUMS`。相同文件使用硬链接，禁止原地修改。
4. Pages 确认发布、香港站房间清零后，发布器用 `docker create --restart=no` 准备停止状态的候选。复查旧实例空闲和主线版本后，记录切换状态，发送 USR2 停止接房，等待排空并停止旧容器。确认旧容器已退出才启动候选。健康检查通过后启用 `unless-stopped`，调用 `select.sh` 切换回环代理。旧容器保留供回滚。只清理带 `.automatic` 标记且已不再使用的更早版本。
5. 两端都验明才写入 `state/delivered`。构建失败不会发布。两站独立更新，若 Pages 已生效而香港仍有房间，下一轮会接着切换。公网核验超时会重试，不会因网络超时强制回切正在使用的站点。手工切换和未知的 Pages 提交会阻止覆盖。

## 联机版本核验

香港站的固定模板 `stage.sh` 设置 `ROOM_LIMIT=5`，账号数据库和回放共用 `/races`。首次发布 V2 前先更新发布器。每次准备候选都在已校验的发行目录中执行 `/srv/kart/auto/bin/stage.sh`，包括复用旧发行目录时。单独执行本版模板只创建容器和代理配置。

旧容器停止到代理切换完成之间，香港站有短暂无服务窗口。新服务端在打开账号库前对相邻的 `accounts.sqlite.lock` 持有 SQLite 独占事务，进程退出自动释放。保留该文件，在线时切勿删除或替换。普通启动每次都恢复中断赛果。升级前的服务端缺少此锁，切换顺序对所有版本都适用。

候选启动、版本或代理校验失败时，发布器先停候选，再恢复旧容器并核对健康状态。若代理指针已移动且回环核验失败，等待候选房间清空后切回原指针。发布进程中断时，下一轮根据 `state/draining`、`state/switching`、代理指针和容器状态继续恢复。手工回退也须先排空并停止当前容器，确认退出后再启动旧容器。

V2 的 `online/site` 包含 `online-catalog.json` 和 `mp-v2/`。候选启动、切换和公网核验均要求 `/api/health` 返回 `accepting: true`，且 `build` 与 `duel.json` 的 `buildId` 完全相同（64 位小写十六进制 SHA-256）。仅在清单缺少 `buildId` 时，按 V1 的 `:wasm:scene:simulation` 哈希后缀校验。旧实例的 `rooms` 和 `running` 都为零才可切换。

## 安装与更新

从干净且经过审查的运维提交执行。开发机需要 Python 3.11 以上、已获目标仓管理权限的 `gh` 和已登记香港主机的 `cv_ssh` 模块。香港主机应已按[首次发布流程](../../docs/product/multiplayer.md#发布与回退)运行在线站点，具备 Python 3.11 以上、Git、Docker、本地 `node:26-bookworm-slim`、Nginx、systemd 和至少 6 GiB 空余空间。确认 `gh-pages` 只包含可整体替换的静态产物。

```sh
python3 -B deploy/auto/test_release.py -v
export PYTHONPATH="$HOME/Documents/Notes/PersonalAgent/infrastructure/scripts"
python3 -B deploy/auto/install.py prepare
python3 -B deploy/auto/install.py register
python3 -B deploy/auto/install.py install
python3 -B deploy/auto/install.py enable
```

`prepare` 和 `register` 只在首次安装时需要。私钥在香港本地生成。`install` 校验部署文件、传输校验和与服务定义，保留状态并切换运维程序版本。后续更换运维程序时先停定时器，确认本轮已结束，再运行 `install` 和 `enable`。合入游戏源码不会自动更新主机特权程序。可在启用前于主机运行 `sudo python3 -Bu /srv/kart/auto/bin/release.py --prepare-only`，只构建和校验候选。

若首次安装时香港站已手工发布了当前 `main`，原有两站作为接管基线保留，不写入 `delivered`。下一次 `main` 更新时才开始双站发布。缺少受控 SSH 模块时可直接执行 `python3 -B deploy/auto/install.py --help` 查看前置条件，日常轮询无需该模块。

## 核查与回退

以下命令在香港主机运行。`state/active` 是已接入代理的联机版本，`state/previous` 是上一个版本，`state/pages` 是已确认的静态仓提交。`state/delivered` 记录最近两站均通过的源码提交。

```sh
systemctl list-timers kart-deploy.timer
sudo journalctl -u kart-deploy.service -n 60 --no-pager
sudo readlink /srv/kart/auto/bin
sudo readlink /srv/kart/active-site.conf
sudo cat /srv/kart/auto/state/{active,previous,pages,delivered}
curl -fsS https://yicongcao.github.io/kart/revision.txt
curl -fsS https://kart.yicong.me/revision.txt
curl -fsS https://kart.yicong.me/api/health
```

需要人工维护时先执行 `sudo systemctl disable --now kart-deploy.timer`，等待 `kart-deploy.service` 不再运行，避免中断正在进行的发布。常规双站回退可将修复或还原提交按正常流程合入 `main`，重新启用定时器。不要重写分支历史。

紧急情况下保持定时器停用。按[香港站回退步骤](../../docs/product/multiplayer.md#发布与回退)核对容器标签、端口、`rooms` 和 `running`，先排空当前实例。可在当前发行目录执行 `sudo sh select.sh practice` 恢复练习，或停止当前容器、确认退出后启动旧容器，再从旧发行目录执行 `sudo sh select.sh <旧端口>`。恢复自动化前，先核对实际代理指向和 Pages 分支与状态文件的一致性，确认人工变更已妥善处理。禁止删除状态文件强行跳过检查。
