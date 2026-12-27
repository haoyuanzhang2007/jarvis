import { PageSymbol } from "@/components/page-symbol";
import { Database, FileText } from "lucide-react";
import { pageIconToCss, parsePageIcon } from "@/lib/page-icon";

/** Use the same safe icon classification in navigation and page references. */
export function PageGlyph({ icon, type }: { icon?: string | null; type?: string }) {
  const value = parsePageIcon(icon ?? null);
  const Fallback = type === "DATABASE" ? Database : FileText;
  return (
    <span className="page-glyph" aria-hidden style={pageIconToCss(value)}>
      {value.kind === "emoji" ? value.value : value.kind === "symbol" ? <PageSymbol value={value.value} /> : value.kind === "none" ? <Fallback /> : null}
    </span>
  );
}
