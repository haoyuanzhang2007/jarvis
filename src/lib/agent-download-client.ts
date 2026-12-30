"use client";

import { toast } from "sonner";
import { isTauri } from "@tauri-apps/api/core";
import { downloadAgentFileAction } from "@/server/actions/agent";
import type { DownloadRequest } from "@/server/agent/downloads";
import { safeAction } from "./actions-client";

export function browserDownload(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export async function downloadResult(workspaceId: string, request: DownloadRequest) {
  const native = isTauri() && /^(Mac|Win)/i.test(navigator.platform);
  const result = await safeAction(() => downloadAgentFileAction(workspaceId, request, native), { retries: 0 });
  if (!result.ok) toast.error(result.error);
  else if ("error" in result.value) toast.error(result.value.error);
  else if (result.value.browser) {
    const { type, data, name } = result.value.browser;
    const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
    browserDownload(new Blob([bytes], { type }), name);
  } else if (native && /^[a-f0-9]{64}$/.test(result.value.token)) {
    window.location.assign("/_latent/download-agent-file/" + result.value.token);
  }
}
