import { describe, expect, it } from "vitest";
import { fromMarkdown } from "@/server/agent/documents";
import { docToMarkdown, type BlockDoc } from "./blocks";
import { blocksToMarkdown, markdownToTipTap } from "./markdown";
import { docToMarkdownFidelity } from "./markdown-fidelity";
import { beginEquationDraft, equationCommitValue } from "./equation-editing";
import { equationLayout } from "./equation-layout";
import { validSetupRequest } from "./latex-setup";
import {
  checkTexSource,
  fullDocument,
  latexFence,
  MAX_TEX_SOURCE,
  markdownEquation,
  pastedLatex,
  texDocument,
  texMessage,
  usesNativeLatex,
  XETEX_DIRECTIVE,
  toggleXeLaTeX,
} from "./full-latex";

const source = String.raw`\documentclass[12pt]{article}
\usepackage{amsmath}
\newcommand{\norm}[1]{\left\lVert #1\right\rVert}
\begin{document}
\section{频率与周期}
$$T=1/f$$

\begin{align}
  f(x)&=\sin x \label{eq:f} \\
  \norm f &= \sqrt{\pi/2}.
\end{align}
\newpage
See \eqref{eq:f}.
\end{document}`;

describe("typeset source across the editor, chat, exports and workspace edits", () => {
  it("renders short, supported math without calling the desktop compiler", () => {
    const eq = equationLayout(String.raw`\int_{0}^{1} \sqrt{x} \,dx`, "block");
    expect(eq.native).toBe(false);
    expect(eq.html).toContain("katex-display");
    expect(eq.html).toContain("<math");
    expect(equationLayout("\\frac{x}{", "inline").error).toBeTruthy();
  });
  it.each([
    source,
    XETEX_DIRECTIVE + "\nx=1",
    "\\begin{align*}a&=b\\end{align*}",
    "\\newcommand{\\foo}{x}\\foo",
    "\\begin{tikzpicture}\\end{tikzpicture}",
    "\\usepackage{amsmath}\n\\mathbb R",
  ])("chooses TeX for %s", (text) => {
    expect(usesNativeLatex(text)).toBe(true);
    expect(equationLayout(text, "block")).toMatchObject({
      native: true,
      error: null,
      html: "",
    });
  });
  it("tries a native package when KaTeX does not understand a command", () => {
    expect(equationLayout("\\unsupportedbykatex{x}", "block").native).toBe(
      true,
    );
    expect(equationLayout(source, "inline").error).toMatch(/\/tex/);
  });
  it("keeps dollar pairs, paragraph breaks, code samples and indentation across export paths", () => {
    const value = source.replace("\\newpage", "% ```\n\\newpage");
    const markdown = markdownEquation(value);
    expect(markdown.startsWith("````latex\n")).toBe(true);
    const doc = fromMarkdown(markdown) as BlockDoc;
    expect(doc.content).toHaveLength(1);
    expect(doc.content[0]).toMatchObject({
      type: "blockMath",
      attrs: { latex: value },
    });
    for (const exported of [
      docToMarkdown(doc),
      blocksToMarkdown(doc.content),
      docToMarkdownFidelity(doc),
    ]) {
      expect(markdownToTipTap(exported)).toEqual([
        { type: "blockMath", attrs: { latex: value } },
      ]);
    }
    expect(markdownEquation("x^2")).toBe("$$\nx^2\n$$");
  });
  it("keeps long native documents beyond the fast-math budget intact", () => {
    const article = source.replace("\\newpage", "A".repeat(14000));
    expect(
      fromMarkdown(markdownEquation(article)).content[0]?.attrs?.latex,
    ).toBe(article);
  });
  it("leaves incomplete answers and source examples as code", () => {
    expect(latexFence("latex", "\\frac12")).toBe(false);
    expect(latexFence("tex", source)).toBe(true);
    expect(latexFence("latex-render", "\\frac12")).toBe(true);
    expect(latexFence("tikz", "\\tikz\\draw(0,0)--(1,1);")).toBe(true);
    expect(markdownToTipTap("```latex\n" + source)[0]?.type).toBe("codeBlock");
    expect(markdownToTipTap("```text\n" + source + "\n```")[0]?.type).toBe(
      "codeBlock",
    );
  });
  it("recognizes a complete .tex clipboard and ignores mixed or unfinished text", () => {
    expect(pastedLatex(source)).toBe(source);
    expect(pastedLatex("% article\r\n" + source)).toBe("% article\n" + source);
    expect(pastedLatex(markdownEquation(source))).toBe(source);
    expect(pastedLatex("\\[ x_1 \\]")).toBe("x_1");
    expect(pastedLatex("Try " + source)).toBeNull();
    expect(pastedLatex("\\documentclass{book}")).toBeNull();
    expect(pastedLatex("```latex\n" + source)).toBeNull();
    expect(pastedLatex("```tex\n\\frac12\n```")).toBeNull();
    expect(pastedLatex(" ".repeat(10000) + "\n \\section{chapter}")).toBeNull();
  });
  it("keeps explicit CJK configuration and source line offsets", () => {
    const typeset = texDocument(source, "block");
    expect(typeset).toMatchObject({ document: true, offset: 0 });
    expect(typeset.source).toContain("\\setCJKmainfont{PingFang SC}");
    expect(typeset.source.split("\n")).toHaveLength(source.split("\n").length);
    const ctex = source.replace("{article}", "{ctexart}");
    expect(texDocument(ctex, "block").source).toBe(ctex);
    expect(fullDocument(ctex)).toBe(true);
  });
  it("preserves the authored document and ignores commented-out setup when selecting CJK fonts", () => {
    const comment = "% \\begin{document} \\usepackage{ctex}\n";
    const value = "\n" + comment + source + "\n\n";
    expect(fullDocument(comment)).toBe(false);
    expect(pastedLatex(value)).toBe(value);
    expect(
      equationCommitValue(beginEquationDraft({ kind: "block", latex: value })),
    ).toBe(value);
    expect(texDocument(value, "block").source).toBe(
      value.replace(
        "\\begin{document}\n",
        "\\usepackage{xeCJK}\\setCJKmainfont{PingFang SC}\\setCJKsansfont{PingFang SC}\\begin{document}\n",
      ),
    );
    expect(markdownToTipTap(markdownEquation(value))[0]?.attrs?.latex).toBe(
      value,
    );
  });
  it("can pin a simple equation to XeLaTeX, reopen it and return to fast math", () => {
    const value = String.raw`x^2 + 10\%`;
    const pinned = toggleXeLaTeX(value);
    expect(equationLayout(pinned, "block").native).toBe(true);
    expect(markdownToTipTap(markdownEquation(pinned))[0]?.attrs?.latex).toBe(
      pinned,
    );
    expect(toggleXeLaTeX(pinned)).toBe(value);
    expect(equationLayout(value, "block").native).toBe(false);
  });
  it("does not load physics over an author's own macros", () => {
    const snippet = String.raw`\newcommand{\norm}[1]{\left\lVert#1\right\rVert}
\norm{x}`;
    expect(texDocument(snippet, "block").source).not.toContain("{physics}");
    expect(texDocument(snippet, "inline").source).not.toContain(
      "\\displaystyle",
    );
  });
  it.each([
    ["\\begin{axis}\\addplot{x};\\end{axis}", "pgfplots"],
    ["\\begin{tikzcd}A\\arrow[r]&B\\end{tikzcd}", "tikz-cd"],
    ["\\begin{circuitikz}\\end{circuitikz}", "circuitikz"],
    ["\\ce{H2O}", "mhchem"],
    ["\\SI{10}{\\meter}", "siunitx"],
    ["\\dv{x}{t}", "physics"],
  ])("includes the right package for %s", (snippet, pkg) => {
    expect(texDocument(snippet, "block").source).toContain("{" + pkg + "}");
  });
  it.each([
    "\\input{a}",
    "\\include{a}",
    "\\includegraphics{a}",
    "\\write18{a}",
    "\\openin1=a",
    "\\special{x}",
  ])("denies external resources for %s in the editor and MCP", (text) => {
    expect(checkTexSource(text)).toBe("unsafe");
    expect(() =>
      fromMarkdown(markdownEquation(source.replace("\\newpage", text))),
    ).toThrow(/equation/);
  });
  it("rejects malformed and oversized sources and unexpected setup options", () => {
    for (const value of ["", "  ", "\0", "x".repeat(MAX_TEX_SOURCE + 1)])
      expect(checkTexSource(value)).toBe("invalid");
    for (const action of ["status", "cancel", "common", "full"])
      expect(validSetupRequest({ action })).toBe(true);
    for (const value of [
      null,
      [],
      { action: "full", url: "x" },
      { action: "common", source },
      { action: "install" },
    ])
      expect(validSetupRequest(value)).toBe(false);
    expect(texMessage({ issue: "compile", line: 3 }, true)).toContain(
      "第 3 行",
    );
  });
});

describe("standalone XeLaTeX fragments", () => {
  const snippet = (value: string) => texDocument(value, "block").source;
  it("ignores commented native commands but honors the engine directive", () => {
    const greek = String.raw`\alpha + \beta % \usepackage{physics} \dv{x}{t}`;
    expect(usesNativeLatex(greek)).toBe(false);
    expect(usesNativeLatex(toggleXeLaTeX(greek))).toBe(true);
    expect(snippet(greek)).not.toContain("\\usepackage{physics}\n");
    expect(usesNativeLatex(String.raw`5\%\quad \dv{x}{t}`)).toBe(true);
  });

  it.each([
    String.raw`\[a=b\]`,
    "$$a=b$$",
    String.raw`\begin{displaymath}a=b\end{displaymath}`,
    String.raw`\begin{enumerate}\item $a=b$\end{enumerate}`,
    String.raw`\begin{proof}由定义可得。\end{proof}`,
    "\\begin{lstlisting}\nprint(1)\n\\end{lstlisting}",
  ])(
    "gives %s a paragraph container without introducing nested math",
    (text) => {
      expect(usesNativeLatex(text)).toBe(true);
      const out = snippet(text);
      expect(out).toContain("\\begin{minipage}{32em}");
      expect(out).toContain(text);
      expect(out).not.toContain("\\(\\displaystyle");
    },
  );

  it("preserves explicit math environments and wraps standalone tags only once", () => {
    const math = String.raw`\begin{math}x^2\end{math}`;
    expect(snippet(math)).not.toContain("\\(\\displaystyle");
    const tagged = String.raw`y=x^2\tag{4}`;
    expect(snippet(tagged)).toContain(
      "\\begin{equation*}\n" + tagged + "\n\\end{equation*}",
    );
    expect(snippet("\\begin{align}" + tagged + "\\end{align}")).not.toContain(
      "\\begin{equation*}",
    );
  });

  it("uses a localized theorem title only for undeclared environments", () => {
    const example = String.raw`\begin{lemma}取 $a=b$。\end{lemma}`;
    expect(snippet(example)).toContain("\\newtheorem{lemma}{引理}");
    const supplied = String.raw`\newtheorem*{lemma}{辅助结论}`;
    const authored = snippet(supplied + "\n" + example);
    expect(authored).toContain(supplied);
    expect(authored).not.toContain("\\newtheorem{lemma}");
  });

  it.each([
    [String.raw`\qty(\dv{x}{t})^2`, "physics", "siunitx"],
    [String.raw`\qty{9.81}{\metre\per\second\squared}`, "siunitx", "physics"],
    [String.raw`\qty[round-mode=places]{3.14}{\metre}`, "siunitx", "physics"],
  ])("disambiguates the package for %s", (text, pkg, other) => {
    const out = snippet(text);
    expect(out).toContain("\\usepackage{" + pkg + "}");
    expect(out).not.toContain("\\usepackage{" + other + "}");
  });

  it("adds packages only when an authored import or macro does not cover the fragment", () => {
    const text = String.raw`\newcommand{\mean}[1]{\overline{#1}}
\textcolor{blue}{\dv{\mean v}{t}}`;
    expect(snippet(text)).toContain("\\usepackage{physics}");
    expect(snippet(text)).toContain("\\usepackage{xcolor}");
    const custom = "\\usepackage[dvipsnames]{xcolor}\n" + text;
    expect(snippet(custom).match(/\{xcolor\}/g)).toHaveLength(1);
    const diagram = snippet(String.raw`\chemfig{H-O-H}`);
    expect(diagram).toContain("\\usepackage{chemfig}");
    expect(diagram).not.toContain("\\(\\displaystyle");
  });
});
