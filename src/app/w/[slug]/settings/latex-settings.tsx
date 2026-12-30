"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download } from "lucide-react";
import type {
  SetupError,
  TexSetupAction,
  TexSetupStatus,
} from "@/lib/latex-setup";

function message(error: SetupError, zh: boolean) {
  const labels: Record<SetupError, [string, string]> = {
    disk: [
      "There isn’t enough free space. Make room for the offline packages and retry.",
      "磁盘空间不足。请清理空间后重试。",
    ],
    engine: [
      "Install Tectonic on this computer, then check again.",
      "请先在本机安装 Tectonic，再重新检查。",
    ],
    version: [
      "This version of the package archive could not be verified.",
      "无法核验此版本的宏包索引，请检查 Tectonic 版本。",
    ],
    setup: [
      "Couldn’t prepare the packages. Check the connection and retry.",
      "宏包准备失败，请检查网络后重试。",
    ],
    download: [
      "The download stopped. Retry to resume.",
      "下载中断，重试后可以接着下载。",
    ],
    connection: [
      "Couldn’t reach the desktop app. Please retry.",
      "连接不到本机桌面服务，请重试。",
    ],
  };
  return labels[error][zh ? 1 : 0];
}

export function LatexSettings({ zh }: { zh: boolean }) {
  const [state, setState] = useState<TexSetupStatus>();
  const [busy, requesting] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = useRef<AbortController | null>(null);
  const send = useCallback(async (action: TexSetupAction) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    if (action !== "status") requesting(true);
    try {
      const result = await fetch("/api/latex/setup", {
        method: "POST",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "X-Latent-LaTeX": "setup",
        },
        body: JSON.stringify({ action }),
        signal: controller.signal,
      });
      if (!result.ok) throw new Error();
      const data: TexSetupStatus = await result.json();
      if (!controller.signal.aborted) {
        setState(data);
        setFailed(false);
      }
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) requesting(false);
    }
  }, []);
  useEffect(() => {
    void send("status");
    return () => current.current?.abort();
  }, [send]);
  useEffect(() => {
    if (!state?.progress || failed || busy) return;
    const id = window.setTimeout(() => void send("status"), 1100);
    return () => window.clearTimeout(id);
  }, [state, failed, send, busy]);
  const progress = !failed && state?.progress;
  const error = failed
    ? "connection"
    : state && !state.engine
      ? "engine"
      : state?.error;
  const ready = state?.engine && state.ready;
  const stage =
    progress && progress.stage === "bundle"
      ? zh
        ? "下载完整资源"
        : "Downloading offline packages"
      : zh
        ? "准备常用宏包"
        : "Preparing common packages";
  return (
    <section className="settings-tex" id="local-tex-packages">
      <div aria-live="polite">
        {error ? (
          <div className="tex-setup-failed">{message(error, zh)}</div>
        ) : !state ? (
          zh ? (
            "正在检查本机环境…"
          ) : (
            "Checking this computer…"
          )
        ) : progress ? (
          <>
            <div className="tex-setup-caption">
              <span>{stage}</span>
              <span>{progress.percent}%</span>
            </div>
            <progress aria-label={stage} max={100} value={progress.percent} />
          </>
        ) : state.cancelled ? (
          zh ? (
            "已停止，准备好的宏包仍可使用。"
          ) : (
            "Stopped. Installed packages remain available."
          )
        ) : ready ? (
          <span className="tex-setup-ready">
            <Check />
            {state.full
              ? zh
                ? "完整离线包已就绪"
                : "All offline packages are ready"
              : zh
                ? "常用宏包已就绪"
                : "Common packages are ready"}
          </span>
        ) : zh ? (
          "已找到 Tectonic，准备常用宏包后即可离线使用。"
        ) : (
          "Found Tectonic. Prepare the common packages to work offline."
        )}
      </div>
      <p>
        {zh
          ? "输入 /tex 排版整篇文档。编译只在这台电脑上进行，下载宏包时不会发送你的文档。"
          : "Type /tex to typeset a document. Compilation stays on this computer. Package downloads never include your document."}
      </p>
      {state?.engine && !failed && !state.full && !progress && (
        <p>
          {zh
            ? "常用包支持中文、公式、TikZ 和幻灯片。完整包约 2.9 GB，建议预留 4 GB 空间。"
            : "Common packages cover Chinese, math, TikZ and slides. Allow 4 GB of disk space for the 2.9 GB download."}
        </p>
      )}
      <div className="tex-setup-actions">
        {failed || (state && !state.engine) ? (
          <button
            className="focus-ring"
            type="button"
            disabled={busy}
            onClick={() => void send("status")}
          >
            {zh ? "重新检查" : "Check again"}
          </button>
        ) : progress ? (
          <button
            className="focus-ring"
            type="button"
            disabled={busy}
            onClick={() => void send("cancel")}
          >
            {zh ? "停止" : "Stop"}
          </button>
        ) : (
          state && (
            <>
              <button
                className="focus-ring"
                type="button"
                disabled={busy}
                onClick={() => void send("common")}
              >
                {ready
                  ? zh
                    ? "检查并修复"
                    : "Check and repair"
                  : zh
                    ? "准备常用宏包"
                    : "Prepare common packages"}
              </button>
              {!state.full && (
                <button
                  className="focus-ring"
                  type="button"
                  disabled={busy}
                  onClick={() => void send("full")}
                >
                  <Download />
                  {zh ? "下载完整包（2.9 GB）" : "Download all (2.9 GB)"}
                </button>
              )}
            </>
          )
        )}
      </div>
    </section>
  );
}
