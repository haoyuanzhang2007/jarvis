"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { listenShell } from "@/lib/runtime-mode";
import { type AgentFile, nativeSelection } from "@/lib/agent-changes";

export type Attachments = {
  files: AgentFile[];
  choose: () => void;
  remove: (handles: string[]) => void;
  clear: () => void;
  restoreDraft: (files: AgentFile[]) => void;
};

/** A selection is ephemeral. No handles in localStorage, URLs or chat history.
 * Keep listening even before the first time the chat panel has mounted. */
export function useAgentAttachments(
  workspaceId: string, native: boolean, connected: boolean, locale: string, show: (visible: boolean) => void,
): Attachments | undefined {
  const [selected, setSelected] = useState<AgentFile[]>([]);
  const zh = locale.startsWith("zh");
  const clear = useCallback(() => setSelected([]), []);
  const remove = useCallback((handles: string[]) => {
    setSelected(items => items.filter(file => !handles.includes(file.handle)));
  }, []);
  useEffect(() => clear(), [workspaceId, connected, clear]);
  useEffect(() => {
    if (!native) return;
    const done = listenShell("agent://download", result => {
      if (result === true) toast.success(zh ? "已保存到下载文件夹" : "Saved to Downloads");
      else toast.error(zh ? "无法下载文件，请检查下载文件夹的权限。" : "Could not save this file. Check access to Downloads.");
    });
    const off = listenShell("agent://attachments", payload => {
      if (!connected) {
        toast.message(zh ? "请在设置中连接本机 Codex。" : "Connect local Codex in Settings to add files.");
        return;
      }
      const { files, skipped } = nativeSelection(payload);
      if (files.length) {
        show(true);
        setSelected(previous => [...previous, ...files].slice(0, 5));
      }
      if (skipped || selected.length + files.length > 5) {
        toast.message(zh ? "最多添加 5 个文件。文本、Markdown、CSV、TSV 限 1 MB，图片和音视频限 10 MB，PDF、DOCX、XLSX、PPTX、ZIP 限 16 MB。" :
          "Attach up to 5 files. Text, Markdown, CSV and TSV up to 1 MB each. Images, video and audio up to 10 MB each. PDF, DOCX, XLSX, PPTX and ZIP up to 16 MB each.");
      }
    });
    return () => { off?.(); done?.(); };
  }, [native, connected, zh, show, selected.length]);
  if (!native || !connected) return;
  return {
    files: selected,
    restoreDraft: setSelected,
    clear,
    remove,
    choose() {
      if (selected.length >= 5) {
        toast.message(zh ? "最多添加 5 个文件。" : "You can attach up to 5 files.");
        return;
      }
      // The macOS shell cancels this fixed same-origin link and presents
      // AppKit's user-operated file picker. No filesystem IPC is exposed.
      window.location.assign("/_latent/choose-agent-files");
    },
  };
}
