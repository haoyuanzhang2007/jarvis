"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Description, Title } from "@radix-ui/react-dialog";
import type { Editor } from "@tiptap/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { docToMarkdown } from "@/lib/blocks";
import { readDesktopDocument } from "@/lib/desktop-document";
import { localVersions, type RecoverableDraft } from "@/lib/draft-store";
import { waitForPageSave } from "@/lib/page-save";
import { guarded } from "@/lib/actions-client";
import { getPageContentAction as loadPage } from "@/server/actions/pages";
import { committedDocument } from "./block-composition";
import type { DocumentParts } from "./document-parts";
import { documentSnapshot } from "./document-snapshot";

type Props = {
  editor: Editor;
  parts?: DocumentParts;
  mode: "conflict" | "versions" | "recovery";
  draft: RecoverableDraft | null;
  workspaceId: string;
  pageId: string;
  desktop: boolean;
  locale: string;
  close: () => void;
  apply: (current: string, target: string) => "changed" | "storage" | "invalid" | "ok";
};

const getPageContentAction = guarded(loadPage);

async function latestPage(workspaceId: string, pageId: string, desktop: boolean, signal: AbortSignal) {
  const page = desktop
    ? await readDesktopDocument(workspaceId, pageId, signal)
    : await getPageContentAction(pageId, false, workspaceId);
  if (!page || "error" in page || !page.editable || !page.content) throw Error("Unavailable document");
  return JSON.stringify(page.content);
}

// Only the preview uses Markdown. Apply always receives the original rich document.
function preview(payload: string) {
  try { return docToMarkdown(JSON.parse(payload)); }
  catch { return ""; }
}

function Comparison({ left, right, labels }: { left?: string; right?: string; labels: string[] }) {
  const panes = useRef<HTMLDivElement>(null);
  const values = useMemo(() => [left ? preview(left) : "", right ? preview(right) : ""], [left, right]);
  let start = 0;
  while (start < values[0].length && values[0][start] === values[1][start]) start++;
  const line = values[0].lastIndexOf("\n", start - 1) + 1;
  useEffect(() => {
    for (const pane of panes.current?.querySelectorAll("pre") ?? []) {
      const mark = pane.querySelector("mark");
      if (mark) pane.scrollTop = mark.offsetTop - pane.clientHeight / 3;
    }
  }, [values]);

  return (
    <div ref={panes} className="grid min-h-0 grid-cols-1 gap-px bg-border sm:grid-cols-2">
      {values.map((text, i) => {
        const end = text.indexOf("\n", start);
        const stop = end < 0 ? text.length : end;
        return (
          <div key={i} className="min-w-0 bg-bg">
            <h3 className="border-b border-border px-4 py-2 text-xs font-medium text-muted">{labels[i]}</h3>
            {left && right ? <pre tabIndex={0} aria-label={labels[i]}
              className="focus-ring relative h-[19vh] select-text overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-sans text-sm leading-relaxed sm:h-[42vh]">
              {values[0] === values[1] ? text : <>{text.slice(0, line)}<mark
                className="rounded-sm bg-action-soft text-fg">{text.slice(line, stop) || " "}</mark>{text.slice(stop)}</>}
            </pre> : <div aria-hidden="true" className="h-[19vh] sm:h-[42vh]" />}
          </div>
        );
      })}
    </div>
  );
}

export function SaveReviewDialog({ editor, parts, mode, draft, workspaceId, pageId, desktop, locale, close, apply }: Props) {
  const zh = locale.startsWith("zh");
  const conflict = mode === "conflict";
  const recovery = mode === "recovery";
  const localLabel = recovery ? (zh ? "未保存的草稿" : "Unsaved draft") : (zh ? "本机备份" : "Local backups");
  const [open, setOpen] = useState(true);
  const [snapshot, setSnapshot] = useState<{ current: string; options: RecoverableDraft[] }>();
  const [choice, choose] = useState(0);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  function dismiss() {
    request.current?.abort();
    setOpen(false);
  }
  const failed = zh ? "无法读取可编辑的版本。当前正文未改动。" : "Couldn’t load an editable version. Your page is unchanged.";
  const changed = zh ? "内容又有变化。请刷新对照后再选择。" : "The page changed again. Refresh the comparison before continuing.";

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    void (async () => {
      if (parts && !parts.ready) await parts.load();
      await waitForPageSave(pageId);
      if (signal.aborted || editor.isDestroyed) return;
      const doc = committedDocument(editor.state);
      const current = documentSnapshot(parts ? parts.complete(doc) : doc).payload;
      const options = conflict
        ? [{ payload: await latestPage(workspaceId, pageId, desktop, signal), savedAt: 0 }]
        : recovery ? (draft ? [draft] : []) : localVersions(window.localStorage, workspaceId, pageId);
      if (!options.length) throw Error("No available versions");
      if (!signal.aborted) setSnapshot({ current, options });
    })().catch(() => { if (!signal.aborted) setError(failed); });
    return () => controller.abort();
  }, [attempt, conflict, desktop, draft, editor, failed, open, pageId, parts, recovery, workspaceId]);

  const target = snapshot?.options[choice]?.payload;
  async function confirm() {
    const signal = request.current?.signal;
    if (!target || !snapshot || busy || !signal || signal.aborted) return;
    setBusy(true);
    try {
      await waitForPageSave(pageId);
      const latest = conflict ? await latestPage(workspaceId, pageId, desktop, signal) : target;
      if (signal.aborted || editor.isDestroyed) return;
      const result = target === latest ? apply(snapshot.current, target) : "changed";
      if (result === "ok") dismiss();
      else if (result === "storage") setError(zh ? "本机没有保存好备份。请先复制修改或腾出空间。" : "Couldn’t back up this version. Copy your edits or free up storage.");
      else setError(result === "changed" ? changed : failed);
    } catch {
      if (!signal.aborted) setError(failed);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={visible => { if (!visible) dismiss(); }}>
      <DialogContent data-save-review="" className="top-[7%] max-h-[86vh] max-w-3xl overflow-auto p-0"
        style={open ? undefined : { pointerEvents: "none" }}
        onCloseAutoFocus={event => {
          if (open || editor.isDestroyed) return;
          event.preventDefault();
          close();
          editor.commands.focus(undefined, { scrollIntoView: false });
        }}>
        <header className="border-b border-border px-4 py-3">
          <Title className="text-sm font-semibold">
            {conflict ? (zh ? "此页在别处更新了" : "This page changed elsewhere") : localLabel}
          </Title>
          <Description className="mt-1 text-xs leading-relaxed text-muted">
            {conflict
              ? (zh ? "切换到最新内容时，你的修改将在本机保留 7 天。" : "If you switch to the latest version, your edits will stay on this device for 7 days.")
              : (zh ? "恢复会替换并保存正文，当前内容将在本机保留 7 天。" : "Restoring replaces and saves the page. Its current content stays on this device for 7 days.")}
            {zh ? " 预览只显示文本，切换时保留完整区块。" : " The text preview omits some formatting. The full blocks are preserved."}
          </Description>
          {snapshot && snapshot.options.length > 1 && (
            <select className="focus-ring mt-2 rounded-control border border-border bg-bg px-2 py-1 text-xs"
              disabled={busy} aria-label={zh ? "备份时间" : "Backup time"} value={choice} onChange={e => choose(Number(e.target.value))}>
              {snapshot.options.map((item, i) => <option key={i} value={i}>{new Date(item.savedAt).toLocaleString(locale)}</option>)}
            </select>
          )}
        </header>
        <div className="relative">
          <Comparison left={snapshot?.current} right={target}
            labels={[zh ? "当前正文" : "Current page", conflict ? (zh ? "最新内容" : "Latest version") : localLabel]} />
          {!snapshot && !error && <p role="status" className="absolute inset-0 grid place-items-center text-sm text-muted">
            <span className="rounded-control bg-bg px-3 py-2">{zh ? "正在读取…" : "Loading…"}</span>
          </p>}
        </div>
        {error && <p role="alert" className="px-4 py-2 text-sm text-danger">{error}</p>}
        <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
          <Button type="button" variant="ghost" size="sm" onClick={dismiss}>
            {zh ? "继续编辑" : "Keep editing"}
          </Button>
          {error ? <Button size="sm" variant="secondary" onClick={() => {
            setSnapshot(undefined); choose(0); setError(""); retry(n => n + 1);
          }}>{zh ? "刷新对照" : "Refresh comparison"}</Button> :
            <Button size="sm" loading={busy} disabled={!target || (!conflict && snapshot?.current === target)} onClick={() => void confirm()}>
              {conflict ? (zh ? "使用最新内容" : "Use latest version") :
                recovery ? (zh ? "恢复这份草稿" : "Restore draft") : (zh ? "恢复这份备份" : "Restore this backup")}
            </Button>}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
