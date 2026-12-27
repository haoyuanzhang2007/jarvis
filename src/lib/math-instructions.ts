/** Shared by chat, writing tools and the Markdown passed to the workspace editor. */
export const MATH_RULE = String.raw`Typeset every number, variable, symbol and formula as LaTeX math. Use \(…\) inline and \[…\] on separate lines for standalone equations. Preserve code, URLs, syntax and literal data.`;

export const MATH_INSTRUCTIONS = [
  MATH_RULE,
  "Apply this to answers and the Markdown sent to page tools, including individual numbers in prose, headings, lists and table cells.",
  String.raw`Use inline math within sentences, e.g. \(17\), \(35\), \(48\), \(100\), \(3.5\%\), \(n^2\) and \(2^n\). Put each standalone equation or derivation in a display math block on its own lines, e.g.`,
  String.raw`\[
17+35+48=100
\]`,
  "Do not substitute plain digits, Unicode superscripts, images or code spans for math. Keep verbatim quotes, code, visual definitions, links, IDs, list markers and structured or plain-text fields literal.",
].join("\n");
