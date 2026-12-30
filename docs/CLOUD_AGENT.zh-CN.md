# Jarvis 云 Agent

[English](CLOUD_AGENT.md) · [文档目录](README.zh-CN.md)

在已启用 Codex 的本机工作区打开右下角对话，点输入框下方的「本机」，选「云 Agent」。先用来源菜单限定允许读取的页面和附件，再发送消息。云端模式持续到手动切换或面板重新挂载。打开历史记录不会改变运行位置。已保存的云端回复带云朵标识。

## 直连与准备时间

Mac 端从物理网卡的 IPv4 默认路由选取 en 接口。任务、模型列表、用量、登录和部署均使用同一条直连规则。OpenSSH 的 ProxyCommand 参数只调用绑定该网卡的系统 nc，直接打开目标地址和端口，没有代理服务器、跳板或共享 SSH 控制套接字。未找到物理网卡时会中止。使用现有 SSH 别名时请固定真实 IPv4 和已验证的主机公钥。不要在别名中配置转发或远程执行指令。

开发版启动后在本机后台预编译聊天接口，HEAD 请求不读取笔记或连接云节点。明确选择云 Agent 时，Mac 会为当前工作区准备一个空连接，提前进行 SSH 认证、启动隔离进程并检查 Codex。准备阶段不发送草稿、笔记、工具定义，也不发起模型生成。空连接最多保留 55 秒，切回本机或关闭面板时主动释放。调用一次即消耗这个连接，绝不跨工作区或跨轮复用会话。准备好的模型和额度信息超过 12 秒会重新查询。直接发送、准备超时或后续消息仍可能需要冷启动。登录、用量和模型检查同样会占用节点的单任务名额。

## 在哪里运行

| 位置 | 职责 |
| --- | --- |
| Linux 节点 | 每次临时启动独立 Node 进程和 Codex CLI，检查账号、额度、模型与工具隔离，执行模型会话、工具调度和获准的网页检索。模型请求仍使用 OpenAI 服务，计入节点登录账号的额度。 |
| Mac | 检查本地所有者、预算和来源，生成初步模型建议，组装上下文，读取获准的笔记和文件，校验每次工具调用，保存结果、变更记录与撤销信息。 |
| SSH | 同一任务连接双向传送公开进度、正文片段、用量及工具请求与结果。启用自动复核时，复核另开一次独立云端会话。 |
| OneDrive | 如果本机已启用同步，按原有范围处理保存后的内容。执行指令和实时回传不经过同步目录。 |

保持 Mac、Jarvis 和网络在线。收起对话框后仍可用头像观察状态。点停止会中断当前连接。断开时已落盘的变更保留撤销记录。重新生成沿用当前选中的运行位置，始终只读。连接失败、资源不足或账号异常时不会改用本机 Codex，也不自动重放写操作。服务器不提供离线排队或断点续跑。

工作区发送给远端的内容包括问题、授权上下文、工具定义和后续工具返回的内容，可能含文本、图片和历史对话。只在信任这台服务器及其管理员时使用。完整数据库、Mac 登录文件、工作区令牌和 SSH 私钥均不作为任务参数上传。云节点自己的 ChatGPT 登录保存在其独立状态目录。聊天采用临时只读模型会话，服务器不能借助聊天界面挑选主机、执行命令或获得任意路径读写权限。

## 节点约束

[启动器](../scripts/cloud-agent/launch) 对每台服务器只允许一个活动任务，包括模型检查和登录。启动前采样 CPU，空闲比例需至少四分之一且不少于一核，内存可用量至少 4 GiB，两个相关文件系统各至少 40 GiB 空闲。CPU、内存、I/O 的 10 秒平均等待压力分别低于 30%、1%、5% 才启动。

每个任务运行在临时 systemd 单元下，独立动态用户、CPU 空闲权重、单核 20% 配额、空闲 I/O 优先级、384 MiB 内存软限制、512 MiB 硬限制、禁用交换、48 个任务上限和 300 秒硬时限。Codex 工具轮次本身最长 240 秒。共享主机上的冷启动可能需要几十秒。超过限制时优先让出资源。无常驻服务、监听端口或定期扫描。连接丢失时工作进程监听标准输入关闭，异常断网由超时兜底。

## 安装与维护

适用于 Linux x86_64、systemd 255 和 cgroup v2。先核实宿主机身份、空闲量、压力、关键服务的基线以及 DNS 配置。脚本允许本机 DNS 存根 127.0.0.53，限制其他回环、链路本地和私有网络地址。部署前请在 launch 的 InaccessiblePaths 中将 example-private-service 替换为目标机需要隔离的服务目录，逐项核对。SSH 别名须预先验证主机公钥，支持非交互登录和执行固定启动器。首次准备使用有管理权限的入口。应用仅接受此 Mac 的本地配置，工作区设置和模型均不能覆盖它。

在 Latent 目录执行以下步骤。将示例别名换为已核准的节点。Mac 使用项目 Node 24 工具链，仓库需已有 esbuild。安装只使用 /opt/jarvis-agent，不替换系统 Codex。运行时下载有带宽和 CPU 限制，并验证固定版本的 SHA-512。

```sh
host=jarvis-node
scripts/cloud-agent/ssh-direct "$host" 'bash -se' < scripts/cloud-agent/stage.sh
bash scripts/cloud-agent/deploy.sh "$host"
mkdir -p -m 700 "$HOME/.config/jarvis-cloud"
(umask 077 && printf '%s\n' "$host" > "$HOME/.config/jarvis-cloud/host")
"scripts/cloud-agent/登录云 Agent.command"
```

只在终端与官方授权页之间使用设备码。登录后在云模式点模型菜单即可检查远端可用模型。每轮独立检查，仅在同一轮准备完成后的 12 秒内可直接使用检查结果。不必在云节点配置 OneDrive 或复制 Mac 凭据。云端组件升级时，在空闲时重跑 deploy.sh，校验通过后才会替换 Jarvis 专属文件。调整 CLI 时同时复核隔离协议和版本校验值。

检查任务可使用以下只读命令。空闲时临时单元已回收是正常状态。

```sh
scripts/cloud-agent/ssh-direct "$host" 'systemctl show jarvis-agent.service -p ActiveState,CPUWeight,CPUQuotaPerSecUSec,MemoryMax,TasksMax,MemoryCurrent'
```

要停用，先切回「本机」，待任务结束后移走本机 host 配置。彻底退役时需独立注销该节点的 Codex 账号，再清理 Jarvis 专属状态和安装目录。无需改动其他服务。

## 验证

```sh
node_modules/.bin/vitest run --maxWorkers=2 src/server/codex src/app/api/desktop/codex-status src/app/api/chat/stream/target.test.ts src/server/actions/chat-target.test.ts src/components/chat-panel.test.ts src/components/chat-answer-menu.test.ts src/server/agent/web-search.test.ts src/server/agent/mcp.test.ts src/lib/codex-routing.test.ts src/server/warm-desktop-routes.test.ts src/lib/chat-stream.test.ts
node_modules/.bin/tsc -p tsconfig.dev.json --noEmit --incremental false
```

上述测试使用合成事件。实际验收时另建空对话，关掉工作区、跟随页面、附件和联网搜索，用无敏感信息的短指令检查连接阶段、流式回复、停止和保存的云端标识。真机生成会消耗账号额度。
