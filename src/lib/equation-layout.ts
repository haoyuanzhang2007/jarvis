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
