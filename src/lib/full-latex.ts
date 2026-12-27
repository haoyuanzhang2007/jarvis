/** The document stores authored source, never a PDF, a local path or executable HTML. */
export const MAX_TEX_SOURCE = 128 * 1024;
export const MAX_TEX_PDF = 16 * 1024 * 1024;
export const XETEX_DIRECTIVE = "% !TeX program = xelatex";
export type TexKind = "inline" | "block";
export type TexProblem =
  | "denied"
  | "invalid"
  | "unsafe"
  | "unavailable"
  | "packages"
  | "busy"
  | "timeout"
  | "compile"
  | "output"
  | "preview";

export type TexIssue = { issue: TexProblem; line?: number; detail?: string };

// Preserve offsets so a commented-out example in the preamble cannot
// divert CJK setup away from the actual document. \% is a literal percent.
function visibleTeX(value: string) {
  if (!value.includes("%")) return value;
  return value.replace(/\\[^\n]|%[^\n]*/g, (token) =>
    token.startsWith("%") ? " ".repeat(token.length) : token,
  );
}

const documentPattern =
  /\\(?:documentclass(?:\s*\[[^\]]*\])?\s*\{|begin\s*\{document\})/;

export function fullDocument(value: string) {
  return documentPattern.test(visibleTeX(value));
}

export function toggleXeLaTeX(value: string) {
  const prefix = XETEX_DIRECTIVE + "\n";
  return value.startsWith(prefix) ? value.slice(prefix.length) : prefix + value;
}

export function hasNativeDirective(value: string) {
  return /^%\s*!TeX\s+program\s*=\s*(?:xe)?latex\s*$/im.test(value);
}

// True TeX sources that parse as a subset in KaTeX must still use TeX. In
// particular, KaTeX can swallow labels, reuse a macro with different semantics
// or treat a complete document as an ordinary string of characters.
export function usesNativeLatex(value: string, katexError?: string | null) {
  const code = visibleTeX(value);
  return (
    documentPattern.test(code) ||
    hasNativeDirective(value) ||
    /^\s*(?:\\\[|\\\(|\$\$)/.test(code) ||
    /\\(?:usepackage|RequirePackage|DeclareMathOperator|newenvironment|renewenvironment|usetikzlibrary|tikz|label|eqref|ref|cite|makeatletter|setlength|renewcommand|newcommand|providecommand|newtheorem|setmainfont|ce|pu|chemfig|SI|si|qty|qtyrange|unit|pdv|dv|expval|vb|pgfplotsset|addplot)(?![a-zA-Z])/.test(
      code,
    ) ||
    /\\begin\s*\{(?:tikzpicture|circuitikz|axis|loglogaxis|semilog[xy]axis|tikzcd|tabularx|longtable|tabular\*?|figure\*?|table\*?|flalign|alignat\*?|align\*?|gather\*?|multline\*?|equation\*?|picture|theorem|proof|lemma|proposition|corollary|definition|remark|example|math|displaymath|itemize|enumerate|description|lstlisting|verbatim|minipage|center)\}/.test(
      code,
    ) ||
    !!(
      katexError &&
      /Undefined control sequence|No such environment|Unknown (?:environment|command)/i.test(
        katexError,
      )
    )
  );
}

// Early feedback, in addition to the compiler's process sandbox. No loose
// files, remote sources, shell-based packages or active PDF actions.
export function checkTexSource(source: string): TexProblem | null {
  if (!source.trim() || source.length > MAX_TEX_SOURCE || source.includes("\0"))
    return "invalid";
  if (
    /\\(?:input|include|openin|openout|readline|immediate|write18|useexternalfile|lstinputlisting|verbatiminput|directlua|ShellEscape|special|pdfobj|pdfcatalog|pdfannot|includepdf|includegraphics)(?![a-zA-Z])/.test(
      source,
    )
  )
    return "unsafe";
  return null;
}

/** Add a font for Chinese notes when the document did not choose its own.
 * Keep original input untouched and keep source line numbers stable. */
function chineseDefaults(content: string) {
  return (
    /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff01-\uffef]/u.test(content) &&
    !/\\(?:setCJK\w+font|CJKfamily|CJKfontspec)\b|\\(?:usepackage|RequirePackage|documentclass)(?:\s*\[[^\]]*\])?\s*\{[^}]*(?:ctex|xeCJK|CJK|zxjatype|luatexja)/.test(
      content,
    )
  );
}

function importedPackages(code: string) {
  const packages = new Set<string>();
  for (const match of code.matchAll(
    /\\(?:usepackage|RequirePackage)(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/g,
  )) {
    for (const name of match[1].split(",")) packages.add(name.trim());
  }
  return packages;
}

// Only supply these for a standalone fragment. A complete document always
// owns its numbering, titles, bibliography and packages.
const theoremTitles = {
  theorem: ["Theorem", "定理"],
  lemma: ["Lemma", "引理"],
  proposition: ["Proposition", "命题"],
  corollary: ["Corollary", "推论"],
  definition: ["Definition", "定义"],
  example: ["Example", "例"],
  remark: ["Remark", "注"],
} as const;

export function texDocument(source: string, kind: TexKind) {
  const document = fullDocument(source);
  const original = document ? source : source.trimEnd();
  const code = visibleTeX(original);
  const chinese = chineseDefaults(code)
    ? String.raw`\usepackage{xeCJK}\setCJKmainfont{PingFang SC}\setCJKsansfont{PingFang SC}`
    : "";
  if (document) {
    const prefix = /\\documentclass\b/.test(code)
      ? ""
      : "\\documentclass[12pt]{article}\n";
    // Inserting before the begin token (not as a separate line) keeps
    // compiler diagnostics aligned with the user's editor.
    const start = code.search(/\\begin\s*\{document\}/);
    const body =
      chinese && start >= 0
        ? original.slice(0, start) + chinese + original.slice(start)
        : original;
    return { source: prefix + body, offset: prefix ? 1 : 0, document: true };
  }
  // Standalone produces a tight PDF. Bounds for accents, matrices and
  // TikZ come from the same typesetter as the document.
  const lines = original.split("\n");
  let start = 0;
  while (
    start < lines.length &&
    /^\s*(?:%.*|\\(?:usepackage|RequirePackage|usetikzlibrary|setmainfont|setCJKmainfont|setCJKsansfont|pgfplotsset|usepgfplotslibrary|tikzset|DeclareMathOperator\*?)(?:\s*\[[^\]]*\])?\s*\{.+\}\s*(?:%.*)?)?$/.test(
      lines[start],
    )
  )
    start++;
  const preamble = lines.slice(0, start);
  const body = lines.slice(start).join("\n").trim();
  const content = visibleTeX(body);
  const packages = importedPackages(code);
  const environments = new Set(
    Array.from(content.matchAll(/\\begin\s*\{([a-zA-Z]+)\*?\}/g), (m) => m[1]),
  );
  const has = (...names: string[]) =>
    names.some((name) => environments.has(name));
  const axis = has(
    "axis",
    "loglogaxis",
    "semilogxaxis",
    "semilogyaxis",
    "polaraxis",
  );
  const picture =
    /\\(?:tikz|chemfig)\b/.test(content) ||
    has(
      "tikzpicture",
      "picture",
      "tikzcd",
      "tabular",
      "tabularx",
      "circuitikz",
    );
  const theorems = Object.entries(theoremTitles).filter(([name]) => has(name));
  const mathEnvironment = has(
    "equation",
    "displaymath",
    "align",
    "gather",
    "multline",
    "alignat",
    "flalign",
  );
  const display = /(?:^|[^\\])(?:\\\[|\$\$)/m.test(content);
  const numbered =
    !mathEnvironment &&
    !display &&
    !picture &&
    !axis &&
    !has("math") &&
    /\\tag\b/.test(content);
  // standalone normally builds an hbox. Paragraphs, lists and display
  // equations require vertical mode and a finite line width instead.
  const paragraph =
    !has("minipage") &&
    (mathEnvironment ||
      display ||
      numbered ||
      theorems.length > 0 ||
      /\\newtheorem\b/.test(content) ||
      has(
        "table",
        "figure",
        "proof",
        "longtable",
        "itemize",
        "enumerate",
        "description",
        "lstlisting",
        "verbatim",
        "center",
        "quote",
        "quotation",
        "flushleft",
        "flushright",
      ));
  const header = ["\\documentclass[12pt,border=1pt]{standalone}"];
  const add = (name: string, enabled: boolean, options = "") => {
    if (enabled && !packages.has(name))
      header.push(`\\usepackage${options}{${name}}`);
  };
  const base = ["amsmath", "amssymb", "mathtools", "bm", "cancel"].filter(
    (pkg) => !packages.has(pkg),
  );
  if (base.length) header.push("\\usepackage{" + base.join(",") + "}");
  add(
    "tikz",
    axis ||
      has("tikzpicture", "circuitikz", "tikzcd") ||
      /\\(?:tikz|usetikzlibrary)/.test(code),
  );
  add(
    "pgfplots",
    axis || /\\(?:addplot|pgfplotsset|usepgfplotslibrary)/.test(code),
  );
  add("tikz-cd", has("tikzcd"));
  add("circuitikz", has("circuitikz"));
  add("chemfig", /\\chemfig\b/.test(content));
  add("mathrsfs", /\\mathscr\b/.test(content));
  add("mhchem", /\\(?:ce|pu)\b/.test(content), "[version=4]");
  add(
    "xcolor",
    /\\(?:color|textcolor|colorbox|fcolorbox|definecolor|colorlet)\b/.test(
      content,
    ) && !packages.has("color"),
  );
  add(
    "listings",
    has("lstlisting") || /\\(?:lstset|lstinline)\b/.test(content),
  );

  // siunitx and physics both define \qty. Respect an explicit import and
  // distinguish a number with a unit from a parenthesized expression.
  const delimiters =
    /\\qty\s*(?:[({|]|\[)/.test(content) &&
    !/\\qty\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}\s*\{/.test(content);
  const units =
    /\\(?:SI|si|SIrange|SIlist|num|ang|numrange|numlist|unit|qtyrange|qtylist)\b/.test(
      content,
    ) ||
    (!delimiters && !packages.has("physics") && /\\qty\b/.test(content));
  add("siunitx", units);
  const redefinesPhysics =
    /\\(?:(?:newcommand|providecommand)\*?|(?:g|e|x)?def)\s*\{?\s*\\(?:bra|ket|braket|mel|expval|pdv|dv|dd|vb|va|eval|qty|norm|abs|grad|div|curl|comm|tr|rank|order|matrixelement)\b/.test(
      content,
    );
  add(
    "physics",
    !redefinesPhysics &&
      !packages.has("braket") &&
      (/\\(?:bra|ket|braket|mel|expval|pdv|dv|dd|vb|va|eval)\b/.test(content) ||
        (delimiters && !packages.has("siunitx"))),
  );
  add("booktabs", /\\(?:toprule|midrule|bottomrule|cmidrule)\b/.test(content));
  add("tabularx", has("tabularx"));
  add("multirow", /\\multirow\b/.test(content));
  add(
    "amsthm",
    has("proof") || theorems.length > 0 || /\\newtheorem\b/.test(content),
  );
  add("longtable", has("longtable"));
  if (chinese) header.push(chinese);
  header.push(...preamble);
  for (const [name, titles] of theorems) {
    const defined = new RegExp(
      String.raw`\\(?:newtheorem|newenvironment|renewenvironment)\*?\s*\{${name}\}`,
    );
    if (!defined.test(code))
      header.push(`\\newtheorem{${name}}{${titles[chinese ? 1 : 0]}}`);
  }
  header.push("\\begin{document}");
  if (paragraph) header.push("\\begin{minipage}{32em}");
  const wrapAxis = axis && !picture;
  if (wrapAxis) header.push("\\begin{tikzpicture}");
  if (numbered) header.push("\\begin{equation*}");
  const raw =
    picture ||
    axis ||
    paragraph ||
    numbered ||
    has("math", "minipage") ||
    /^(?:\\\(|\$)/.test(content);
  if (!raw) header.push(kind === "inline" ? "\\(" : "\\(\\displaystyle");
  const tail = [
    ...(!raw ? ["\\)"] : []),
    ...(numbered ? ["\\end{equation*}"] : []),
    ...(wrapAxis ? ["\\end{tikzpicture}"] : []),
    ...(paragraph ? ["\\end{minipage}"] : []),
    "\\end{document}",
  ];
  return {
    source: [...header, body, ...tail].join("\n"),
    offset: header.length - start,
    document: false,
  };
}

type InlineNeighbor = { type?: string; text?: string } | undefined;

/** Use explicit boundaries when dollar math would look like a price, join a
 * word or merge two neighboring math nodes into a display delimiter. */
export function markdownInlineEquation(source: string, before: InlineNeighbor, after: InlineNeighbor) {
  if (
    before?.type === "inlineMath" || after?.type === "inlineMath" ||
    /[\w\\$]$/.test(before?.text ?? "") || /^[\w$]/.test(after?.text ?? "") ||
    /^\d+(?:[,.]\d+)?\s/.test(source) || source.includes("$") || source.length > 1200
  ) return `\\(${source}\\)`;
  return `$${source}$`;
}

/** Dollar delimiters cannot round-trip an article that has its own display
 * equations or blank paragraphs. Use a fence longer than any literal run. */
export function markdownEquation(source: string) {
  const article = fullDocument(source);
  if (
    !article &&
    !hasNativeDirective(source) &&
    source.length <= 8192 &&
    !/\$\$|\n\s*\n/.test(source)
  )
    return "$$\n" + source + "\n$$";
  const run =
    source.match(/`+/g)?.reduce((max, s) => Math.max(max, s.length), 0) ?? 0;
  const fence = "`".repeat(Math.max(3, run + 1));
  return (
    fence + (article ? "latex" : "latex-render") + "\n" + source + "\n" + fence
  );
}

/** Never turn a paragraph *about* LaTeX, an unfinished code example, or a
 * partial selection into an executable document on paste. */
export function pastedLatex(value: string) {
  const normalized = value.replace(/\r\n?/g, "\n");
  const body = normalized.trim();
  if (body.length > MAX_TEX_SOURCE + 120 || !body) return null;
  const fence =
    /^(`{3,}|~{3,})(tex|latex|latex-render|tikz)[^\S\n]*\n([\s\S]+?)\n\1$/i.exec(
      body,
    );
  if (fence)
    return latexFence(fence[2], fence[3]) && fence[3].length <= MAX_TEX_SOURCE
      ? fence[3]
      : null;
  if (body.length > MAX_TEX_SOURCE) return null;
  const visible = visibleTeX(body).trim();
  if (
    /^\\(?:documentclass\b|begin\s*\{document\})/.test(visible) &&
    /\\end\s*\{document\}$/.test(visible)
  )
    return normalized.length <= MAX_TEX_SOURCE ? normalized : null;
  if (
    /^\\begin\s*\{(tikzpicture|axis|tikzcd|circuitikz|align\*?|equation\*?)\}[\s\S]+\\end\s*\{\1\}$/.test(
      body,
    )
  )
    return body;
  const bracket = /^\\\[([\s\S]+)\\\]$/.exec(body);
  return bracket?.[1].trim() || null;
}

export function texMessage(error: TexIssue, zh: boolean) {
  const words: Record<TexProblem, [string, string]> = {
    denied: [
      "LaTeX is available in the signed-in desktop workspace.",
      "请在已登录的桌面工作区中编译。",
    ],
    invalid: [
      "Provide LaTeX source up to 128 Ki characters.",
      "请输入 LaTeX 源码，最多 131,072 个字符。",
    ],
    unsafe: [
      "External files, programs and active PDF commands are disabled.",
      "不支持读取外部文件、运行程序或嵌入可执行的 PDF 命令。",
    ],
    unavailable: [
      "Local Tectonic is unavailable. Check the desktop LaTeX setup.",
      "本机未找到可用的 Tectonic，请检查桌面版 LaTeX 配置。",
    ],
    packages: [
      "Missing TeX resource. Open Settings → Preferences → Local LaTeX.",
      "缺少本机 TeX 资源。请在「设置 → 偏好设置 → 本机 LaTeX」中准备宏包。",
    ],
    busy: [
      "Several documents are compiling. Try again shortly.",
      "还有文档正在编译，请稍后重试。",
    ],
    timeout: [
      "The local compiler reached its time limit.",
      "本地编译超时，请检查循环或拆分文档。",
    ],
    compile: ["Check the LaTeX source.", "请检查 LaTeX 源码。"],
    output: [
      "No usable PDF was produced. The limit is 16 MB.",
      "未生成可预览的 PDF，文件上限为 16 MB。",
    ],
    preview: ["The PDF could not be displayed.", "无法显示 PDF 预览。"],
  };
  const message = (words[error.issue] ?? words.compile)[zh ? 1 : 0];
  const at = error.line
    ? zh
      ? "第 " + error.line + " 行 · "
      : "Line " + error.line + " · "
    : "";
  return at + message + (error.detail ? " " + error.detail : "");
}

/** Only complete document fences and explicitly rendered snippets opt in.
 * Short code examples in a "latex" fence remain copyable code. */
export function latexFence(language: string | null | undefined, value: string) {
  const tag = language?.trim().toLowerCase();
  return (
    !!value.trim() &&
    (tag === "latex-render" ||
      tag === "tikz" ||
      ((tag === "tex" || tag === "latex") &&
        (fullDocument(value) || hasNativeDirective(value))))
  );
}
