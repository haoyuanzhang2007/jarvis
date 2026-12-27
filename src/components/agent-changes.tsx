"use client";

import { viewHref } from "@/lib/database-navigation";
import Link from "next/link";
import { useState } from "react";
import { downloadResult } from "@/lib/agent-download-client";
import { Brain, Download, ChevronDown, FileText, FilePenLine, MessagesSquare, Table2, ListChecks, Undo2, Check, Zap } from "lucide-react";
import { agentGroup, agentUndoLabel, type AgentChange } from "@/lib/agent-changes";

import { changeName } from "@/lib/agent-verbs";

function Entry({ change, slug, zh, undo, busy, workspaceId }: {
  workspaceId?: string;
  change: AgentChange; slug: string; zh: boolean; busy: boolean; undo?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const Icon = { memory: Brain, skill: Zap, page: FileText, file: FilePenLine, comment: MessagesSquare, database: Table2, project: ListChecks }[agentGroup(change.tool)];
  const previewLabel = change.undone
    ? (zh ? "查看原始更改" : "View original changes")
    : (zh ? "查看更改" : "View changes");
  const preview = zh && change.preview?.zh ? {...change.preview,...change.preview.zh} : change.preview;
  return (
    <div className="agent-entry" data-undone={change.undone || undefined}>
      <div className="agent-change-line">
        <Icon aria-hidden />
        <span className="agent-change-verb">{change.undone ? (zh ? "已撤销" : "Undone") : changeName(change, zh)}</span>
        {change.source && !change.undone && (
          <>
            <Link href={"/w/" + slug + "/" + change.source.id} className="agent-item focus-ring" title={change.source.title}>
              {change.source.title}
            </Link>
            <span aria-hidden>→</span>
          </>
        )}
        {change.download && !change.undone && workspaceId ? (
          <button type="button" className="agent-download focus-ring" disabled={saving}
            aria-label={(zh ? "下载 " : "Download ") + change.label}
            title={change.label + " · " + Math.ceil(change.download.size / 1024) + " KB"}
            onClick={async () => {
              setSaving(true);
              try { await downloadResult(workspaceId, { kind: "download", changeId: change.id }); }
              finally { setSaving(false); }
            }}>
            <span className="truncate">{change.label}</span><Download aria-hidden />
          </button>
        ) : change.pageId && !change.undone && change.verb !== "archive" ? (
          <Link href={change.viewId ? viewHref(slug, change.pageId, change.viewId) : "/w/" + slug + "/" + change.pageId} className="agent-item focus-ring" title={change.label}>
            {change.label || (zh ? "无标题" : "Untitled")}
          </Link>
        ) : <span className="agent-item" title={change.label}>{change.label}</span>}
        {preview && (
          <button type="button" className="agent-reveal focus-ring" aria-expanded={open}
            title={previewLabel} aria-label={previewLabel} onClick={() => setOpen(v => !v)}>
            <ChevronDown aria-hidden />
          </button>
        )}
        {undo && !change.undone ? (
          <button type="button" className="agent-undo focus-ring" disabled={busy} onClick={undo}>
            <Undo2 aria-hidden />{zh ? "撤销" : "Undo"}
          </button>
        ) : null}
      </div>
      {preview && open && (
        <div className="agent-diff" dir="auto" data-inline={
          agentGroup(change.tool) !== "database" && !(preview.before.includes("\n") || preview.after.includes("\n")) &&
          !!(preview.leading || preview.trailing || preview.before && preview.after && preview.before.length + preview.after.length < 100)
        }>
          {preview.leading && <span>{preview.leading}</span>}
          {preview.before && <del aria-label={zh ? "移除" : "Removed"}>{preview.before}</del>}
          {preview.before && preview.after && <wbr />}
          {preview.after && <ins aria-label={zh ? "新增" : "Added"}>{preview.after}</ins>}
          {preview.trailing && <span>{preview.trailing}</span>}
          {preview.truncated && <small>{zh ? "此处仅显示部分改动" : "Showing an excerpt of the change"}</small>}
        </div>
      )}
    </div>
  );
}

export function AgentChanges({ changes, slug, locale, busy, onUndo, workspaceId, undoInFooter = false }: {
  undoInFooter?: boolean;
  workspaceId?: string;
  changes: AgentChange[]; slug: string; locale: string; busy: boolean; onUndo?: (changeId?: string) => void;
}) {
  const zh = locale.startsWith("zh");
  const [expanded, setExpanded] = useState(false);
  const remaining = changes.filter(c => !c.undone);
  const grouped = changes.length > 1;
  const restored = changes.length - remaining.length;
  const countLabel = restored && remaining.length
    ? (zh ? `已撤销 ${restored} / ${changes.length} 处` : `${restored} of ${changes.length} undone`)
    : (zh ? changes.length + " 处更改" : changes.length + " changes");
  return (
    <div className="agent-changes" aria-label={zh ? "AI 更改" : "AI changes"}>
      {grouped && (
        <div className="agent-change-line">
          <button type="button" className="agent-group focus-ring" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
            <ChevronDown aria-hidden /><span aria-live="polite">{countLabel}</span>
          </button>
          {!remaining.length ? <span className="agent-undone"><Check aria-hidden />{zh ? "已撤销" : "Undone"}</span>
            : onUndo && !undoInFooter ? (
              <button type="button" className="agent-undo focus-ring" onClick={() => onUndo()} disabled={busy}>
                <Undo2 aria-hidden />{agentUndoLabel(changes, zh)}
              </button>
            ) : null}
        </div>
      )}
      {/* Close the original diff on undo, leaving other expanded previews intact. */}
      {changes.filter(item => !grouped || expanded || !!item.download).map(change => (
        <Entry key={change.id + (change.undone ? ":undone" : "")} change={change} slug={slug} zh={zh} busy={busy}
          workspaceId={workspaceId} undo={onUndo && (!undoInFooter || grouped) ? () => onUndo(change.id) : undefined} />
      ))}
    </div>
  );
}
