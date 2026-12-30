<h1 align="center">
  <img src="assets/readme/jarvis.gif" width="56" height="56" align="middle" alt="">
  Jarvis
</h1>

<p align="center"><strong>一款为 macOS 打造的本地优先文本编辑器，内置 AI 助手 Jarvis。</strong><br>让 Jarvis 帮你起草段落、润色文稿、读懂笔记和整理知识。</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.5.1/Jarvis-1.5.1-macOS-arm64.zip"><strong>下载 Mac 版 ↓</strong></a> ·
  <a href="docs/README.zh-CN.md">文档</a> ·
  <a href="docs/CHANGELOG.md">更新记录</a> ·
  <a href="README.md">English</a>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/writing-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/writing-zh-dark.gif">
        <img width="100%" src="assets/readme/writing-zh-light.gif" alt="请 Jarvis 根据三条提纲起草文章开头，再将段落复制到编辑器中。">
      </picture></a><br>
      <strong>AI 辅助写作</strong><br>
      让 Jarvis 根据提纲起草开头，复制到正文里继续写。
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/comment-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/comment-zh-dark.gif">
        <img width="100%" src="assets/readme/comment-zh-light.gif" alt="选中文字，按 ⌘ ⇧ M，在评论中提及 @jarvis，展开查看改动。">
      </picture></a><br>
      <strong>在评论里改稿</strong><br>
      在评论中提及 <code>@jarvis</code>，直接在原文旁对照修改。
    </td>
  </tr>
</table>

在设置中连接 Codex 后，可以针对页面和附件提问，沿引用回到原文。改稿时，选中文字并按 <kbd>⌘ ⇧ M</kbd> 添加评论，即可在同一条对话中查看或撤销修改。

## 写作与整理

页面和附件保存在你的 Mac 上。断网后仍可写作、检索和管理数据库。Jarvis 在文本编辑和数据库操作上借鉴了 Notion 的设计思路，同时坚持独立开发，保留自己的产品风格。[独立项目声明](#声明)

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/editor-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/editor-zh-dark.gif">
        <img width="100%" src="assets/readme/editor-zh-light.gif" alt="输入 / 插入待办区块，勾选完成。">
      </picture></a><br>
      <strong>区块编辑</strong><br>
      输入 <code>/</code> 插入区块，拖动区块排成多栏，用子页面组织笔记。
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/views-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/views-zh-dark.gif">
        <img width="100%" src="assets/readme/views-zh-light.gif" alt="在看板、表格、列表和画廊之间切换。">
      </picture></a><br>
      <strong>数据库视图</strong><br>
      同一组记录可在表格、看板、列表和画廊之间切换。每条记录都能作为页面打开。
    </td>
  </tr>
</table>

- **技术写作**　插入代码、公式和[交互图表](docs/INTERACTIVE_CONTENT.zh-CN.md)，在本机编译 [LaTeX 文档](docs/LOCAL_LATEX.zh-CN.md)。
- **数据分析**　在日历、时间线或地图上查看记录。按字段分组和筛选，点击图表查看对应记录。

## 检索与导出

导出前，可以预览搜索结果，通过反向链接查找相关笔记，也可以在页面历史中回看早期版本。

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/search-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/search-zh-dark.gif">
        <img width="100%" src="assets/readme/search-zh-light.gif" alt="按 ⌘ K 搜索、预览并打开页面。">
      </picture></a><br>
      <strong>快速搜索</strong><br>
      按 <kbd>⌘ K</kbd> 搜索整个工作区，先预览内容，再打开页面。
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/export-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/export-zh-dark.gif">
        <img width="100%" src="assets/readme/export-zh-light.gif" alt="选择导出格式，将页面下载为 HTML 文件。">
      </picture></a><br>
      <strong>页面导出</strong><br>
      导出为 Markdown、HTML、JSON 或 PDF，可选择是否包含子页面。
    </td>
  </tr>
</table>

## 资料与会议

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/clips-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/clips-zh-dark.gif">
        <img width="100%" src="assets/readme/clips-zh-light.gif" alt="收藏 OpenAI 在 X 上发布的 GPT-6.3 Astra 帖子，写下收藏理由，再打开本地页面查看评论。">
      </picture></a><br>
      <strong>收藏库</strong><br>
      把对你有意义、值得回看的文章和 X 帖子收藏到本机。写下收藏理由，日后按正文、作者或笔记找回。
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/meetings-zh-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/meetings-zh-dark.gif">
        <img width="100%" src="assets/readme/meetings-zh-light.gif" alt="开始转写，查看带时间戳的麦克风和 Mac 音频记录，停止后保留文字稿。">
      </picture></a><br>
      <strong>会议记录</strong><br>
      导入文字稿，或在 Mac 上实时转写。连接 Codex 后，可从讨论中提取待办事项。
    </td>
  </tr>
</table>

- **对话导入**　可粘贴 ChatGPT 对话、分享链接，也可载入导出文件。预览代码、表格和公式后再保存。
- [本机转写](docs/LOCAL_TRANSCRIPTION.zh-CN.md)需要 macOS 26 或更高版本及对应语言资源。

## 安装 Mac 版

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.5.1/Jarvis-1.5.1-macOS-arm64.zip"><img src="assets/readme/mac-zh-2aa96f09.svg" width="164" height="46" alt="下载 Mac 版 (ZIP)"></a><br>
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/tag/v1.5.1">v1.5.1</a> &nbsp;·&nbsp; Apple 芯片 &nbsp;·&nbsp; macOS 13.5+
</p>

解压后将 **Jarvis.app** 拖入「应用程序」。升级前请先退出 Jarvis 并备份工作区。

**首次打开**　此版本仅有临时签名，缺少 Developer ID 签名和 Apple 公证，macOS 可能拦截。

## 数据与隐私

- **本机存储**　数据库和附件保存在 Mac 上，无需另行部署服务器。
- **云端同步**　[OneDrive](docs/ONEDRIVE.zh-CN.md) 默认关闭。删除操作也会同步，请另存独立备份。
- **网络访问**　网页收藏和链接预览会访问来源网站。Codex 会将相关上下文发送至 OpenAI。

<details>
<summary>联网搜索与 AI 数据范围</summary>

Codex 请求计入你的账号额度。聊天默认开启联网搜索。点击输入框里的地球图标即可关闭。启用自动摘要或[云端代理](docs/CLOUD_AGENT.zh-CN.md)前，请阅读 [AI 数据边界](docs/AI-BOUNDARIES.md)。

</details>

## 从源码构建

Jarvis Dev 使用独立的应用标识和数据库。请先安装 Node.js 24、稳定版 Rust、Xcode 命令行工具和 PostgreSQL 18 命令行工具，按 [macOS 开发指南](docs/MACOS_DEVELOPMENT.zh-CN.md)配置环境。

<details>
<summary>从源码启动 Jarvis Dev</summary>

```sh
git clone https://github.com/haoyuanzhang2007/jarvis.git
cd jarvis
npm ci
npm install --prefix "$HOME/.local/share/latent-tools" @tauri-apps/cli@2.13.1
export PATH="$HOME/.local/share/latent-tools/node_modules/.bin:$PATH"
npm run desktop:icons
npm run desktop:dev
```

</details>

[贡献指南](.github/CONTRIBUTING.md) · [反馈问题](https://github.com/haoyuanzhang2007/jarvis/issues/new/choose) · [安全政策](.github/SECURITY.md) · [MIT 许可证](LICENSE)

## 声明

Jarvis 由 [@haoyuanzhang2007](https://github.com/haoyuanzhang2007) 维护，基于 Bilel Guembri 和 Wissal Ben Othmen 开发的 [Noema](https://github.com/Guembri01/noema/tree/2a0bc234281426b6da471ca4a2fff6232d9dbf97)。详见[作者与贡献者](docs/AUTHORS.md)。

**Notion 商标归其权利人所有。** Jarvis 是独立项目，与 Notion 无隶属或合作关系，也未获得其赞助或背书。与 Notion 相似的交互基于公开可观察的产品行为实现，未使用 Notion 的源代码或品牌素材。
