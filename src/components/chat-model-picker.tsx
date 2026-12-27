"use client";

import { useState } from "react";
import Link from "next/link";
import type { CodexModel } from "@/lib/codex-model";
import { readCodexStatus } from "./read-codex-status";
import { SlidersHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { chatModelLabel, chatModelNote, type ChatModelInfo } from "@/lib/chat-model";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Which model answers the next question, chosen where the question is asked.
 *
 * The composer used to print the effective model as a read-only tag: the only way
 * to change it was Settings → AI, which is not where anyone looks while writing a
 * prompt. The tag is now the control.
 *
 * It is deliberately a *conversation* control rather than a settings form: it
 * needs no permission check and writes nothing to the database, so it works the
 * same for a member as for an admin, and the same whether the deployment or the
 * workspace supplied the provider. What it cannot do is change *where* the call
 * goes — see `chatModelOverride` in `src/lib/chat-model.ts`.
 */
export function ChatModelPicker({
  slug,
  workspaceId,
  info,
  model,
  onSelect,
  onSettings,
  locale,
}: {
  slug: string;
  workspaceId?: string;
  info: ChatModelInfo;
  /** The model the next question will use: the choice, else the configured one. */
  model: string;
  onSelect: (model: string) => void;
  onSettings?: () => void;
  locale: string;
}) {
  const [codexModels, setCodexModels] = useState<CodexModel[]>([]);
  const [checking, setChecking] = useState(false);
  const codex = info.provider === "codex";
  const choices = codex && codexModels.length ? codexModels : info.options;
  const note = chatModelNote(info);
  const selectable = info.options.length > 0;
  const label = chatModelLabel(info.provider, model) || model || t(locale, "aiModel");

  return (
    <DropdownMenu onOpenChange={(open) => {
      if (!open || !codex || !workspaceId || checking || codexModels.length) return;
      setChecking(true);
      void readCodexStatus(workspaceId).then(result => {
        if (result.ok) setCodexModels(result.status.models);
      }).catch(() => undefined).finally(() => setChecking(false));
    }}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          // The visible text is the model's label; naming the control as the model
          // itself would announce "DeepSeek Flash" with no role context.
          aria-label={`${t(locale, "modelLabel")}: ${label}`}
          data-testid="chat-model-trigger"
          title={label}
          className={cn(
            "focus-ring u-interactive flex h-6 max-w-40 min-w-0 items-center gap-1.5 rounded-control border border-border px-1.5 text-2xs text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          <span className={cn("truncate",codex&&"agent-model-full")}>{label}</span>
          {codex&&<span aria-hidden className="agent-model-short truncate">{label.replace(/^GPT-[0-9.]+ /,"")}</span>}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent side="top" align="end" className="max-w-72">
        <DropdownMenuLabel className="truncate">
          {info.providerLabel || t(locale, "aiProvider")}
        </DropdownMenuLabel>

        {choices.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.id}
            checked={option.id === model}
            disabled={!selectable}
            // Radix closes a menu on select; this one stays open so the tick lands
            // where the user can see it, next to the other choices.
            onSelect={(event) => {
              event.preventDefault();
              if (selectable) onSelect(option.id);
            }}
          >
            <span className="truncate">{option.label}</span>
          </DropdownMenuCheckboxItem>
        ))}

        {checking && <p role="status" className="px-2 py-1.5 text-2xs text-muted">{locale.startsWith("zh") ? "正在获取模型…" : "Checking models…"}</p>}
        {note ? <p className="px-2 py-1.5 text-2xs text-muted">{t(locale, note)}</p> : null}

        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={"/w/" + slug + "/settings?section=ai"} onClick={onSettings}>
            <SlidersHorizontal className="h-4 w-4 text-muted" aria-hidden />
            {t(locale, "chatModelSettings")}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
