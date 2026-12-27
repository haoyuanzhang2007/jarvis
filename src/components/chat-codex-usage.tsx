"use client";

import { useState } from "react";
import { Loader2, RefreshCw, ChartNoAxesColumnIncreasing } from "lucide-react";
import { Quota, ResetCredits } from "./codex-quota";
import { useCodexStatus } from "./codex-choice";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/** No account lookup on mount or keystrokes. The indicator opens the same
 * on-demand status check as settings. A message still checks its own quota. */
export function ChatCodexUsage({
  workspaceId,
  zh,
}: {
  workspaceId: string;
  zh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { loading, status, error, refresh } = useCodexStatus(
    workspaceId,
    zh,
    open,
  );
  const label = zh ? "Codex 用量" : "Codex usage";
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) refresh();
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="shell-icon focus-ring agent-usage"
          title={label}
          aria-label={label}
        >
          <ChartNoAxesColumnIncreasing aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="chat-usage"
        aria-label={label}
      >
        <header>
          <strong>{label}</strong>
          <button
            className="shell-icon focus-ring"
            type="button"
            disabled={loading}
            onClick={refresh}
            aria-label={zh ? "刷新用量" : "Refresh usage"}
          >
            {loading ? (
              <Loader2 className="motion-safe:animate-spin" />
            ) : (
              <RefreshCw />
            )}
          </button>
        </header>
        {loading ? (
          <p role="status">
            {zh ? "正在读取本机 Codex 额度…" : "Checking Codex usage…"}
          </p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : status && (status.windows.length || status.resetCredits) ? (
          <>
            {status.windows.map((item, i) => (
              <Quota key={i} window={item} zh={zh} />
            ))}
            <ResetCredits value={status.resetCredits} zh={zh} />
          </>
        ) : (
          <p>
            {zh
              ? "本机 Codex 未返回额度信息。"
              : "Codex did not report a usage window."}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
