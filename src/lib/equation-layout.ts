import {
  fullDocument,
  checkTexSource,
  texMessage,
  usesNativeLatex,
  type TexKind,
} from "./full-latex";
import { renderEquation } from "./math-tex";

export function equationLayout(latex: string, kind: TexKind, zh = false) {
  if (kind === "inline" && fullDocument(latex))
    return {
      native: true,
      html: "",
      empty: false,
      error: zh
        ? "完整文档请使用 /tex 插入。"
        : "Use /tex to insert a full document.",
    };
  const native = usesNativeLatex(latex) || latex.length > 10_000;
  const fast = native
    ? null
    : renderEquation(latex, { displayMode: kind === "block" });
  if (native || (fast?.error && usesNativeLatex(latex, fast.error))) {
    const error = checkTexSource(latex);
    return {
      native: true,
      html: "",
      empty: false,
      error: error ? texMessage({ issue: error }, zh) : null,
    };
  }
  return {
    native: false,
    html: fast?.html ?? "",
    empty: fast?.empty ?? true,
    error: fast?.error ?? null,
  };
}

type Layout = ReturnType<typeof equationLayout>;

// KaTeX produces deterministic escaped HTML for the built-in macros. Keep
// successful renderings in this WebView only. Count markup as well as input:
// a short macro can expand into a large expression. Native documents, errors
// and draft input still use the original validator and compilation paths.
export function createEquationCache(limit = 2_000_000, capacity = 768) {
  const entries = new Map<string, Layout>();
  let used = 0;
  return (source: string, kind: TexKind, zh = false): Layout => {
    if (source.length > 2048) return equationLayout(source, kind, zh);
    const key = kind + ":" + source;
    const previous = entries.get(key);
    if (previous) {
      entries.delete(key);
      entries.set(key, previous);
      return previous;
    }
    const layout = equationLayout(source, kind, zh);
    const size = key.length + layout.html.length;
    if (!layout.html || size > limit || capacity < 1) return layout;
    while (entries.size >= capacity || used + size > limit) {
      const first = entries.keys().next().value!;
      used -= first.length + entries.get(first)!.html.length;
      entries.delete(first);
    }
    used += size;
    entries.set(key, Object.freeze(layout));
    return layout;
  };
}
