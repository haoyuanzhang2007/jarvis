"use client";

import { useContext, useEffect, type ReactNode } from "react";
import { Sparkles, Trash2, X } from "lucide-react";
import { AgentAvailable } from "@/components/agent-available";
import { OPEN_CHAT_EVENT } from "@/components/topbar/chat-bridge";
import { t } from "@/lib/i18n";

export function TableSelection({
  locale,
  count,
  onTrash,
  clear,
  children,
}: {
  locale: string;
  count: number;
  onTrash: () => void;
  clear: () => void;
  children?: ReactNode;
}) {
  const ai = useContext(AgentAvailable);
  const zh = locale.startsWith("zh");
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (
        (event.target as Element | null)?.closest?.(
          'textarea,input:not([type="checkbox"]),[contenteditable="true"],[role="dialog"],[role="menu"],.assistant-composer',
        )
      )
        return;
      if (document.querySelector('[role="menu"],[role="dialog"],[role="alertdialog"]')) return;
      clear();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [clear]);
  return (
    <div className="db-select-position">
      <div
        className="db-select-bar"
        data-testid="database-bulk-bar"
        role="group"
        aria-label={zh ? "选中的行" : "Selected rows"}
      >
        <button
          type="button"
          className="focus-ring db-deselect"
          aria-label={t(locale, "clear")}
          title={t(locale, "clear") + " · Esc"}
          onClick={clear}
        >
          <span aria-live="polite">
            {count} {t(locale, "selected")}
          </span>
          <X aria-hidden />
        </button>
        {children}
        {ai && (
          <button
            type="button"
            className="focus-ring"
            onClick={() => window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT))}
          >
            <Sparkles aria-hidden />
            {zh ? "询问 AI" : "Ask AI"}
          </button>
        )}
        <button
          type="button"
          className="focus-ring db-trash-selected"
          title={t(locale, "deleteRow")}
          aria-label={t(locale, "deleteRow") + " (" + count + ")"}
          onClick={onTrash}
        >
          <Trash2 aria-hidden />
        </button>
      </div>
    </div>
  );
}
