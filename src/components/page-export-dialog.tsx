"use client";

import { useEffect, useRef, useState } from "react";
import { Title } from "@radix-ui/react-dialog";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { Dialog, DialogContent } from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "./ui/dropdown-menu";
import { Switch } from "./ui/switch";
import { useRecentVisits } from "./workspace-pages";
import { browserDownload } from "@/lib/agent-download-client";
import {
  exportFormats,
  initialOptions,
  paperSizes,
  type SelectionOptions,
} from "@/lib/selection-export";
import { flushLivePages } from "@/lib/live-pages";
import "@/app/page-export.css";

function Choice<T extends string>({
  label,
  value,
  options,
  set,
  name = (x: T) => x,
}: {
  label: string;
  value: T;
  options: readonly T[];
  set: (next: T) => void;
  name?: (value: T) => string;
}) {
  const item = (x: T) => (
    <DropdownMenuItem key={x} onSelect={() => set(x)}>
      {name(x)}
    </DropdownMenuItem>
  );
  const paper = options[0] === "A4";
  return (
    <div className="export-field">
      <span>{label}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="export-choice focus-ring"
            aria-label={label + " · " + name(value)}
          >
            {name(value)}
            <ChevronDown aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="export-choices"
          align="end"
          sideOffset={4}
        >
          {paper ? (
            <>
              {options.slice(0, 2).map(item)}
              <DropdownMenuSeparator />
              {options.slice(2).map(item)}
            </>
          ) : (
            options.map(item)
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function PageExportDialog({
  pageId,
  locale,
  open,
  show,
}: {
  pageId: string;
  locale: string;
  open: boolean;
  show: (open: boolean) => void;
}) {
  const zh = locale.startsWith("zh");
  const { viewId } = useRecentVisits();
  const [settings, configure] = useState<SelectionOptions>(() =>
    initialOptions(pageId, viewId),
  );
  const [scale, setScale] = useState("100");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const running = useRef<AbortController | null>(null);
  const invalid =
    settings.format === "pdf" &&
    (!/^\d+$/.test(scale) || Number(scale) < 25 || Number(scale) > 200);
  const heading = zh ? "导出" : "Export";
  const names = {
    md: "Markdown & CSV",
    pdf: "PDF",
    html: "HTML",
    json: "JSON",
  };
  const patch = (change: Partial<SelectionOptions>) => {
    fail("");
    configure((prev) => ({ ...prev, ...change }));
  };
  useEffect(() => () => running.current?.abort(), []);
  const close = () => {
    running.current?.abort();
    running.current = null;
    show(false);
    fail("");
    setBusy(false);
  };
  const run = async () => {
    if (invalid || busy || running.current) return;
    const job = new AbortController();
    running.current = job;
    setBusy(true);
    fail("");
    const fallback = zh
      ? "无法导出。请检查页面保存状态并重试。"
      : "Could not export. Check that your page is saved and try again.";
    try {
      if (!(await flushLivePages([pageId])))
        throw new Error(
          zh ? "请先保存或恢复草稿。" : "Save or recover the draft first.",
        );
      if (job.signal.aborted) return;
      const native = isTauri() && /^(Mac|Win)/i.test(navigator.platform);
      // An unqualified page link may open a device's last view, with no ?v=.
      const active = document.querySelector<HTMLElement>(
        '.database-content[data-source-id="' + CSS.escape(pageId) + '"]',
      )?.dataset.activeViewId;
      const response = await fetch("/api/export/selection", {
        method: "POST",
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        signal: job.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Latent-Export": native ? "desktop" : "browser",
        },
        body: JSON.stringify({
          ...settings,
          pageId,
          viewId: active ?? viewId ?? undefined,
          scale: settings.format === "pdf" ? Number(scale) : 100,
        }),
      });
      if (!response.ok)
        throw Error(
          response.status === 413
            ? zh
              ? "文件较大，请减少子页面或附件。"
              : "The export is too large. Reduce subpages or attachments."
            : response.status === 403
              ? zh
                ? "无法导出此页面。"
                : "You cannot export this page."
              : response.status === 409
                ? zh
                  ? "页面或视图已更改。请刷新后重试。"
                  : "This page or view changed. Refresh and try again."
                : fallback,
        );
      if (native) {
        const data = await response.json();
        if (
          typeof data.token !== "string" ||
          !/^[a-f0-9]{64}$/.test(data.token)
        )
          throw Error(fallback);
        if (!job.signal.aborted)
          window.location.assign("/_latent/download-agent-file/" + data.token);
      } else {
        const file = await response.blob();
        const name = response.headers.get("X-Latent-Name");
        if (!name || !file.size) throw Error(fallback);
        if (!job.signal.aborted)
          browserDownload(file, decodeURIComponent(name));
      }
      if (!job.signal.aborted) close();
    } catch (reason) {
      if (!job.signal.aborted)
        fail(
          reason instanceof Error && reason.constructor === Error
            ? reason.message
            : fallback,
        );
    } finally {
      if (running.current === job) {
        running.current = null;
        setBusy(false);
      }
    }
  };
  const toggle = (
    key: "subpages" | "folders" | "comments",
    label: string,
    disabled = false,
  ) => (
    <div className="export-field">
      <span>{label}</span>
      <Switch
        size="sm"
        aria-label={label}
        checked={settings[key]}
        disabled={disabled || busy}
        onCheckedChange={(value) => patch({ [key]: value })}
      />
    </div>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        className="export-dialog"
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.target as HTMLElement).focus({ preventScroll: true });
        }}
      >
        <Title className="sr-only">{heading}</Title>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <fieldset disabled={busy}>
            <Choice
              label={zh ? "导出格式" : "Export format"}
              value={settings.format}
              options={exportFormats}
              name={(v) => names[v]}
              set={(format) => patch({ format })}
            />
            <Choice<"current" | "default">
              label={zh ? "数据库视图" : "Database views"}
              value={settings.view}
              options={["current", "default"] as const}
              name={(v) =>
                v === "current"
                  ? zh
                    ? "当前视图"
                    : "Current view"
                  : zh
                    ? "默认视图"
                    : "Default view"
              }
              set={(view) => patch({ view })}
            />
            <Choice<"all" | "text">
              label={zh ? "页面内容" : "Page content"}
              value={settings.includeFiles ? "all" : "text"}
              options={["all", "text"] as const}
              name={(v) =>
                v === "all"
                  ? zh
                    ? "全部"
                    : "Everything"
                  : zh
                    ? "排除文件和图片"
                    : "Exclude files and images"
              }
              set={(v) => patch({ includeFiles: v === "all" })}
            />
            {settings.format === "pdf" && (
              <>
                <Choice
                  label={zh ? "纸张大小" : "Page format"}
                  value={settings.paper}
                  options={paperSizes}
                  set={(paper) => patch({ paper })}
                />
                <label className="export-field">
                  <span>{zh ? "缩放百分比" : "Scale percent"}</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={25}
                    max={200}
                    step={1}
                    value={scale}
                    aria-invalid={invalid}
                    onChange={(e) => setScale(e.target.value)}
                  />
                </label>
              </>
            )}
            {toggle("subpages", zh ? "包含子页面" : "Include subpages")}
            {toggle(
              "folders",
              zh ? "为子页面创建文件夹" : "Create folders for subpages",
              !settings.subpages,
            )}
            {settings.format === "html" &&
              toggle("comments", zh ? "导出评论" : "Export comments")}
          </fieldset>
          {(error || invalid) && (
            <p role="alert">
              {invalid
                ? zh
                  ? "请输入 25 到 200 之间的整数。"
                  : "Enter a whole number from 25 to 200."
                : error}
            </p>
          )}
          <footer>
            <button
              type="button"
              className="export-cancel focus-ring"
              onClick={close}
            >
              {zh ? "取消" : "Cancel"}
            </button>
            <button
              type="submit"
              className="export-go focus-ring"
              aria-busy={busy}
              disabled={busy || invalid}
            >
              {busy && <LoaderCircle className="animate-spin" aria-hidden />}
              {heading}
            </button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
