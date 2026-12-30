# Equations and LaTeX documents on Mac

[简体中文](LOCAL_LATEX.zh-CN.md) · [Documentation](README.md)

## Insert and edit

| Task | Action |
| --- | --- |
| Inline equation | Type `/equation` or `$E=mc^2$`. |
| Display equation | Type `/latex` or enter `$$E=mc^2$$` on an empty line. |
| Force XeLaTeX for a block | Click the equation, expand the editor and select XeLaTeX below. Click again for automatic selection. |
| Open a document | Type `/tex` or `/xelatex`. Replace the template, paste a document or choose **Open** for UTF-8 `.tex` or `.ltx` files. |
| Edit and export | Use the source button. Edit on the left and preview on the right. Navigate pages, zoom or download the PDF or source. |

In compact mode, Enter finishes and Shift+Enter adds a line. In expanded mode, use ⌘+Enter. Esc discards the draft. Native typesetting starts after a brief pause. **Done** can replace the original only after success. Download the draft source if compilation fails. Opening imports file contents. Saving or exporting leaves the original file untouched.

KaTeX renders ordinary math immediately. Documents, custom commands, numbering, references, TikZ, some scientific packages and unsupported commands use the local XeTeX engine in [Tectonic](https://github.com/tectonic-typesetting/tectonic). To force the engine, put `% !TeX program = xelatex` on the first line of a display equation. Equations have separate macros. Put shared definitions and cross-references in one document.

Fragments accept `\[ ... \]`, `\begin{align}...\end{align}`, lists and proofs. Jarvis adds common packages automatically, including siunitx for `\qty{3}{\metre}` and physics for `\qty(\dv{x}{t})`. For package options, custom environments or numbering, add a preamble at the start or open a complete document. Full documents specify their own packages and environments.

## Two examples

Paste this into `/latex`. The preview crops to the equation.

```tex
\begin{align}
 v(t) &= 2t \\
 s(t) &= \int_0^t v(u)\,\mathrm{d}u = t^2
\end{align}
```

Replace the entire `/tex` template with this document. For Chinese text without explicit language settings, the desktop app selects PingFang in the compilation copy. With `ctexart` or `xeCJK`, choose your own font.

```tex
\documentclass[12pt]{article}
\usepackage{amsmath,tikz}
\begin{document}
\section{Displacement from a velocity graph}
Time is measured in seconds and velocity in metres per second.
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
Equation~\eqref{eq:distance} gives the displacement as the area of the triangle in the graph.
\end{document}
```

## Pages, AI and export

Page JSON stores source in `attrs.latex` on `inlineMath` and `blockMath`. UTF-8 imports normalize line endings to LF. The page is independent of the original path. Reopening a document requires the engine and its packages on this Mac.

Chat and page imports recognize complete documents in `tex` and `latex` fences. Use `tikz` for drawings and `latex-render` to render a fragment. Short instructions in an ordinary `latex` fence remain code. Markdown export chooses long enough fences for blocks containing blank lines, internal `$$`, backticks or engine directives. Other apps may show only the source.

After a response finishes, click **Insert into page** on the document toolbar or at the top right of a standalone equation. Editable source is appended to the page without replacing the selection. In full-screen chat, successful insertion restores the editor and keyboard focus. Undo once with ⌘Z.

## Local setup

Open **Settings → Preferences → Local LaTeX** or search for `xelatex`. Install Tectonic and prepare common packages for Chinese, AMS math, TikZ, PGFPlots, tables, chemistry, physics, units and Beamer. For a missing package, check the filename in the error and run **Check and repair**. The full offline bundle is about 2.9 GB. Allow 4 GB of space. You can stop downloads and reuse existing resources when retrying.

From the source root, load the toolchain in the [macOS guide](MACOS_DEVELOPMENT.md) and run the appropriate command.

```sh
npm run desktop:latex
npm run desktop:latex -- --repair
npm run desktop:latex -- --full
```

The commands prepare common packages, recheck them and download the pinned full bundle, respectively. This release uses `tlextras-2022.0r0` from [Tectonic’s TeX Live bundles](https://github.com/tectonic-typesetting/tectonic-texlive-bundles/releases). Only files included in that version are available. Recheck after changing caches or engines.

- Set `LATENT_TECTONIC` to an absolute path to a native Mach-O executable. Otherwise Jarvis checks standard Homebrew locations, `~/.local/bin`, `~/.cargo/bin` and native executables in the local Codex runtime in order. Script wrappers are unsupported.
- `LATENT_TEX_CACHE` accepts a separate absolute cache directory. The default is `~/Library/Caches/app.latent.typesetting/tectonic`. Use the same configuration for preparation and the desktop backend. Reserve this directory for engine resources.
- Installation uses fixed [public examples](../src/server/latex-presets.ts) and designated resource URLs. User documents compile offline in the macOS sandbox. Page content cannot set installation URLs, choose download paths or launch external commands. Explicitly sending a document to AI follows the normal AI data flow.

## Compatibility

Single-file XeLaTeX is supported. Projects requiring additional source files, external images, arbitrary file access, shell escape, helper programs or LuaTeX-specific features cannot run directly. PDFs render to canvas without executing scripts or links. Compilation failures never send source to an online service automatically.

Limits are 131,072 UTF-16 code units of source, 16 MiB per PDF, 20 seconds elapsed and 15 seconds CPU per compile. The service runs up to two compilations concurrently. Identical user, engine input and source can share an in-flight job. Successful PDFs stay in service memory for up to 10 minutes with a 32 MiB cap. Closing the last waiting preview cancels unfinished work.
