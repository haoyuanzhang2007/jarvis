import { PageSymbol } from "@/components/page-symbol";
import { Database, FileText } from "lucide-react";
import { pageIconToCss, parsePageIcon } from "@/lib/page-icon";

// WebKit can spend hundreds of milliseconds finding fallback fonts for
// each flag or joined emoji in a flex row. SVG text shapes the whole cluster
// once, still using the system glyph. Keep plain icons on the text path.
function emoji(value: string) {
  if (!/[\u200d\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}]/u.test(value)) return value;
  return (
    <svg viewBox="0 0 21 21" width="1.05em" height="1.05em" focusable="false" style={{ overflow: "visible" }}>
      <text x="10.5" y="18.5" textAnchor="middle" fontFamily="system-ui" fontSize="23">{value}</text>
    </svg>
  );
}

/** Use the same safe icon classification in navigation and page references. */
export function PageGlyph({ icon, type }: { icon?: string | null; type?: string }) {
  const value = parsePageIcon(icon ?? null);
  const Fallback = type === "DATABASE" ? Database : FileText;
  return (
    <span className="page-glyph" aria-hidden style={pageIconToCss(value)}>
      {value.kind === "emoji" ? emoji(value.value) : value.kind === "symbol" ? <PageSymbol value={value.value} /> : value.kind === "none" ? <Fallback /> : null}
    </span>
  );
}
