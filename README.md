<p align="center">
  <img src="assets/icon.png" width="88" alt="Jarvis">
</p>

<h1 align="center">Jarvis</h1>

<p align="center">
  <strong>Mac 上的本地优先工作区，把笔记、数据库和项目看板放在一起。</strong><br>
  <sub><b>J</b>ot · <b>A</b>rchive · <b>R</b>etrieve · <b>V</b>isualize · <b>I</b>nterpret · <b>S</b>ynthesize</sub>
</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/tag/macos-v1.5.0-J173"><img alt="Jarvis 1.5.0" src="https://img.shields.io/badge/release-v1.5.0-227655"></a>
  <img alt="macOS 13.5 及以上，Apple Silicon" src="https://img.shields.io/badge/macOS_13.5%2B-Apple_Silicon-30343b">
  <a href="LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/license-MIT-3866a3"></a>
</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/download/macos-v1.5.0-J173/Jarvis-1.5.0-J173-macOS-arm64.zip"><strong>下载 macOS 版 ↓</strong></a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="README.en.md">English</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-zh-dark.png">
  <img width="100%" alt="Jarvis 中的月球旅馆夜班手记，包含住客提问、前台回复和交班待办" src="assets/readme/note-zh-light.png">
</picture>

## 每张卡片都能写成一篇文档

月球旅馆开业前夜，301 号房的客人问：“订的是月景房，怎么窗外是地球？”

把这句话记进夜班手记，再在「开业清单」里新建一条 **月景房改名**。点开卡片，就能在里面写下客人的原话、备选房名和新版入住确认信。回到看板，早班一眼就知道还有哪些事没做完。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/board-zh-dark.png">
  <img width="100%" alt="月球旅馆开业清单按进度分列，月景房改名待处理，失重早餐试吃进行中，首班接驳船已就绪" src="assets/readme/board-zh-light.png">
</picture>

**表格、看板和日历共用同一批记录。** 把「月景房改名」拖到「已就绪」，表格里的状态也会一起更新。给任务加上日期，就能在日历里排期。

## 从随手记到交付

| 想做什么 | 在 Jarvis 里 |
| --- | --- |
| 边写边整理 | 输入 `/` 插入标题、待办、图片或公式。用子页面收好长篇资料，把常用页面放进收藏。 |
| 找回一句话 | 按 **⌘ K** 搜索整个工作区。打开原文，查看批注或回到先前的页面版本。 |
| 请助手润色 | 连接 Codex 后，选中文字，按 **⌘ ⇧ M** 添加批注，试试「`@jarvis` 把这段改成给住客的回复，保留那个笑话」。在对话里核对来源与修改。 |
| 整理会议 | 输入 `/meeting`，导入 TXT、Markdown、VTT 或 SRT。使用[本机语音转写](docs/LOCAL_TRANSCRIPTION.md)需 macOS 26 或更高版本及受支持的语言资源。 |
| 写技术文档 | 用 `/equation` 写行内公式，`/latex` 插入独立公式，`/tex` 编写完整文档。编译 XeLaTeX 需[配置本机工具](docs/LOCAL_LATEX.md)。 |

## 在 Mac 上安装

**Jarvis 1.5.0** 适用于运行 macOS 13.5 或更高版本的 Apple Silicon Mac。写笔记、管理数据库都可以离线完成，无需注册 Jarvis 账号或安装服务器。

1. 将 [Jarvis 安装包](https://github.com/haoyuanzhang2007/jarvis/releases/download/macos-v1.5.0-J173/Jarvis-1.5.0-J173-macOS-arm64.zip) 和 [SHA256SUMS](https://github.com/haoyuanzhang2007/jarvis/releases/download/macos-v1.5.0-J173/SHA256SUMS) 存到同一目录。在该目录运行 `shasum -a 256 -c SHA256SUMS`，确认结果为 `OK`。
2. 解压 ZIP，将 **Jarvis.app** 拖入「应用程序」并打开。
3. 在[首次启动向导](assets/welcome-zh.png)里选好语言和外观，打开「开始使用 Jarvis」试写。上图的月球旅馆是演示项目。

> [!IMPORTANT]
> 这个版本使用临时签名（ad hoc），未经 Apple Developer ID 签名或公证。macOS 可能阻止打开。请先确认下载来源与校验结果，也可[从源码构建](docs/MACOS_DEVELOPMENT.md)。

## 数据和隐私

<details>
<summary><strong>笔记保存在哪里？如何备份和更新？</strong></summary>

Jarvis 内置 Node.js 和 PGlite。工作区保存在 `~/Library/Application Support/app.latent.desktop/`。请按 **⌘ Q** 完全退出，再备份整个目录，保留数据库和附件。

可按需启用 [OneDrive 同步](docs/ONEDRIVE.md)。新版本通过 [GitHub Releases](https://github.com/haoyuanzhang2007/jarvis/releases) 手动安装。早期本地试用版（包括显示 1.4.3 的版本）沿用同一数据目录，替换应用前请先备份。

</details>

<details>
<summary><strong>哪些操作会联网？</strong></summary>

使用 AI 助手要在设置中连接 Codex。请求会将相关上下文发送给 OpenAI，并消耗账号额度。聊天中的联网搜索默认开启，可用输入栏的地球按钮关闭。网页书签预览会访问目标网站。

处理敏感内容前，请检查助手可访问的来源和会议自动摘要设置。详见 [AI 数据边界](docs/AI-BOUNDARIES.md)。

</details>

## 开发与贡献

<details>
<summary><strong>从源码启动 Jarvis Dev</strong></summary>

准备 Node.js 24、Rust stable、Xcode 命令行工具和 PostgreSQL 18 命令行工具。按 [macOS 开发指南](docs/MACOS_DEVELOPMENT.md) 配好 PATH。

```sh
git clone https://github.com/haoyuanzhang2007/jarvis.git
cd jarvis
npm ci
npm install --prefix "$HOME/.local/share/latent-tools" @tauri-apps/cli@2.13.1
export PATH="$HOME/.local/share/latent-tools/node_modules/.bin:$PATH"
npm run desktop:icons
npm run desktop:dev
```

Jarvis Dev 使用独立的应用标识和数据库。请保持服务仅监听本机回环地址。

</details>

[贡献指南](CONTRIBUTING.md) · [报告问题](https://github.com/haoyuanzhang2007/jarvis/issues/new/choose) · [安全政策](SECURITY.md) · [MIT 许可证](LICENSE)

Jarvis 由 [@haoyuanzhang2007](https://github.com/haoyuanzhang2007) 维护，基于 Bilel Guembri 和 Wissal Ben Othmen 创作的 [Noema](https://github.com/Guembri01/noema/tree/2a0bc234281426b6da471ca4a2fff6232d9dbf97)。感谢[原作者与贡献者](AUTHORS.md)。演示笔记封面为 William Anders 在阿波罗 8 号上拍摄的[《地出》](https://commons.wikimedia.org/wiki/File:NASA-Apollo8-Dec24-Earthrise.jpg)（NASA）。
