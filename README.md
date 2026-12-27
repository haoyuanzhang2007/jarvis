<p align="center">
  <img src="assets/icon.png" alt="Jarvis" width="108">
</p>

<h1 align="center">Jarvis</h1>

<p align="center"><strong>J</strong>ot · <strong>A</strong>rchive · <strong>R</strong>etrieve · <strong>V</strong>isualize · <strong>I</strong>nterpret · <strong>S</strong>ynthesize</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/tag/v1.0.0">下载 v1.0.0</a> ·
  <a href="README.en.md">English</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="LICENSE">MIT</a>
</p>

**Jarvis 是一款面向 Mac 的本地优先个人知识工作区。** 把课程笔记、参考资料、会议记录和项目进度放在一起。每条数据库记录都能打开成一篇文档，随手记下的一句话也可以逐步写成一篇报告。

![Jarvis 首次启动的工作区设置](assets/welcome-zh.png)

## 一份笔记的六个阶段

假设你正在做一项研究，资料散落在网页、课堂讲义和小组讨论里。Jarvis 这个名字，来自把这些资料变成自己观点的六个动作。

| | 操作 | 在 Jarvis 里 |
| --- | --- | --- |
| **J**ot | 记录 | 开一页写下研究问题。输入 `/` 添加标题、待办或公式。 |
| **A**rchive | 归档 | 把网页保存为书签，把论文和会议记录放到项目页下。 |
| **R**etrieve | 检索 | 按 **⌘ K** 找回关键词，回到原文，查看批注和页面历史。 |
| **V**isualize | 可视化 | 同一批资料用表格比较，用看板跟踪阅读进度，用时间线安排写作。 |
| **I**nterpret | 理解 | 选中一段结论，在批注中提及 `@jarvis`，请它结合上下文解释证据和局限。 |
| **S**ynthesize | 综合 | 对照来源，把不同意见和自己的判断写成初稿，复核助手的修改并导出。 |

## 安装

[**下载 Jarvis 1.0.0 · macOS Apple Silicon**](https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.0.0/Jarvis-1.0.0-macOS-arm64.zip) · [SHA-256 校验文件](https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.0.0/SHA256SUMS)

1. 使用 Apple Silicon Mac，系统最低版本为 macOS 13.5。在同一目录下载 ZIP 和校验文件，运行 `shasum -a 256 -c SHA256SUMS`。
2. 解压，将 **Jarvis.app** 拖进「应用程序」并打开。首次启动会在本机初始化工作区和数据库，按引导选择语言和外观。
3. 打开「开始使用 Jarvis」试写。普通笔记和数据库无需注册账号，也无需安装 Node.js、PostgreSQL 或 Docker。

> **首次打开前请留意** · 此版本使用临时签名（ad hoc），没有 Apple Developer ID 签名或公证。macOS 可能阻止打开。请确认下载来源和校验结果。如需自行构建，参阅[源码指南](docs/MACOS_DEVELOPMENT.md)。

已有本地试用版的用户，请先用 **⌘ Q** 完全退出并备份整个数据目录。Jarvis 1.0.0 沿用试用版的工作区标识，即使旧版显示上游版本号 1.4.3，也请保留原目录。首版通过 GitHub Releases 手动更新。

## 按需启用

- **AI 助手** · 在设置里连接 Codex。选中文字后按 **⌘ ⇧ M** 添加批注，输入 `@jarvis` 和具体要求。在对话的工作记录中查看来源和可撤销的修改。[AI 数据边界](docs/AI-BOUNDARIES.md)
- **会议记录** · 输入 `/meeting`。原生转写需要 macOS 26 或更高版本及受支持的语言资源。也可直接导入 TXT、Markdown、VTT 或 SRT。[会议指南](docs/LOCAL_TRANSCRIPTION.md)
- **公式与文档** · 行内公式用 `/equation`，独立公式用 `/latex`，完整文档用 `/tex`。XeLaTeX 编译需要另行配置本地工具。[LaTeX 指南](docs/LOCAL_LATEX.md)

## 数据留在哪里

桌面应用内置 Node.js 和 PGlite，工作区保存在 `~/Library/Application Support/app.latent.desktop/`。首版没有内置跨设备同步。定期在应用完全退出后备份整个目录，附件和数据库都要保留。

联网功能有各自的数据边界。使用 Codex 会将相关内容发给模型服务并消耗账号额度。聊天中的联网搜索默认可用，可通过输入栏的地球按钮关闭。网页书签预览会访问目标网站。处理敏感资料前请检查来源设置和会议自动摘要开关。

## 从源码运行

准备 Node.js 24、Rust stable、Xcode 命令行工具和 PostgreSQL 18 命令行工具。需确保 `tauri` 在 PATH 中，[开发指南](docs/MACOS_DEVELOPMENT.md)包含 CLI 安装步骤和独立打包命令。

```sh
git clone https://github.com/haoyuanzhang2007/jarvis.git
cd jarvis
npm ci
npm run desktop:dev
```

开发版使用单独的数据库和应用标识。请保持服务仅监听本机回环地址。[贡献指南](CONTRIBUTING.md) · [报告问题](https://github.com/haoyuanzhang2007/jarvis/issues/new/choose) · [安全政策](SECURITY.md)

## 致谢

Jarvis 基于 Bilel Guembri 和 Wissal Ben Othmen 创作的 [Noema](https://github.com/Guembri01/noema/tree/2a0bc234281426b6da471ca4a2fff6232d9dbf97)，由 [@haoyuanzhang2007](https://github.com/haoyuanzhang2007) 维护。感谢[原作者与贡献者](AUTHORS.md)。项目沿用 [MIT 许可证](LICENSE)。
