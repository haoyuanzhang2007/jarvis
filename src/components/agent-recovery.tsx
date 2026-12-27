"use client";

import { useEffect, useState, useTransition } from "react";
import { Download, FileClock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { RecoverySummary } from "@/server/agent/file-recovery";
import {
  listRecoveryCopiesAction,
  removeRecoveryCopyAction,
} from "@/server/actions/agent";
import { downloadResult } from "@/lib/agent-download-client";
import { safeAction } from "@/lib/actions-client";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/confirm-dialog";

export function AgentRecovery({
  workspaceId,
  locale,
  refresh,
}: {
  workspaceId: string;
  locale: string;
  refresh: number;
}) {
  const zh = locale.startsWith("zh");
  const [rows, setRows] = useState<RecoverySummary[]>([]);
  const [selected, setSelected] = useState<RecoverySummary>();
  const [pending, start] = useTransition();
  useEffect(() => {
    let current = true;
    void safeAction(() => listRecoveryCopiesAction(workspaceId)).then((res) => {
      if (current && res.ok) setRows(res.value);
    });
    return () => {
      current = false;
    };
  }, [workspaceId, refresh]);
  if (!rows.length) return null;
  return (
    <section className="agent-recovery">
      <h3>
        <FileClock className="size-4" />
        {zh ? "恢复副本" : "Recovery copies"}
      </h3>
      <p>
        {zh
          ? "文件写入曾被中断。这些副本保留了写入前的内容，下载后可以与当前文件对照。"
          : "A file edit was interrupted. Download the original to compare it with the current file."}
      </p>
      {rows.map((row) => (
        <div key={row.id} className="codex-setting-row">
          <div className="min-w-0">
            <div className="truncate" title={row.name}>
              {row.name}
            </div>
            <time className="text-xs text-muted">
              {new Date(row.createdAt).toLocaleString(zh ? "zh-CN" : "en")} ·{" "}
              {row.size
                ? Math.ceil(row.size / 1024) + " KB"
                : zh
                  ? "空文件"
                  : "Empty file"}
            </time>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!!row.size && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() =>
                  start(() =>
                    downloadResult(workspaceId, {
                      kind: "recovery",
                      id: row.id,
                    }),
                  )
                }
              >
                <Download className="size-4" />
                {zh ? "下载副本" : "Download copy"}
              </Button>
            )}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={pending}
              aria-label={(zh ? "删除副本 · " : "Delete copy · ") + row.name}
              onClick={() => setSelected(row)}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        </div>
      ))}
      <ConfirmDialog
        tone="danger"
        open={!!selected}
        pending={pending}
        title={zh ? "删除此恢复副本？" : "Delete this recovery copy?"}
        description={
          zh
            ? "将永久移除这份备份。原文件会保留。"
            : "This permanently removes the backup. Your current file stays in place."
        }
        confirmLabel={zh ? "删除副本" : "Delete copy"}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
        onConfirm={() => {
          if (!selected) return;
          start(async () => {
            const result = await safeAction(
              () => removeRecoveryCopyAction(workspaceId, selected.id),
              { retries: 0 },
            );
            if (result.ok && result.value)
              setRows((old) => old.filter((row) => row.id !== selected.id));
            else
              toast.error(
                zh ? "无法移除这份副本。" : "Could not remove this backup.",
              );
            setSelected(undefined);
          });
        }}
      />
    </section>
  );
}
