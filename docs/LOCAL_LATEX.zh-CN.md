# 在 Mac 上写公式和 LaTeX 文档

[English](LOCAL_LATEX.md) · [文档目录](README.zh-CN.md)

## 插入和编辑

| 想做的事 | 操作 |
| --- | --- |
| 在句子中写公式 | 输入 `/equation`，或键入 `$E=mc^2$`。 |
| 插入独立公式 | 输入 `/latex`，或在空行键入 `$$E=mc^2$$`。 |
| 让普通块公式使用 XeLaTeX | 点击公式，展开编辑器，选下方的 XeLaTeX。再次点击恢复自动选择。 |
| 打开一份文档 | 输入 `/tex` 或 `/xelatex`。替换模板，或点「打开」选择 UTF-8 编码的 `.tex`、`.ltx` 文件。也可以直接粘贴完整文档。 |
| 修改和导出 | 点击公式或文档的源码按钮。左边改源码，右边预览。可翻页、放大、下载 PDF 或下载源码。 |

紧凑编辑器中按回车完成，Shift + 回车换行。展开后按 ⌘ + 回车完成。Esc 放弃草稿。原生排版会在停止输入片刻后开始，成功后才能用「完成」替换原内容。发生错误时可以先下载草稿源码。打开本机文件只会导入其内容，保存页面和导出不会回写原文件。

普通数学使用 KaTeX 即时显示。文档、自定义命令、编号与引用、TikZ、部分科学宏包和 KaTeX 无法识别的命令会交给本机 [Tectonic](https://github.com/tectonic-typesetting/tectonic) 的 XeTeX 引擎。希望指定引擎时，可以在块公式首行写 `% !TeX program = xelatex`。公式之间不共享宏定义。同一组公式需要共享定义或交叉引用时，请放在一份文档内。

独立片段可以直接写 `\[ ... \]`、`\begin{align}...\end{align}`、列表和证明。常用片段会自动补齐需要的宏包。比如 `\qty{3}{\metre}` 使用 siunitx，`\qty(\dv{x}{t})` 使用 physics。需要指定宏包选项、自定义环境或编号时，可以将导言写在片段的开头，或直接打开完整文档。完整文档的包和环境由源码指定。

## 两个可直接使用的例子

在 `/latex` 中输入下面的片段，预览会裁到公式本身的大小。

```tex
\begin{align}
 v(t) &= 2t \\
 s(t) &= \int_0^t v(u)\,\mathrm{d}u = t^2
\end{align}
```

在 `/tex` 中替换整个模板。源码中没有指定中文配置时，桌面端会在编译副本中为中文选择苹方。自行使用 `ctexart` 或 `xeCJK` 时可自己指定字体。

```tex
\documentclass[12pt]{article}
\usepackage{amsmath,tikz}
\begin{document}
\section{从速度曲线读位移}
取时间单位为秒，速度单位为米每秒。
\begin{equation}
  \Delta s=\int_0^3 2t\,\mathrm{d}t=9\,\mathrm{m}.
  \label{eq:distance}
\end{equation}
\begin{tikzpicture}[x=1.3cm,y=.55cm]
  \fill[blue!10] (0,0) -- (3,6) -- (3,0) -- cycle;
  \draw[->] (0,0) -- (3.7,0) node[right] {$t$};
  \draw[->] (0,0) -- (0,7) node[above] {$v$};
  \draw[blue,thick] (0,0) -- (3,6) node[right] {$v=2t$};
  \draw[dashed] (3,6) -- (3,0) node[below] {$3$};
\end{tikzpicture}
\newpage
式~\eqref{eq:distance} 给出的位移等于图中三角形的面积。
\end{document}
```

## 页面、AI 和导出

正文仍在页面 JSON 中。`inlineMath` 和 `blockMath` 的 `attrs.latex` 保留 LaTeX 源码。UTF-8 文本导入会把换行统一为 LF。页面不依赖原文件位置。打开已保存的文档时，这台 Mac 需要能找到引擎和文档用到的宏包。

聊天和页面导入识别含完整文档的 `tex`、`latex` 围栏。直接画图可用 `tikz`，要求将片段显示为公式可用 `latex-render`。普通 `latex` 围栏中只有几行指令时会保留为代码示例。导出 Markdown 时，含空行、内部 `$$`、反引号或引擎指令的块会使用足够长的围栏。其他软件可能只将此类围栏显示为源码。

侧栏回复完成后，完整文档的工具栏和独立公式右上角有「插入当前页面」。点击后将可编辑源码追加到当前页面末尾，保留原有选区内容。从全屏对话插入成功后，正文会重新出现并获得键盘焦点。按 ⌘Z 可以一次撤销插入。

## 本机设置

在「设置 → 偏好设置 → 本机 LaTeX」查看状态，也可以搜 `xelatex`。第一次需要安装本机 Tectonic 并准备常用宏包。常用包包含中文、AMS 数学、TikZ、PGFPlots、表格、化学、物理、单位、Beamer 等样例用到的资源。缺少宏包时先检查报错中的文件名。可用「检查并修复」重新检查常用包，或选择约 2.9 GB 的完整离线包。建议为完整包预留 4 GB。下载可以停止，重试会复用已有资源。

从源码目录也可以执行下面的命令。运行前先按 [macOS 开发指南](MACOS_DEVELOPMENT.zh-CN.md) 加载工具链。

```sh
npm run desktop:latex
npm run desktop:latex -- --repair
npm run desktop:latex -- --full
```

第一条准备常用宏包，第二条重新检查常用包，第三条才会下载固定版本的完整资源。完整包对应 [Tectonic 的 TeX Live 资源](https://github.com/tectonic-typesetting/tectonic-texlive-bundles/releases)，此版本使用 `tlextras-2022.0r0`。它只包含该版本收录的文件。更换缓存或引擎版本后应重新检查。

- `LATENT_TECTONIC` 可设置为原生 Mach-O 可执行文件的绝对路径。未设置时依次检查 Homebrew 常用位置、`~/.local/bin`、`~/.cargo/bin` 和本机 Codex 运行时中的原生可执行文件。脚本包装器无法作为引擎使用。
- `LATENT_TEX_CACHE` 可指定独立的绝对缓存目录。默认目录为 `~/Library/Caches/app.latent.typesetting/tectonic`。准备命令和桌面后端应使用相同配置。缓存目录只能放引擎资源。
- 安装步骤只会使用固定的[公开例子](../src/server/latex-presets.ts)和指定的资源地址。编译用户文档始终在 macOS 沙盒中离线运行。页面内容不能指定安装地址、下载路径或启动外部命令。主动将文档发给 AI 时仍遵循 AI 功能的数据流。

## 兼容范围

目前支持单文件 XeLaTeX。依赖其他源文件、外部图片、任意文件读写、shell escape、外部辅助程序或 LuaTeX 专有功能的工程不能直接运行。PDF 在页面中只绘制到画布，不执行其中的脚本或链接。编译失败不会自动将源码发送到在线服务。

源码上限 131,072 个 UTF-16 代码单元，PDF 上限 16 MiB。单次编译最多 20 秒，CPU 时间限制 15 秒。服务最多同时运行两项编译。相同用户、引擎输入和源码可以复用正在执行的任务。成功的 PDF 只在服务内存中短暂缓存，最多 32 MiB，最长 10 分钟。关闭最后一个等待预览的视图会取消尚未完成的任务。
