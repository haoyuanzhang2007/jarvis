# Jarvis · macOS 开发指南

[English](MACOS_DEVELOPMENT.md) · [文档目录](README.zh-CN.md)

## 从源码运行

准备 Node.js 24、npm、Rust stable、Xcode 命令行工具及 PostgreSQL 18 命令行程序。确认 `cargo`、`initdb`、`pg_ctl`、`createdb`、`psql` 在 PATH。以下命令从源码根目录执行，使用本地 Tauri CLI。

```zsh
npm ci
npm install --prefix "$HOME/.local/share/latent-tools" @tauri-apps/cli@2.13.1
export PATH="$HOME/.local/share/latent-tools/node_modules/.bin:$PATH"
npm run desktop:icons
npm run desktop:dev
```

独立源码检出没有外层工具链时，自动使用 `~/Library/Application Support/app.latent.desktop.dev/launcher/` 保存开发环境。开发配置不需要事先构建正式版或准备生产数据库。新机器每次打开终端时要保证 Tauri CLI 在 PATH。

| 操作 | 从源码根目录运行 |
| --- | --- |
| 启动 | `npm run desktop:dev` |
| 查看状态 | `npm run desktop:dev:status` |
| 停止 | `npm run desktop:dev:stop` |

保留启动终端，使用另一终端检查状态。⌘Q 退出开发版，红色关闭按钮只隐藏窗口。

### 首次打开文档和设置

热开发服务器按路由编译。第一次显示工作区后，服务器会在后台依次准备文档和设置弹窗。看到发往本机 `/w/~/~` 和 `/w/~/settings` 的两个 HEAD 请求属于正常情况。占位路径不对应用户笔记。打开文档仍会检查权限并读取当前内容。首次编译期间点击仍可能要等待，站内响应测试见桌面性能记录。

## 开发和验收

- **页面与交互**　编辑 `src/app`、`src/components` 或 CSS，保存后观察窗口。React Fast Refresh 通常保留组件状态。混合导出、服务端模块、布局或配置变化可能引发整页重载。换页和重启前先等编辑器显示 Saved。
- **原生功能**　修改 `src-tauri/src/*.rs` 会触发 Tauri 增量编译和窗口重启。用开发窗口核对菜单、快捷键、标题栏和拖动。开发版把 **Jarvis Dev** 标在标签栏右侧，便于区分。macOS 的三个窗口按钮和标签页共用顶部一行。拖动这一行的空白处即可移动窗口，包括侧栏开关和收件箱之间的空白。双击空白可以放大或还原窗口。按钮、标签和侧栏分隔线保留各自的操作。用 `⌘+` 或 `⌘=` 放大界面，`⌘-` 缩小，`⌘0` 重置。用 `⌃⌘F` 切换全屏，`⌘F` 在当前页面查找。热开发环境关闭 Next.js 的浮动状态按钮，构建错误仍会正常显示。浏览器可辅助检查布局，无法覆盖原生能力。
- **数据库**　开发启动器只运行 `prisma migrate deploy`。修改模型时在独立开发库中生成、审阅并保留追加迁移，运行 `npm run` 查看仓库脚本，更新 Client 后重启。不要对正式工作区执行 `db push`、`migrate reset` 或 seed。开发库备份用 PostgreSQL 工具。开发版禁用面向内嵌数据库的重启与备份菜单。
- **打包行为**　正式版的 macOS helper、内嵌 PGlite、启动握手、退出清理和安装资源需要单独验证。开发窗口没有启动这些组件。

就绪检查可以用 `curl --noproxy '*' -fsS http://127.0.0.1:3200/api/health`。预期返回 `{"ok":true,"db":"up"}`。继续确认首页进入工作区并能打开页面。验证热更新时可临时修改一段文案，在不手动刷新的情况下查看开发窗口，再恢复原文。Rust 修改后检查窗口自动重开，确认地址仍为 3200。

## 代码和数据边界

| 项目 | 开发版 | 已安装正式版 |
| --- | --- | --- |
| 标识 | `app.latent.desktop.dev` | `app.latent.desktop` |
| 服务 | `next dev --turbopack`，`127.0.0.1:3200` | 独立 `jarvis-node` helper，动态回环端口 |
| 数据库 | PostgreSQL，`127.0.0.1:55485`，库名 `latent_dev` | 默认内嵌 PGlite |
| 数据目录 | 开发目录 `~/Library/Application Support/app.latent.desktop.dev/launcher/`，数据库在 `pg/`，附件在 `data/uploads/` | `~/Library/Application Support/app.latent.desktop/` |
| 构建缓存 | `.next-dev/`，`src-tauri/target/debug/` | `.next/`，`src-tauri/target/release/` |

[启动器](../scripts/desktop/dev.mjs) 负责检查端口、准备开发数据库、启动 Next 并等健康检查通过，然后运行 Tauri。它使用 [开发配置](../src-tauri/tauri.dev.conf.json)，覆盖默认的 beforeDevCommand，避免重复启动 Next。开发配置的窗口数组完整声明了 macOS 标题栏和最小尺寸。

[原生入口](../src-tauri/src/lib.rs) 在 dev 构建和开发标识同时匹配时保留 devUrl。[Cargo 运行脚本](../scripts/desktop/run-jarvis-dev) 只把调试二进制和图标放入临时 macOS 应用目录，保持 Tauri 对进程的监控。Rust 源码变化时 Next 和 Postgres 无需重启。正式构建使用 [macOS 配置](../src-tauri/tauri.macos.conf.json) 内的后台 helper。

浏览器打开 [开发地址](http://127.0.0.1:3200/) 会访问同一开发库。旧的 3412 网页预览使用另一套数据库和构建。不要把免登录开发服务暴露到本机以外。密钥由启动器在本机生成，勿将它们放进源码、终端输出、截图或提交记录。

### 网页书签

在空白段落粘贴网址后选「书签」，或在已有卡片的更多菜单中选「更新预览」。桌面端会检查当前页面的写入权限，再读取公开网页。标题和摘要先返回，图标和封面缩小后保存在同一工作区。普通链接和重开已有笔记不会触发书签解析。网页要求登录、禁止访问或没有图片时，仍可点击原网址。

当系统只为公开域名返回 `198.18.0.0/15` 代理占位地址时，桌面书签会向[阿里公共 DNS](https://alidns.com/) 查询该域名的 IPv4 地址。该查询只包含域名和记录类型。返回的地址和所有跳转仍需通过公网地址检查。启动时设置 `LATENT_BOOKMARK_DNS_FALLBACK=0` 可关闭这项补查。离线复测见书签回归。

## Jarvis 图标和对话动效

[头像的 SVG 路径](../src/components/brand/jarvis-mark.tsx)同时用于应用图标、编辑器和对话。修改路径后在源码目录运行 `npm run desktop:icons`，重新生成启动页、浏览器图标和桌面资源。菜单栏使用透明的单色图，Dock 使用有留白的彩色图。应用标识符和数据目录沿用原值。

右下角的 Jarvis、对话栏头像和欢迎页头像在待机时轻轻呼吸、转头、眨眼。发出问题后进入思考状态，工具调用期间扫读，输出文字时切换口型，成功后点头一次。停止或失败时回到待机。关闭对话栏后右下角的头像继续反映当前任务。开启系统「减少动态效果」时保持静止。

展开对话中的活动记录，可以查看 Codex 公开进度、可用的思考摘要、工具名、目标、耗时和结果数量。摘要是否返回由模型决定。保存后的对话默认收起记录，点用时可再次展开。具体范围见[数据边界](AI-BOUNDARIES.md)。

独立构建后运行 `npm run desktop:benchmark -- --jarvis` 和 `npm run desktop:benchmark -- --jarvis --webkit`。两项测试在一次性工作区模拟返回事件，检查收起和展开、头像动作、停止、减少动态效果、分段摘要与历史记录。测试拦截模型请求。

## 完全退出后重新打开

用 ⌘Q 退出，再从外层入口打开开发版。开发启动器先准备服务和编译环境，窗口出现后由本机服务提供[启动页面](../src/app/api/desktop/launch/[file]/route.ts)。打包的应用从[内置启动页](../src-tauri/dist/index.html)开始，等待内嵌服务完成就绪握手。打包版和开发版都只在首次进入工作区时显示动画。点红色按钮隐藏窗口再从 Dock 恢复、重载、打开新页和切换标签都不重播。

[启动图案](../src/components/brand/jarvis-launch.tsx)与[动画样式](../src-tauri/dist/launch.css)在入口和工作区共用。更改头像或启动图案后，运行 `npm run desktop:icons` 更新静态入口。深浅主题跟随应用。进度按正在处理的步骤显示，首次建库、升级或开发编译需要更长时间。

进度按阶段更新，阶段间平滑移动。进入最后一步需要预加载完成，并且主页或要恢复的文档已经显示。准备失败或等待超时时会让出界面以便恢复，跳过完成动画。工作区就绪后，进度线缩成笔记标题，纸张展开，正文和待办逐笔出现。Jarvis 点头时勾选待办。收尾约 820 毫秒，点击、按键、触摸或滚动会直接进入工作区。开启系统「减少动态效果」时保留进度，省略收尾。动画只绘制图形，不创建笔记或待办。

独立构建后运行 `npm run desktop:benchmark -- --launch` 和 `npm run desktop:benchmark -- --launch --webkit`，模拟启动消息并检查真实工作区交接、失败重试、恢复文档、跳过收尾及重载。另用独立测试包检查 PGlite、本机就绪握手、退出与重新打开。参见性能与验证记录。

## 首次启动与新手引导

[首次创建本机身份](../src/lib/local-workspace.ts)时，新工作区进入[四步引导](../src/components/local-guide/guide.tsx)。进度只记录已到达的步骤。关闭应用后从该步继续。跳过、按 Esc 或完成后不再自动显示。升级、导入和已有工作区的进度字段为空，本机所有者可从侧边栏左下角「？」→「新手引导」主动打开。页面深链与设置链接优先打开原目标。

- 「保存并继续」提交称呼、工作区名称和界面语言，外观使用原有桌面主题设置。切换语言只在首次设置时同步更新同一笔事务创建、内容未变的入门笔记。
- 练习页与批注演示只修改内存，退出即丢弃。检查 Codex 由用户主动发起，启用前不保存模型选择。已有 AI 配置，包括停用的配置，都在「设置」→「Jarvis」中管理。
- Mac 本机工作区所有者在最后一步可以选「用 OneDrive 同步」，查看首次启用、恢复码、另一台 Mac 的连接方法和上传状态说明。点「打开同步设置」后仍需主动启用。见 [Mac 版 OneDrive 同步](ONEDRIVE.zh-CN.md)。
- 参观工作区会标出当前可见的入口。完成或退出不会创建页面。选「写一篇笔记」才会新建页面，会议入口不会自动录音。

独立构建后在源码目录执行以下验收。脚本在一次性 PGlite 数据库上首次启动，验证中英文切换、续看与重放、拖动、改写与撤销、导览、减少动态效果以及实际去向。测试拦截模型请求，无需改动已有工作区的启动状态。

```zsh
npm run desktop:benchmark -- --guide
npm run desktop:benchmark -- --guide --webkit
```

## 调试与测试

公式、文档、离线依赖和命令行准备流程见[本机 LaTeX](LOCAL_LATEX.zh-CN.md)。在 Mac 上执行 `npm run desktop:benchmark -- --latex` 前，先准备常用宏包。测试使用独立工作区，禁止向模型发送请求。

在源码目录打开第二个终端，使用相同的工具链。

```zsh
npm test -- scripts/desktop src/lib/local-mode.test.ts --maxWorkers=4
node_modules/.bin/tsc -p tsconfig.dev.json --noEmit --incremental false
node_modules/.bin/eslint scripts/desktop/dev.mjs next.config.ts
(cd src-tauri && cargo test --locked --lib)
```

完整单元测试使用 `npm test -- --maxWorkers=4`。上游部分端到端脚本仍假定有登录表单、演示账户和 3200 生产服务器。运行前检查目标地址及样本，避免混用日常开发库。

| 现象 | 先检查 |
| --- | --- |
| 终端提示端口占用 | `npm run desktop:dev:status` 和 `lsof -nP -iTCP:3200 -iTCP:55485 -sTCP:LISTEN`。仅停止已确认属于本项目的实例 |
| 浏览器就绪但窗口还没出现 | 开发目录 `~/Library/Application Support/app.latent.desktop.dev/launcher/logs/tauri.log`，首次 Rust 编译完成后才会出现窗口 |
| 修改交互图的独立 HTML 渲染器后没有变化或出现空白 | `src/lib/visuals/frame-client.ts` 和它导入的模块在启动时打包，响应头包含脚本的校验值。执行 `npm run desktop:dev:stop` 和 `npm run desktop:dev` 同步更新两者。编辑工作区里的 HTML 内容无需重启 |
| 页面错误或保存后没有变化 | 检查窗口标题、终端启动目录和 `logs/next.log`，确认开发服务运行。修改启动器、配置或依赖后完整重启开发版 |
| 数据库连接或迁移失败 | 检查启动终端和 `logs/postgres.log`，核对 PostgreSQL 版本和端口。不要删除 `pg/`、`pg.pass` 或 `auth.secret` |
| 原生事件、菜单或命令问题 | 看 `data/logs/jarvis.log` 和 `src-tauri/capabilities`。保留现有导航与 IPC 权限范围。调整 `tauri.dev.conf.json` 或窗口能力授权后，在开发版空闲时重启并核对原生命令 |
| Mac 右上角没有 Jarvis 图标 | 菜单栏图标默认隐藏，可在「设置 → 偏好设置 → 桌面应用 → 在菜单栏显示 Jarvis」开启。关窗后可点 Dock 中的 Jarvis 恢复窗口。验收时区分正式版和开发版，分别检查冷启动和重新打开窗口 |

## 构建 macOS 应用

在源码目录执行，先停止开发服务器。构建会生成独立的 Next.js 服务并打包本机的 Node.js，确认 Node.js 是可分发的独立运行时。以下数据库地址仅供构建解析。冒烟测试使用临时空目录。

```zsh
npm run desktop:dev:stop
npm run desktop:icons
DATABASE_URL=postgresql://localhost:5432/jarvis_build tauri build --bundles app
npm run desktop:smoke:embedded
```

产物位于 `src-tauri/target/release/bundle/macos/Jarvis.app`。发布前请按[发布清单](RELEASING.md)验证。构建本身不会更新已安装的应用。
