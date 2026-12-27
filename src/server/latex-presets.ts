/** Package preparation is separate from document compilation. This list of
 * fixed, public examples is the only input of network-enabled Tectonic. */
export const samples = {
  article: String.raw`\documentclass[12pt]{article}
\usepackage{amsmath,amssymb,mathtools,amsthm,bm,cancel,mathrsfs}
\usepackage{tikz}
\usepackage{booktabs,tabularx,graphicx,multirow,enumitem,xcolor,geometry,hyperref}
\begin{document}
\section{Typesetting}
\newcommand{\norm}[1]{\left\lVert #1\right\rVert}
\begin{align}
f(x)&=\sin x \label{eq:f}\\
\norm{f}^2&=\int_0^\pi f(x)^2\,dx=\frac\pi2.
\end{align}
See Eq.~\eqref{eq:f}. \LaTeX{} \emph{local}. \texttt{Hz}.
\[\frac{\sqrt{1+\alpha^2}}{\Gamma(n)}+\sum_{i=1}^{n}i+\mathbb{N}+\mathcal{L}+\mathscr{F}+\bm{x}+\left(\begin{matrix}1&0\\0&1\end{matrix}\right)\]
\newpage
\begin{tikzpicture}
\draw[->] (-.3,0)--(7,0);
\draw[blue,very thick,domain=0:6.28,samples=100] plot (\x,{sin(\x r)});
\end{tikzpicture}
\end{document}`,
  formula: String.raw`\documentclass[12pt,border=1pt]{standalone}
\usepackage{amsmath,amssymb,mathtools,bm,cancel}
\usepackage{tikz}
\usetikzlibrary{arrows.meta,positioning,calc,shapes.geometric,decorations.pathmorphing}
\begin{document}
\(\displaystyle \underbrace{\binom{4}{2}}_{6}+\dfrac{1}{\sqrt{2}}\times\mathbb{C}+\bm v+\cancel{2}+\begin{pmatrix}1&2\\3&4\end{pmatrix}\)
\begin{tikzpicture}\draw[-{Latex}] (0,0) -- (1,0) node[right] {$a$};\end{tikzpicture}
\end{document}`,
  chinese: String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,mathtools,bm,amsthm,booktabs,tabularx,xcolor,graphicx,geometry,hyperref}
\usepackage{xeCJK}
\setCJKmainfont{PingFang SC}
\begin{document}
\section{波的频率与周期}
测量周期。 \textbf{例子}，\textit{Waves}. $\alpha+\mathbb{R}+\mathcal{Z}$
\begin{align} f(x)&=\sin x ,& T&=2\pi\\
v&=\lambda f,& \text{频率}&=\frac1T\end{align}
\begin{tabular}{lc}\toprule 名称&单位\\\midrule 时间&秒\\\bottomrule\end{tabular}
\newpage
\texttt{Hz} \LaTeX{} local.
\end{document}`,
  plots: String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,amssymb}
\usepackage{pgfplots}
\pgfplotsset{compat=1.17}
\usepackage{tikz-cd}
\begin{document}
\begin{tikzpicture}
\begin{axis}[width=6cm]
\addplot[blue] {x^2};
\end{axis}
\end{tikzpicture}
\begin{tikzcd}A\arrow[r,"f"]&B\end{tikzcd}
\end{document}`,
  sciences: String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,mathtools,bm,cancel,mathrsfs}
\usepackage[version=4]{mhchem}
\usepackage{siunitx}
\usepackage{circuitikz}
\begin{document}
\ce{H2O} \SI{3.2}{\meter\per\second} $\bm{v}, \mathscr{R}, \mathbb{E}$
\begin{circuitikz}\draw (0,0) to[R=$R$] (2,0);\end{circuitikz}
\end{document}`,
  report: String.raw`\documentclass{report}
\usepackage{amsmath,amssymb}
\usepackage{longtable,caption,subcaption,float,fancyhdr,graphicx,listings}
\begin{document}
\tableofcontents
\chapter{Overview}
\begin{itemize}\item Page one.\end{itemize}
\begin{enumerate}\item $\sqrt{x}$\end{enumerate}
\end{document}`,
  book: String.raw`\documentclass{book}
\usepackage{amsmath,amssymb}
\begin{document}
\chapter{Waves}
\section{Period}
\textbf{Frequency} \emph{Unit} \textsf{Example} $\int_0^{2\pi}\cos x\,dx$
\end{document}`,
  ctex: String.raw`\documentclass[fontset=none]{ctexart}
\setCJKmainfont{PingFang SC}
\setCJKsansfont{PingFang SC}
\usepackage{amsmath,amssymb}
\begin{document}
\section{波的性质}
在真空中，波速可写为 \(v=\lambda f\)。
\end{document}`,
  extras: String.raw`\documentclass[12pt,border=1pt]{standalone}
\usepackage{amsmath,amssymb,mathtools,bm,cancel,mathrsfs,amsthm}
\usepackage{physics}
\usepackage{braket}
\usepackage{tikz}
\usetikzlibrary{arrows,patterns,shapes,decorations.markings,angles,quotes,intersections,fit,backgrounds,automata,matrix,chains}
\begin{document}
\begin{minipage}{32em}
\begin{align}\expval{X}&=\sum_i x_i p_i, & \mathscr{F}\{x\}&=\hat{x}\\
\dv{x}{t}&=\dfrac{3}{\sqrt{2}} &\bra{0}\ket{0}&=1.\end{align}
\end{minipage}
\end{document}`,
  presentation: String.raw`\documentclass{beamer}
\usepackage{amsmath,amssymb}
\usetheme{Madrid}
\title{Waves}
\author{Example}
\begin{document}
\frame{\titlepage}
\begin{frame}{Frequency}
\begin{itemize}
\item $T=\frac1f$
\item $v=\lambda f$
\end{itemize}
\end{frame}
\end{document}`,
  bibliography: String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,amsfonts}
\usepackage{hyperref}
\usepackage{natbib}
\begin{document}
\cite{demo}
\begin{thebibliography}{1}
\bibitem[Demo(2025)]{demo} Example. \textit{Waves}. 2025.
\end{thebibliography}
\end{document}`,
  handouts: String.raw`\documentclass[12pt,border=1pt]{standalone}
\usepackage{amsmath,amssymb,mathtools,bm,cancel}
\usepackage{amsthm,xcolor,listings,chemfig}
\newtheorem{theorem}{Theorem}
\begin{document}
\begin{minipage}{32em}
\begin{theorem}For every real number $x$, $x^2\geq0$.\end{theorem}
\begin{math}\sqrt[3]{a+b}\quad \sqrt[k+1]{u}\quad a_{i_1}^{j+1}\quad \mathbf{v}_{\mathrm{rms}}\end{math}
\begin{proof}Use $x^2=|x|^2$.\end{proof}
\begin{itemize}\item \textcolor{blue}{Example}\end{itemize}
\begin{lstlisting}[language=Python]
def square(x):
    return x*x
\end{lstlisting}
\chemfig{H-O-H}
\end{minipage}
\end{document}`,
  units: String.raw`\documentclass[12pt,border=1pt]{standalone}
\usepackage{amsmath,amssymb,mathtools,bm,cancel,siunitx}
\begin{document}
\(\displaystyle v=\SI{3.2}{\meter\per\second}=\qty{3.2}{\meter\per\second}\)
\end{document}`,
  textMath: String.raw`\documentclass[12pt,border=1pt]{standalone}
\usepackage{amsmath,amssymb,mathtools,bm,cancel}
\usepackage{xeCJK}\setCJKmainfont{PingFang SC}\setCJKsansfont{PingFang SC}
\begin{document}
\begin{minipage}{32em}
\begin{align}v&=\lambda f \\ \text{频率}&=1/T\end{align}
\(\displaystyle\sum_{\text{样本 }i=1}^{n}\frac{x_i}{n}\)
\end{minipage}
\end{document}`,
  chineseFonts: String.raw`\documentclass{ctexart}
\usepackage{amsmath,amssymb}
\begin{document}
\section{波的频率}
\textbf{波的周期} \(T\) 与频率 \(f\) 互为倒数。
\end{document}`,
};
