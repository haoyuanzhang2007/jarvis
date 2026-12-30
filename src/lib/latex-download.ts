"use client";

import { isTauri } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { browserDownload } from "./agent-download-client";
import type { TexKind } from "./full-latex";

export async function downloadLatex(
  source: string,
  kind: TexKind,
  zh: boolean,
  pdf?: Blob,
) {
  try {
    if (!isTauri() || !/^(Mac|Win)/i.test(navigator.platform)) {
      browserDownload(
        pdf ?? new Blob([source], { type: "application/x-tex;charset=utf-8" }),
        pdf ? "LaTeX.pdf" : "LaTeX.tex",
      );
      return;
    }
    const path = location.pathname.match(/^\/w\/([^/]+)/);
    if (!path) throw new Error();
    // The Mac shell consumes the owner's short-lived download token. No
    // filesystem path, PDF bytes or destination ever come from the client.
    const response = await fetch("/api/latex", {
      method: "POST",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-Latent-LaTeX": pdf ? "save-pdf" : "save-source",
        "X-Latent-Workspace": path[1],
      },
      body: JSON.stringify({ kind, source }),
    });
    if (!response.ok) throw new Error();
    const { token } = await response.json();
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
      throw new Error();
    location.assign("/_latent/download-agent-file/" + token);
  } catch {
    toast.error(zh ? "无法保存 LaTeX 文件。" : "Couldn’t save the LaTeX file.");
  }
}
